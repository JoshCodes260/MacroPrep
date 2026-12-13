const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');

const context = {
    window: {},
    document: {createElement: () => ({}), body: {append() {}}}
};
vm.runInNewContext(fs.readFileSync(require.resolve('../native.js'), 'utf8'), context);
const tick = () => new Promise(resolve => setImmediate(resolve));

function fixture() {
    const disk = new Map(), web = new Map(), warnings = [];
    const preferences = {
        async get({key}) { return {value:disk.get(key) ?? null}; },
        async set({key,value}) { disk.set(key,value); }
    };
    const local = {
        getItem: key => web.get(key) ?? null,
        setItem: (key,value) => web.set(key,value),
        removeItem: key => web.delete(key)
    };
    return {disk,web,preferences,warnings,
        start: () => context.nativeStorage(preferences,local,msg => warnings.push(msg))};
}

test('migrate existing WebView data and prefer newer native data on restart', async () => {
    const f = fixture();
    f.web.set('macroprep.saved','[{"id":"old"}]');
    f.disk.set('macroprep.settings','{"theme":"dark"}');
    f.web.set('macroprep.settings','{"theme":"light"}');
    const store = await f.start();
    assert.equal(f.disk.get('macroprep.saved'),f.web.get('macroprep.saved'));
    assert.equal(store.getItem('macroprep.settings'),'{"theme":"dark"}');
    for (const key of ['saved','settings','checked','custom']) {
        store.setItem('macroprep.' + key,'[1]');
        store.setItem('macroprep.' + key,'[2]');
    }
    await tick();
    f.web.clear();
    const restored = await f.start();
    for (const key of ['saved','settings','checked','custom']) {
        assert.equal(restored.getItem('macroprep.' + key),'[2]');
    }
});

test('recover a failed native write from its pending copy', async () => {
    const f = fixture();
    const store = await f.start();
    const set = f.preferences.set;
    f.preferences.set = async () => {throw Error('unavailable');};
    store.setItem('macroprep.custom','[42]');
    await tick();
    assert.equal(f.warnings.length,1);
    f.preferences.set = set;
    await f.start();
    assert.equal(f.disk.get('macroprep.custom'),'[42]');
    assert.equal(f.web.has('macroprep.custom.pending'),false);
});

test('native session, prep and cart survive a browser cache reset',async()=>{
    const f=fixture(),storage=await f.start();
    for(const key of ['session','prep','cart','tutorial','library']) storage.setItem('macroprep.'+key,'{"value":2}');
    await storage.flush();
    f.web.clear();
    const next=await f.start();
    for(const key of ['session','prep','cart','tutorial','library']) assert.equal(next.getItem('macroprep.'+key),'{"value":2}');
});

test('damaged pending JSON retains a recovery copy and uses intact native data',async()=>{
    const f=fixture();
    f.disk.set('macroprep.saved','[1]');
    f.web.set('macroprep.saved.pending','{');
    const store=await f.start();
    assert.equal(store.getItem('macroprep.saved'),'[1]');
    assert.equal(f.web.get('macroprep.saved.damaged'),'{');
    assert.equal(f.warnings.length,1);
});
