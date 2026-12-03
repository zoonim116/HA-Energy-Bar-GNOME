// Token and Cloudflare secret in the login keyring (libsecret). Without
// libsecret (or a keyring) they fall back to GSettings, in plain text.

const FALLBACK_KEYS = {token: 'token-fallback', cfClientSecret: 'cf-client-secret-fallback'};

let lib; // undefined: not loaded yet, null: unavailable
let schema = null;

async function secret() {
    if (lib === undefined) {
        try {
            lib = (await import('gi://Secret?version=1')).default;
            schema = new lib.Schema('org.gnome.shell.extensions.ha-energy-bar', lib.SchemaFlags.NONE,
                {account: lib.SchemaAttributeType.STRING});
        } catch {
            lib = null;
        }
    }
    return lib;
}

function call(fn, finish, ...args) {
    return new Promise((resolve, reject) => {
        fn(...args, null, (_o, res) => {
            try {
                resolve(finish(res));
            } catch (e) {
                reject(e);
            }
        });
    });
}

/** account: `token` or `cfClientSecret`. */
export async function getSecret(settings, account) {
    const Secret = await secret();
    if (Secret) {
        try {
            const value = await call(Secret.password_lookup, Secret.password_lookup_finish, schema, {account});
            if (value !== null)
                return value;
        } catch (e) {
            console.warn(`HA Energy Bar: keyring lookup failed: ${e.message}`);
        }
    }
    return settings.get_string(FALLBACK_KEYS[account]);
}

export async function setSecret(settings, account, value) {
    const Secret = await secret();
    if (Secret) {
        try {
            if (value)
                await call(Secret.password_store, Secret.password_store_finish, schema, {account},
                    Secret.COLLECTION_DEFAULT, `HA Energy Bar ${account}`, value);
            else
                await call(Secret.password_clear, Secret.password_clear_finish, schema, {account});
            settings.set_string(FALLBACK_KEYS[account], '');
            return;
        } catch (e) {
            console.warn(`HA Energy Bar: keyring store failed, using GSettings: ${e.message}`);
        }
    }
    settings.set_string(FALLBACK_KEYS[account], value);
}
