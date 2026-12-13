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

test('QA: damaged native data is isolated without losing other keys or the damaged bytes',async()=>{
    const f=fixture();
    f.disk.set('macroprep.saved','{');
    f.disk.set('macroprep.prep','{"step":2}');
    const store=await f.start();
    assert.equal(store.getItem('macroprep.prep'),'{"step":2}');
    assert.equal(store.getItem('macroprep.saved'),null);
    assert.equal(f.web.get('macroprep.saved.damaged'),'{');
    assert.equal(f.warnings.length,1);
});

test('QA: interrupted native restore rolls back before boot and a retry persists',async()=>{
    const f=fixture();
    f.preferences.remove=async({key})=>f.disk.delete(key);
    f.disk.set('macroprep.restore',JSON.stringify({saved:'[1]',prep:null}));
    f.disk.set('macroprep.saved','[2]');
    f.disk.set('macroprep.prep','{}');
    const s=await f.start();
    assert.equal(s.getItem('macroprep.saved'),'[1]');
    assert.equal(s.getItem('macroprep.prep'),null);
    assert.ok(!f.disk.has('macroprep.restore'));
    const set=f.preferences.set;
    let once=true;
    f.preferences.set=async entry=>{
        if(once && entry.key==='macroprep.prep'){once=false;throw Error('failed');}
        return set(entry);
    };
    await assert.rejects(s.restore({saved:[3],prep:{}},['saved','prep']),/recovered/);
    assert.equal(f.disk.get('macroprep.saved'),'[1]');
    assert.equal(f.disk.has('macroprep.prep'),false);
    await s.restore({saved:[4],prep:{}},['saved','prep']);
    const next=await f.start();
    assert.equal(next.getItem('macroprep.saved'),'[4]');
    assert.equal(next.getItem('macroprep.prep'),'{}');
});

test('QA: pending copy survives an immediate restart before Preferences finishes',async()=>{
    const f=fixture(),s=await f.start();
    const set=f.preferences.set;
    let release;
    f.preferences.set=async entry=>{await new Promise(resolve=>release=resolve);await set(entry);};
    s.setItem('macroprep.session','{"history":[1]}');
    await tick();
    f.preferences.set=set;
    const restarted=await f.start();
    assert.equal(restarted.getItem('macroprep.session'),'{"history":[1]}');
    release();await s.flush();
});

test('QA: scan bridge sends a resized image and requires confirmation before saving',async()=>{
    const fields={}, controls={}, sent=[],released=[];
    const elem=id=>fields[id]??={value:'',dataset:{},scrollIntoView(){},focus(){}};
    const form=elem('labelForm');
    form.reset=()=>{};form.hidden=true;
    form.elements={namedItem:name=>controls[name]??={}};
    const canvas={getContext:()=>({drawImage(){}}),toDataURL:()=> 'data:image/jpeg;base64,abc'};
    const scan={$:elem,document:{getElementById:elem,createElement:()=>canvas},
        URL:{createObjectURL:()=> 'blob:mock',revokeObjectURL:url=>released.push(url)},
        Image:class{width=4000;height=3000;async decode(){}},
        Capacitor:{Plugins:{PrepDevice:{recognize:async data=>{
            sent.push(data.image);
            return {text:'Serving size 80 g\nCalories 120\nProtein 12g\nTotal Fat 6g\nTotal Carbohydrate 4g'};
        }}}}};
    vm.runInNewContext(fs.readFileSync(require.resolve('../ingredients.js'),'utf8'),scan);
    scan.setupScanner();
    await elem('photo').onchange({target:{files:[{}]}});
    assert.equal(canvas.width,2000);assert.equal(canvas.height,1500);
    assert.deepEqual(sent,['abc']);assert.deepEqual(released,['blob:mock']);
    assert.equal(controls.serving.value,80);assert.equal(controls.protein.value,12);
    assert.equal(elem('review').hidden,false);
    assert.equal(elem('reviewCheck').required,true);
    assert.equal(elem('reviewCheck').checked,false);
    scan.saveLabel({preventDefault(){},currentTarget:form});
});
