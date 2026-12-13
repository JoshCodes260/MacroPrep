"use strict";

// Multipliers apply to edible input grams. Separate from all USDA nutrients.
// Pork rib chop proxies: USDA Cooking Yields for Meat and Poultry,
// NDB 10050, 10049 and 10177. Prefer the cut-specific references in foods.json.
// Remaining fallback values are planning estimates, including air frying.
function methods(key, food) {
    if (food.custom || !food.weightBasis?.startsWith("raw")) return {};
    if (key === "fdc168302") return {Grill:.85, Braise:.76, "Pan fry":.77};
    if (/ground|\beggs?\b/i.test(food.name)) return {};
    const reference = foodFor(key) ?? food;
    const ratio = reference.cookingYield;
    const method = reference.yieldEstimate?.method;
    if (/chicken|turkey/i.test(food.name)) {
        return {Roast:ratio, Grill:.72, Bake:method==="Bake" ? ratio : .75, "Air fry":.70, "Pan fry":.73};
    }
    if (/steak|tenderloin/i.test(food.name)) {
        return {Grill:method==="Grill" ? ratio : .75, Roast:method==="Roast" ? ratio : .78, "Pan fry":.76};
    }
    if (/potato|yam/i.test(food.name)) return {Bake:ratio, Boil:1, "Air fry":.75};
    return {};
}

function yieldFor(key, food, method) {
    if (!method) return food.cookingYield;
    const ratio = methods(key, food)[method];
    if (!positive(ratio)) throw Error("Choose an available cooking method.");
    return ratio;
}

function methodPicker(key, food, selected = "") {
    const choices = Object.entries(methods(key, food));
    if (!choices.length) return "";
    return '<label>Cooking method · estimated yield<select data-method="' + esc(key) +
        '"><option value="">Default</option>' + choices.map(([name, ratio]) =>
        '<option value="' + name + '"' + (selected === name ? ' selected' : '') +
        '>' + name + ' · ' + Math.round(ratio*100) + '%</option>').join("") + '</select></label>';
}

function cookText(item) {
    if (!item.method || !Object.hasOwn(methods(item.key,item.food),item.method)) return item.food.instructions;
    const name=item.food.name;
    if (/potato|yam/i.test(name)) return item.method+" until tender.";
    const finish=/chicken|turkey/i.test(name) ? "to 165°F (74°C)" :
        "to 145°F (63°C) and rest for 3 minutes";
    return item.method+" "+finish+". Check meat with a food thermometer.";
}

// Primal simplex for A*x <= b, b >= 0. Slack variables give a feasible start.
// Objectives are ordered: improve cost only when nutrition cannot get worse.
function maximize(rows, objectives) {
    const n = objectives[0].length, m = rows.length;
    const basis = rows.map((_,i) => n+i);
    const table = rows.map(([a,b],i) => [...a, ...rows.map((_,j)=>+(i===j)), b]);
    for (const c of objectives) table.push([...c.map(v=>-v), ...Array(m+1).fill(0)]);
    const eps = 1e-10;
    for (let iteration=0; iteration<2000; iteration++) {
        let col = -1;
        for (let j=0; j<n+m; j++) {
            for (let level=m; level<table.length; level++) {
                const value=table[level][j];
                if (Math.abs(value)<=eps) continue;
                if (value<0) col=j;
                break;
            }
            if (col>=0) break;
        }
        if (col<0) {
            const x = Array(n).fill(0);
            basis.forEach((v,i)=>{ if(v<n) x[v]=Math.max(0,table[i][n+m]); });
            return x;
        }
        let pivot=-1, best=Infinity;
        for (let i=0; i<m; i++) {
            if (table[i][col]<=eps) continue;
            const ratio=table[i][n+m]/table[i][col];
            if (ratio<best-eps || (Math.abs(ratio-best)<=eps && basis[i]<basis[pivot])) {
                pivot=i; best=ratio;
            }
        }
        if (pivot<0) break;
        basis[pivot]=col;
        const divisor=table[pivot][col];
        const normalized=table[pivot].map(v=>v/divisor);
        table[pivot]=normalized;
        table.forEach((row,i)=>{
            if (i===pivot) return;
            const factor=row[col];
            if (factor===0) return;
            for (let j=0;j<row.length;j++) row[j]-=factor*normalized[j];
        });
    }
    throw Error("Could not resolve those limits. Simplify the ratios or quantities.");
}

// refreshCatalog replaces foods whenever a custom label changes.
let indexedFoods, byKey;
function foodFor(key) {
    if (indexedFoods !== foods) {
        byKey = new Map(Object.values(foods).flatMap(group => Object.entries(group)));
        indexedFoods = foods;
    }
    return byKey.get(key);
}

function advancedPlan(input, prices={}) {
    const {rows, meals, targets, budget}=input;
    if (!Number.isInteger(meals) || meals<1 || meals>100 || !positive(targets.calories) ||
        !rows.length || rows.length>24 || new Set(rows.map(r=>r.key)).size!==rows.length)
        throw Error("Choose 1–24 different ingredients, calories and 1–100 meals.");
    const goals=nutrients.filter(k=>targets[k]!=null);
    for (const k of goals) {
        const v=targets[k];
        if (!Number.isFinite(v) || v<0 || v>(k==="calories"?5000:1000)) throw Error("Check your "+k+" goal.");
    }
    const groupsByKey=new Map();
    const parts=rows.map(r=>{
        const food=foodFor(r.key);
        if (!food) throw Error("An ingredient was deleted. Remove it or choose another.");
        const y=yieldFor(r.key,food,r.method);
        const locked=r.lock!=null;
        if (locked && r.cooked && food.yieldEstimate?.evidence==="assumption" && food.weightBasis==="raw")
            throw Error(food.name+" has no cooked conversion. Lock the listed raw weight and measure the finished batch.");
        const low=r.min??0;
        const high=input.pantryOnly ? Math.min(r.max??2000,(r.stock??0)/meals) : r.max??2000;
        if (![low,high,r.max??2000,r.lock??0,r.stock??0].every(v=>Number.isFinite(v)&&v>=0&&v<=200000) ||
            low>high || r.max>5000 || (locked && r.lock<.01) ||
            (r.ratio!=null && (locked || !positive(r.ratio) || r.ratio<.01 || r.ratio>100)))
            throw Error("Check locks, limits and ratios for "+food.name+". Ratios are for unlocked foods.");
        const fixed=locked ? r.lock/(r.cooked?y:1) : null;
        if (locked && (fixed<low-1e-8 || fixed>high+1e-8)) throw Error(food.name+" lock conflicts with input limits.");
        const price=prices[r.key];
        if (budget && !validPrice(price)) throw Error("Add a price per pound for "+food.name+" in Settings.");
        const group=r.ratio ? "ratio" : "key:"+r.key;
        if (!groupsByKey.has(group)) groupsByKey.set(group,{min:0,max:Infinity,index:groupsByKey.size});
        const g=groupsByKey.get(group), factor=r.ratio??1;
        g.min=Math.max(g.min,(fixed??low)/factor);
        g.max=Math.min(g.max,(fixed??high)/factor);
        if (g.min>g.max) throw Error("The linked ratios conflict with the quantity limits.");
        return {r,food,y,g,factor,price};
    });
    const vars=[...groupsByKey.values()];
    const n=vars.length+goals.length+parts.length+1;
    const zero=()=>Array(n).fill(0);
    const bounds=[], accuracy=zero(), cost=zero(), balance=zero();
    for (const g of vars) {
        const a=zero(); a[g.index]=1; bounds.push([a,g.max-g.min]);
    }
    // |amount-goal| = amount + goal - 2*min(amount,goal).
    goals.forEach((k,i)=>{
        const t=vars.length+i, scale=Math.max(targets[k],1);
        const a=zero(), cap=zero();
        let base=0;
        for (const {g,food,factor} of parts) {
            const per=food[k]*factor/100;
            base+=per*g.min;
            a[g.index]-=per;
            accuracy[g.index]-=per/scale;
        }
        accuracy[t]=2/scale;
        a[t]=cap[t]=1;
        bounds.push([a,base],[cap,targets[k]]);
    });
    // Reward use of stock at most once. Break ties by balancing supplied energy.
    parts.forEach(({g,r,food,price,factor},i)=>{
        const t=vars.length+goals.length+i;
        const a=zero(),cap=zero(),share=zero();
        a[t]=cap[t]=1; a[g.index]=-factor;
        bounds.push([a,g.min*factor],[cap,(r.stock||0)/meals]);
        const rate=budget?price/LB:0;
        cost[t]=budget?rate:1;
        cost[g.index]-=rate*factor;
        if (g.max>g.min && food.calories>0) {
            share[n-1]=1; share[g.index]=-factor*food.calories/100;
            bounds.push([share,g.min*factor*food.calories/100]);
            balance[n-1]=1;
        }
    });
    const x=maximize(bounds,[accuracy,cost,balance]);
    const items=parts.map(({r,food,y,g,factor})=>{
        const raw=r.lock!=null ? r.lock/(r.cooked?y:1) : (g.min+x[g.index])*factor;
        if (!Number.isFinite(raw) || raw>g.max*factor+1e-6) throw Error("Could not satisfy limits.");
        const {name,calories,protein,carbs,fat,weightBasis,instructions}=food;
        return {key:r.key,raw,cooked:raw*y,method:r.method||"",food:{name,calories,protein,carbs,fat,
            weightBasis,instructions,cookingYield:y,custom:!!food.custom,fdcId:food.nutritionSource?.fdcId,
            measureAfterCooking:food.yieldEstimate?.measureAfterCooking,
            yieldEvidence:r.method?"estimated":food.yieldEstimate?.evidence}};
    }).filter(i=>i.raw>0);
    if (!items.length) throw Error(input.pantryOnly?"Enter pantry stock in grams or allow purchases.":"No positive portions fit. Raise a maximum or relax your targets.");
    const totals={};
    for (const k of nutrients) totals[k]=items.reduce((s,i)=>s+i.raw*i.food[k]/100,0);
    return {id:id(),name:input.name?.trim()||items.slice(0,2).map(i=>i.food.name).join(" + "),
        meals,items,totals,inputs:input,actual:{},leftover:null,ownedKey:null};
}

function addRow(r) {
    if ($("advancedRows").children.length>=24) {
        $("advancedError").textContent="Use up to 24 foods per meal.";
        return;
    }
    if (Array.from($("advancedRows").children).some(el=>el.dataset.food===r.key)) return;
    const food=foodFor(r.key);
    const row=document.createElement("details");
    row.dataset.food=r.key;
    row.open=true;
    function field(k,label,max) {
        return '<label>'+label+'<input type="number" inputmode="decimal" min="0" max="'+max+
            '" step="any" data-field="'+k+'" value="'+esc(r[k]??"")+'"></label>';
    }
    row.innerHTML='<summary>'+esc(food?foodLabel(food):"Unavailable ingredient")+'</summary>'+
        '<div class="fields">'+field("lock","Lock g / meal",200000)+
        '<label>Lock basis<select data-basis><option>Listed form</option><option '+(r.cooked?"selected":"")+'>Cooked</option></select></label>'+
        field("min","Min input g",5000)+field("max","Max input g",5000)+field("ratio","Ratio parts",100)+
        field("stock","Pantry g total",200000)+'</div>'+(food?methodPicker(r.key,food,r.method):"")+
        '<button type="button" class="secondary">Remove ingredient</button>';
    row.querySelector("button").onclick=()=>{row.remove();saveAdvancedDraft();};
    $("advancedRows").append(row);
}

function advancedInput() {
    const rows=Array.from($("advancedRows").children,row=>{
        const r={key:row.dataset.food, cooked:row.querySelector("[data-basis]").selectedIndex===1,
            method:row.querySelector("[data-method]")?.value||""};
        for (const field of row.querySelectorAll("[data-field]"))
            if (field.value!=="") r[field.dataset.field]=Number(field.value);
        return r;
    });
    const targets={};
    for (const k of nutrients) targets[k]=$("goal-"+k).value===""?null:num("goal-"+k);
    return {mode:"advanced",meals:num("advancedMeals"),name:$("advancedName").value,targets,rows,pantryOnly:$("pantryOnly").checked,budget:$("budget").checked};
}

function fillAdvanced(input) {
    $("advancedRows").replaceChildren();
    $("advancedMeals").value=input.meals;
    $("advancedName").value=input.name||"";
    for (const k of nutrients) $("goal-"+k).value=input.targets[k]??"";
    $("budget").checked=!!input.budget;
    $("pantryOnly").checked=!!input.pantryOnly;
    input.rows.forEach(addRow);
}

function targetReport(p) {
    const goals=p.inputs?.targets;
    if (!goals) return "";
    const diff=nutrients.filter(k=>goals[k]!=null && Math.abs(p.totals[k]-goals[k])>1e-6).map(k=>{
        const delta=p.totals[k]-goals[k];
        return k+" "+(delta>0?"+":"−")+(Math.abs(delta)<.01?"<0.01":fmt(Math.abs(delta),2))+(k==="calories"?" kcal":" g");
    });
    const omitted=p.inputs.rows.filter(r=>!p.items.some(i=>i.key===r.key));
    const allMacros=["protein","carbs","fat"].every(k=>goals[k]!=null);
    const formula=4*goals.protein+4*goals.carbs+9*goals.fat;
    const energy=allMacros && Math.abs(formula-goals.calories)>1 ?
        '<p class="muted">Your macros imply about '+fmt(formula,0)+' kcal by 4/4/9. We use the listed calories for each food.</p>':"";
    return energy+(diff.length?'<p role="alert"><strong>Closest alternative</strong> · '+diff.join(", ")+
        '. The selected foods and limits cannot match every goal. Try relaxing locks, ratios or targets. Differences use database calories, which can differ from 4/4/9.</p>':"")+
        (omitted.length?'<p class="muted">Zero portions omitted: '+omitted.map(r=>esc(searchIndex.find(i=>i.key===r.key)?.food.name||r.key)).join(", ")+'. Set minimums to require them.</p>':"");
}

function setupAdvanced() {
    $("suggest").onclick=suggestMeals;
    $("advancedForm").addEventListener("change",saveAdvancedDraft);
    $("advancedSearch").onkeydown=e=>{
        if(e.key==="Enter") { e.preventDefault(); $("advancedMatches").querySelector("button")?.click(); }
    };
    $("advancedSearch").oninput=()=>{
        const query=$("advancedSearch").value.trim();
        $("advancedMatches").innerHTML=query?searchFoods(query).slice(0,12).map(({key,food})=>
            '<button type="button" class="secondary" data-add="'+esc(key)+'">'+esc(foodLabel(food))+' · '+food.calories+' kcal/100 g</button>').join("")||"No matches.":"";
    };
    $("advancedMatches").onclick=e=>{
        if (!e.target.dataset.add) return;
        addRow({key:e.target.dataset.add});
        $("advancedSearch").value="";
        saveAdvancedDraft();
        $("advancedMatches").replaceChildren();
    };
    $("advancedForm").onsubmit=e=>{
        e.preventDefault();
        try {
            current=advancedPlan(advancedInput(),settings.prices);
            combinedIds=[];
            $("advancedError").textContent="";
            logFoods(current); renderPlan(); renderShopping(); showResults();
        } catch(error) {
            $("advancedError").textContent=error.message;
            $("advancedError").scrollIntoView({block:"nearest"});
        }
    };
}

function batchTotals(plan) {
    return Object.fromEntries(nutrients.map(k=>[k,plan.totals[k]*plan.meals]));
}

function batchSummary(plan) {
    const bill=shoppingSummary([plan],settings.prices,readCart()[plan.id]);
    return `<details><summary>Batch weights &amp; nutrition</summary>
        ${macroCards(batchTotals(plan))}
        <p class="muted">Weigh edible portions only. Exclude bones, shells and any skin or fat excluded by the listed cut.</p>
        ${plan.items.map(i=>`<div class="row"><span>${esc(foodLabel(i.food))}<br>${fmt(i.raw*plan.meals)} g input</span>
        <strong>${plan.actual[i.key]?fmt(plan.actual[i.key])+" g measured":
            i.cooked===null || i.food.measureAfterCooking?"Weigh batch":fmt(i.cooked*plan.meals)+" g "+(i.food.yieldEvidence==="assumption"?"as entered":"est.")}</strong></div>`).join("")}
        </details>${bill.priced?`<p class="muted">${bill.total} · $${fmt(bill.cost/plan.meals,2)} / meal${bill.missing?" (partial)":""}</p>`:""}`;
}

// Curated food IDs keep suggestions practical and exclusions inspectable.
function suggestions(input, plant, exclude, prefs, prices) {
    const proteins=["tofu","fdc174272","fdc168411"];
    if(!plant) proteins.push("chickenBreast","groundBeef","salmon","turkey","pork","fdc175179");
    const carbs=["potatoes","whiteRice","brownRice","sweetPotato","quinoa","pasta"];
    const vegetables=["broccoli","greenBeans","peppers","carrots","zucchini"];
    const blocked=exclude.split(",").map(normalizeSearch).filter(Boolean);
    const available=Object.fromEntries(input.rows.map(r=>[r.key,r.stock||0]));
    const results=[];
    for(const protein of proteins) for(const carb of carbs) for(const veg of vegetables) {
        const keys=[protein,carb,veg];
        const rows=keys.map((key,i)=>({key,stock:available[key]||0,min:[60,35,80][i],
            max:[300,["potatoes","sweetPotato"].includes(carb)?450:160,180][i]}));
        if(keys.some(k=>blocked.some(word=>searchIndex.find(e=>e.key===k).text.includes(word)) ||
            (input.budget && !validPrice(prices[k])))) continue;
        if(input.pantryOnly && rows.some(r=>r.stock/input.meals<r.min)) continue;
        const p=advancedPlan({...input,name:"",rows},prices);
        const bill=shoppingSummary([p],prices);
        const error=nutrients.reduce((sum,k)=>input.targets[k]==null?sum:
            sum+Math.abs(p.totals[k]-input.targets[k])/Math.max(1,input.targets[k]),0);
        const preference=keys.filter(k=>prefs.favorites.includes(k)).length+
            bill.items.reduce((s,i)=>s+i.owned/i.grams,0);
        results.push({rows,error,preference,cost:bill.missing?Infinity:bill.cost/input.meals,
            label:p.items.map(i=>i.food.name).join(" + ")+" · "+fmt(p.totals.calories,0)+" kcal"});
    }
    results.sort((a,b)=>Math.abs(a.error-b.error)>1e-7?a.error-b.error:
        (input.budget?a.cost-b.cost:0)||b.preference-a.preference||a.cost-b.cost);
    return results.filter((v,i)=>results.findIndex(r=>r.rows[0].key===v.rows[0].key)===i).slice(0,3);
}

function suggestMeals() {
    const area=$("ideas");
    if(!$("advancedForm").reportValidity()) return;
    const input=advancedInput();
    let options;
    try {
        options=suggestions(input,$("plants").checked,$("exclude").value,library,settings.prices);
    } catch(error) {
        area.textContent=error.message;
        return;
    }
    area.replaceChildren();
    if(!options.length) area.textContent="No matching combinations. Check prices and exclusions.";
    for(const opt of options) {
        const btn=document.createElement("button");
        btn.type="button"; btn.className="secondary";
        btn.textContent=opt.label+(opt.error>1e-7?" · approximate":"")+
            (Number.isFinite(opt.cost)?" · $"+fmt(opt.cost,2)+"/meal":"");
        btn.onclick=()=>{
            if(input.rows.length && !confirm("Replace the current ingredient rows and limits with this suggestion?")) return;
            fillAdvanced({...input,rows:opt.rows}); saveAdvancedDraft(); area.replaceChildren();
        };
        area.append(btn);
    }
}

// A method changes finished grams only. Keep it across simple-plan recalculations.
function carryMethods(previous, next) {
    for (const item of next.items) {
        const method=previous?.items.find(i=>i.key===item.key)?.method;
        if (method && Object.hasOwn(methods(item.key,item.food),method)) {
            item.method=method;
            item.cooked=item.raw*yieldFor(item.key,item.food,method);
        }
    }
    return next;
}

function planGoals(p) {
    if (p.inputs?.mode==="advanced") return p.inputs.targets;
    return {calories:p.inputs?.calories??p.totals.calories,protein:p.inputs?.proteinGoal??null};
}

function adjustPlan(p, meals, goals, prices) {
    if (!Number.isInteger(meals) || meals<1 || meals>100) throw Error("Choose 1–100 meals.");
    const prior=planGoals(p);
    const changed=nutrients.some(k=>(goals[k]??null)!==(prior[k]??null));
    let next;
    if (!changed) {
        // Scaling a batch must never redistribute the food on each plate.
        next=structuredClone(p);
        next.meals=meals;
        if (next.inputs) next.inputs.meals=meals;
        if (next.inputs?.pantryOnly && next.items.some(i=>
            i.raw*meals>(next.inputs.rows.find(r=>r.key===i.key)?.stock??0)+1e-7))
            throw Error("Your pantry cannot cover this many identical meals. Reduce meals or recalculate in Advanced.");
    } else {
        if (!p.inputs || p.items.some(i=>labelChanged(i,p.inputs)))
            throw Error("Review the original ingredients in the planner before changing these targets.");
        if (p.inputs.mode==="advanced") {
            next=advancedPlan({...p.inputs,meals,targets:goals},prices);
        } else {
            const input={...p.inputs,mode:"goals",meals,calories:goals.calories,proteinGoal:goals.protein};
            next=carryMethods(p,calculatePlan(input));
            next.inputs.mode=p.inputs.mode;
        }
    }
    if (p.ownedKey) {
        const used=next.items.find(i=>i.key===p.ownedKey)?.raw*meals;
        const available=p.inputs?.owned??(p.items.find(i=>i.key===p.ownedKey).raw*p.meals+p.leftover);
        if (!positive(used) || used>available+1e-7) throw Error("Not enough owned protein. Reduce the meal count or edit your supply.");
        next.leftover=Math.max(0,available-used);
        next.ownedKey=p.ownedKey;
    }
    // A batch measurement only applies to the same quantity of the same food.
    next.actual={};
    for (const i of next.items) {
        const before=p.items.find(old=>old.key===i.key);
        if (before && (before.method||"")===(i.method||"") && positive(p.actual[i.key]) && Math.abs(before.raw*p.meals-i.raw*meals)<1e-7)
            next.actual[i.key]=p.actual[i.key];
    }
    return {...next,id:p.id,name:p.name,favorite:!!p.favorite};
}

function adjustmentPanel(p) {
    const goals=planGoals(p);
    const simple=p.inputs?.mode!=="advanced";
    const labels={calories:"Calories",protein:"Protein g",carbs:"Carbs g",fat:"Fat g"};
    return `<details><summary>Adjust meal</summary>
        <form id="adjustPlan">
        <label>Meals in batch<input name="meals" type="number" inputmode="numeric" required min="1" max="100" value="${p.meals}"></label>
        <p class="muted">Changing only the count keeps each portion the same. Change targets below to recalculate each meal.</p>
        <div class="fields">${nutrients.filter(k=>k==="calories" || k==="protein" || goals[k]!=null).map(k=>
            `<label>${labels[k]} / meal<input name="adjust-${k}" type="number" inputmode="decimal" step="any"
                ${k==="calories"?'required min="1" max="5000"':simple?'min="1" max="500"':'min="0" max="1000"'} placeholder="Optional" value="${esc(goals[k]??"")}"></label>`).join("")}</div>
        <p id="adjustError" role="alert"></p><button>Update meal</button></form></details>`;
}

function bindAdjustments(p) {
    const form=$("adjustPlan");
    form.onsubmit=e=>{
        e.preventDefault();
        try {
            const goals={};
            for (const k of nutrients) {
                const value=form.elements.namedItem("adjust-"+k)?.value;
                if(value) goals[k]=Number(value);
            }
            const next=adjustPlan(p,Number(form.elements.meals.value),goals,settings.prices);
            if(Object.keys(next.actual).length<Object.keys(p.actual).length &&
                !confirm("Batch amounts changed. Clear measurements for changed quantities?")) return;
            current=next;
            $("message").textContent="";
            $("advancedError").textContent="";
            combinedIds=[];
            recentPlans=recentPlans.map(plan=>plan.id===next.id ? structuredClone(next) : plan);
            restoreForm(next);
            renderPlan(); renderShopping(); showResults();
        } catch(error) { $("adjustError").textContent=error.message; }
    };
}
