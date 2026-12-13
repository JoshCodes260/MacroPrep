"use strict";

// Food labels stay in their original serving units for editing.
const groups = { proteins: "protein", carbs: "carbs", vegetables: "vegetables", fats: "fats" };
// The original vegetables array stores all measured add-ons for compatibility.
const extraGroups = ["vegetables", "fruits", "dairy", "condiments"];
const categories = ["proteins", "carbs", ...extraGroups, "fats"];
const groupNames = {
    proteins: "Protein", carbs: "Carbs", vegetables: "Vegetables", fats: "Fats",
    dairy: "Dairy & alternatives", fruits: "Fruit", condiments: "Sauces & toppings"
};

function extraFood(key) {
    for (const group of extraGroups) {
        if (Object.hasOwn(foods[group], key)) return foods[group][key];
    }
}

function foodLabel(food) {
    if (food.custom) return food.name + " · Custom";
    return food.weightBasis ? food.name + " · " + food.weightBasis : food.name;
}

const nutrients = ["calories", "protein", "carbs", "fat"];
const labelFields = ["name", "category", "serving", ...nutrients, "yieldPercent"];
let custom = [];
let catalog;

function fromLabel(label) {
    if (typeof label.name !== "string" || !label.name.trim() || label.name.length > 80 ||
        !Object.hasOwn(groups, label.category) || !positive(label.serving) ||
        !positive(label.yieldPercent) || label.yieldPercent > 1000 ||
        nutrients.some(k => !Number.isFinite(label[k]) || label[k] < 0)) {
        throw Error("Enter a name, a positive serving weight and nonnegative nutrition values.");
    }
    const food = {
        name: label.name.trim(), custom: true, cookingYield: label.yieldPercent / 100,
        instructions: "Use the same weight basis as the label and follow the package directions."
    };
    for (const k of nutrients) food[k] = label[k] * 100 / label.serving;
    if (nutrients.some(k => !Number.isFinite(food[k])) ||
        food.calories > 1000 || food.protein + food.carbs + food.fat > 105 ||
        (label.category === "proteins" && !positive(food.protein)) ||
        (["proteins", "carbs"].includes(label.category) && !positive(food.calories))) {
        throw Error("Check the serving weight and macros. Main ingredients need calories and protein sources need protein.");
    }
    return food;
}

function validLabel(label) {
    if (!isRecord(label) || !/^custom_[a-z0-9]+$/.test(label.key)) return false;
    try { fromLabel(label); return true; } catch { return false; }
}

function refreshCatalog() {
    foods = {};
    for (const group of categories) foods[group] = { ...catalog[group] };
    for (const label of custom) foods[label.category][label.key] = fromLabel(label);
    indexFoods();
    for (const [group, target] of Object.entries(groups)) {
        const previous = $(target).value;
        populateDropdown(target, group, group === "vegetables" || group === "fats");
        if (previous && Object.hasOwn(foods[group], previous)) $(target).value = previous;
        else if (previous && previous !== "none") $(target).value = group === "fats" ? "none" : "";
    }
    $("vegetables").options[0].text = "Add fruit, vegetables, sauces…";
    if ($("prices").childElementCount) {
        const drafts = [...$("prices").querySelectorAll("input")].map(field => [field.id, field.value]);
        renderPrices();
        filterPrices();
        for (const [key, value] of drafts) if ($(key)) $(key).value = value;
    }
    updateFields();
    showMatches();
    $("customList").innerHTML = custom.map(label => `
        <div class="customItem">
            <strong>${esc(label.name)}</strong>
            <p class="muted">${label.serving} g serving · ${fmt(fromLabel(label).calories)} kcal / 100 g</p>
            <div class="actions">
                <button class="secondary" data-edit="${label.key}">Edit</button>
                <button class="danger" data-remove="${label.key}">Delete</button>
            </div>
        </div>`).join("");
}

function editLabel(label) {
    const form = $("labelForm");
    form.reset();
    $("review").hidden=true;
    $("reviewCheck").required=false;
    form.hidden = !label;
    if (!label) return;
    form.dataset.key = label.key || "";
    for (const field of labelFields) {
        if (label[field] !== undefined) form.elements.namedItem(field).value = label[field];
    }
    $("labelStatus").textContent = "";
    $("labelError").textContent = "";
    $("labelForm").scrollIntoView({block: "nearest"});
    $("labelName").focus();
}

function saveLabel(event) {
    event.preventDefault();
    const form = event.currentTarget;
    if (!$("review").hidden && !$("reviewCheck").checked) return;
    const label = {key: form.dataset.key || "custom_" + id()};
    for (const field of labelFields) {
        const value = form.elements.namedItem(field).value.trim();
        label[field] = ["name", "category"].includes(field) ? value : Number(value);
    }
    try {
        fromLabel(label);
        if (custom.some(other => other.key !== label.key &&
            other.name.toLowerCase() === label.name.toLowerCase())) throw Error("Choose a distinct name.");
    } catch (error) {
        $("labelError").textContent = error.message;
        return;
    }
    const next = custom.filter(item => item.key !== label.key).concat(label);
    if (!write("custom", next)) return;
    custom = next;
    editLabel(null);
    refreshCatalog();
    refreshVegetables();
    $("labelStatus").textContent = "Saved " + label.name + " on this device.";
}

function setupIngredients(database) {
    catalog = database;
    setupScanner();
    const stored = read("custom", []);
    custom = Array.isArray(stored) ? stored.filter(validLabel) : [];
    $("newLabel").onclick = () => editLabel({});
    $("cancelLabel").onclick = () => editLabel(null);
    $("labelForm").onsubmit = saveLabel;
    $("customList").onclick = event => {
        const {edit, remove} = event.target.dataset;
        if (edit) editLabel(custom.find(item => item.key === edit));
        if (!remove || !confirm("Delete this ingredient? Saved meals keep their original values.")) return;
        const next = custom.filter(item => item.key !== remove);
        if (!write("custom", next)) return;
        custom = next;
        editLabel(null);
        refreshCatalog();
        refreshVegetables();
        $("labelStatus").textContent = "Ingredient deleted.";
    };
    $("vegetables").onchange = event => {
        addVegetable(event.target.value);
        event.target.value = "none";
    };
    $("priceGroup").ontoggle = () => {
        if ($("priceGroup").open && !$("prices").childElementCount) renderPrices();
    };
    $("priceSearch").oninput = filterPrices;
    $("ingredientSearch").oninput = showMatches;
    $("ingredientSearch").onkeydown = event => {
        if (event.key === "Enter") {
            event.preventDefault();
            $("matches").querySelector("button")?.click();
        }
    };
    $("matches").onclick = event => {
        const button = event.target.closest("button");
        if (!button) return;
        const {group, key, star} = button.dataset;
        if(star) {
            const list=library.favorites;
            library.favorites=list.includes(star)?list.filter(k=>k!==star):[...list,star];
            write("library",library);
            showMatches();
            return;
        }
        $("filters").open=false;
        $("ingredientSearch").value = "";
        showMatches();
        if (extraGroups.includes(group)) addVegetable(key);
        else {
            $(groups[group]).value = key;
            updateFields();
            $(groups[group]).focus();
        }
        rememberPlan();
    };
    refreshCatalog();
}

// Build once per catalog change. Keep the visible list short on phones.
let searchIndex;
function normalizeSearch(text) {
    return text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
        .replace(/[^a-z0-9]+/g, " ").trim();
}

function indexFoods() {
    searchIndex = [];
    for (const group of categories) {
        for (const [key, food] of Object.entries(foods[group])) {
            const label = foodLabel(food);
            const text = normalizeSearch([label, group, groupNames[group], food.subcategory,
                food.custom ? "custom" : key, ...(food.aliases || [])].join(" "));
            searchIndex.push({group, key, food, text, name: normalizeSearch(food.name)});
        }
    }
}

function searchFoods(query) {
    if (!searchIndex) indexFoods();
    const phrase = normalizeSearch(query).replace(/\byoghurt\b/g,"yogurt")
        .replace(/\bchick peas\b/g,"chickpeas").replace(/\bprawns?\b/g,"shrimp");
    const words = phrase.split(" ");
    const direct = [], other = [];
    for (const entry of searchIndex) {
        if (words.every(word => entry.text.includes(word))) {
            (entry.name.startsWith(phrase) ? direct : other).push(entry);
        }
    }
    return direct.concat(other);
}

function showMatches() {
    const query = $("ingredientSearch").value.trim();
    const list = $("matches");
    list.replaceChildren();
    if (!library || (!query && !$("filters").open)) return;
    const results = $("filters").open ? filterLibrary(searchFoods(query),$("foodMode").value,
        $("foodCategory").value,$("foodSub").value,library) : searchFoods(query);
    list.innerHTML = results.slice(0, 30).map(({group, key, food}) =>
        `<div class="match"><button type="button" class="secondary" data-group="${group}" data-key="${esc(key)}">
            ${esc(foodLabel(food))}
            <small>${esc(food.subcategory || groupNames[group])} · ${food.custom ? "Custom" : "USDA"}</small>
            <small>${preview(food)}</small>
        </button><button type="button" class="secondary" aria-label="Favorite ${esc(food.name)}"
            aria-pressed="${library.favorites.includes(key)}" data-star="${esc(key)}">${library.favorites.includes(key)?"★":"☆"}</button></div>`).join("") || "<p>No matches. Add a custom ingredient in Settings.</p>";
    if (results.length > 30) list.insertAdjacentHTML("beforeend",
        `<p class="muted">Showing 30 of ${results.length}. Type more to narrow your search.</p>`);
    list.scrollTop = 0;
}

function addVegetable(key, grams, focus = true) {
    const food = extraFood(key);
    if (!food) return;
    if (grams === undefined) {
        grams = foods.condiments[key] ? 15 : foods.dairy[key] ? 30 : food.subcategory === "Herbs & aromatics" ? 5 : 100;
    }
    const existing = $("veg-" + key);
    if (existing) { existing.focus(); return; }
    const row = document.createElement("div");
    row.className = "vegRow";
    row.innerHTML = `<label for="veg-${esc(key)}">${esc(foodLabel(food))} (g per meal)</label>
        <input type="number" inputmode="decimal" id="veg-${esc(key)}" data-veg="${esc(key)}" required
            min="0.01" max="2000" step="any">
        <button type="button" class="secondary" aria-label="Remove ${esc(food.name)}">×</button>`;
    const field = row.querySelector("input");
    field.value = grams;
    row.querySelector("button").onclick = () => {row.remove(); rememberPlan();};
    $("vegRows").append(row);
    if (focus) field.focus();
}

function selectedVegetables() {
    return [...$("vegRows").querySelectorAll("input")].map(field =>
        ({key: field.dataset.veg, grams: Number(field.value)}));
}

function refreshVegetables() {
    const rows = selectedVegetables();
    $("vegRows").replaceChildren();
    for (const row of rows) addVegetable(row.key, row.grams || "", false);
}

function breakdown(item) {
    const values = {};
    for (const k of nutrients) values[k] = item.raw * item.food[k] / 100;
    return values;
}

function ingredientDetails(item) {
    const n = breakdown(item);
    const source = item.food.custom ? "User-entered label" :
        Number.isInteger(item.food.fdcId) ? "USDA · " + item.food.fdcId : "Saved nutrition";
    const evidence = item.food.yieldEvidence;
    const yieldNote = item.food.custom ? "Yield set by you" :
        item.cooked == null ? "Measure cooked batch" : item.method ? "Method estimate" :
        ({direct:"Published yield estimate", proxy:"Comparable food estimate",
          derived:"Calculated yield", assumption:"As entered · weigh again if cooked",
          unverified:"Unverified estimate · weigh batch"})[evidence] || "Estimated yield";
    return `<details class="nutrition">
        <summary>${esc(item.food.name)} · ${fmt(n.calories)} kcal</summary>
        <p class="muted">${source} · ${fmt(item.raw)} g · ${esc(item.food.weightBasis || "as entered")} · ${esc(yieldNote)}</p>
        <p>Protein ${fmt(n.protein)} g · Carbs ${fmt(n.carbs)} g · Fat ${fmt(n.fat)} g</p>
    </details>`;
}

// Reopening a plan never recalculates its stored nutrition.
function labelChanged(item, inputs) {
    if (!item.key.startsWith("custom_")) return false;
    const label = custom.find(entry => entry.key === item.key);
    if (!label) return true;
    const latest = foods[label.category][item.key];
    if (inputs?.mode==="advanced") return !inputs.rows.some(r=>r.key===item.key) ||
        latest.name!==item.food.name || latest.cookingYield!==item.food.cookingYield ||
        nutrients.some(k=>latest[k]!==item.food[k]);
    const field = {proteins: "protein", carbs: "carbs", fats: "fat"}[label.category];
    const sameGroup = field ? inputs?.[field] === item.key :
        Array.isArray(inputs?.vegetables) && inputs.vegetables.some(row => row?.key === item.key);
    return !sameGroup || latest.name !== item.food.name ||
        latest.cookingYield !== item.food.cookingYield ||
        nutrients.some(key => latest[key] !== item.food[key]);
}

let library;
function filterLibrary(entries, mode, group, sub, prefs) {
    const result=entries.filter(e=>(!group || e.group===group) && (!sub || e.food.subcategory===sub) &&
        (!mode || (mode==="custom" ? e.food.custom : mode==="favorites" ?
        prefs.favorites.includes(e.key) : mode==="recent" ? prefs.recent.includes(e.key) : prefs.counts[e.key]>0)));
    if(mode==="recent") result.sort((a,b)=>prefs.recent.indexOf(a.key)-prefs.recent.indexOf(b.key));
    if(mode==="frequent") result.sort((a,b)=>prefs.counts[b.key]-prefs.counts[a.key]);
    return result;
}

function setupLibrary() {
    const stored=read("library",{});
    const list=values=>Array.isArray(values) ? values.filter(isKey) : [];
    const counts=Object.entries(isRecord(stored.counts)?stored.counts:{}).filter(
        ([key,count])=>isKey(key) && Number.isSafeInteger(count) && count>=0);
    library={favorites:list(stored.favorites),recent:list(stored.recent),counts:Object.fromEntries(counts)};
    const category=$("foodCategory"), sub=$("foodSub");
    for(const k of categories) category.add(new Option(groupNames[k],k));
    category.onchange=()=>{
        sub.length=1;
        const names=searchIndex.filter(e=>!category.value||e.group===category.value).map(e=>e.food.subcategory);
        for(const name of [...new Set(names.filter(Boolean))].sort()) sub.add(new Option(name,name));
        showMatches();
    };
    category.onchange();
    sub.onchange=$("foodMode").onchange=showMatches;
    $("filters").ontoggle=showMatches;
}

function logFoods(plan) {
    rememberPlan(true);
    const keys=plan.items.map(i=>i.key);
    library.recent=[...new Set([...keys,...library.recent])].slice(0,20);
    for(const key of keys) library.counts[key]=(library.counts[key]||0)+1;
    write("library",library);
}

function preview(food) {
    return food.calories+" kcal · P "+fmt(food.protein)+" · C "+fmt(food.carbs)+" · F "+fmt(food.fat)+" g / 100 g";
}

// Conservative single-column English labels. Never infer grams from volume.
function labelValues(text) {
    if (/per\s+(?:container|100\s*g)|^.*\d\s*g\b.*\d\s*g\b/im.test(text)) return {};
    const values={};
    const rules={
        serving:/^serving size(?:\s*:?\s*|\s+[^()]*\()(\d+(?:[.,]\d{1,2})?)\s*g\b\)?$/i,
        calories:/^calories\s*:?\s*(\d+(?:[.,]\d{1,2})?)\s*(?:kcal)?$/i,
        protein:/^protein\s*(\d+(?:[.,]\d{1,2})?)\s*g\b/i,
        carbs:/^total carbohydrates?\s*(\d+(?:[.,]\d{1,2})?)\s*g\b/i,
        fat:/^total fat\s*(\d+(?:[.,]\d{1,2})?)\s*g\b/i
    };
    const lines=text.split(/\r?\n/).map(line=>line.trim());
    for (const [k,rule] of Object.entries(rules)) {
        const matches=lines.map(line=>line.match(rule)).filter(Boolean);
        if(matches.length>1) return {};
        if(matches.length) values[k]=Number(matches[0][1].replace(",","."));
    }
    return values;
}

function setupScanner() {
    const device=globalThis.Capacitor?.Plugins?.PrepDevice;
    if(!device) return;
    $("scan").hidden=false;
    $("photo").onchange=async e=>{
        const file=e.target.files[0];
        if(!file) return;
        e.target.value="";
        const url=URL.createObjectURL(file);
        const status=$("labelStatus");
        status.textContent="Reading label on this device…";
        try {
            const img=new Image();
            img.src=url;
            await img.decode();
            const scale=Math.min(1,2000/Math.max(img.width,img.height));
            const canvas=document.createElement("canvas");
            canvas.width=img.width*scale; canvas.height=img.height*scale;
            canvas.getContext("2d").drawImage(img,0,0,canvas.width,canvas.height);
            const {text}=await device.recognize({image:canvas.toDataURL("image/jpeg",.92).split(",")[1]});
            const fields=labelValues(text);
            if(!Object.keys(fields).length) throw Error();
            if(!$("labelForm").hidden && !confirm("Replace the current label draft?")) {
                status.textContent="Scan canceled."; return;
            }
            editLabel(fields);
            $("review").hidden=false;
            $("reviewCheck").checked=false;
            $("reviewCheck").required=true;
            $("labelError").textContent="Check each value against one serving. Fill in missing fields.";
        } catch {
            status.textContent="Could not read a single serving. Try a clear English label or enter it manually.";
        } finally { URL.revokeObjectURL(url); }
    };
}
