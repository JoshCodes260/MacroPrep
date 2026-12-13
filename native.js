"use strict";

// Only the bundled iOS page loads this script. Restore before script.js reads data.
async function nativeStorage(preferences, local, warn) {
    const cache = new Map();
    const writes = new Map();
    const names = ["saved", "custom", "checked", "settings", "library", "session", "prep", "cart", "tutorial"];
    const journal = "macroprep.restore";
    let restoring = false;

    // An interrupted multi-key restore must finish rolling back before any reads.
    async function rollback(previous) {
        for (const name of names) {
            if (!Object.hasOwn(previous,name)) continue;
            const key="macroprep."+name;
            if (previous[name]===null) await preferences.remove({key});
            else await preferences.set({key,value:previous[name]});
        }
        await preferences.remove({key:journal});
    }
    const interrupted = await preferences.get({key:journal});
    if (interrupted.value!=null) await rollback(JSON.parse(interrupted.value));

    for (const name of names) {
        const key = "macroprep." + name;
        const {value} = await preferences.get({key});
        const pending = local.getItem(key + ".pending");
        let restored = null;
        for (const candidate of [pending,value,local.getItem(key)]) {
            if (candidate==null) continue;
            try {
                JSON.parse(candidate);
                restored=candidate;
                break;
            } catch {
                local.setItem(key+".damaged",candidate);
                warn("Unreadable "+name+" data. A recovery copy was kept on this device.");
            }
        }
        if (restored===null) continue;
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
        async restore(data, keys) {
            if (restoring) throw Error("A restore is already in progress.");
            restoring=true;
            try {
                await this.flush();
                const previous=Object.fromEntries(keys.map(name=>[name,this.getItem("macroprep."+name)]));
                await preferences.set({key:journal,value:JSON.stringify(previous)});
                try {
                    for (const name of keys)
                        await preferences.set({key:"macroprep."+name,value:JSON.stringify(data[name])});
                    await preferences.remove({key:journal});
                } catch {
                    await rollback(previous);
                    throw Error("Restore failed. Previous data recovered.");
                }
                for (const name of keys) cache.set("macroprep."+name,JSON.stringify(data[name]));
            } finally {
                restoring=false;
            }
        },
        setItem(key, value) {
            if (restoring) throw Error("Restore in progress.");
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
