"use strict";

// Only the bundled iOS page loads this script. Restore before script.js reads data.
async function nativeStorage(preferences, local, warn) {
    const cache = new Map();
    const writes = new Map();
    for (const name of ["saved", "custom", "checked", "settings", "library", "session", "prep", "cart", "tutorial"]) {
        const key = "macroprep." + name;
        const {value} = await preferences.get({key});
        const pending = local.getItem(key + ".pending");
        let restored = pending ?? value ?? local.getItem(key);
        if (pending!==null) {
            try { JSON.parse(pending); }
            catch {
                if (value===null) throw Error("Unreadable pending save for "+name);
                JSON.parse(value);
                local.setItem(key+".damaged",pending);
                restored=value;
                warn("Recovered "+name+" from the last successful native save.");
            }
        }
        if (restored === null) continue;
        JSON.parse(restored);
        cache.set(key, restored);
        if (restored !== value) await preferences.set({key, value: restored});
        local.removeItem(key + ".pending");
    }
    return {
        async flush() {
            await Promise.all(writes.values());
            for(const key of writes.keys()) if(local.getItem(key+".pending")!==null) throw Error("Write pending");
        },
        getItem(key) { return cache.get(key) ?? null; },
        removeItem(key) {
            // Serialize removal after any outstanding import write to this key.
            cache.delete(key);
            const previous=writes.get(key) || Promise.resolve();
            writes.set(key,previous.then(()=>preferences.remove({key})).then(()=>{
                local.removeItem(key+".pending");
            }));
        },
        setItem(key, value) {
            // Keep a recovery copy until the native write completes, in order per key.
            const pending = key + ".pending";
            local.setItem(pending, value);
            cache.set(key, value);
            const previous = writes.get(key) || Promise.resolve();
            const next = previous.then(() => preferences.set({key, value})).then(() => {
                if (writes.get(key) === next) local.removeItem(pending);
            }).catch(() => warn("Native save failed. Your changes are queued for the next launch."));
            writes.set(key, next);
        }
    };
}

async function startNative() {
    const plugins = window.Capacitor?.Plugins;
    if (plugins?.Preferences) {
        window.macroStorage = await nativeStorage(plugins.Preferences, localStorage, message => alert(message));
    } else if (window.Capacitor?.isNativePlatform?.()) {
        throw Error("Preferences plugin missing");
    }
    const script = document.createElement("script");
    script.src = "script.js";
    document.body.append(script);
}

startNative().catch(() => {
    document.getElementById("message").textContent =
        "Could not restore your saved data. Close and reopen MacroPrep to retry.";
});
