"use strict";

let combinedIds = [];
const selectedPlans = new Set();

function aggregate(plans) {
    const byKey = new Map();
    for (const plan of Array.isArray(plans) ? plans : [plans]) {
        if (!plan) continue;
        for (const item of plan.items) {
            const {key} = item;
            const row = byKey.get(key) || {key, name: foodLabel(item.food), grams: 0, owned: 0};
            const grams = item.raw * plan.meals;
            row.grams += grams;
            if (plan.ownedKey === key) row.owned += grams;
            byKey.set(key, row);
        }
    }
    return [...byKey.values()];
}

function shoppingSummary(plans, prices) {
    const items = aggregate(plans);
    const meals = plans.reduce((sum, plan) => sum + plan.meals, 0);
    let cost = 0, missing = 0, priced = 0;
    for (const item of items) {
        item.needed = Math.max(0, item.grams - item.owned);
        if (!item.needed) continue;
        const price = prices[item.key];
        if (Number.isFinite(price) && price >= 0) {
            cost += item.needed / LB * price;
            priced++;
        } else missing++;
    }
    const title = plans.map(p => p.name).join(" + ");
    const total = missing && !priced ? "No grocery prices entered" :
        (missing ? "Priced subtotal" : "Estimated cost") + " $" + fmt(cost, 2);
    return {title, items, meals, cost, missing, priced, total};
}

function shoppingText(summary, marked) {
    const lines = ["MacroPrep · " + summary.title, summary.meals + " meals · use the listed weight basis"];
    for (const item of summary.items) {
        const check = marked[item.key] ? "[x]" : "[ ]";
        const owned = item.owned ? " (owned: " + weight(item.owned) + ")" : "";
        lines.push(check + " " + item.name + " — " + weight(item.needed) + owned);
    }
    lines.push(summary.total);
    if (summary.missing) lines.push(summary.missing + " unpriced item(s)");
    return lines.join("\n");
}

async function exportList(text, share, api) {
    try {
        if (share && api.share) {
            await api.share({title: "MacroPrep shopping list", text});
            return "Shared";
        }
        if (api.clipboard?.writeText) {
            await api.clipboard.writeText(text);
            return share ? "Sharing unavailable. Copied instead." : "Copied";
        }
    } catch (error) {
        if (error.name === "AbortError" || error.message === "Share canceled") return "Sharing canceled";
    }
    return "manual";
}

function renderShopping() {
    const plans = combinedIds.length ? saved.filter(p => combinedIds.includes(p.id)) :
        current ? [current] : [];
    const summary = shoppingSummary(plans, settings.prices);
    const {title, items, meals, total, priced, cost, missing} = summary;
    const scope = plans.map(p => p.id).sort().join(":");
    let marked = isRecord(checked[scope]) ? checked[scope] : {};
    const list = $("groceryList");
    if (!items.length) {
        list.innerHTML = `<div class="panel empty">${icon("shopping")}
            <h3>Your list is empty</h3>
            <p class="muted">Create a plan or open a saved one to see what to buy.</p>
            <button id="goPlanner">Go to planner</button>
            ${saved.length ? '<button class="secondary" id="goSaved">View saved plans</button>' : ""}</div>`;
        if (saved.length) $("goSaved").onclick = () => navigate("saved");
        $("goPlanner").onclick = () => navigate("planner");
        return;
    }
    list.innerHTML = `<div class="panel">
        <p class="eyebrow">${plans.length} ${plans.length === 1 ? "plan" : "plans"} · ${meals} ${meals === 1 ? "meal" : "meals"}</p>
        <h3>${esc(title)}</h3>
        <div class="listTools">
            <strong id="progress" aria-live="polite"></strong>
            <button id="resetChecks">Clear checks</button>
        </div>
        ${items.map(item => `
            <div class="row">
                <label class="check ${marked[item.key] ? "checked" : ""}">
                    <input type="checkbox" data-key="${esc(item.key)}" ${marked[item.key] ? "checked" : ""}>
                    <span>${esc(item.name)}
                    ${item.owned ? `<br><small>Already owned: ${weight(item.owned)}</small>` : ""}</span>
                </label>
                <strong>${weight(item.needed)}</strong>
            </div>`).join("")}
        <p class="muted">Amounts are edible weights in the listed form. Allow for trimming, draining and package size. Prices must match that form.</p>
        ${plans.length > 1 && items.some(i => i.owned) ?
            '<p class="muted">Each plan assumes its own supply of owned protein. Check your total stock.</p>' : ""}
        ${priced || !missing ? `<h3 class="total">${total}</h3>` : ""}
        ${missing ? `<p class="muted">${missing} unpriced ${missing === 1 ? "ingredient" : "ingredients"}. Add prices in Settings.</p>` : ""}
        ${priced ? `<p>Priced ingredients per meal: $${fmt(cost / meals, 2)}</p>` : ""}
        <div class="actions">
            <button id="copyList">${icon("copy")} Copy list</button><button id="shareList" class="secondary">${icon("share")} Share</button>

        </div>
        <p role="status" id="exportStatus"></p>
        <textarea rows="8" aria-label="Shopping list text" id="manualList" readonly hidden></textarea>
    </div>`;

    // Update rows in place so a checkmark never moves keyboard focus.
    const boxes = list.querySelectorAll("[data-key]");
    function updateChecks() {
        for (const field of boxes) {
            field.checked = !!marked[field.dataset.key];
            field.closest("label").classList.toggle("checked", field.checked);
        }
        const count = items.filter(item => marked[item.key]).length;
        $("progress").textContent = count + " of " + items.length + " checked";
        $("manualList").hidden = true;
        $("exportStatus").textContent = "";
    }
    updateChecks();
    for (const field of boxes) {
        field.onchange = () => {
            const next = {...checked, [scope]: {...marked, [field.dataset.key]: field.checked}};
            if (write("checked", next)) checked = next;
            marked = checked[scope] || {};
            updateChecks();
        };
    }
    $("resetChecks").onclick = () => {
        clearChecks(scope);
        marked = checked[scope] || {};
        updateChecks();
    };
    async function send(share) {
        const text = shoppingText(summary, marked);
        const status = $("exportStatus");
        const field = $("manualList");
        const nativeShare = globalThis.Capacitor?.Plugins?.Share;
        const api = nativeShare ? {
            share: options => nativeShare.share(options),
            clipboard: navigator.clipboard
        } : navigator;
        const result = await exportList(text, share, api);
        field.hidden = result !== "manual";
        status.textContent = field.hidden ? result : "Select the text below to copy it.";
        if (!field.hidden) {
            field.value = text;
            field.select();
        }
    }
    $("copyList").onclick = () => send(false);
    $("shareList").onclick = () => send(true);
}

function clearChecks(scope, removePlan = false) {
    const next = {...checked};
    for (const key of Object.keys(next)) {
        if (key === scope || (removePlan && key.split(":").includes(scope))) delete next[key];
    }
    if (write("checked", next)) checked = next;
}

function renamePlan(key, name) {
    name = name.trim();
    if (!name || name.length > 100) return false;
    const next = saved.map(p => p.id === key ? {...p, name} : p);
    if (!write("saved", next)) return false;
    saved = next;
    if (current?.id === key) {
        current.name = name;
        renderPlan();
    }
    return true;
}

function setupSelection() {
    const button = $("combine");
    function update() {
        button.disabled = selectedPlans.size < 2;
        button.hidden = saved.length < 2;
        button.textContent = !selectedPlans.size ? "Select plans to combine shopping lists" :
            selectedPlans.size === 1 ? "Select one more plan" : "Shop for " + selectedPlans.size + " plans";
    }
    for (const box of $("savedList").querySelectorAll("[data-select]")) {
        box.checked = selectedPlans.has(box.dataset.select);
        box.onchange = () => {
            if (box.checked) selectedPlans.add(box.dataset.select);
            else selectedPlans.delete(box.dataset.select);
            update();
        };
    }
    update();
    button.onclick = () => {
        combinedIds = [...selectedPlans];
        navigate("shopping");
    };
    for (const form of $("savedList").querySelectorAll("[data-rename]")) {
        form.onsubmit = event => {
            event.preventDefault();
            const input = form.querySelector("input");
            if (!input.value.trim()) { input.value = ""; input.reportValidity(); return; }
            if (renamePlan(form.dataset.rename, input.value)) renderSaved();
        };
    }
}
