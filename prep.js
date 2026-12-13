"use strict";

function validPrep(value) {
    return isRecord(value) && validPlan(value.plan) && Number.isInteger(value.step) &&
        value.step>=0 && value.step<=4 && Array.isArray(value.done) && value.done.every(k=>typeof k==="string");
}

let prep;
function loadPrep() {
prep=read("prep",null);
if (!validPrep(prep)) prep=null;
}

function resumeButton() {
    $("resume").hidden=!prep || prep.step===4;
    if (!$("resume").hidden) $("resume").textContent="Resume prep · "+prep.plan.name;
}

function startPrep() {
    if (prep && prep.step<4 && !confirm("Replace your paused preparation? Use Resume to continue it instead.")) return;
    prep={plan:structuredClone(current),step:0,done:[]};
    write("prep",prep);
    renderPrep();
}

function renderPrep() {
    const {plan,step,done}=prep;
    const panel=$("prep");
    const titles=["Weigh ingredients","Cook","Weigh finished batches","Fill containers","Prep complete"];
    $("plannerBody").hidden=true;
    panel.hidden=false;
    panel.innerHTML=`<p class="eyebrow">${esc(plan.name)} · ${plan.meals} meals</p>
        <h3 tabindex="-1">${titles[step]}</h3>
        <progress max="4" value="${step}" aria-label="Steps completed"></progress>
        <p class="muted">${step<4?"Step "+(step+1)+" of 4 · ":""}${[
            "Weigh edible amounts without bones or shells. Match the listed skin and trim.",
            "Keep raw meat separate. Check internal temperatures with a thermometer.",
            "Optional · Enter total grams without the container. Blank uses the estimate.",
            "Divide each batch equally. Amounts below are per container.",
            "Label and date your containers. Freeze extra meals."
        ][step]}</p>
        ${step===4?"":plan.items.map(i=>{
            const key=step+"-"+i.key;
            const label=esc(i.food.name);
            if(step===2) return `<label>${label} · batch g<input type="number" min="0.01" step="any"
                inputmode="decimal" data-batch="${i.key}" value="${plan.actual[i.key]??""}"></label>
                <small id="portion-${i.key}">${portionText(i,plan)} per meal</small>`;
            const detail=step===0?fmt(i.raw*plan.meals)+" g · "+esc(i.food.weightBasis||"as entered"):
                step===1?esc(cookText(i)):portionText(i,plan);
            return `<label class="check"><input type="checkbox" data-task="${key}" ${done.includes(key)?"checked":""}>
                <span><strong>${label}</strong><br>${detail}</span></label>`;
        }).join("")}
        <p class="muted">Refrigerate in shallow containers at 40°F (4°C) or below within 2 hours, or 1 hour above 90°F. Use within 3–4 days or freeze. Reheat leftovers to 165°F (74°C).</p>
        <div class="actions">
        ${step>0 && step<4?'<button id="backPrep" class="secondary">Back</button>':""}
        ${step<4?'<button id="pause" class="secondary">Pause</button>':""}
        <button id="nextPrep">${step===4?"View portions":step===3?"Finish":"Continue"}</button></div>`;
    const boxes=[...panel.querySelectorAll("[data-task]")];
    function update() {
        $("nextPrep").disabled=boxes.some(b=>!b.checked);
        write("prep",prep);
    }
    for(const box of boxes) box.onchange=()=>{
        prep.done=prep.done.filter(k=>k!==box.dataset.task);
        if(box.checked) prep.done.push(box.dataset.task);
        update();
    };
    for(const input of panel.querySelectorAll("[data-batch]")) input.oninput=()=>{
        if(!input.checkValidity()) return;
        const key=input.dataset.batch;
        if(input.value==="") delete plan.actual[key];
        else plan.actual[key]=Number(input.value);
        $("portion-"+key).textContent=portionText(plan.items.find(i=>i.key===key),plan)+" per meal";
        update();
    };
    if ($("backPrep")) $("backPrep").onclick=()=>{prep.step--;renderPrep();};
    if ($("pause")) $("pause").onclick=exitPrep;
    $("nextPrep").onclick=()=>{
        if (step===4) {
            current=structuredClone(plan);
            combinedIds=[];
            restoreForm(current); renderPlan(); renderShopping(); exitPrep(); showResults();
            return;
        }
        for(const input of panel.querySelectorAll("[data-batch]")) if(!input.reportValidity()) return;
        prep.step++;
        if (prep.step===4) {
            // Preserve measurements even when leaving the completion screen via a tab.
            current=structuredClone(plan);
            combinedIds=[];
            restoreForm(current);
            renderPlan();
        }
        renderPrep();
    };
    update();
    $("pageScroll").scrollTop=0;
    panel.querySelector("h3").focus({preventScroll:true});
}

function exitPrep() {
    $("prep").hidden=true;
    $("plannerBody").hidden=false;
    resumeButton();
    $("pageScroll").scrollTop=0;
}
