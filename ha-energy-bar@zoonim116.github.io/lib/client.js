// Home Assistant REST (`/api/states`) + WebSocket (`auth` → `subscribe_entities`)
// over libsoup 3. One instance = one connection attempt; the store makes a new
// one on every reconnect.

import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import Soup from 'gi://Soup?version=3.0';

import {applyEntityEvent, entity, isObject, stringify} from './core.js';

Gio._promisify(Soup.Session.prototype, 'send_and_read_async');
Gio._promisify(Soup.Session.prototype, 'websocket_connect_async');

const MESSAGES = {
    unauthorized: 'Home Assistant rejected the token',
    badResponse: 'Unexpected response',
    closed: 'Connection closed',
    timeout: 'Timed out',
};

export class HAError extends Error {
    /** kind: unauthorized | http | badResponse | closed | timeout | command */
    constructor(kind, message) {
        super(message ?? MESSAGES[kind] ?? kind);
        this.kind = kind;
    }
}

/**
 * `{url, token, headers}` from the settings, or null when not configured.
 * A URL without a scheme gets `http://`.
 */
export function makeConnection(baseURL, token, cfClientId, cfClientSecret) {
    let text = baseURL.trim();
    if (text && !text.includes('://'))
        text = `http://${text}`;
    const t = token.trim();
    if (!text || !t)
        return null;
    try {
        const uri = GLib.Uri.parse(text, GLib.UriFlags.NONE);
        if (!uri.get_host())
            return null;
    } catch {
        return null;
    }
    const headers = {};
    const id = cfClientId.trim();
    const secret = cfClientSecret.trim();
    if (id && secret) {
        headers['CF-Access-Client-Id'] = id;
        headers['CF-Access-Client-Secret'] = secret;
    }
    return {url: text, token: t, headers};
}

/** The server part of `base` with a new path (and scheme). */
function endpoint(base, path, wsScheme = false) {
    const uri = GLib.Uri.parse(base, GLib.UriFlags.NONE);
    let scheme = uri.get_scheme();
    if (wsScheme)
        scheme = scheme === 'https' ? 'wss' : 'ws';
    let host = uri.get_host();
    if (host.includes(':'))
        host = `[${host}]`;
    const port = uri.get_port();
    return `${scheme}://${host}${port > 0 ? `:${port}` : ''}${path}`;
}

const decode = bytes => new TextDecoder().decode(bytes.get_data() ?? new Uint8Array());

export class HAClient {
    constructor({url, token, headers}) {
        this._url = url;
        this._token = token;
        this._headers = headers;
        this._cancellable = new Gio.Cancellable();
        this._rest = new Soup.Session({timeout: 20});
        this._wsSession = new Soup.Session();
        this._conn = null;
        this._finish = null;
        this._authenticated = false;
        this._nextId = 1;
        this._pending = new Map();
        this._lastMessage = 0;
        this._watchdog = 0;
        this._closed = false;

        /** Live entities from `subscribe_entities`. */
        this.entities = {};
        this.onEntities = null;
        this.onAuthenticated = null;
    }

    _message(url) {
        const msg = Soup.Message.new('GET', url);
        if (!msg)
            throw new HAError('badResponse', `Invalid URL: ${url}`);
        for (const [k, v] of Object.entries(this._headers))
            msg.request_headers.append(k, v);
        return msg;
    }

    /** `GET /api/states`: every entity (for auto-detection). */
    async fetchStates() {
        const msg = this._message(endpoint(this._url, '/api/states'));
        msg.request_headers.append('Authorization', `Bearer ${this._token}`);
        const bytes = await this._rest.send_and_read_async(msg, GLib.PRIORITY_DEFAULT, this._cancellable);
        const code = msg.get_status();
        if (code === 401)
            throw new HAError('unauthorized');
        if (code !== 200)
            throw new HAError('http', `HTTP ${code}`);
        let list;
        try {
            list = JSON.parse(decode(bytes));
        } catch {
            throw new HAError('badResponse');
        }
        if (!Array.isArray(list))
            throw new HAError('badResponse');
        const out = {};
        for (const item of list) {
            if (!isObject(item) || typeof item.entity_id !== 'string')
                continue;
            out[item.entity_id] = entity(stringify(item.state), isObject(item.attributes) ? item.attributes : {});
        }
        return out;
    }

    /** Runs the WebSocket session; rejects when it drops or close() is called. */
    async run(ids) {
        const msg = this._message(endpoint(this._url, '/api/websocket', true));
        const conn = await this._wsSession.websocket_connect_async(
            msg, null, null, GLib.PRIORITY_DEFAULT, this._cancellable);
        if (this._closed) {
            conn.close(Soup.WebsocketCloseCode.NORMAL, null);
            throw new HAError('closed');
        }
        conn.max_incoming_payload_size = 32 * 1024 * 1024;
        this._conn = conn;
        this._lastMessage = Date.now();

        return new Promise((_resolve, reject) => {
            let socketError = null;
            const handlers = [];
            const finish = error => {
                if (this._finish !== finish)
                    return;
                this._finish = null;
                if (this._watchdog) {
                    GLib.source_remove(this._watchdog);
                    this._watchdog = 0;
                }
                handlers.forEach(h => conn.disconnect(h));
                this._authenticated = false;
                this._conn = null;
                this._failPending();
                if (conn.get_state() === Soup.WebsocketState.OPEN)
                    conn.close(Soup.WebsocketCloseCode.NORMAL, null);
                reject(error);
            };
            this._finish = finish;

            handlers.push(conn.connect('message', (_c, _type, bytes) => {
                this._lastMessage = Date.now();
                let json;
                try {
                    json = JSON.parse(decode(bytes));
                } catch {
                    return;
                }
                try {
                    for (const m of Array.isArray(json) ? json : [json])
                        this._handle(isObject(m) ? m : {}, ids);
                } catch (e) {
                    finish(e);
                }
            }));
            handlers.push(conn.connect('error', (_c, err) => {
                socketError = err;
            }));
            handlers.push(conn.connect('closed', () => {
                finish(new HAError('closed', socketError?.message));
            }));

            // HA ping every 30 s; a silent connection (sleep, Wi-Fi change) is dropped.
            this._watchdog = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 30, () => {
                if (Date.now() - this._lastMessage > 75_000) {
                    this._watchdog = 0;
                    finish(new HAError('timeout'));
                    return GLib.SOURCE_REMOVE;
                }
                if (this._authenticated)
                    this._send({type: 'ping', id: this._takeId()});
                return GLib.SOURCE_CONTINUE;
            });
        });
    }

    _handle(msg, ids) {
        switch (msg.type) {
        case 'auth_required':
            this._send({type: 'auth', access_token: this._token});
            break;
        case 'auth_invalid':
            throw new HAError('unauthorized');
        case 'auth_ok':
            this._authenticated = true;
            this._send({id: this._takeId(), type: 'subscribe_entities', entity_ids: ids});
            this.onAuthenticated?.();
            break;
        case 'result': {
            const pending = this._pending.get(msg.id);
            if (!pending)
                return;
            if (msg.success === true) {
                pending.resolve(msg.result);
            } else {
                const e = isObject(msg.error) ? msg.error : {};
                pending.reject(new HAError('command', `${e.code ?? 'error'}: ${e.message ?? ''}`));
            }
            break;
        }
        case 'event':
            if (isObject(msg.event)) {
                applyEntityEvent(this.entities, msg.event);
                this.onEntities?.();
            }
            break;
        }
    }

    /** One WebSocket command (`{type: …}`, the id is added) → its `result`. */
    call(command, timeoutSeconds = 30) {
        if (!this._authenticated || !this._conn)
            return Promise.reject(new HAError('closed'));
        const id = this._takeId();
        return new Promise((resolve, reject) => {
            const done = () => {
                this._pending.delete(id);
                if (timer)
                    GLib.source_remove(timer);
            };
            let timer = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, timeoutSeconds, () => {
                timer = 0;
                this._pending.delete(id);
                reject(new HAError('timeout'));
                return GLib.SOURCE_REMOVE;
            });
            this._pending.set(id, {
                resolve: v => {
                    done();
                    resolve(v);
                },
                reject: e => {
                    done();
                    reject(e);
                },
            });
            this._send({...command, id});
        });
    }

    close() {
        this._closed = true;
        this._cancellable.cancel();
        this._finish?.(new HAError('closed'));
        this._failPending();
        this._rest.abort();
        this._wsSession.abort();
    }

    _takeId() {
        return this._nextId++;
    }

    _send(object) {
        if (this._conn?.get_state() === Soup.WebsocketState.OPEN)
            this._conn.send_text(JSON.stringify(object));
    }

    _failPending() {
        const all = [...this._pending.values()];
        this._pending.clear();
        all.forEach(p => p.reject(new HAError('closed')));
    }
}
