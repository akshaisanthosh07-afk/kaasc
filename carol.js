/* Carol collection: each day's collections and expenses during the Christmas carol, and the balance.
   Entries live in the "Carol Collection" tab of the Google Sheet. Their totals also show in the
   Club fund by themselves (fund.js), so carol money is never entered there as well.
   Uses globals from admin.js ($, getKey, currentTab) and common.js (callApi, escapeHtml, toast, DEMO_MODE). */
(() => {
  const STALE_MS = 30000; // reopening the tab after this long fetches fresh numbers
  const GENERAL_AREA = "No area given";
  const EXPENSE_TYPES = Array.isArray(CONFIG.CAROL_EXPENSE_TYPES) && CONFIG.CAROL_EXPENSE_TYPES.length
    ? CONFIG.CAROL_EXPENSE_TYPES : ["Food & refreshments", "Transport", "Sound & lights", "Other expense"];
  const IN_COLORS = ["#15803d", "#0284c7", "#059669", "#0891b2", "#4f46e5", "#16a34a", "#0d9488", "#7c3aed"];
  const OUT_COLORS = ["#dc2626", "#ea580c", "#d97706", "#db2777", "#9333ea", "#b45309", "#e11d48", "#c2410c"];

  const carol = {
    loaded: false, loading: false, loadedAt: 0,
    entries: [],      // { id, date: "2026-12-24", type: "in" | "out", category, note, amount }
    season: "",       // "2026" = Christmas 2026 (Nov 2026 – Feb 2027), "all" = every season; "" = pick the latest
    type: "all", query: "", category: "", catType: "",
    editing: null,
  };

  /* ---------- Helpers ---------- */
  const rupees = (n) => "₹" + Math.round(n).toLocaleString("en-IN");
  const signed = (n) => (n < 0 ? "−" : "") + rupees(Math.abs(n));
  const todayKey = () => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  };
  const toDate = (key) => { const [y, m, d] = key.split("-").map(Number); return new Date(y, m - 1, d); };
  const dayLabel = (key) => toDate(key).toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short", year: "numeric" });
  const shortDay = (key) => toDate(key).toLocaleDateString("en-IN", { day: "numeric", month: "short" });
  const errMsg = (err) => (err.message === "Failed to fetch" ? "Network error. Check your connection." : err.message);
  const needUpdate = "Update the Google Apps Script code to switch on the Carol tab (see README).";
  /** The Christmas a date belongs to: January and February count with the December before. */
  const seasonOf = (date) => { const y = Number(date.slice(0, 4)), m = Number(date.slice(5, 7)); return String(m <= 2 ? y - 1 : y); };
  const inSeason = (e) => carol.season === "all" || seasonOf(e.date) === carol.season;
  const catOf = (e) => (e.type === "in" ? e.category || GENERAL_AREA : e.category);

  function colorOf(type, cat) {
    const list = type === "in" ? [] : EXPENSE_TYPES;
    const palette = type === "in" ? IN_COLORS : OUT_COLORS;
    let i = list.indexOf(cat);
    if (i < 0) i = [...cat].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);
    return palette[i % palette.length];
  }

  function totals(list) {
    let collected = 0, spent = 0;
    for (const e of list) e.type === "in" ? (collected += e.amount) : (spent += e.amount);
    return { collected, spent, net: collected - spent };
  }

  /** Per-day totals, oldest first, with the running balance after each day. */
  function days(list) {
    const map = new Map();
    for (const e of [...list].sort((a, b) => a.date.localeCompare(b.date))) {
      if (!map.has(e.date)) map.set(e.date, { date: e.date, collected: 0, spent: 0 });
      const d = map.get(e.date);
      e.type === "in" ? (d.collected += e.amount) : (d.spent += e.amount);
    }
    let run = 0;
    return [...map.values()].map((d) => { run += d.collected - d.spent; return { ...d, balance: run }; });
  }

  /* ---------- Loading ---------- */
  async function load({ silent = false } = {}) {
    const key = getKey();
    if (carol.loading || !key) return false;
    carol.loading = true;
    if (!carol.loaded) renderLoading();
    try {
      const res = await callApi({ action: "carol", key });
      if (!res.ok) throw new Error(res.error || "Could not load the carol collection.");
      carol.entries = (res.entries || []).map((e) => ({
        id: String(e.id), date: String(e.date || ""), type: e.type === "out" ? "out" : "in",
        category: String(e.category || ""), note: String(e.note || ""), amount: Number(e.amount) || 0,
      })).filter((e) => /^\d{4}-\d{2}-\d{2}$/.test(e.date));
      carol.loaded = true;
      carol.loadedAt = Date.now();
      render();
      return true;
    } catch (err) {
      const msg = errMsg(err);
      if (/admin key/i.test(msg)) { toast(msg, "error"); $("logoutBtn").click(); return false; }
      if (!silent) toast(/unknown action/i.test(msg) ? needUpdate : msg, "error");
      if (!carol.loaded) renderError(msg);
      return false;
    } finally {
      carol.loading = false;
    }
  }

  /* ---------- Rendering ---------- */
  const list = $("carolList");

  function render() {
    if (!carol.loaded) return;
    renderSeasons();
    const shown = carol.entries.filter(inSeason);
    const t = totals(shown);
    const dayRows = days(shown);

    const bal = $("cBalance");
    bal.textContent = signed(t.net);
    bal.classList.toggle("neg", t.net < 0);
    $("cBalanceSub").textContent = t.net < 0
      ? "Spent more than collected. Check for a missing collection."
      : `${rupees(t.collected)} collected − ${rupees(t.spent)} spent`;

    $("cIn").textContent = rupees(t.collected);
    $("cOut").textContent = rupees(t.spent);
    const pct = t.collected ? Math.min(100, Math.round((t.spent / t.collected) * 100)) : t.spent ? 100 : 0;
    $("cSpentBar").style.width = pct + "%";
    $("cSpentBar").classList.toggle("over", t.spent > t.collected);
    $("cSpentText").textContent = !t.collected && !t.spent ? "No money in or out"
      : t.spent > t.collected ? "Spent more than collected" : `${pct}% of the collection spent`;
    const net = $("cNet");
    net.textContent = (t.net > 0 ? "+" : "") + signed(t.net);
    net.className = t.net < 0 ? "neg" : t.net > 0 ? "pos" : "";

    const outDays = dayRows.filter((d) => d.collected > 0);
    const best = outDays.reduce((b, d) => (!b || d.collected > b.collected ? d : b), null);
    $("cDays").textContent = outDays.length;
    $("cAvg").textContent = outDays.length ? rupees(t.collected / outDays.length) : "₹0";
    $("cBest").textContent = best ? `${shortDay(best.date)} · ${rupees(best.collected)}` : "–";

    renderBreakdown("in", shown, $("cAreaList"), $("cAreaTotal"), t.collected);
    renderBreakdown("out", shown, $("cExpList"), $("cExpTotal"), t.spent);
    renderList(shown, dayRows);
    $("carolSync").textContent = (DEMO_MODE ? "Demo data on this device" : "Saved in the Carol Collection tab of the Google Sheet")
      + ` · updated ${new Date(carol.loadedAt).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })}`;
  }

  /** Season menu: each Christmas with entries (plus this one), newest first, then All seasons. */
  function renderSeasons() {
    const sel = $("carolSeason");
    const seasons = new Set(carol.entries.map((e) => seasonOf(e.date)));
    seasons.add(seasonOf(todayKey()));
    const sorted = [...seasons].sort().reverse();
    if (!carol.season || (carol.season !== "all" && !seasons.has(carol.season))) {
      // open on the newest season that has entries, else this one
      carol.season = [...new Set(carol.entries.map((e) => seasonOf(e.date)))].sort().reverse()[0] || seasonOf(todayKey());
    }
    const opts = sorted.map((y) => [y, `Christmas ${y}`]);
    if (sorted.length > 1) opts.push(["all", "All seasons"]);
    if (!opts.some(([v]) => v === carol.season)) carol.season = sorted[0];
    sel.innerHTML = opts.map(([v, t]) => `<option value="${v}">${escapeHtml(t)}</option>`).join("");
    sel.value = carol.season;
  }

  function renderBreakdown(type, shown, el, totalEl, total) {
    totalEl.textContent = rupees(total);
    const byCat = new Map();
    for (const e of shown) if (e.type === type) byCat.set(catOf(e), (byCat.get(catOf(e)) || 0) + e.amount);
    if (!byCat.size) {
      el.innerHTML = `<p class="fb-empty">${type === "in" ? "No collections" : "No expenses"} in this season yet.
        <button type="button" class="link-btn" data-cadd="${type}">Add ${type === "in" ? "a collection" : "an expense"}</button></p>`;
      return;
    }
    el.innerHTML = [...byCat].sort((a, b) => b[1] - a[1]).map(([cat, amt]) => {
      const pct = total ? (amt / total) * 100 : 0;
      const on = carol.category === cat && carol.catType === type;
      return `<button type="button" class="fb-row${on ? " on" : ""}" data-cat="${escapeHtml(cat)}" data-type="${type}" aria-pressed="${on}"
          title="Show only ${escapeHtml(cat)}">
        <span class="fb-dot" style="background:${colorOf(type, cat)}"></span>
        <span class="fb-name">${escapeHtml(cat)}</span>
        <span class="fb-amt">${rupees(amt)}</span>
        <span class="fb-pct">${pct < 1 && pct > 0 ? "<1" : Math.round(pct)}%</span>
        <span class="fb-bar"><span style="width:${pct.toFixed(1)}%;background:${colorOf(type, cat)}"></span></span>
      </button>`;
    }).join("");
  }

  function renderList(shown, dayRows) {
    const q = carol.query.trim().toLowerCase();
    const rows = shown
      .filter((e) => carol.type === "all" || e.type === carol.type)
      .filter((e) => !carol.category || (e.type === carol.catType && catOf(e) === carol.category))
      .filter((e) => !q || catOf(e).toLowerCase().includes(q) || e.note.toLowerCase().includes(q) || String(e.amount).includes(q))
      .sort((a, b) => b.date.localeCompare(a.date) || (a.type === b.type ? b.amount - a.amount : a.type === "in" ? -1 : 1));

    const chip = $("carolCatChip");
    chip.hidden = !carol.category;
    if (carol.category) chip.innerHTML = `${escapeHtml(carol.category)} <span aria-hidden="true">×</span><span class="sr-only">Clear filter</span>`;

    const empty = !rows.length;
    $("carolEmpty").hidden = !empty;
    list.hidden = empty;
    if (empty) {
      const none = !shown.length;
      $("carolEmptyTitle").textContent = none ? "No carol entries yet" : "Nothing matches";
      $("carolEmptyText").textContent = none
        ? "Add each day's collection and expenses to see the balance."
        : "Try another season, type or search.";
      return;
    }

    // One card per day: that day's in and out, and the balance after it (whole season, not just the filter)
    const byDay = new Map(dayRows.map((d) => [d.date, d]));
    const groups = new Map();
    for (const r of rows) {
      if (!groups.has(r.date)) groups.set(r.date, []);
      groups.get(r.date).push(r);
    }
    list.innerHTML = [...groups].map(([date, items]) => {
      const d = byDay.get(date) || { collected: 0, spent: 0, balance: 0 };
      const dayNet = d.collected - d.spent;
      return `<div class="fl-group carol-day">
        <div class="fl-head">
          <strong>${escapeHtml(dayLabel(date))}${date === todayKey() ? ' <span class="fb-auto">Today</span>' : ""}</strong>
          <span>${d.collected ? `<b class="pos">+${rupees(d.collected)}</b>` : ""}${d.spent ? `<b class="neg">−${rupees(d.spent)}</b>` : ""}</span>
        </div>
        ${items.map(lineHtml).join("")}
        <div class="cd-foot">
          <span>Day ${dayNet < 0 ? "loss" : "net"} <b class="${dayNet < 0 ? "neg" : "pos"}">${dayNet > 0 ? "+" : ""}${signed(dayNet)}</b></span>
          <span>Balance after this day <b class="${d.balance < 0 ? "neg" : ""}">${signed(d.balance)}</b></span>
        </div>
      </div>`;
    }).join("");
  }

  function lineHtml(e) {
    const inc = e.type === "in";
    const title = inc ? (e.category ? `Collection · ${e.category}` : "Collection") : e.category;
    return `<button type="button" class="fl-row ${inc ? "in" : "out"}" data-cedit="${escapeHtml(e.id)}" title="Edit this entry">
      <span class="fl-ic" style="--c:${colorOf(e.type, catOf(e))}" aria-hidden="true">
        <svg viewBox="0 0 24 24">${inc ? '<path d="M12 19V5M5 12l7 7 7-7"/>' : '<path d="M12 5v14M5 12l7-7 7 7"/>'}</svg>
      </span>
      <span class="fl-text"><strong>${escapeHtml(title)}</strong>${e.note ? `<small>${escapeHtml(e.note)}</small>` : ""}</span>
      <span class="fl-amt">${inc ? "+" : "−"}${rupees(e.amount)}</span>
      <svg class="fl-go" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16v4ZM14 6l4 4"/></svg>
    </button>`;
  }

  function renderLoading() {
    $("carolEmpty").hidden = true;
    list.hidden = false;
    list.innerHTML = Array.from({ length: 5 }, () => `<div class="crow skeleton-row"><span class="sk sk-av"></span><span class="sk sk-line"></span><span class="sk sk-ctrl"></span></div>`).join("");
  }

  function renderError(msg) {
    list.hidden = true;
    $("carolEmpty").hidden = false;
    $("carolEmptyTitle").textContent = "Couldn't load the carol collection";
    $("carolEmptyText").textContent = /unknown action/i.test(msg) ? needUpdate.replace("(see README).", "(see README), then press Refresh.") : msg + " Press Refresh to try again.";
    $("carolSync").textContent = "Not loaded";
  }

  /* ---------- Controls ---------- */
  $("carolSeason").addEventListener("change", (e) => { carol.season = e.target.value; carol.category = ""; render(); });
  $("carolSearch").addEventListener("input", (e) => { carol.query = e.target.value; render(); });
  const syncTypeBtns = () => document.querySelectorAll("#carolPanel [data-ctype]").forEach((x) => x.setAttribute("aria-pressed", x.dataset.ctype === carol.type));
  document.querySelectorAll("#carolPanel [data-ctype]").forEach((b) => b.addEventListener("click", () => {
    carol.type = b.dataset.ctype;
    syncTypeBtns();
    render();
  }));
  $("carolCatChip").addEventListener("click", () => { carol.category = ""; render(); });

  $("carolView").addEventListener("click", (e) => {
    const add = e.target.closest("[data-cadd]");
    if (add) return openDialog(null, add.dataset.cadd);
    const cat = e.target.closest(".fb-row");
    if (cat) {
      const same = carol.category === cat.dataset.cat && carol.catType === cat.dataset.type;
      carol.category = same ? "" : cat.dataset.cat;
      carol.catType = same ? "" : cat.dataset.type;
      render();
      if (carol.category) $("carolPanel").scrollIntoView({ behavior: "smooth", block: "start" });
      return;
    }
    const edit = e.target.closest("[data-cedit]");
    if (edit) openDialog(carol.entries.find((x) => x.id === edit.dataset.cedit) || null);
  });

  $("carolRefresh").addEventListener("click", async () => {
    const btn = $("carolRefresh");
    btn.disabled = true;
    if (await load()) toast("Carol collection updated", "success");
    btn.disabled = false;
  });

  $("carolExport").addEventListener("click", () => {
    const shown = carol.entries.filter(inSeason).sort((a, b) => a.date.localeCompare(b.date) || (a.type === "in" ? -1 : 1));
    if (!shown.length) return toast("Nothing to export", "error");
    const cell = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const t = totals(shown);
    const rows = [
      ["Date", "Type", "Area / expense type", "Note", "Collected", "Spent"],
      ...shown.map((e) => [e.date, e.type === "in" ? "Collection" : "Expense", e.category, e.note,
        e.type === "in" ? e.amount : "", e.type === "out" ? e.amount : ""]),
      ["", "", "", "TOTAL", t.collected, t.spent],
      ["", "", "", "BALANCE", t.net, ""],
      [],
      ["Day", "Collected", "Spent", "Day net", "Balance after the day"],
      ...days(shown).map((d) => [d.date, d.collected, d.spent, d.collected - d.spent, d.balance]),
    ];
    const csv = "\uFEFF" + rows.map((r) => r.map(cell).join(",")).join("\r\n");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    a.download = `${CONFIG.ID_PREFIX}-carol-${carol.season === "all" ? "all-seasons" : carol.season}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  });

  /* ---------- Add / edit dialog ---------- */
  const dlg = $("carolDialog");
  let dlgType = "in", dlgCat = "", deleteArmed = false;
  const isOther = (c) => /^other\b/i.test(String(c || "").trim());

  function showOther(focus = false) {
    const on = dlgType === "out" && isOther(dlgCat);
    $("cdOtherWrap").hidden = !on;
    if (on && focus) $("cdOther").focus();
  }

  function setType(type, keepCat = false) {
    dlgType = type;
    dlg.querySelectorAll(".fd-type-btn").forEach((b) => b.setAttribute("aria-checked", b.dataset.type === type));
    dlg.classList.toggle("is-expense", type === "out");
    $("cdAreaField").hidden = type !== "in";
    $("cdCatField").hidden = type !== "out";
    const cats = [...EXPENSE_TYPES];
    $("cdOther").value = "";
    if (type === "out" && keepCat && dlgCat && !cats.includes(dlgCat)) {
      // a type typed in by hand: show it under "Other", ready to change
      const other = cats.find(isOther);
      if (other) { $("cdOther").value = dlgCat; dlgCat = other; }
      else cats.unshift(dlgCat);
    }
    if (type === "out" && (!keepCat || !cats.includes(dlgCat))) dlgCat = "";
    $("cdCats").innerHTML = cats.map((c) => `<button type="button" role="radio" class="fd-cat" data-cat="${escapeHtml(c)}"
      aria-checked="${c === dlgCat}" style="--c:${colorOf("out", c)}">${escapeHtml(c)}</button>`).join("");
    showOther();
    if (!carol.editing) $("carolDlgTitle").textContent = type === "out" ? "Add carol expense" : "Add carol collection";
  }

  function openDialog(entry, type = "in") {
    carol.editing = entry;
    deleteArmed = false;
    // areas used before, for quick picking
    const areas = [...new Set(carol.entries.filter((e) => e.type === "in" && e.category).map((e) => e.category))].sort();
    $("cdAreaList").innerHTML = areas.map((a) => `<option value="${escapeHtml(a)}"></option>`).join("");
    dlgCat = entry && entry.type === "out" ? entry.category : "";
    setType(entry ? entry.type : type, true);
    $("carolDlgTitle").textContent = entry ? "Edit carol entry" : type === "out" ? "Add carol expense" : "Add carol collection";
    $("cdArea").value = entry && entry.type === "in" ? entry.category : "";
    $("cdAmount").value = entry ? String(entry.amount) : "";
    $("cdDate").value = entry ? entry.date : todayKey();
    $("cdNote").value = entry ? entry.note : "";
    $("cdError").textContent = "";
    $("cdAmountField").classList.remove("is-invalid");
    $("cdCatField").classList.remove("is-invalid");
    const del = $("cdDelete");
    del.hidden = !entry;
    del.textContent = "Delete this entry";
    del.classList.remove("armed");
    setSaving(false);
    dlg.showModal();
    $("cdAmount").focus();
  }

  function setSaving(on, label) {
    const btn = $("cdSave");
    btn.disabled = on;
    btn.classList.toggle("loading", on);
    btn.querySelector(".btn-label").textContent = on ? label || "Saving…" : "Save";
    $("cdDelete").disabled = on;
  }

  dlg.querySelectorAll(".fd-type-btn").forEach((b) => b.addEventListener("click", () => {
    if (b.dataset.type !== dlgType) setType(b.dataset.type);
  }));
  $("cdCats").addEventListener("click", (e) => {
    const c = e.target.closest(".fd-cat");
    if (!c) return;
    dlgCat = c.dataset.cat;
    $("cdCats").querySelectorAll(".fd-cat").forEach((x) => x.setAttribute("aria-checked", x === c));
    $("cdCatField").classList.remove("is-invalid");
    $("cdError").textContent = "";
    showOther(true);
  });
  $("cdOther").addEventListener("input", () => { $("cdCatField").classList.remove("is-invalid"); $("cdError").textContent = ""; });
  $("cdAmount").addEventListener("input", (e) => {
    e.target.value = e.target.value.replace(/[^\d]/g, "").slice(0, 7);
    $("cdAmountField").classList.remove("is-invalid");
    $("cdError").textContent = "";
  });
  $("cdCancel").addEventListener("click", () => dlg.close());
  dlg.addEventListener("click", (e) => { if (e.target === dlg) dlg.close(); });

  $("carolForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const amount = Number($("cdAmount").value);
    const date = $("cdDate").value;
    const otherText = $("cdOther").value.replace(/\s+/g, " ").trim();
    let err = "";
    if (!amount || amount <= 0) { err = "Enter the amount."; $("cdAmountField").classList.add("is-invalid"); }
    else if (dlgType === "out" && !dlgCat) { err = "Choose the type of expense."; $("cdCatField").classList.add("is-invalid"); }
    else if (dlgType === "out" && isOther(dlgCat) && !otherText) {
      err = "Type what the expense was for."; $("cdCatField").classList.add("is-invalid"); $("cdOther").focus();
    }
    else if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) err = "Choose the date.";
    if (err) { $("cdError").textContent = err; return; }

    const category = dlgType === "in" ? $("cdArea").value.replace(/\s+/g, " ").trim() : isOther(dlgCat) ? otherText : dlgCat;
    const editing = carol.editing;
    const entry = { id: editing?.id || "", type: dlgType, category, amount, date, note: $("cdNote").value.trim() };
    setSaving(true);
    try {
      const res = await callApi({ action: "saveCarol", key: getKey(), entry });
      if (!res.ok) throw new Error(res.error || "Could not save.");
      entry.id = res.id || entry.id;
      const i = carol.entries.findIndex((x) => x.id === entry.id);
      if (i >= 0) carol.entries[i] = entry; else carol.entries.push(entry);
      dlg.close();
      // show the new entry: switch to its season and a type that includes it
      if (!inSeason(entry)) carol.season = seasonOf(entry.date);
      if (carol.type !== "all" && carol.type !== entry.type) { carol.type = "all"; syncTypeBtns(); }
      render();
      window.dispatchEvent(new CustomEvent("carol:changed"));
      toast(`${entry.type === "in" ? "Collection" : "Expense"} of ${rupees(amount)} ${editing ? "updated" : "added"}`, "success");
    } catch (ex) {
      const msg = errMsg(ex);
      $("cdError").textContent = /unknown action/i.test(msg) ? needUpdate : msg;
      if (/admin key/i.test(msg)) { dlg.close(); $("logoutBtn").click(); }
    } finally {
      setSaving(false);
    }
  });

  // Delete asks twice: the first tap arms it
  $("cdDelete").addEventListener("click", async () => {
    const del = $("cdDelete");
    if (!deleteArmed) {
      deleteArmed = true;
      del.textContent = "Tap again to delete permanently";
      del.classList.add("armed");
      return;
    }
    const entry = carol.editing;
    if (!entry) return;
    setSaving(true, "Deleting…");
    try {
      const res = await callApi({ action: "deleteCarol", key: getKey(), id: entry.id });
      if (!res.ok) throw new Error(res.error || "Could not delete.");
      carol.entries = carol.entries.filter((x) => x.id !== entry.id);
      dlg.close();
      render();
      window.dispatchEvent(new CustomEvent("carol:changed"));
      toast("Entry deleted", "success");
    } catch (ex) {
      $("cdError").textContent = errMsg(ex);
    } finally {
      setSaving(false);
    }
  });

  /* ---------- Wiring to the dashboard ---------- */
  window.addEventListener("admin:tab", (e) => {
    if (e.detail !== "carol") return;
    if (!carol.loaded) load();
    else if (Date.now() - carol.loadedAt > STALE_MS) load({ silent: true });
  });
  window.addEventListener("admin:logout", () => {
    Object.assign(carol, { loaded: false, entries: [], loadedAt: 0, season: "", category: "", catType: "" });
    list.innerHTML = "";
    if (dlg.open) dlg.close();
    $("carolSync").textContent = "Loading…";
  });
  // admin.js may have opened this tab (from #carol) before this file loaded
  if (currentTab === "carol" && getKey()) load();
})();
