
"use strict";

const $ = id => document.getElementById(id);
const LB = 453.59237;

let foods;
let current = null;

// Read local storage
function read(key, fallback) {
    try {
        return JSON.parse(
            (globalThis.macroStorage ?? localStorage).getItem("macroprep." + key)
        ) ?? fallback;
    } catch {
        return fallback;
    }
}

// Write local storage
function write(key, value) {
    try {
        const storage = globalThis.macroStorage ?? localStorage;
        const name = "macroprep." + key;
        const serialized = JSON.stringify(value);
        if (key !== "session" || storage.getItem(name) !== serialized) storage.setItem(name, serialized);
        return true;

    } catch {
        alert("Unable to save on this device.");
        return false;
    }
}

// Validate stored data before displaying it. Older plans may lack form inputs.
const isRecord = value => value !== null && typeof value === "object" && !Array.isArray(value);
const isKey = value => typeof value === "string" && /^[a-zA-Z0-9_-]+$/.test(value) &&
    value!=="prototype" && !Object.hasOwn(Object.prototype,value);
const validPrice = value => Number.isFinite(value) && value>=0 && value<=Number.MAX_SAFE_INTEGER/100;
const positive = value => Number.isFinite(value) && value > 0;

function validPlan(plan) {
    return isRecord(plan) && (plan.inputs==null || (isRecord(plan.inputs) &&
        (plan.inputs.mode==="advanced" ? safeInputs(plan.inputs) : !plan.inputs.targets))) &&
        isKey(plan.id) && typeof plan.name === "string" &&
        Number.isInteger(plan.meals) && plan.meals >= 1 && plan.meals <= 100 &&
        isRecord(plan.actual) && Object.values(plan.actual).every(positive) &&
        ["calories", "protein", "carbs", "fat"].every(key =>
            Number.isFinite(plan.totals?.[key]) && plan.totals[key] >= 0) &&
        Array.isArray(plan.items) && plan.items.length > 0 &&
        plan.items.every(item => isKey(item?.key) && positive(item.raw) && Number.isFinite(item.raw*plan.meals) &&
            (item.food?.weightBasis==null || typeof item.food.weightBasis==="string") &&
            (item.method==null || typeof item.method==="string") &&
            (positive(item.cooked) || (item.cooked === null && item.food?.cookingYield === null)) && typeof item.food?.name === "string" &&
            typeof item.food.instructions === "string") &&
        (plan.leftover === null || (Number.isFinite(plan.leftover) && plan.leftover >= 0));
}

const storedPlans = read("saved", []);
let saved = Array.isArray(storedPlans) ? storedPlans.filter(validPlan) : [];
let checked = read("checked", {});
if (!isRecord(checked)) checked = {};

const preferences = read("settings", {});
let settings = {
    units: ["g", "lb", "oz"].includes(preferences.units) ? preferences.units : "both",
    theme: ["light","system"].includes(preferences.theme)?preferences.theme:"dark",
    haptics: preferences.haptics===true,
    prices: {}
};
if (isRecord(preferences.prices)) {
    for (const [key, price] of Object.entries(preferences.prices)) {
        if (isKey(key) && validPrice(price)) settings.prices[key] = price;
    }
}

// Helper functions
const fmt = (n, digits = 1) => Number(n).toFixed(digits);

const num = id => Number($(id).value);

// Escape text before displaying HTML
function esc(value) {
    return String(value).replace(/[&<>"']/g, character => ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;"
    }[character]));
}

// Generate a unique ID
function id() {
    return Date.now().toString(36) +
        Math.random().toString(36).slice(2, 9);
}

// Populate ingredient dropdowns
function populateDropdown(target, category, optional = false) {
    const dropdown = $(target);

    dropdown.replaceChildren();

    if (optional) {
        dropdown.add(new Option("None", "none"));
    }

    const sections = new Map();
    const sources = category === "vegetables" ? extraGroups : [category];
    for (const source of sources) {
        for (const [key, food] of Object.entries(foods[source])) {
            const section = food.custom ? "Custom" : food.subcategory;
            if (!sections.has(section)) {
                const group = document.createElement("optgroup");
                group.label = section;
                sections.set(section, group);
                dropdown.append(group);
            }
            sections.get(section).append(new Option(foodLabel(food), key));
        }
    }
    // Preserve the original defaults when subcategories change position.
    if (!optional) dropdown.value = category === "proteins" ? "chickenBreast" : "potatoes";
}

// Show or hide optional fields
function updateFields() {
    // Keep a wrapping label beneath each full-row native picker.
    for (const select of document.querySelectorAll(".choice select")) {
        select.previousElementSibling.textContent = select.selectedOptions[0]?.text || "Choose a food";
    }
    const owned = $("mode").checked;

    $("ownedField").hidden = !owned;
    $("mealField").hidden = owned;

    $("meals").disabled = owned;
    $("owned").disabled = !owned;

    $("fatField").hidden =
        $("fats").value === "none";

    $("fatGrams").disabled =
        $("fatField").hidden;
}

// Load food database
async function loadFoods() {
    try {
        const response = await fetch("foods.json");

        if (!response.ok) {
            throw new Error("Cannot load food database");
        }

        const database = await response.json();
        for (const category of categories) {
            const entries = Object.entries(database[category]);
            if (!entries.length || entries.some(([key, food]) =>
                !isKey(key) ||
                !(positive(food.cookingYield) || (food.cookingYield === null && food.yieldEstimate?.evidence === "unverified")) ||
                typeof food.name !== "string" || typeof food.instructions !== "string" ||
                !["calories", "protein", "carbs", "fat"].every(field =>
                    Number.isFinite(food[field]) && food[field] >= 0)
            )) throw new Error("Invalid food data in " + category);
        }
        // An earlier catalog labeled cooked buckwheat as dry. Its nutrients
        // were already for cooked grams, so keep quantities and totals intact.
        const catalogByKey = Object.assign({}, ...Object.values(database));
        const groats = database.carbs.fdc170686;
        for (const plan of saved) {
            for (const item of plan.items) {
                // Fill only missing estimates. Keep saved nutrition and measured weights.
                const food = catalogByKey[item.key];
                if (item.cooked === null && !item.food.custom && positive(food?.cookingYield) &&
                    food.nutritionSource?.fdcId === item.food.fdcId) {
                    item.food.cookingYield = food.cookingYield;
                    item.food.yieldEvidence = food.yieldEstimate.evidence;
                    item.cooked = item.raw * food.cookingYield;
                }
                if (item.key !== "fdc170686" || item.food.weightBasis !== "dry") continue;
                item.food.weightBasis = groats.weightBasis;
                item.food.instructions = groats.instructions;
                item.food.cookingYield = 1;
                item.food.yieldEvidence = "assumption";
                item.cooked = item.raw;
            }
        }
        setupIngredients(database);
        setupAdvanced();
        setupLibrary();
        setupPersistence();
        loadPrep();
        resumeButton();
        $("resume").onclick=renderPrep;

        $("units").value = settings.units;
        $("theme").value = settings.theme;

        $("loading").hidden=true;
        $("tutorial").hidden=!!read("tutorial",false) || !!current || saved.length>0;
        $("skip").onclick=$("begin").onclick=()=>{
            write("tutorial",true); $("tutorial").hidden=true;
        };
        const device=globalThis.Capacitor?.Plugins?.PrepDevice;
        $("feedback").hidden=!device;
        $("haptics").checked=settings.haptics;
        if(device) document.addEventListener("click",e=>{
            if(settings.haptics && e.target.closest("button")) device.tap().catch(()=>{});
        });
        matchMedia("(prefers-color-scheme: light)").addEventListener("change",applyTheme);
        applyTheme();
        updateFields();

        $("generate").disabled = false;

        renderSaved();
        renderShopping();

    } catch (error) {
        $("loading").hidden=true;
        $("message").textContent =
            "Unable to start MacroPrep. Check the food database and reload.";

        console.error(error);
    }
}

// Calculate meal plan
function calculatePlan(input) {

    const {
        calories,
        proteinGoal,
        protein,
        carbs,
        vegetable = "none",
        fat,
        vegGrams = 0,
        fatGrams
    } = input;

    const p = foods.proteins[protein];
    const c = foods.carbs[carbs];
    const auto = proteinGoal == null;
    const f = foods.fats[fat];

    // Validate inputs
    if (
        !Object.hasOwn(foods.proteins, protein) ||
        !Object.hasOwn(foods.carbs, carbs) ||
        (vegetable !== "none" && (!Object.hasOwn(foods.vegetables, vegetable) || vegGrams < 0.01)) ||
        (fat !== "none" && (!Object.hasOwn(foods.fats, fat) || fatGrams < 0.01)) ||
        !["goals", "owned"].includes(input.mode) ||
        !Number.isFinite(calories) ||
        (!auto && (!Number.isFinite(proteinGoal) || proteinGoal < 1 || proteinGoal > 500)) ||
        calories < 1 || calories > 5000 ||
        vegGrams > 2000 || fatGrams > 500 ||
        !Number.isFinite(vegGrams) ||
        !Number.isFinite(fatGrams) ||
        vegGrams < 0 ||
        fatGrams < 0
    ) {
        throw new Error(
            "Enter valid calorie, protein and ingredient amounts."
        );
    }

    const extras = [];

    // Older saved plans used one vegetable and one weight.
    const vegetables = input.vegetables ?? (vegetable === "none" ? [] : [{key: vegetable, grams: vegGrams}]);
    const seen = new Set();
    if (!Array.isArray(vegetables)) throw Error("Check your add-ons.");
    for (const {key, grams} of vegetables) {
        if (!extraFood(key) || seen.has(key) ||
            !Number.isFinite(grams) || grams < 0.01 || grams > 2000) {
            throw Error("Choose each add-on once and enter 0.01–2000 g per serving.");
        }
        seen.add(key);
        extras.push({key, food: extraFood(key), raw: grams});
    }

    // Add fats
    if (f && fatGrams > 0) {
        extras.push({
            key: fat,
            food: f,
            raw: fatGrams
        });
    }

    // Calculate nutrition from extras
    function extra(field) {
        return extras.reduce(
            (sum, item) =>
                sum + item.raw * item.food[field] / 100,
            0
        );
    }

    // Remaining calories and protein
    const kcal = calories - extra("calories");
    if (kcal <= 0) throw Error("Leave some calories for the protein and carb sources.");
    let pg, cg;
    if (auto) {
        // Half of the remaining energy for each food, converted from kcal per 100 g.
        pg = 50 * kcal / p.calories;
        cg = 50 * kcal / c.calories;
    } else {
        const pro = proteinGoal - extra("protein");
        const determinant = p.protein * c.calories - c.protein * p.calories;
        if (Math.abs(determinant) < 1e-8) {
            throw Error("These foods have the same protein-to-calorie ratio. Change one or leave protein blank.");
        }
        pg = 100 * (pro * c.calories - kcal * c.protein) / determinant;
        cg = 100 * (kcal * p.protein - pro * p.calories) / determinant;
    }

    // Validate calculated portions
    if (
        !Number.isFinite(pg) || pg>Number.MAX_SAFE_INTEGER/100 ||
        !Number.isFinite(cg) || cg>Number.MAX_SAFE_INTEGER/100 ||
        pg < -0.0000001 ||
        cg < -0.0000001
    ) {
        throw new Error(
            "These foods can’t meet both targets. Adjust your goal or clear protein for automatic portions."
        );
    }

    pg = Math.max(0, pg);
    cg = Math.max(0, cg);

    let meals = input.meals;
    let leftover = null;

    // Use ingredients already owned
    if (input.mode === "owned") {

        if (
            !Number.isFinite(input.owned) ||
            input.owned <= 0 ||
            pg < 0.001
        ) {
            throw new Error(
                "Enter a valid amount of protein available."
            );
        }

        meals = Math.floor(
            (input.owned + 0.00000001) / pg
        );

        if (meals < 1) {
            throw new Error(
                `One meal needs ${fmt(pg)} g of ${p.name}. Increase the available amount or adjust your targets.`
            );
        }

        leftover = Math.max(
            0,
            input.owned - meals * pg
        );
    }

    // Validate number of meals
    if (
        !Number.isInteger(meals) ||
        meals < 1 ||
        meals > 100
    ) {
        throw new Error(
            "Choose a batch of 1–100 meals."
        );
    }

    // Combine ingredients
    const items = [
        {
            key: protein,
            food: p,
            raw: pg
        },
        {
            key: carbs,
            food: c,
            raw: cg
        },
        ...extras
    ]
        .filter(item => item.raw > 0.00001)
        .map(item => {
            // Keep saved plans small and independent of future database changes.
            const { name, calories, protein, carbs, fat, cookingYield, instructions } = item.food;
            return {
                key: item.key,
                raw: item.raw,
                cooked: cookingYield === null ? null : item.raw * cookingYield,
                food: { name, calories, protein, carbs, fat, cookingYield, instructions,
                    weightBasis: item.food.weightBasis,
                    measureAfterCooking: item.food.yieldEstimate?.measureAfterCooking,
                    yieldEvidence: item.food.yieldEstimate?.evidence,
                    custom: !!item.food.custom, fdcId: item.food.nutritionSource?.fdcId }
            };
        });

    // Calculate nutrition totals
    const totals = {};

    for (const key of ["calories", "protein", "carbs", "fat"]) {

        totals[key] = items.reduce(
            (sum, item) =>
                sum + item.raw * item.food[key] / 100,
            0
        );
    }

    if (items.some(i=>i.cooked!==null && !positive(i.cooked*meals)) ||
        Object.values(totals).some(value=>!Number.isFinite(value*meals)))
        throw Error("Check the serving size and nutrition on your ingredient labels.");
    return {
        id: id(),
        name: items.filter(item => item.key === protein || item.key === carbs)
            .map(item => item.food.name).join(" + "),
        inputs: { ...input, proteinGoal: auto ? null : proteinGoal },
        meals,
        items,
        totals,
        leftover,

        ownedKey: input.mode === "owned"
            ? protein
            : null,

        actual: {}
    };
}

// Generate meal plan from form
function generateMealPlan(event) {

    event.preventDefault();

    if (!foods) {
        $("message").textContent =
            "Food database has not loaded yet.";

        return;
    }

    try {

        current = carryMethods(current, calculatePlan({

            mode: $("mode").checked ? "owned" : "goals",

            meals: num("meals"),

            calories: num("calories"),

            proteinGoal: $("proteinGoal").value === "" ? null : num("proteinGoal"),

            protein: $("protein").value,

            carbs: $("carbs").value,

            vegetables: selectedVegetables(),
            fat: $("fats").value,
            fatGrams: $("fats").value === "none"
                ? 0
                : num("fatGrams"),

            ownedUnit: $("ownedUnit").value,
            owned: num("owned") *
                ($("ownedUnit").value === "lb" ? LB : 1)

        }));
        combinedIds = [];
        $("message").textContent = "";
        logFoods(current);
        renderPlan();
        renderShopping();
        showResults();

    } catch (error) {

        $("message").textContent = error.message + (current ? " Previous meal unchanged." : "");
        $("message").scrollIntoView({block: "nearest"});
    }
}

function icon(name) {
    return `<svg aria-hidden="true"><use href="#i-${name}"/></svg>`;
}

function showResults() {
    const results = $("results");
    const page = $("pageScroll");
    results.focus({preventScroll: true});
    page.scrollTop += results.getBoundingClientRect().top - page.getBoundingClientRect().top - 16;
}

function macroCards(totals) {
    const fields = [
        ["Calories", "calories", "kcal"],
        ["Protein", "protein", "g"],
        ["Carbs", "carbs", "g"],
        ["Fat", "fat", "g"]
    ];
    return `<div class="macro-grid">${fields.map(([label, key, unit]) => `
        <div class="macro-card ${key}">
            <span>${label}</span>
            <strong>${fmt(totals[key], key === "calories" ? 0 : 1)}<small> ${unit}</small></strong>
        </div>`).join("")}</div>`;
}

function portionText(item, plan) {
    const actual = plan.actual[item.key];
    if (positive(actual)) return fmt(actual / plan.meals) + " g measured";
    if (item.cooked === null || item.food.measureAfterCooking) return "Weigh batch";
    if (item.food.yieldEvidence === "assumption") return fmt(item.raw) + " g as entered";
    const suffix = item.food.yieldEvidence === "unverified" ? " est. (unverified)" : " est.";
    return fmt(item.cooked) + " g" + suffix;
}

function renderPlan() {
    if (!current) return;
    if (!restoringSession) rememberPlan();
    const p = current;
    $("results").innerHTML = `
        <div class="panel">
            <p class="eyebrow">${p.meals} ${p.meals === 1 ? "meal" : "meals"} · Nutrition per meal</p>
            <h3>${esc(p.name)}</h3>
            ${macroCards(p.totals)}
            ${adjustmentPanel(p)}
            ${targetReport(p)}
            ${p.items.some(i=>i.raw>750 || i.cooked>900) || p.items.reduce((s,i)=>s+i.cooked,0)>1200 ? '<p role="alert">Large portion. Check the units and targets before cooking.</p>' : ""}
            ${p.inputs?.proteinGoal === null ? '<p class="muted">Auto portions · Remaining calories split 50/50 between the protein and carb sources.</p>' : ""}
            <details>
                <summary>Nutrition by ingredient · per meal</summary>
                ${p.items.map(ingredientDetails).join("")}
            </details>
            ${batchSummary(p)}
            <h3>Portions per meal</h3>
            ${p.items.map(item => `
                <div class="row">
                    <span>${esc(item.food.name)}
                        <br><small>${fmt(item.raw)} g · ${esc(item.food.weightBasis || "as entered")}</small>
                    </span>
                    <strong>${portionText(item, p)}${item.method?"<br><small>"+esc(item.method)+"</small>":""}</strong>
                </div>`).join("")}
            ${p.items.some(i => (i.cooked === null || i.food.measureAfterCooking) && !p.actual[i.key]) ?
                '<p class="muted">No verified yield for items marked “Weigh batch”. Enter finished weights below or divide each batch equally.</p>' : ""}

            ${p.leftover !== null ? `

                <p class="muted">

                    ${p.items.find(i => i.key === p.ownedKey)?.food.weightBasis?.startsWith("raw") ?
                        "Raw protein left over:" : "Protein source left over:"}
                    ${fmt(p.leftover)} g
                    (${fmt(p.leftover / LB, 2)} lb).

                    You already own the protein needed.

                </p>

            ` : ""}

            <p class="muted">
                Nutrition uses the listed input weights. Cooked portions are estimates unless measured.
                Water changes weight only. Discarded fat and juices can change nutrition. Count only oil eaten. Refrigerate within 2 hours (1 hour above 90°F).
            </p>

            <details>

                <summary>Adjust cooked weights</summary>

                <p class="muted">

                    Enter the total cooked weight of each
                    ingredient for all ${p.meals} meals.

                </p>

                ${p.items.map(item => `

                    <label for="actual-${item.key}">
                        ${esc(item.food.name)} (g)
                    </label>

                    <input
                        id="actual-${item.key}"
                        type="number"
                        min="0.01"
                        step="any"
                        placeholder="${item.cooked === null || item.food.measureAfterCooking ? "Batch grams" : fmt(item.cooked * p.meals, 0)}"
                        value="${esc(p.actual[item.key] ?? "")}"
                    >

                `).join("")}

                <button id="actualApply">
                    Update portions
                </button>

            </details>

            <details>

                <summary>Cooking instructions &amp; methods</summary>
                ${p.inputs?.mode==="advanced" ? "<p>Change methods in Advanced and recalculate to respect locks.</p>" :
                    p.items.map(i=>methodPicker(i.key,i.food,i.method)).join("")}

                <p class="muted">
                    Rinse fresh produce under running water unless labeled ready to eat.
                    Keep raw meat and fish separate from other ingredients.
                </p>

                <ol>

                    ${p.items.map(item => `

                        <li>
                            ${esc(item.food.name)}:
                            ${esc(cookText(item))}
                        </li>

                    `).join("")}

                    <li>

                        Divide each prepared ingredient into
                        ${p.meals} equal portions.

                    </li>

                    <li>

                        Refrigerate in shallow containers within two hours,
                        or one hour above 90°F.
                        Use refrigerated leftovers within
                        3–4 days or freeze extra portions. Reheat leftovers to 165°F (74°C).

                    </li>

                </ol>

            </details>

            <div class="actions">

                <button id="startPrep">Start meal prep</button>
                <button id="savePlan">
                    Save plan
                </button>

                <button class="secondary" id="toShopping">
                    Shopping list
                </button>

            </div>

        </div>

    `;

    for (const select of $("results").querySelectorAll("[data-method]")) {
        select.onchange=()=>{
            const item=p.items.find(i=>i.key===select.dataset.method);
            if (positive(p.actual[item.key])) {
                if (!confirm("Change cooking method and clear this ingredient’s measured weight?")) {
                    select.value=item.method || "";
                    return;
                }
                delete p.actual[item.key];
            }
            item.method=select.value;
            item.cooked=item.raw*yieldFor(item.key,item.food,item.method);
            renderPlan();
            showResults();
        };
    }
    bindAdjustments(p);
    // Update actual cooked portion sizes
    $("actualApply").onclick = () => {

        const actual = {};

        for (const item of p.items) {

            const field = $("actual-" + item.key);

            if (!field.checkValidity()) {
                field.reportValidity();
                return;
            }
            if (field.value !== "") {

                if (
                    !Number.isFinite(Number(field.value)) ||
                    Number(field.value) <= 0
                ) {
                    alert("Enter positive cooked weights.");
                    return;
                }

                actual[item.key] = Number(field.value);
            }
        }

        p.actual = actual;
        renderPlan();
        showResults();
    };

    $("startPrep").onclick=startPrep;
    // Save meal plan
    $("savePlan").onclick = () => {

        const copy = structuredClone(p);

        const index = saved.findIndex(
            plan => plan.id === p.id
        );

        const next = [...saved];
        if (index < 0) {

            next.unshift(copy);

        } else {

            next[index] = copy;
        }

        if (write("saved", next)) {
            saved = next;
            if (removed?.id===copy.id) removed=null;
            rememberPlan();

            $("savePlan").textContent = "Saved";
        }

        renderSaved();
    };

    // Open shopping page
    $("toShopping").onclick = () => {
        combinedIds = [];

        rememberPlan();
        navigate("shopping");
    };
}

// Format shopping weights
function weight(grams) {
    if(settings.units==="oz" && grams>=0.5) return fmt(grams*16/LB,2)+" oz";

    if (grams > 0 && grams < 0.5) return "Under 1 g";
    if (settings.units === "g" || (grams > 0 && grams < LB * 0.005)) {

        return `${fmt(grams, 0)} g`;
    }

    if (settings.units === "lb") {

        return `${fmt(grams / LB, 2)} lb`;
    }

    return `${fmt(grams / LB, 2)} lb · ${fmt(grams, 0)} g`;
}

// Recover the original form values, including plans saved before inputs were stored.
function restoreForm(plan) {
    if (plan.inputs?.mode === "advanced") {
        advancedDraft=plan.inputs;
        $("advanced").open=true;
        fillAdvanced({...plan.inputs,name:plan.name});
        return;
    }
    const input = isRecord(plan.inputs) ? plan.inputs : {};
    const find = category => plan.items.find(item => Object.hasOwn(foods[category], item.key));
    const protein = find("proteins");
    const carbs = find("carbs");
    const veg = plan.items.filter(item => extraFood(item.key) &&
        item.key !== input.protein && item.key !== input.carbs && item.key !== input.fat);
    const fat = find("fats");
    $("mode").checked = !!plan.ownedKey;
    $("goalsMode").checked = !plan.ownedKey;
    $("meals").value = plan.meals;
    $("calories").value = input.calories ?? Math.round(plan.totals.calories);
    $("proteinGoal").value = input.proteinGoal === null ? "" :
        input.proteinGoal ?? Math.round(plan.totals.protein);
    $("protein").value = input.protein ?? protein?.key ?? "";
    $("carbs").value = input.carbs ?? carbs?.key ?? "";
    $("vegRows").replaceChildren();
    for (const item of veg) addVegetable(item.key, item.raw, false);
    $("ingredientSearch").value = "";
    showMatches();
    const fatKey = input.fat ?? fat?.key;
    $("fats").value = Object.hasOwn(foods.fats, fatKey) ? fatKey : "none";

    $("fatGrams").value = fat?.raw ?? 10;
    if (plan.ownedKey && protein) {
        const grams = input.owned ?? protein.raw * plan.meals + plan.leftover;
        $("ownedUnit").value = input.ownedUnit === "lb" ? "lb" : "g";
        $("owned").value = $("ownedUnit").value === "lb" ? grams / LB : grams;
    }
    updateFields();
}

// Display saved meal plans
function renderSaved() {
    savedTools();
    const visible=visiblePlans($("savedQuery").value,$("savedSort").value);

    if (!saved.length) {
        $("savedList").innerHTML = `<div class="panel empty">
            ${icon("saved")}<h3>No saved plans yet</h3>
            <p class="muted">Create a meal plan and tap Save plan to keep it here.</p>
            <button id="startPlan">Go to planner</button></div>`;
        $("startPlan").onclick = () => navigate("planner");
        return;
    }
    $("savedList").innerHTML = `
        <button id="combine" disabled>Combine shopping lists</button>
        ${visible.length?"":"<p>No matching plans.</p>"}
        ${visible.map(plan => `
            <article class="panel savedCard">
                <label class="check">
                    <input type="checkbox" ${saved.length === 1 ? "hidden" : ""} data-select="${esc(plan.id)}">
                    <strong>${esc(plan.name)}</strong>
                </label>
                <p class="muted">${plan.meals} ${plan.meals === 1 ? "meal" : "meals"} · Nutrition per meal</p>
                ${macroCards(plan.totals)}
                <div class="actions">
                    <button data-open="${esc(plan.id)}">Open</button>
                    <button class="secondary" data-shop="${esc(plan.id)}">Shopping</button>
                    <button class="danger" data-delete="${esc(plan.id)}"
                        aria-label="Delete ${esc(plan.name)}">${icon("trash")}</button>
                </div>
                <details>
                    <summary>Manage plan</summary>
                    <div class="actions">
                    <button data-plan="${plan.id}" data-manage="edit">Edit</button>
                    <button data-plan="${plan.id}" data-manage="copy">Duplicate</button>
                    <button data-plan="${plan.id}" data-manage="star">${plan.favorite?"Unfavorite":"Favorite"}</button></div>
                    <form data-rename="${esc(plan.id)}">
                        <label>Plan name<input value="${esc(plan.name)}" maxlength="100" required></label>
                        <button>Save name</button>
                    </form>
                </details>
            </article>`).join("")}`;
    setupSelection();
    for (const button of $("savedList").querySelectorAll("[data-open], [data-shop]")) {
        button.onclick = () => {
            combinedIds = [];
            const key = button.dataset.open || button.dataset.shop;
            editing=null; $("cancelEdit").hidden=true;
            current = structuredClone(saved.find(plan => plan.id === key));
            restoreForm(current);
            const changed = current.items.some(item => labelChanged(item, current.inputs));
            $("message").textContent = changed
                ? "A custom ingredient changed or was deleted. Saved nutrition is unchanged. Review selections before regenerating." : "";
            renderPlan();
            navigate(button.dataset.shop ? "shopping" : "planner");
            if (button.dataset.open && !changed) showResults();
            else if (button.dataset.open) $("message").scrollIntoView({block:"start"});
        };
    }

    // Delete saved meal plan
    $("savedList")
        .querySelectorAll("[data-delete]")
        .forEach(button => {

            button.onclick = () => {

                if (!confirm("Delete this meal plan?")) {
                    return;
                }

                const next = saved.filter(

                    plan => plan.id !== button.dataset.delete

                );

                if (!write("saved", next)) return;
                removed=saved.find(p=>p.id===button.dataset.delete);
                saved = next;
                selectedPlans.delete(button.dataset.delete);
                combinedIds = combinedIds.filter(key => key !== button.dataset.delete);
                rememberPlan();
                renderShopping();

                renderSaved();
            };
        });
}

// Apply light or dark theme
function lightMode(theme,systemLight) {
    return theme==="light" || (theme==="system" && systemLight);
}
function applyTheme() {

    document.body.classList.toggle(

        "light",

        lightMode(settings.theme,matchMedia("(prefers-color-scheme: light)").matches)

    );
}

// Display grocery price inputs
function renderPrices() {

    $("prices").innerHTML = Object.values(foods)

        .flatMap(category => Object.entries(category))

        .map(([key, food]) => `

            <label for="price-${esc(key)}">

                ${esc(foodLabel(food))} ($/lb)

            </label>

            <input
                id="price-${esc(key)}"
                data-price="${esc(key)}"
                max="${Math.floor(Number.MAX_SAFE_INTEGER/100)}"
                type="number"
                min="0"
                step="0.01"
                placeholder="Not set"
                value="${settings.prices[key] ?? ""}"
            >

        `).join("");
}

// Keep hidden price inputs intact so edits survive searches.
function filterPrices() {
    const query = $("priceSearch").value.trim();
    const keys = query ? new Set(searchFoods(query).map(item => item.key)) : null;
    for (const field of $("prices").querySelectorAll("input")) {
        field.hidden = field.previousElementSibling.hidden = !!keys && !keys.has(field.dataset.price);
    }
    $("priceEmpty").hidden = !keys || keys.size > 0;
}

// Save user settings
function saveSettings() {

    if (!foods) return;

    const prices = {...settings.prices};

    for (const input of $("prices").querySelectorAll("input")) {

        if (!input.checkValidity()) {
            $("priceGroup").open = true;
            $("priceSearch").value = "";
            filterPrices();
            input.reportValidity();
            return;
        }
        if (input.value === "") { delete prices[input.dataset.price]; continue; }

        if (
            !input.checkValidity() ||
            !validPrice(Number(input.value))
        ) {

            alert("Enter valid nonnegative prices.");

            return;
        }

        prices[input.dataset.price] = Number(input.value);
    }

    const next = {

        units: $("units").value,

        theme: $("theme").value,
        haptics: $("haptics").checked,

        prices

    };

    if (!write("settings", next)) return;
    settings = next;
    applyTheme();
    if(current) renderPlan();
    renderShopping();
    $("saveSettings").textContent = "Saved";
    $("priceGroup").open = false;
    $("saveSettings").scrollIntoView({block: "nearest"});
}

// Navigation between pages
function navigate(page) {
    if (!$("prep").hidden) exitPrep();

    document.querySelectorAll(".page").forEach(section => {

        section.hidden = section.id !== page;
    });

    document.querySelectorAll("nav button").forEach(button => {

        button.classList.toggle(

            "active",

            button.dataset.page === page

        );

        if (button.dataset.page === page) {

            button.setAttribute("aria-current", "page");

        } else {

            button.removeAttribute("aria-current");
        }
    });

    if (page === "shopping") {

        renderShopping();
    }

    if (page === "saved") {

        renderSaved();
    }

    $("pageScroll").scrollTop = 0;
    const heading = $(page).querySelector("h2");
    heading.tabIndex = -1;
    heading.focus({preventScroll: true});
}

// Meal form event listener
$("mealForm").addEventListener(
    "submit",
    generateMealPlan
);

// Ingredient selection listeners
["goalsMode", "mode", "protein", "carbs", "fats"].forEach(key => {

    $(key).addEventListener(
        "change",
        updateFields
    );
});

$("settings").addEventListener("input", event => {
    if (event.target.closest("#labelForm") || event.target.id === "priceSearch") return;
    $("saveSettings").textContent = "Save preferences";
});

// Save settings listener
$("saveSettings").onclick = saveSettings;

// Navigation listeners
document.querySelectorAll("nav button").forEach(button => {

    button.onclick = () => {

        navigate(button.dataset.page);
    };
});

// Start application
loadFoods();

// Native keyboard resize and browser visual viewport changes finish after focus.
function revealField() {
    const field = document.activeElement;
    if (!field?.matches("input,select,textarea")) return;
    const area = $("pageScroll").getBoundingClientRect();
    const rect = field.getBoundingClientRect();
    const viewport = window.visualViewport;
    const bottom = Math.min(area.bottom, viewport ? viewport.height + viewport.offsetTop : area.bottom);
    if (rect.bottom > bottom - 12) $("pageScroll").scrollTop += rect.bottom - bottom + 20;
    else if (rect.top < area.top + 12) $("pageScroll").scrollTop += rect.top - area.top - 20;
}
if (typeof window !== "undefined") {
    window.visualViewport?.addEventListener("resize", revealField);
    window.addEventListener("resize", revealField);
    document.addEventListener("focusin", () => requestAnimationFrame(revealField));
}
