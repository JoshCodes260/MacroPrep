"use strict";

let recentPlans=[], editing=null, removed=null, advancedDraft=null;
function saveAdvancedDraft() {
    advancedDraft=advancedInput();
    rememberPlan();
}
function plannerDraft() {
    const fields=["protein","carbs","fats","fatGrams","ownedUnit","owned","meals","calories","proteinGoal"];
    return {values:Object.fromEntries(fields.map(k=>[k,$(k).value])),owned:$("mode").checked,
        vegetables:selectedVegetables()};
}
function rememberPlan(generated=false) {
    if (generated && current.inputs.mode==="advanced") advancedDraft=current.inputs;
    if (generated && editing) {
        current.id=editing.id;
        current.name=current.inputs.name?.trim() || editing.name;
        current.favorite=!!editing.favorite;
        editing=null;
        $("cancelEdit").hidden=true;
    }
    if (generated) {
        recentPlans=[structuredClone(current),...recentPlans.filter(p=>p.id!==current.id)].slice(0,8);
    }
    write("session",{current,history:recentPlans,combinedIds,advancedDraft,draft:plannerDraft()});
}

function showPlan(plan) {
    current=structuredClone(plan);
    combinedIds=[];
    editing=null;
    $("cancelEdit").hidden=true;
    $("message").textContent="";
    restoreForm(current);
    renderPlan();
    navigate("planner");
    showResults();
}

function savedTools() {
    const history=$("history");
    history.hidden=!recentPlans.length;
    history.innerHTML='<summary>Recently generated</summary>'+recentPlans.map((p,i)=>
        `<button class="secondary" data-recent="${i}">${esc(p.name)} · ${fmt(p.totals.calories,0)} kcal</button>`).join("");
    history.onclick=e=>{
        const p=recentPlans[e.target.dataset.recent];
        if(p) showPlan({...p,id:id()});
    };
    $("undo").hidden=!removed;
    $("undo").onclick=()=>{
        if (removed && !saved.some(p=>p.id===removed.id) && write("saved",[removed,...saved])) {
            saved.unshift(removed); removed=null; renderSaved();
        }
    };
}

function visiblePlans(query="",sort) {
    const plans=saved.filter(p=>normalizeSearch([p.name,...p.items.map(i=>i.food.name)].join(" ")).includes(normalizeSearch(query)));
    if(sort==="name") plans.sort((a,b)=>a.name.localeCompare(b.name));
    if(sort==="favorite") plans.sort((a,b)=>Number(!!b.favorite)-Number(!!a.favorite));
    if(sort==="calories") plans.sort((a,b)=>a.totals.calories-b.totals.calories);
    return plans;
}

function managePlan(action,key) {
    const plan=saved.find(p=>p.id===key);
    if(!plan) return;
    if(action==="edit") {
        showPlan(plan);
        editing=plan;
        $("cancelEdit").hidden=false;
        $("pageScroll").scrollTop=0;
        if(plan.inputs?.mode==="advanced") $("advanced").scrollIntoView();
        return;
    }
    const next=action==="copy" ? [{...structuredClone(plan),id:id(),name:("Copy of "+plan.name).slice(0,100)},...saved] :
        saved.map(p=>p.id===key?{...p,favorite:!p.favorite}:p);
    if(write("saved",next)) {
        saved=next;
        if(current?.id===key) current.favorite=saved.find(p=>p.id===key).favorite;
        rememberPlan();
        renderSaved();
    }
}

function safeInputs(input) {
    return isRecord(input) && input.mode==="advanced" && Array.isArray(input.rows) &&
        (input.meals==null || (Number.isInteger(input.meals) && input.meals>=0 && input.meals<=100)) &&
        (input.name==null || typeof input.name==="string") &&
        ["budget","pantryOnly"].every(k=>input[k]==null || typeof input[k]==="boolean") &&
        input.rows.length<=24 && new Set(input.rows.map(r=>r?.key)).size===input.rows.length &&
        input.rows.every(r=>isRecord(r) && isKey(r.key) && !Object.hasOwn(Object.prototype,r.key) &&
            (r.cooked==null || typeof r.cooked==="boolean") && (r.method==null || typeof r.method==="string") &&
            ["lock","min","max","stock","ratio"].every(k=>r[k]==null ||
                (Number.isFinite(r[k]) && r[k]>=0 && r[k]<=200000))) &&
        isRecord(input.targets) && nutrients.every(k=>input.targets[k]==null ||
            (Number.isFinite(input.targets[k]) && input.targets[k]>=0 && input.targets[k]<=5000));
}

function safeSnapshot(p) {
    if (!validPlan(p) || p.items.length>600 || new Set(p.items.map(i=>i.key)).size!==p.items.length ||
        Object.hasOwn(Object.prototype,p.id) || !p.items.every(i=>
        !Object.hasOwn(Object.prototype,i.key) &&
        (i.food.weightBasis==null || typeof i.food.weightBasis==="string") &&
        (i.food.cookingYield===null || positive(i.food.cookingYield)) &&
        nutrients.every(k=>Number.isFinite(i.food[k]) && i.food[k]>=0) &&
        (i.method==null || typeof i.method==="string"))) return false;
    for(const k of nutrients) {
        const sum=p.items.reduce((n,item)=>n+item.raw*item.food[k]/100,0);
        if(!Number.isFinite(sum) || Math.abs(sum-p.totals[k])>0.0001) return false;
    }
    for (const item of p.items) {
        if (item.cooked==null) continue;
        if (item.food.cookingYield==null) return false;
        // Simple plans keep the default yield when a method overrides it.
        if (!item.method && Math.abs(item.raw*item.food.cookingYield-item.cooked)>1e-6) return false;
    }
    const input=p.inputs;
    if(input==null) return true;
    if(!isRecord(input)) return false;
    if(input.mode==="advanced") {
        if (!safeInputs(input) || !input.rows.length || !positive(input.targets.calories) ||
            input.meals!==p.meals || p.items.some(i=>!input.rows.some(r=>r.key===i.key))) return false;
        let ratioScale;
        return input.rows.every(r=>{
            const item=p.items.find(i=>i.key===r.key);
            const grams=item?.raw??0;
            if (r.ratio!=null) {
                if (r.lock!=null || r.ratio<.01 || r.ratio>100) return false;
                ratioScale ??= grams/r.ratio;
                if (Math.abs(grams-ratioScale*r.ratio)>1e-6) return false;
            }
            if (r.min>5000 || r.max>5000 || (r.lock!=null && r.lock<.01) ||
                (item && (r.method||"")!==(item.method||""))) return false;
            return grams+1e-6>=(r.min??0) && grams<=(r.max??2000)+1e-6 &&
                (!input.pantryOnly || grams*p.meals<=(r.stock??0)+1e-6) &&
                (r.lock==null || (item && Math.abs((r.cooked?item.cooked:grams)-r.lock)<1e-6)) &&
                (!item || Math.abs(item.cooked-grams*item.food.cookingYield)<1e-6);
        });
    }
    return (input.mode==null || ["goals","owned"].includes(input.mode)) &&
        ["protein","carbs","fat","vegetable"].every(k=>input[k]==null || isKey(input[k])) &&
        ["calories","proteinGoal","fatGrams","owned","vegGrams"].every(k=>input[k]==null ||
            (Number.isFinite(input[k]) && input[k]>=0)) &&
        !input.targets && (input.vegetables==null || (Array.isArray(input.vegetables) &&
        input.vegetables.every(v=>isRecord(v)&&isKey(v.key)&&positive(v.grams))));
}

function validBackup(data) {
    const map=(v,check)=>isRecord(v)&&Object.values(v).every(check);
    const keys=v=>Array.isArray(v)&&v.every(isKey);
    const unique=(list,k)=>new Set(list.map(v=>v[k])).size===list.length;
    if(!isRecord(data) || data.version!==1 || data.app!=="MacroPrep") return false;
    const {saved,custom,settings,session,prep,checked,library,cart}=data;
    return Array.isArray(saved)&&saved.every(safeSnapshot)&&unique(saved,"id") &&
        Array.isArray(custom)&&custom.every(validLabel)&&unique(custom,"key") &&
        isRecord(settings)&&["g","lb","oz","both"].includes(settings.units)&&
        ["dark","light","system"].includes(settings.theme)&&map(settings.prices,validPrice) &&
        (settings.haptics==null || typeof settings.haptics==="boolean") &&
        map(checked,v=>map(v,b=>typeof b==="boolean")) &&
        isRecord(library)&&keys(library.favorites)&&keys(library.recent)&&map(library.counts,v=>Number.isSafeInteger(v)&&v>=0) &&
        isRecord(session)&&(session.current==null||safeSnapshot(session.current))&&keys(session.combinedIds)&&
        (session.advancedDraft==null || safeInputs(session.advancedDraft)) &&
        (session.draft==null || (map(session.draft.values,v=>typeof v==="string") && Array.isArray(session.draft.vegetables) &&
            session.draft.vegetables.every(v=>isRecord(v)&&isKey(v.key)&&Number.isFinite(v.grams)))) &&
        Array.isArray(session.history)&&session.history.every(safeSnapshot) &&
        (prep===null || (validPrep(prep)&&safeSnapshot(prep.plan))) &&
        map(cart,scope=>map(scope,validEdit));
}

function backupData() {
    return {version:1,app:"MacroPrep",saved,custom,settings,checked,library,prep,
        session:{current,history:recentPlans,combinedIds,advancedDraft,draft:plannerDraft()},cart:readCart()};
}

async function exportBackup() {
    const data=backupData();
    if(!validBackup(data)) throw Error("Invalid snapshot");
    const json=JSON.stringify(data);
    if(new Blob([json]).size>10000000) throw Error("Backup exceeds the 10 MB restore limit.");
    const name="MacroPrep-"+new Date().toISOString().slice(0,10)+".json";
    const native=globalThis.Capacitor?.Plugins?.PrepDevice;
    if(native) return native.backup({json,name});
    const file=new File([json],name,{type:"application/json"});
    const link=document.createElement("a");
    link.href=URL.createObjectURL(file);
    link.download=name;
    link.click();
    setTimeout(()=>URL.revokeObjectURL(link.href),30000);
}

async function importBackup(file) {
    if(!file || file.size>10000000) throw Error("Choose a MacroPrep JSON backup under 10 MB.");
    const data=JSON.parse(await file.text(),(key,v)=>{
        if(["__proto__","constructor","prototype"].includes(key)) throw Error("Unsupported field.");
        return v;
    });
    if(!validBackup(data)) throw Error("Invalid or incompatible MacroPrep file.");
    if(!confirm("Replace this device’s plans, ingredients, prices, prep and settings with this backup?")) return;
    const storage=globalThis.macroStorage ?? localStorage;
    const before=new Map();
    const keys=["custom","saved","settings","library","checked","session","prep","cart"];
    if (storage.restore) {
        await storage.restore(data,keys);
        location.reload();
        return;
    }
    try {
        for(const key of keys) {
            const name="macroprep."+key;
            const previous=storage.getItem(name);
            storage.setItem(name,JSON.stringify(data[key]));
            before.set(name,previous);
        }
        await globalThis.macroStorage?.flush();
    } catch(error) {
        for(const [name,previous] of [...before].reverse()) {
            if(previous==null) storage.removeItem(name);
            else storage.setItem(name,previous);
        }
        await globalThis.macroStorage?.flush();
        throw Error("Restore failed. Check storage before retrying.");
    }
    location.reload();
}

let restoringSession=false;
function setupPersistence() {
    restoringSession=true;
    const session=read("session",{});
    recentPlans=Array.isArray(session?.history)?session.history.filter(validPlan):[];
    $("mealForm").addEventListener("change",()=>rememberPlan());
    if(validPlan(session?.current)) {
        current=session.current;
        restoreForm(current);
        renderPlan();
    }
    advancedDraft=safeInputs(session?.advancedDraft) ? session.advancedDraft : null;
    if(advancedDraft?.mode==="advanced" && Array.isArray(advancedDraft.rows)) fillAdvanced(advancedDraft);
    const draft=session?.draft;
    if(isRecord(draft?.values) && Array.isArray(draft.vegetables)) {
        for(const k of Object.keys(plannerDraft().values)) {
            const value=draft.values[k];
            if(typeof value==="string" && (!$(k).options || [...$(k).options].some(opt=>opt.value===value))) $(k).value=value;
        }
        $("mode").checked=!!draft.owned;
        $("goalsMode").checked=!draft.owned;
        $("vegRows").replaceChildren();
        for(const row of draft.vegetables) if(row && isKey(row.key)) addVegetable(row.key,row.grams,false);
        updateFields();
    }
    if(Array.isArray(session?.combinedIds)) combinedIds=session.combinedIds.filter(k=>saved.some(p=>p.id===k));
    restoringSession=false;
    $("savedQuery").oninput=renderSaved;
    $("savedSort").onchange=renderSaved;
    $("cancelEdit").onclick=()=>{editing=null;$("cancelEdit").hidden=true;};
    $("savedList").addEventListener("click",e=>{
        const {manage,plan}=e.target.dataset;
        if(manage) managePlan(manage,plan);
    });
    $("backup").onclick=()=>exportBackup().catch(()=>alert("Could not export backup."));
    $("restore").onchange=async e=>{
        try { await importBackup(e.target.files[0]); }
        catch(error) { alert(error.message); }
        e.target.value="";
    };
}
