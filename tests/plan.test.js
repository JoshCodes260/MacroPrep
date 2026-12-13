const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const foods = require('../foods.json');

// Run the browser script with a minimal, offline document.
const app = {
    document: {
        getElementById: () => ({addEventListener() {}}),
        querySelectorAll: () => []
    },
    fetch: () => new Promise(() => {}),
    database: foods
};
for (const file of ['persistence.js', 'prep.js', 'planning.js', 'ingredients.js', 'shopping.js', 'script.js']) {
    vm.runInNewContext(fs.readFileSync(require.resolve('../' + file), 'utf8'), app);
}
vm.runInNewContext('foods = database', app);

const defaults = {
    mode: 'goals', meals: 5, calories: 800, proteinGoal: 60,
    protein: 'chickenBreast', carbs: 'potatoes',
    vegetable: 'none', fat: 'none', vegGrams: 0, fatGrams: 0
};
const plan = overrides => app.calculatePlan({...defaults, ...overrides});
function close(actual, expected) {
    assert.ok(Math.abs(actual - expected) < 1e-7, actual + ' vs ' + expected);
}

test('200 g chicken and 100 g dry rice per meal', () => {
    const p = plan({carbs: 'whiteRice', calories: 605, proteinGoal: 52.13});
    close(p.totals.calories, 605);
    close(p.totals.protein, 52.13);
    close(p.totals.carbs, 79.95);
    close(p.totals.fat, 5.90);
    close(p.items[0].cooked, 144);
    close(p.items[1].cooked, 100*7.5*158/453.59237);
    const list = app.aggregate(p);
    close(list[0].grams, 1000);
    close(list[1].grams, 500);
});

test('all 1008 default ingredient combinations including optional extras', () => {
    let count = 0;
    const original = group => Object.keys(group).filter(key => Object.hasOwn(usda, key));
    for (const protein of original(foods.proteins))
    for (const carbs of original(foods.carbs))
    for (const vegetable of ['none', ...original(foods.vegetables)])
    for (const fat of ['none', ...original(foods.fats)]) {
        const p = plan({protein, carbs, vegetable, fat, vegGrams: 100, fatGrams: 10});
        close(p.totals.calories, 800);
        close(p.totals.protein, 60);
        const list = app.aggregate(p);
        for (const [i, item] of p.items.entries()) {
            assert.ok(item.raw > 0);
            close(item.cooked, item.raw * item.food.cookingYield);
            close(list[i].grams, 5 * item.raw);
        }
        count++;
    }
    assert.equal(count, 1008);
});

test('owned protein is excluded from purchases, leftovers retained', () => {
    const input = {mode: 'owned', carbs: 'whiteRice', calories: 605, proteinGoal: 52.13};
    const p = plan({...input, owned: 1090});
    assert.equal(p.meals, 5);
    close(p.leftover, 90);
    const [chicken, rice] = app.aggregate(p);
    close(chicken.grams - chicken.owned, 0);
    close(rice.grams - rice.owned, 500);
    assert.throws(() => plan({...input, owned: 199}));
});

test('invalid inputs and impossible targets are rejected', () => {
    for (const input of [{meals: 1.5}, {meals: 101}, {calories: NaN},
        {proteinGoal: 500}, {vegGrams: -1}, {fatGrams: Infinity},
        {vegetable: 'unknown'}, {calories: 5001, proteinGoal: 300}]) {
        assert.throws(() => plan(input), JSON.stringify(input));
    }
});

test('zero-weight ingredients are absent from the name and shopping list', () => {
    const p = plan({calories: 480, proteinGoal: 90});
    assert.equal(p.name, 'Chicken Breast (Boneless, Skinless)');
    assert.equal(app.aggregate(p).length, 1);
});

test('malformed saved records are skipped and old valid plans still work', () => {
    const original = plan();
    delete original.inputs;
    assert.ok(app.validPlan(original));
    assert.equal(app.validPlan(null), false);
    assert.equal(app.validPlan({...original, actual: {potatoes: 'invalid'}}), false);
    assert.equal(app.validPlan({...original, meals: -1}), false);
    assert.equal(app.validPlan({...original, items: [null]}), false);
});

test('restoring a plan preserves pounds, quantities and selected ingredients', () => {
    const fields = {};
    app.document.getElementById = id => fields[id] ??= {replaceChildren() {}};
    fields["veg-broccoli"] = {focus() {}};
    const p = plan({mode: 'owned', ownedUnit: 'lb', owned: 2 * 453.59237,
        vegetable: 'broccoli', vegGrams: 123});
    app.restoreForm(p);
    close(fields.owned.value, 2);
    assert.equal(fields.ownedUnit.value, 'lb');
    assert.equal(p.items.find(i => i.key === 'broccoli').raw, 123);
    assert.equal(fields.meals.disabled, true);
});

test('a failed save leaves the saved list unchanged', () => {
    const fields = {};
    app.document.getElementById = id => fields[id] ??= {querySelectorAll: () => []};
    app.structuredClone = structuredClone;
    app.alert = () => {};
    app.localStorage = {setItem() {throw Error('Full');}};
    app.example = plan();
    vm.runInNewContext('current = example; renderPlan()', app);
    fields.savePlan.onclick();
    assert.equal(vm.runInNewContext('saved.length', app), 0);
    app.localStorage.setItem = () => {};
    fields.savePlan.onclick();
    assert.equal(vm.runInNewContext('saved.length', app), 1);
    assert.equal(fields.savePlan.textContent, 'Saved');
});

test('small positive amounts never display as zero pounds', () => {
    assert.equal(app.weight(1), '1 g');
    assert.equal(app.weight(0.1), 'Under 1 g');
});

// Independent snapshot from USDA SR Legacy, April 2018, food_nutrient.csv.
// FDC ID, kcal (1008), protein (1003), carbohydrate (1005), fat (1004) per 100 g.
const usda = {
    chickenBreast: [171077, 120.0, 22.5, 0.0, 2.62],
    groundBeef: [173110, 152.0, 20.85, 0.0, 7.0],
    salmon: [175167, 208.0, 20.42, 0.0, 13.42],
    turkey: [172850, 150.0, 18.73, 0.0, 8.34],
    pork: [168249, 109.0, 20.95, 0.0, 2.17],
    tofu: [172475, 144.0, 17.27, 2.78, 8.72],
    potatoes: [170027, 79.0, 2.14, 18.07, 0.08],
    whiteRice: [168877, 365.0, 7.13, 79.95, 0.66],
    pasta: [169736, 371.0, 13.04, 74.67, 1.51],
    sweetPotato: [168482, 86.0, 1.57, 20.12, 0.05],
    brownRice: [169703, 367.0, 7.54, 76.25, 3.2],
    quinoa: [168874, 368.0, 14.12, 64.16, 6.07],
    broccoli: [170379, 34.0, 2.82, 6.64, 0.37],
    carrots: [170393, 41.0, 0.93, 9.58, 0.24],
    greenBeans: [169961, 31.0, 1.83, 6.97, 0.22],
    peppers: [170108, 26.0, 0.99, 6.03, 0.3],
    zucchini: [169291, 17.0, 1.21, 3.11, 0.32],
    spinach: [168462, 23.0, 2.86, 3.63, 0.39],
    oliveOil: [171413, 884.0, 0.0, 0.0, 100.0],
    avocadoOil: [173573, 884.0, 0.0, 0.0, 100.0],
    butter: [173410, 717.0, 0.85, 0.06, 81.11],
};

test('all 21 foods match USDA records, input states and source IDs', () => {
    const catalog = Object.assign({}, ...Object.values(foods));
    const dry = ['whiteRice', 'brownRice', 'pasta', 'quinoa'];
    for (const [key, expected] of Object.entries(usda)) {
        const food = catalog[key];
        const source = food.nutritionSource;
        assert.equal(source.perGrams, 100);
        assert.equal(source.url, `https://fdc.nal.usda.gov/food-details/${expected[0]}/nutrients`);
        assert.deepEqual([source.fdcId, food.calories, food.protein, food.carbs, food.fat], expected, key);
        const basis = dry.includes(key) ? 'dry' : foods.fats[key] ? 'as sold' : 'raw edible portion';
        assert.equal(food.weightBasis, basis, key);
        assert.ok(food.yieldEstimate.basis);
    }
});

test('derived yields use cooked cups or trimmed edible weights', () => {
    const {carbs, vegetables} = foods;
    close(carbs.whiteRice.cookingYield, 7.5 * 158 / 453.59237);
    close(carbs.brownRice.cookingYield, 6.5 * 202 / 453.59237);
    close(carbs.sweetPotato.cookingYield, 0.61 / 0.80);
    close(vegetables.carrots.cookingYield, 0.76 / 0.83);
    close(vegetables.peppers.cookingYield, 0.73 / 0.80);
    close(vegetables.zucchini.cookingYield, 0.86 / 0.95);
});

test('correct raw shopping weights with vegetables and oil', () => {
    // 200 g chicken, 100 g rice, 100 g carrots, 25 g oil.
    const p = plan({carbs: 'whiteRice', vegetable: 'carrots', vegGrams: 100,
        fat: 'oliveOil', fatGrams: 25, calories: 867, proteinGoal: 53.06});
    close(p.totals.carbs, 89.53);
    close(p.totals.fat, 31.14);
    const list = app.aggregate(p);
    [1000, 500, 500, 125].forEach((grams, i) => close(list[i].grams, grams));
    [144, 100*7.5*158/453.59237, 100*.76/.83, 25].forEach((grams, i) => close(p.items[i].cooked, grams));
});

const label = {key: 'custom_123', name: 'Garden tofu', category: 'proteins',
    serving: 80, calories: 120, protein: 12, carbs: 4, fat: 6, yieldPercent: 85};

test('labels convert per serving to 100 g without changing USDA records', () => {
    const food = app.fromLabel(label);
    close(food.calories, 150);
    close(food.protein, 15);
    close(food.carbs, 5);
    close(food.fat, 7.5);
    close(food.cookingYield, 0.85);
    assert.equal(food.custom, true);
    for (const invalid of [{key:'tofu'}, {serving:0}, {category:'other'}, {fat:-1},
        {protein:500}, {calories:Infinity}, {name:'  '}, {yieldPercent:0}]) {
        assert.equal(app.validLabel({...label,...invalid}), false);
    }
});

test('optional protein uses half the remaining calories per main food', () => {
    const input = {proteinGoal:null, vegetables:[{key:'carrots',grams:100},
        {key:'broccoli',grams:50}], fat:'oliveOil', fatGrams:10};
    const p = plan(input);
    const expected = (800 - 41 - 17 - 88.4) / 2;
    for (const item of p.items.slice(0,2)) close(app.breakdown(item).calories, expected);
    close(p.totals.calories, 800);
    assert.equal(p.items.length, 5);
    close(app.aggregate(p)[3].grams, 250);
    const explicit = plan({...input, proteinGoal:60});
    close(explicit.totals.protein,60);
    for (const key of ['calories','protein','carbs','fat']) {
        close(p.items.reduce((total,i) => total + app.breakdown(i)[key],0),p.totals[key]);
    }
    assert.match(app.ingredientDetails(p.items[0]), /USDA/);
    for (const row of [{key:'carrots',grams:0},{key:'unknown',grams:2},
        {key:'broccoli',grams:5},{key:'spinach',grams:Infinity}]) {
        assert.throws(()=>plan({vegetables:[...input.vegetables,row]}));
    }
    assert.throws(()=>plan({...input,calories:100}));
});

test('shopping merges batches by ingredient key and charges only purchases', () => {
    const input = {carbs:'whiteRice', calories:605, proteinGoal:52.13};
    const a = plan({...input, meals:2});
    const b = plan({...input, mode:'owned', owned:609});
    const summary = app.shoppingSummary([a,b], {chickenBreast:5, whiteRice:2});
    assert.equal(summary.meals,5);
    assert.equal(summary.items.length,2);
    close(summary.items[0].needed,400);
    close(summary.items[0].owned,600);
    close(summary.items[1].needed,500);
    close(summary.cost,3000/453.59237);
    const partial = app.shoppingSummary([a,b], {chickenBreast:0});
    assert.equal(partial.missing,1);
    assert.equal(partial.priced,1);
    assert.match(partial.total,/subtotal/);
    const text = app.shoppingText(summary,{whiteRice:true});
    assert.match(text,/\[x\] Long-Grain/);
    assert.ok(text.includes(summary.total));
});

test('export uses native share or clipboard and can fall back to manual selection', async () => {
    let output;
    const api = {share:async data=>output=data.text,clipboard:{writeText:async t=>output=t}};
    assert.equal(await app.exportList('a',true,api),'Shared');
    assert.equal(output,'a');
    assert.equal(await app.exportList('b',false,api),'Copied');
    assert.equal(output,'b');
    assert.equal(await app.exportList('c',true,{}),'manual');
    assert.equal(await app.exportList('d',false,{clipboard:{writeText:async()=>{throw Error()}}}),'manual');
    assert.equal(await app.exportList('e',true,{share:async()=>{throw {name:'AbortError'}}}),'Sharing canceled');
});

test('search matches multiple words across name, key and category', () => {
    assert.equal(app.searchFoods(' RICE  brown ')[0].key, 'brownRice');
    assert.equal(app.searchFoods('vegetables snap')[0].key, 'greenBeans');
    assert.equal(app.searchFoods('zzzzzz').length,0);
});

test('renaming saves trimmed names, keeps IDs and rejects empty names', () => {
    app.example = plan();
    vm.runInNewContext('saved = [example]; current = null', app);
    app.localStorage = {setItem(){}};
    assert.equal(app.renamePlan(app.example.id,'  '),false);
    assert.equal(app.renamePlan(app.example.id,'  Lunch  '),true);
    assert.equal(vm.runInNewContext('saved[0].name', app),'Lunch');
    assert.equal(vm.runInNewContext('saved[0].id', app),app.example.id);
});

test('catalog has unique keys, USDA records, labeled weights and complete nutrients', () => {
    const keys = new Set(), ids = new Set(), names = new Set();
    for (const group of Object.values(foods)) {
        for (const [key, food] of Object.entries(group)) {
            const source = food.nutritionSource;
            const label = app.foodLabel(food).toLowerCase();
            assert.ok(!keys.has(key) && !ids.has(source.fdcId) && !names.has(label), key);
            keys.add(key);
            ids.add(source.fdcId);
            names.add(label);
            assert.ok(Number.isInteger(source.fdcId) && source.fdcId > 0);
            assert.equal(source.url, 'https://fdc.nal.usda.gov/food-details/' + source.fdcId + '/nutrients');
            assert.equal(source.perGrams, 100);
            assert.ok(source.description && source.dataset && Date.parse(source.verifiedOn));
            assert.ok(food.subcategory && food.instructions && food.weightBasis && food.yieldEstimate.basis);
            for (const field of ['calories','protein','carbs','fat']) {
                const n = food[field];
                assert.ok(Number.isFinite(n) && n >= 0 && n <= (field === 'calories' ? 1000 : 100), key);
            }
            if (food.cookingYield === null) assert.equal(food.yieldEstimate.evidence, 'unverified');
            else assert.ok(Number.isFinite(food.cookingYield) && food.cookingYield > 0);
        }
    }
    assert.ok(ids.size >= 521);
});

test('all protein and carb pairs with automatic and explicit goals', () => {
    for (const [protein, p] of Object.entries(foods.proteins)) {
        for (const [carbs, c] of Object.entries(foods.carbs)) {
            const auto = plan({protein, carbs, proteinGoal:null});
            close(auto.totals.calories, 800);
            close(auto.items[0].raw * p.calories / 100, 400);
            const a = p.protein / p.calories, b = c.protein / c.calories;
            if (Math.abs(a-b) < 1e-12 || 60/800 < Math.min(a,b) || 60/800 > Math.max(a,b)) {
                assert.throws(() => plan({protein, carbs}), /both targets|same protein/);
            } else {
                const explicit = plan({protein, carbs});
                close(explicit.totals.calories, 800);
                close(explicit.totals.protein, 60);
            }
        }
    }
});

test('every ingredient supports saved portions, nutrition and combined shopping', () => {
    for (const [category, group] of Object.entries(foods)) {
        for (const [key, food] of Object.entries(group)) {
            const options = category === 'proteins' ? {protein:key}
                : category === 'carbs' ? {carbs:key}
                : category === 'fats' ? {fat:key, fatGrams:10}
                : {vegetables:[{key, grams:10}]};
            const p = plan({...options, proteinGoal:null});
            assert.ok(app.validPlan(JSON.parse(JSON.stringify(p))), key);
            const item = p.items.find(row => row.key === key);
            const grams = ['proteins','carbs'].includes(category) ? 40000 / food.calories : 10;
            close(app.aggregate([p,p]).find(row => row.key === key).grams, grams * 10);
            if (food.cookingYield === null) assert.equal(item.cooked, null);
            else close(item.cooked, grams * food.cookingYield);
            for (const field of ['calories','protein','carbs','fat']) {
                close(p.totals[field], p.items.reduce((sum,row) => sum + row.raw * row.food[field]/100, 0));
            }
        }
    }
});

test('indexed search by alias, basis and name', () => {
    app.indexFoods();
    assert.equal(app.searchFoods('chicken tenders')[0].key, 'fdc2660645');
    assert.ok(app.searchFoods('dry basmati').some(entry => entry.key === 'fdc2058567'));
    assert.ok(app.searchFoods('courgette').length);
    const queries = ['a','chi','chicken tenders','ground beef','frozen','sriracha'];
    const times = [];
    for (let i=0; i<3000; i++) {
        const start = performance.now();
        assert.ok(app.searchFoods(queries[i % queries.length]).length);
        times.push(performance.now()-start);
    }
    times.sort((a,b) => a-b);
    console.log('Search p95 (ms)', times[2850].toFixed(3));
});

test('dry and prepared USDA records use distinct weighing instructions and shopping quantities', () => {
    for (const group of Object.values(foods)) {
        for (const food of Object.values(group)) {
            if (food.weightBasis === 'dry') assert.doesNotMatch(food.nutritionSource.description, /\bcooked\b/i);
        }
    }
    const cooked = plan({carbs:'fdc170686', proteinGoal:null, calories:184});
    const dry = plan({carbs:'fdc170685', proteinGoal:null, calories:692});
    close(cooked.items[1].raw, 100);
    close(cooked.items[1].cooked, 100);
    close(dry.items[1].raw, 100);
    close(dry.items[1].cooked, 292);
    const summary = app.shoppingSummary([cooked,dry], {fdc170686:3,fdc170685:5,chickenBreast:0});
    close(summary.cost, 500 * (3 + 5) / 453.59237);
    assert.equal(summary.items.length, 3);
    assert.match(summary.items[1].name, /cooked/);
    assert.match(summary.items[2].name, /dry/);
});

test('built-in portions always have a yield and measured batches override estimates', () => {
    for (const group of Object.values(foods)) {
        for (const food of Object.values(group)) {
            assert.ok(food.cookingYield > 0, food.name);
            const item = {key:'sample', raw:100, cooked:100 * food.cookingYield,
                food:{yieldEvidence:food.yieldEstimate.evidence}};
            const batch = {meals:4, actual:{}};
            assert.match(app.portionText(item, batch),
                item.food.yieldEvidence === 'assumption' ? /as entered/ : /est\./);
            batch.actual.sample = 450;
            assert.equal(app.portionText(item, batch), '112.5 g measured');
        }
    }
    const p = plan({protein:'fdc175179', carbs:'fdc2058567', calories:832, proteinGoal:null});
    close(p.items[0].cooked, p.items[0].raw * 0.72);
    close(p.items[1].cooked, p.items[1].raw * 7.5*158/453.59237);
});

test('cooking method factors use edible input weights and reject unsupported methods', () => {
    const chop = foods.proteins.fdc168302;
    close(app.yieldFor('fdc168302',chop,'Grill'),.85);
    close(app.yieldFor('fdc168302',chop,'Braise'),.76);
    assert.throws(()=>app.yieldFor('whiteRice',foods.carbs.whiteRice,'Grill'));
});

const advanced = (rows, targets={calories:800,protein:60}) =>
    app.advancedPlan({mode:'advanced',rows,targets,meals:4});
test('advanced solver meets exact targets and cooked locks or reports the gap',()=>{
    const chicken={key:'chickenBreast'},rice={key:'whiteRice'};
    const p=advanced([chicken,rice]);
    close(p.totals.calories,800); close(p.totals.protein,60);
    const q=advanced([{...chicken,lock:200,cooked:true},rice,{key:'carrots',min:50}]);
    close(q.items[0].cooked,200);
    assert.ok(q.totals.protein>60);
    assert.match(app.targetReport(q),/Closest alternative/);
    assert.throws(()=>advanced([{...chicken,lock:200,max:100}]));
    assert.throws(()=>advanced([{...rice,min:-1}]));
    assert.throws(()=>advanced([rice,rice]));
});
test('multiple mains, linked ratios, bounds and all four targets',()=>{
    const rows=['chickenBreast','groundBeef','potatoes','whiteRice'].map((key,i)=>({key,ratio:i+1,min:5,max:450}));
    const p=advanced(rows,{calories:800});
    close(p.totals.calories,800);
    p.items.forEach((item,i)=>close(item.raw,p.items[0].raw*(i+1)));
    const q=advanced(rows,p.totals);
    for(const k of Object.keys(p.totals)) close(q.totals[k],p.totals[k]);
});

test('food shortcuts sort and filter without changing search results',()=>{
    const all=app.searchFoods('');
    const prefs={counts:{whiteRice:5,chickenBreast:2},favorites:['whiteRice'],recent:['chickenBreast','whiteRice']};
    assert.equal(app.filterLibrary(all,'frequent','','',prefs)[0].key,'whiteRice');
    assert.equal(app.filterLibrary(all,'recent','','',prefs)[0].key,'chickenBreast');
    assert.equal(app.filterLibrary(all,'favorites','carbs','Rice',prefs).length,1);
    assert.equal(app.searchFoods('prawns')[0].key,'fdc175179');
});

test('batch totals scale all nutrients independently of cooked measurements',()=>{
    const p=plan({});
    p.actual.chickenBreast=456;
    for(const k of Object.keys(p.totals)) close(app.batchTotals(p)[k],5*p.totals[k]);
    assert.match(app.cookText({...p.items[0],method:'Grill'}),/165°F/);
});

test('paused prep validates step, saved quantities and checklist',()=>{
    const state={plan:plan({}),step:2,done:['0-potatoes']};
    assert.ok(app.validPrep(state));
    assert.ok(!app.validPrep({...state,step:5}));
    assert.ok(!app.validPrep({...state,done:null}));
});

test('backups accept snapshots and reject invalid prices, plans and duplicate IDs',()=>{
    const p=plan({});
    const data={app:'MacroPrep',version:1,saved:[p],custom:[],settings:{prices:{},units:'both',theme:'dark'},
        checked:{},library:{favorites:[],counts:{},recent:[]},prep:null,session:{history:[],combinedIds:[],current:p},cart:{}};
    assert.ok(app.validBackup(JSON.parse(JSON.stringify(data))));
    assert.ok(!app.validBackup({...data,saved:[p,p]}));
    assert.ok(!app.validBackup({...data,saved:[{...p,meals:-1}]}));
    data.settings.prices.potatoes=-1;
    assert.ok(!app.validBackup(data));
});

test('pantry is counted once and manual shopping edits affect costs only',()=>{
    const p=advanced([{key:'potatoes',lock:200,stock:500}],{calories:500});
    const both=app.shoppingSummary([p,p],{potatoes:2});
    close(both.items[0].needed,1100);
    const q=app.shoppingSummary([p,p],{potatoes:2},{potatoes:{owned:1000,buy:500}});
    close(q.cost,1000/453.59237);
    close(q.items[0].short,100);
    close(p.items[0].raw,200);
});

test('budget chooses cheapest feasible food and respects stock and missing prices',()=>{
    const input={rows:[{key:'whiteRice'},{key:'potatoes'}],meals:2,targets:{calories:365},budget:true};
    assert.throws(()=>app.advancedPlan(input,{}),/price/);
    const prices={potatoes:10,whiteRice:1};
    close(app.advancedPlan(input,prices).items[0].raw,100);
    input.rows[1].stock=200;
    const p=app.advancedPlan(input,prices);
    close(p.items.find(i=>i.key==='potatoes').raw,100);
    close(p.totals.calories,365);
});
test('local meal suggestions respect plant and exclusion filters',()=>{
    app.indexFoods();
    const options=app.suggestions({rows:[],meals:3,targets:{calories:650}},true,'tofu, pasta',{favorites:['broccoli']},{});
    assert.ok(options.length);
    for(const opt of options) assert.doesNotMatch(opt.label,/chicken|pork|tofu|spaghetti|salmon/i);
});

test('single-serving OCR requires explicit gram amounts and leaves missing fields blank',()=>{
    const fields=app.labelValues('Serving size 2 tbsp (32g)\nCalories 190\nTotal Fat 16g 21%\nTotal Carbohydrate 7g\nProtein 8g');
    assert.deepEqual({...fields},{serving:32,calories:190,protein:8,carbs:7,fat:16});
    assert.deepEqual({...app.labelValues('Serving size 2 oz\nProtein <1g')},{});
    assert.deepEqual({...app.labelValues('Per 100 g\nCalories 101')},{});
});

test('system appearance follows the device while explicit themes override it',()=>{
    assert.equal(app.lightMode('system',true),true);
    assert.equal(app.lightMode('system',false),false);
    assert.equal(app.lightMode('light',false),true);
    assert.equal(app.lightMode('dark',true),false);
});

test('pantry-only caps every ingredient and rejects conflicting locks',()=>{
    const input={meals:4,pantryOnly:true,targets:{calories:800},rows:[{key:'potatoes',stock:400},{key:'whiteRice',stock:100}]};
    const p=app.advancedPlan(input);
    close(p.items[0].raw,100);
    close(p.items[1].raw,25);
    input.rows[1].lock=26;
    assert.throws(()=>app.advancedPlan(input));
});
test('full library: feasible targets reproduce all four totals without breaking limits',()=>{
    const proteins=Object.keys(foods.proteins),carbs=Object.keys(foods.carbs);
    for(let i=0;i<proteins.length;i++) {
        const rows=[{key:proteins[i],min:10,max:300},{key:carbs[i%carbs.length],min:5,max:250},
            {key:'carrots',lock:100},{key:'oliveOil',min:2,max:20}];
        const totals={};
        const records=[foods.proteins[rows[0].key],foods.carbs[rows[1].key],foods.vegetables.carrots,foods.fats.oliveOil];
        for(const k of ['calories','protein','carbs','fat']) totals[k]=records.reduce((s,f,j)=>s+f[k]*[1.2,.7,1,.08][j],0);
        const p=advanced(rows,totals);
        for(const k of Object.keys(totals)) close(p.totals[k],totals[k]);
        close(p.items[2].raw,100);
    }
});

test('backup round trip includes advanced locks and rejects corrupted totals',async()=>{
    const p=advanced([{key:'chickenBreast',lock:120},{key:'potatoes'}]);
    p.inputs.mode='advanced';
    const data={app:'MacroPrep',version:1,saved:[p],custom:[],settings:{prices:{},units:'oz',theme:'system'},
        checked:{},library:{favorites:[],counts:{},recent:[]},prep:{plan:p,step:1,done:[]},
        session:{history:[p],combinedIds:[],current:p},cart:{}};
    const file={text:async()=>JSON.stringify(data),size:1000};
    let asks=0;
    app.confirm=()=>{asks++;return false;};
    await app.importBackup(file);
    assert.equal(asks,1);
    p.totals.calories+=20;
    await assert.rejects(app.importBackup(file));
    assert.equal(asks,1);
});

test('batch-only scaling preserves portions and limits, changes only applicable measurements',()=>{
    const p=advanced([{key:'chickenBreast',method:'Grill',lock:144,cooked:true},{key:'whiteRice',min:10,max:120}],{calories:605});
    p.actual.chickenBreast=587;
    const q=app.adjustPlan(p,7,{calories:605},{});
    close(q.items[0].raw,200);close(q.items[1].raw,100);
    close(app.batchTotals(q).calories,4235);
    assert.equal(q.actual.chickenBreast,undefined);
    assert.equal(p.actual.chickenBreast,587);
    const edited=app.adjustPlan(p,4,{calories:641.5},{});
    close(edited.items[1].raw,110);close(edited.items[0].cooked,144);
    assert.equal(edited.actual.chickenBreast,587);
    assert.throws(()=>app.adjustPlan(p,101,p.inputs.targets,{}));
});
test('simple quick changes retain methods and honor owned protein',()=>{
    const p=plan({mode:'owned',owned:600,carbs:'whiteRice',calories:605,proteinGoal:52.13});
    p.items[0].method='Bake';
    const q=app.adjustPlan(p,2,{calories:970,protein:59.26},{});
    close(q.items[0].cooked,144);close(q.leftover,200);
    assert.throws(()=>app.adjustPlan(p,4,app.planGoals(p),{}),/owned/);
});

test('label scanner distinguishes decimals, fractions, missing and ambiguous columns',()=>{
    assert.equal(app.labelValues('Serving size 1/2 cup (12,5g)\nProtein 2,5g').serving,12.5);
    assert.equal(app.labelValues('Protein 2,5g').protein,2.5);
    for(const text of ['Serving size 1/2 g','Serving size -12 g','Serving size 2 mg','Calories 2,000','Protein 2g 4g','Calories 30\nCalories 60'])
        assert.deepEqual({...app.labelValues(text)},{});
});

test('independent chicken and rice equations recover the plate and edible batch',()=>{
    for (const x of [50,125,200,325]) for(const y of [10,40,100,170]) {
        const calories=1.2*x+3.65*y, protein=.225*x+.0713*y;
        const p=advanced([{key:'chickenBreast'},{key:'whiteRice'}],{calories,protein});
        close(p.items[0].raw,x); close(p.items[1].raw,y);
        close(p.totals.carbs,.7995*y); close(p.totals.fat,.0262*x+.0066*y);
        close(p.items[0].cooked,.72*x);
        close(app.shoppingSummary([p],{chickenBreast:4,whiteRice:1}).cost,4*(4*x+y)/453.59237);
    }
});

test('quantity-specific shopping override expires when required batch changes',()=>{
    const p=advanced([{key:'potatoes',lock:200}],{calories:500});
    const edits={potatoes:{base:800,buy:100,owned:50}};
    assert.equal(app.shoppingSummary([p],{},edits).items[0].needed,100);
    assert.equal(app.shoppingSummary([{...p,meals:5}],{},edits).items[0].needed,950);
    assert.throws(()=>app.advancedPlan({meals:1,pantryOnly:true,targets:{calories:300},rows:[{key:'potatoes',stock:120,max:Infinity}]}));
    assert.deepEqual({...app.methods('egg',{name:'Whole chicken eggs',weightBasis:'raw'})},{});
});

test('backup rejects conflicting locks and rolls back a partial import byte for byte',async()=>{
    const p=advanced([{key:'chickenBreast',lock:125}]);
    p.inputs.mode='advanced';
    const data={app:'MacroPrep',version:1,saved:[p],custom:[],settings:{prices:{},units:'g',theme:'system'},
        checked:{},library:{favorites:[],counts:{},recent:[]},prep:null,session:{history:[],combinedIds:[]},cart:{}};
    assert.ok(app.validBackup(data));
    p.inputs.rows[0].lock=130;
    assert.ok(!app.validBackup(data));
    p.inputs.rows[0].lock=125;
    const disk=new Map([['macroprep.saved','[  ]']]);
    const old=app.confirm;
    app.confirm=()=>true;
    app.macroStorage={getItem:k=>disk.get(k),removeItem:k=>disk.delete(k),
        setItem(k,v){if(k==='macroprep.settings')throw Error('full'); disk.set(k,v);},async flush(){}};
    try {
        await assert.rejects(app.importBackup({text:async()=>JSON.stringify(data),size:100}),/Restore failed/);
        assert.deepEqual([...disk],[['macroprep.saved','[  ]']]);
    } finally {delete app.macroStorage;app.confirm=old;}
});

// Independent edible-weight reference fixtures. No factor read from the catalog.
test('raw and finished locks agree across cuts, dry grains, vegetables and served foods',()=>{
    const fixtures=[
        ['chickenBreast',.72,'Bake'],['fdc173627',.69,'Bake'],['fdc172385',.69,'Roast'],
        ['fdc173614',.76,'Bake'],['fdc172390',.74,'Bake'],['fdc168652',.62],
        ['fdc174036',.67],['groundBeef',.69],['turkey',.70],['fdc174776',.81,'Grill'],
        ['fdc174055',.80,'Grill'],['fdc171767',.80,'Grill'],['fdc170839',.84,'Grill'],
        ['fdc174002',.82,'Grill'],['fdc170205',.69,'Grill'],['fdc171757',.72,'Grill'],
        ['fdc173374',.73,'Grill'],['fdc173376',.68,'Grill'],['fdc169477',.73,'Grill'],
        ['pork',.80,'Roast'],['fdc168302',.85,'Grill'],['fdc168302',.76,'Braise'],
        ['fdc168302',.77,'Pan fry'],['salmon',.70],['potatoes',.82,'Bake'],
        ['sweetPotato',61/80,'Bake'],['whiteRice',1185/453.59237],
        ['brownRice',1313/453.59237],['pasta',2.37],['fdc168389',50/53],
        ['fdc168421',1.15],['fdc170383',1],['fdc168448',.28],['fdc170093',1],
        ['fdc173709',1],['fdc174214',.50],['fdc174216',.50],['fdc174219',.50]
    ];
    for(const [key,ratio,method] of fixtures) {
        const grams=137.25;
        for(const cooked of [false,true]){
            const p=advanced([{key,method,cooked,lock:cooked?grams*ratio:grams}],{calories:550});
            const item=p.items[0];
            close(item.raw,grams);
            close(item.cooked,grams*ratio);
            close(app.aggregate(p)[0].grams,549);
            const before=JSON.stringify(p.totals);
            p.actual[key]=655;
            assert.equal(app.portionText(item,p),'163.8 g measured');
            assert.equal(JSON.stringify(p.totals),before);
            close(app.batchTotals(p).calories,p.totals.calories*4);
        }
    }
});

test('trimmed vegetable factors use raw edible denominators and cooked cup weights',()=>{
    const veg=Object.values(foods.vegetables);
    for(const [name,num,den] of [['Beets',73,77],['Green cabbage',82,87],['Turnips',78,79],
        ['Tomatillos',82,98],['Green bell pepper',73,80],['Yellow bell pepper',73,80],
        ['Yellow wax beans',89,100]]) close(veg.find(i=>i.name===name).cookingYield,num/den);
    for(const [name,cups,g,edible] of [['Kohlrabi',1.275,165,.45],['Rutabaga',2.075,170,.85],
        ['Eggplant',1.675,99,.81],['Okra',2.25,160,.87],['Green peas',2.65,160,1],
        ['Cauliflower',3.525,124,1],['Parsnips',2.025,156,.83],['Mustard greens',3.3,140,.93],
        ['Turnip greens',1.625,144,.70],['Swiss chard',1.575,175,.92],
        ['Collard greens',1.55,190,.57],['Yellow summer squash',1.825,180,.95]])
        close(veg.find(i=>i.name===name).cookingYield*edible*453.59237,cups*g);
});

test('cooked rice and chicken locks use input nutrition, stock and cost across modes',()=>{
    const rows=[{key:'chickenBreast',lock:144,cooked:true,method:'Bake',stock:800},
        {key:'whiteRice',lock:118500/453.59237,cooked:true,stock:400}];
    const prices={chickenBreast:4,whiteRice:1};
    for(const budget of [false,true]) for(const pantryOnly of [false,true]) {
        const p=app.advancedPlan({mode:'advanced',rows,targets:{calories:605},meals:4,budget,pantryOnly},prices);
        close(p.totals.calories,605);close(p.totals.protein,52.13);
        close(app.shoppingSummary([p],prices).cost,0);
        close(app.batchTotals(p).calories,2420);
        assert.throws(()=>app.adjustPlan({...p,inputs:{...p.inputs,pantryOnly:true}},5,p.inputs.targets,prices));
    }
    const p=app.advancedPlan({rows:rows.map(r=>({...r,stock:0})),targets:{calories:605},meals:4,budget:true},prices);
    close(app.shoppingSummary([p],prices).cost,3600/453.59237);
});

test('raw-only food cannot silently convert a cooked lock and measured weight takes precedence',()=>{
    const row={key:'fdc168472',lock:100};
    assert.throws(()=>advanced([{...row,cooked:true}]),/no cooked conversion/);
    const p=advanced([row]);
    assert.equal(app.portionText(p.items[0],p),'Weigh batch');
    p.actual[row.key]=300;
    assert.equal(app.portionText(p.items[0],p),'75.0 g measured');
    const t=advanced([{key:'tofu',lock:100}]);
    assert.match(app.portionText(t.items[0],t),/unverified/);
});

test('older measured snapshots retain original ratios on count-only scaling',()=>{
    const p=advanced([{key:'whiteRice',lock:100}],{calories:365});
    p.items[0].food.cookingYield=2.61;
    p.items[0].cooked=261;
    p.actual.whiteRice=1030;
    const next=app.adjustPlan(p,6,{calories:365},{});
    close(next.items[0].cooked,261);
    close(p.actual.whiteRice,1030);
    assert.deepEqual(Object.keys(next.actual),[]);
});

test('QA: invalid repeated recipe data cannot replace working backups',()=>{
    const p=advanced([{key:'chickenBreast',ratio:2},{key:'whiteRice',ratio:1}],{calories:605});
    const data={app:'MacroPrep',version:1,saved:[p],custom:[],settings:{prices:{},units:'g',theme:'dark'},
        checked:{},library:{favorites:[],counts:{},recent:[]},prep:null,session:{history:[],combinedIds:[]},cart:{}};
    const valid=()=>app.validBackup(JSON.parse(JSON.stringify(data)));
    assert.ok(valid());
    p.inputs.rows[0].ratio=3;
    assert.equal(valid(),false);
    p.inputs.rows[0].ratio=2;
    data.settings.haptics='on';
    assert.equal(valid(),false);
    data.settings.haptics=true;
    data.saved=[plan({})];
    data.saved[0].items[0].cooked+=100;
    assert.equal(valid(),false);
    data.saved=[p]; data.settings.prices.potatoes=1e308;
    assert.equal(valid(),false);
});

test('QA: unusable price, tiny food energy and extreme values fail safely',()=>{
    const p=plan({});
    assert.ok(Number.isFinite(app.shoppingSummary(Array(12).fill(p),{potatoes:1e308}).cost));
    assert.throws(()=>app.advancedPlan({mode:'advanced',rows:[{key:'potatoes'}],meals:1,budget:true,
        targets:{calories:500}},{potatoes:1e308}),/price/i);
    const bad={...foods.proteins.chickenBreast,calories:1e-299};
    foods.proteins.qaTiny=bad;
    try { assert.throws(()=>plan({protein:'qaTiny',proteinGoal:null})); }
    finally {delete foods.proteins.qaTiny;}
});

test('QA: malformed advanced inputs and reserved IDs are not restorable',()=>{
    const p=plan({});
    assert.equal(app.validPlan({...p,id:'constructor'}),false);
    assert.equal(app.validPlan({...p,inputs:{mode:'advanced',rows:[null]}}),false);
    assert.equal(app.validPlan({...p,items:[{...p.items[0],food:{...p.items[0].food,weightBasis:5}}]}),false);
});

test('QA: independent constrained optima across 120 pantry and budget cases',()=>{
    // Rice always costs less per kcal at these prices. Consume free stock first,
    // then buy rice up to its bound, and finally buy chicken.
    for(let n=1;n<=120;n++){
        const meals=1+n%12, chicken=20+n%40, rice=5+n%9;
        const cap=rice+20+n%21, calories=300+n;
        const rows=[{key:'chickenBreast',stock:chicken*meals,max:400},
            {key:'whiteRice',stock:rice*meals,max:cap}];
        const prices={chickenBreast:4,whiteRice:2};
        const input={mode:'advanced',rows,meals,budget:true,targets:{calories}};
        const p=app.advancedPlan(input,prices);
        const x=(calories-3.65*cap)/1.2;
        close(p.totals.calories,calories);
        close(p.items[0].raw,x);
        close(p.items[1].raw,cap);
        close(app.shoppingSummary([p],prices).cost,((x-chicken)*4+(cap-rice)*2)*meals/453.59237);
        const limited=app.advancedPlan({...input,pantryOnly:true},prices);
        close(limited.totals.calories,1.2*chicken+3.65*rice);
        assert.match(app.targetReport(limited),/Closest alternative/);
    }
});

test('QA: backup succeeds, rejects malformed files before writes and retains legacy data',async()=>{
    const legacy=plan({});
    delete legacy.inputs;
    const data={app:'MacroPrep',version:1,saved:[legacy],custom:[],settings:{prices:{whiteRice:2},units:'both',theme:'light'},
        checked:{},library:{favorites:['whiteRice'],counts:{whiteRice:1},recent:['whiteRice']},
        prep:null,session:{history:[legacy],combinedIds:[]},cart:{}};
    const disk=new Map(),prior=app.confirm;
    let reloads=0;
    app.macroStorage={getItem:k=>disk.get(k),setItem:(k,v)=>disk.set(k,v),async flush(){}};
    app.location={reload(){reloads++;}};
    app.confirm=()=>true;
    const file=text=>({size:text.length,text:async()=>text});
    try {
        for (const text of ['{','null','{"constructor":{}}','{"__proto__":{}}'])
            await assert.rejects(app.importBackup(file(text)));
        assert.equal(disk.size,0);
        await app.importBackup(file(JSON.stringify(data)));
        assert.equal(reloads,1);
        assert.equal(disk.size,8);
        assert.equal(JSON.parse(disk.get('macroprep.saved'))[0].id,legacy.id);
    } finally {delete app.location;delete app.macroStorage;app.confirm=prior;}
});
