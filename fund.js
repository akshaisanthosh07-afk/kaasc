/* Club fund: income, expenses and balance. Entries live in the "Club Fund" tab of the Google Sheet;
   monthly collection income is added automatically from the "Monthly Collection" tab, and carol
   collections and expenses from the "Carol Collection" tab (one line of each per month).
   Uses globals from admin.js ($, getKey, currentTab) and common.js (callApi, escapeHtml, toast, DEMO_MODE). */
(() => {
  const COLLECTION_CAT = "Monthly collection";
  const CAROL_IN_CAT = "Carol collection";
  const CAROL_OUT_CAT = "Carol expenses";
  const AUTO_CATS = [COLLECTION_CAT, CAROL_IN_CAT, CAROL_OUT_CAT];
  const STALE_MS = 30000; // reopening the tab after this long fetches fresh numbers
  const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  const INCOME_TYPES = Array.isArray(CONFIG.FUND_INCOME_TYPES) && CONFIG.FUND_INCOME_TYPES.length
    ? CONFIG.FUND_INCOME_TYPES : ["Sponsorship", "Donation", "Other income"];
  const EXPENSE_TYPES = Array.isArray(CONFIG.FUND_EXPENSE_TYPES) && CONFIG.FUND_EXPENSE_TYPES.length
    ? CONFIG.FUND_EXPENSE_TYPES : ["Equipment", "Travel", "Other expense"];
  // Colour per category: income in greens and blues, expenses in warm colours
  const INCOME_COLORS = ["#0284c7", "#059669", "#0891b2", "#4f46e5", "#16a34a", "#0d9488", "#7c3aed", "#2563eb"];
  const EXPENSE_COLORS = ["#dc2626", "#ea580c", "#d97706", "#db2777", "#9333ea", "#b45309", "#e11d48", "#c2410c", "#a21caf"];

  const fund = {
    loaded: false, loading: false, loadedAt: 0,
    entries: [],        // { id, date: "2026-12-24", type: "income" | "expense", category, note, amount }
    collection: { months: [], totals: {}, paid: {} },
    carol: [],          // [{ month: "2026-12", collected, spent, lastIn, lastOut, days, expenses }] from the Carol tab
    period: "all",      // "all", "2026" or "2026-12"
    type: "all", query: "", category: "",
    editing: null,      // entry being edited in the dialog (null = adding)
  };

  /* ---------- Helpers ---------- */
  const rupees = (n) => "₹" + Math.round(n).toLocaleString("en-IN");
  const signed = (n) => (n < 0 ? "−" : "") + rupees(Math.abs(n));
  const todayKey = () => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  };
  const monthLabel = (key) => { const [y, m] = key.split("-"); return `${MONTH_NAMES[Number(m) - 1]} ${y}`; };
  const shortDate = (date) => {
    const [y, m, d] = date.split("-").map(Number);
    if (!y || !m || !d) return date || "No date";
    return new Date(y, m - 1, d).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
  };
  const errMsg = (err) => (err.message === "Failed to fetch" ? "Network error. Check your connection." : err.message);
  const inPeriod = (date) => fund.period === "all" || String(date).startsWith(fund.period);

  function colorOf(type, category) {
    if (category === COLLECTION_CAT) return "#0284c7";
    if (category === CAROL_IN_CAT) return "#15803d";
    if (category === CAROL_OUT_CAT) return "#be123c";
    const list = type === "income" ? INCOME_TYPES : EXPENSE_TYPES;
    const palette = type === "income" ? INCOME_COLORS.slice(1) : EXPENSE_COLORS;
    let i = list.indexOf(category);
    if (i < 0) i = [...category].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7) + list.length;
    return palette[i % palette.length];
  }

  /** Entries, plus one "Monthly collection" line per month that has money in it,
      plus a "Carol collection" and a "Carol expenses" line per month of carol. */
  function allLines() {
    const lines = fund.entries.map((e) => ({ ...e }));
    for (const m of fund.collection.months || []) {
      const amount = Number(fund.collection.totals?.[m.key]) || 0;
      if (amount <= 0) continue;
      const paid = fund.collection.paid?.[m.key] || 0;
      lines.push({
        id: "col-" + m.key, auto: true, type: "income", category: COLLECTION_CAT,
        date: m.key + "-01", month: m.key, amount,
        note: `${m.label} · ${paid} ${paid === 1 ? "member" : "members"} paid`,
      });
    }
    for (const c of fund.carol || []) {
      if (!/^\d{4}-\d{2}$/.test(c.month)) continue;
      const label = monthLabel(c.month);
      if (c.collected > 0) lines.push({
        id: "carol-in-" + c.month, auto: true, src: "carol", type: "income", category: CAROL_IN_CAT,
        date: c.lastIn || c.month + "-01", month: c.month, amount: Number(c.collected) || 0,
        note: `${label} · ${c.days} ${c.days === 1 ? "day" : "days"} of carol`,
      });
      if (c.spent > 0) lines.push({
        id: "carol-out-" + c.month, auto: true, src: "carol", type: "expense", category: CAROL_OUT_CAT,
        date: c.lastOut || c.month + "-01", month: c.month, amount: Number(c.spent) || 0,
        note: `${label} · ${c.expenses} ${c.expenses === 1 ? "expense" : "expenses"}`,
      });
    }
    return lines;
  }

  function totals(lines) {
    let income = 0, expense = 0;
    for (const l of lines) l.type === "income" ? (income += l.amount) : (expense += l.amount);
    return { income, expense, net: income - expense };
  }

  /* ---------- Loading ---------- */
  async function load({ silent = false } = {}) {
    const key = getKey();
    if (fund.loading || !key) return false;
    fund.loading = true;
    if (!fund.loaded) renderLoading();
    try {
      const res = await callApi({ action: "fund", key });
      if (!res.ok) throw new Error(res.error || "Could not load the club fund.");
      fund.entries = (res.entries || []).map((e) => ({
        id: String(e.id), date: String(e.date || ""), type: e.type === "expense" ? "expense" : "income",
        category: String(e.category || ""), note: String(e.note || ""), amount: Number(e.amount) || 0,
      }));
      fund.collection = res.collection || { months: [], totals: {}, paid: {} };
      fund.carol = Array.isArray(res.carol) ? res.carol : [];
      fund.loaded = true;
      fund.loadedAt = Date.now();
      render();
      return true;
    } catch (err) {
      const msg = errMsg(err);
      if (/admin key/i.test(msg)) { toast(msg, "error"); $("logoutBtn").click(); return false; }
      if (!silent) toast(/unknown action/i.test(msg) ? "Update the Google Apps Script code to switch on the club fund (see README)." : msg, "error");
      if (!fund.loaded) renderError(msg);
      return false;
    } finally {
      fund.loading = false;
    }
  }

  /* ---------- Rendering ---------- */
  const list = $("fundList");

  function render() {
    if (!fund.loaded) return;
    const lines = allLines();
    renderPeriods(lines);
    const all = totals(lines);
    const shown = lines.filter((l) => inPeriod(l.date));
    const per = totals(shown);

    // Balance: always all time (money in hand)
    const bal = $("fBalance");
    bal.textContent = signed(all.net);
    bal.classList.toggle("neg", all.net < 0);
    $("fBalanceSub").textContent = all.net < 0
      ? "Spent more than received. Check for missing income."
      : `${rupees(all.income)} in · ${rupees(all.expense)} out, all time`;

    // Period flow
    $("fIncome").textContent = rupees(per.income);
    $("fExpense").textContent = rupees(per.expense);
    const pct = per.income ? Math.min(100, Math.round((per.expense / per.income) * 100)) : per.expense ? 100 : 0;
    $("fSpentBar").style.width = pct + "%";
    $("fSpentBar").classList.toggle("over", per.expense > per.income);
    $("fSpentText").textContent = !per.income && !per.expense ? "No money in or out"
      : per.expense > per.income ? "Spent more than received"
      : `${pct}% of income spent`;
    const net = $("fNet");
    net.textContent = (per.net > 0 ? "+" : "") + signed(per.net);
    net.className = per.net < 0 ? "neg" : per.net > 0 ? "pos" : "";

    renderBreakdown("income", shown, $("fIncList"), $("fIncTotal"), per.income);
    renderBreakdown("expense", shown, $("fExpList"), $("fExpTotal"), per.expense);
    renderList(shown);
    $("fundSync").textContent = (DEMO_MODE ? "Demo data on this device" : "Saved in the Club Fund tab of the Google Sheet")
      + ` · updated ${new Date(fund.loadedAt).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })}`;
  }

  /** Period menu: All time, each year (if more than one), then each month with money in it, newest first. */
  function renderPeriods(lines) {
    const sel = $("fundPeriod");
    const months = new Set(lines.map((l) => l.date.slice(0, 7)).filter((k) => /^\d{4}-\d{2}$/.test(k)));
    months.add(todayKey().slice(0, 7));
    const years = [...new Set([...months].map((k) => k.slice(0, 4)))].sort().reverse();
    const opts = [["all", "All time"]];
    if (years.length > 1) years.forEach((y) => opts.push([y, `Year ${y}`]));
    [...months].sort().reverse().forEach((k) => opts.push([k, monthLabel(k) + (k === todayKey().slice(0, 7) ? " (this month)" : "")]));
    if (!opts.some(([v]) => v === fund.period)) fund.period = "all";
    sel.innerHTML = opts.map(([v, t]) => `<option value="${v}">${escapeHtml(t)}</option>`).join("");
    sel.value = fund.period;
  }

  function renderBreakdown(type, lines, el, totalEl, total) {
    totalEl.textContent = rupees(total);
    const byCat = new Map();
    for (const l of lines) if (l.type === type) byCat.set(l.category, (byCat.get(l.category) || 0) + l.amount);
    if (!byCat.size) {
      el.innerHTML = `<p class="fb-empty">${type === "income" ? "No income" : "No expenses"} ${fund.period === "all" ? "yet" : "in this period"}.
        <button type="button" class="link-btn" data-add="${type}">Add ${type === "income" ? "income" : "an expense"}</button></p>`;
      return;
    }
    el.innerHTML = [...byCat].sort((a, b) => b[1] - a[1]).map(([cat, amt]) => {
      const pct = total ? (amt / total) * 100 : 0;
      const on = fund.category === cat;
      return `<button type="button" class="fb-row${on ? " on" : ""}" data-cat="${escapeHtml(cat)}" data-type="${type}" aria-pressed="${on}"
          title="Show only ${escapeHtml(cat)}">
        <span class="fb-dot" style="background:${colorOf(type, cat)}"></span>
        <span class="fb-name">${escapeHtml(cat)}${AUTO_CATS.includes(cat) ? ' <span class="fb-auto">Auto</span>' : ""}</span>
        <span class="fb-amt">${rupees(amt)}</span>
        <span class="fb-pct">${pct < 1 && pct > 0 ? "<1" : Math.round(pct)}%</span>
        <span class="fb-bar"><span style="width:${pct.toFixed(1)}%;background:${colorOf(type, cat)}"></span></span>
      </button>`;
    }).join("");
  }

  function renderList(shown) {
    const q = fund.query.trim().toLowerCase();
    const rows = shown
      .filter((l) => fund.type === "all" || l.type === fund.type)
      .filter((l) => !fund.category || l.category === fund.category)
      .filter((l) => !q || l.category.toLowerCase().includes(q) || l.note.toLowerCase().includes(q) || String(l.amount).includes(q))
      // newest first; the automatic lines sit at the top of their month
      .sort((a, b) => (b.month ? b.month + "-99" : b.date).localeCompare(a.month ? a.month + "-99" : a.date) || b.amount - a.amount);

    const chip = $("fundCatChip");
    chip.hidden = !fund.category;
    if (fund.category) chip.innerHTML = `${escapeHtml(fund.category)} <span aria-hidden="true">×</span><span class="sr-only">Clear category filter</span>`;

    const empty = !rows.length;
    $("fundEmpty").hidden = !empty;
    list.hidden = empty;
    if (empty) {
      const none = !fund.entries.length && !allLines().length;
      $("fundEmptyTitle").textContent = none ? "No entries yet" : "Nothing matches";
      $("fundEmptyText").textContent = none
        ? "Add the club's income and expenses, like sponsorships or jersey costs, to see the balance."
        : "Try another period, type or search.";
      return;
    }

    // Group by month, with the month's in and out
    const groups = new Map();
    for (const r of rows) {
      const k = /^\d{4}-\d{2}/.test(r.date) ? r.date.slice(0, 7) : "none";
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(r);
    }
    list.innerHTML = [...groups].map(([k, items]) => {
      const t = totals(items);
      return `<div class="fl-group">
        <div class="fl-head"><strong>${k === "none" ? "No date" : monthLabel(k)}</strong>
          <span>${t.income ? `<b class="pos">+${rupees(t.income)}</b>` : ""}${t.expense ? `<b class="neg">−${rupees(t.expense)}</b>` : ""}</span></div>
        ${items.map(lineHtml).join("")}
      </div>`;
    }).join("");
  }

  function lineHtml(l) {
    const inc = l.type === "income";
    const sub = l.auto ? escapeHtml(l.note) : [shortDate(l.date), l.note && escapeHtml(l.note)].filter(Boolean).join(" · ");
    const attrs = l.auto
      ? (l.src === "carol" ? `data-goto="carol" title="Open the Carol tab"` : `data-goto="collection" title="Open the Monthly collection tab"`)
      : `data-edit="${escapeHtml(l.id)}" title="Edit this entry"`;
    return `<button type="button" class="fl-row ${inc ? "in" : "out"}" ${attrs}>
      <span class="fl-ic" style="--c:${colorOf(l.type, l.category)}" aria-hidden="true">
        <svg viewBox="0 0 24 24">${inc ? '<path d="M12 19V5M5 12l7 7 7-7"/>' : '<path d="M12 5v14M5 12l7-7 7 7"/>'}</svg>
      </span>
      <span class="fl-text"><strong>${escapeHtml(l.category)}${l.auto ? ' <span class="fb-auto">Auto</span>' : ""}</strong><small>${sub}</small></span>
      <span class="fl-amt">${inc ? "+" : "−"}${rupees(l.amount)}</span>
      <svg class="fl-go" viewBox="0 0 24 24" aria-hidden="true">${l.auto ? '<path d="m9 6 6 6-6 6"/>' : '<path d="M4 20h4L19 9l-4-4L4 16v4ZM14 6l4 4"/>'}</svg>
    </button>`;
  }

  function renderLoading() {
    $("fundEmpty").hidden = true;
    list.hidden = false;
    list.innerHTML = Array.from({ length: 5 }, () => `<div class="crow skeleton-row"><span class="sk sk-av"></span><span class="sk sk-line"></span><span class="sk sk-ctrl"></span></div>`).join("");
  }

  function renderError(msg) {
    list.hidden = true;
    $("fundEmpty").hidden = false;
    $("fundEmptyTitle").textContent = "Couldn't load the club fund";
    $("fundEmptyText").textContent = /unknown action/i.test(msg)
      ? "Update the Google Apps Script code to switch on the club fund (see README), then press Refresh."
      : msg + " Press Refresh to try again.";
    $("fundSync").textContent = "Not loaded";
  }

  /* ---------- Controls ---------- */
  $("fundPeriod").addEventListener("change", (e) => { fund.period = e.target.value; render(); });
  $("fundSearch").addEventListener("input", (e) => { fund.query = e.target.value; render(); });
  document.querySelectorAll("#fundPanel [data-ftype]").forEach((b) => b.addEventListener("click", () => {
    fund.type = b.dataset.ftype;
    document.querySelectorAll("#fundPanel [data-ftype]").forEach((x) => x.setAttribute("aria-pressed", x === b));
    render();
  }));
  $("fundCatChip").addEventListener("click", () => { fund.category = ""; render(); });

  $("fundView").addEventListener("click", (e) => {
    const add = e.target.closest("[data-add]");
    if (add) return openDialog(null, add.dataset.add);
    const cat = e.target.closest(".fb-row");
    if (cat) {
      fund.category = fund.category === cat.dataset.cat ? "" : cat.dataset.cat;
      render();
      if (fund.category) $("fundPanel").scrollIntoView({ behavior: "smooth", block: "start" });
      return;
    }
    const edit = e.target.closest("[data-edit]");
    if (edit) return openDialog(fund.entries.find((x) => x.id === edit.dataset.edit) || null);
    const go = e.target.closest("[data-goto]");
    if (go) document.querySelector(`.tab[data-tab="${go.dataset.goto}"]`)?.click();
  });

  $("fundRefresh").addEventListener("click", async () => {
    const btn = $("fundRefresh");
    btn.disabled = true;
    if (await load()) toast("Club fund updated", "success");
    btn.disabled = false;
  });

  $("fundExport").addEventListener("click", () => {
    const lines = allLines().filter((l) => inPeriod(l.date)).sort((a, b) => a.date.localeCompare(b.date));
    if (!lines.length) return toast("Nothing to export", "error");
    const cell = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const t = totals(lines);
    const rows = [
      ["Date", "Type", "Category", "Note", "Income", "Expense"],
      ...lines.map((l) => [l.auto ? monthLabel(l.month) : l.date, l.type === "income" ? "Income" : "Expense", l.category, l.auto ? (l.src === "carol" ? "From the Carol tab: " + l.note : "From the Monthly Collection tab") : l.note,
        l.type === "income" ? l.amount : "", l.type === "expense" ? l.amount : ""]),
      ["", "", "", "TOTAL", t.income, t.expense],
      ["", "", "", "BALANCE", t.net, ""],
    ];
    const csv = "\uFEFF" + rows.map((r) => r.map(cell).join(",")).join("\r\n");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    a.download = `${CONFIG.ID_PREFIX}-club-fund-${fund.period === "all" ? "all-time" : fund.period}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  });

  /* ---------- Add / edit dialog ---------- */
  const dlg = $("fundDialog");
  let dlgType = "income", dlgCat = "", deleteArmed = false;
  // "Other income" / "Other expense": the admin types what it was, and that text is saved as the type
  const isOther = (c) => /^other\b/i.test(String(c || "").trim());

  function showOther(focus = false) {
    const on = isOther(dlgCat);
    $("fdOtherWrap").hidden = !on;
    $("fdOtherLabel").textContent = dlgType === "income" ? "Where did the money come from?" : "What was the expense for?";
    $("fdOther").placeholder = dlgType === "income" ? "e.g. Raffle tickets" : "e.g. Ambulance hire";
    if (on && focus) $("fdOther").focus();
  }

  function setType(type, keepCat = false) {
    dlgType = type;
    dlg.querySelectorAll(".fd-type-btn").forEach((b) => b.setAttribute("aria-checked", b.dataset.type === type));
    dlg.classList.toggle("is-expense", type === "expense");
    $("fdCatLabel").textContent = type === "income" ? "Type of income" : "Type of expense";
    const cats = [...(type === "income" ? INCOME_TYPES : EXPENSE_TYPES)];
    $("fdOther").value = "";
    if (keepCat && dlgCat && !cats.includes(dlgCat)) {
      // a type typed in by hand: show it under "Other", ready to change
      const other = cats.find(isOther);
      if (other) { $("fdOther").value = dlgCat; dlgCat = other; }
      else cats.unshift(dlgCat);
    }
    if (!keepCat || !cats.includes(dlgCat)) dlgCat = "";
    $("fdCats").innerHTML = cats.map((c) => `<button type="button" role="radio" class="fd-cat" data-cat="${escapeHtml(c)}"
      aria-checked="${c === dlgCat}" style="--c:${colorOf(type, c)}">${escapeHtml(c)}</button>`).join("");
    showOther();
  }

  function openDialog(entry, type = "income") {
    fund.editing = entry;
    deleteArmed = false;
    $("fundDlgTitle").textContent = entry ? "Edit entry" : type === "expense" ? "Add expense" : "Add income";
    dlgCat = entry ? entry.category : "";
    setType(entry ? entry.type : type, true);
    $("fdAmount").value = entry ? String(entry.amount) : "";
    $("fdDate").value = entry && /^\d{4}-\d{2}-\d{2}$/.test(entry.date) ? entry.date : todayKey();
    $("fdNote").value = entry ? entry.note : "";
    $("fdError").textContent = "";
    $("fdAmountField").classList.remove("is-invalid");
    $("fdCatField").classList.remove("is-invalid");
    const del = $("fdDelete");
    del.hidden = !entry;
    del.textContent = "Delete this entry";
    del.classList.remove("armed");
    setSaving(false);
    dlg.showModal();
    $("fdAmount").focus();
  }

  function setSaving(on, label) {
    const btn = $("fdSave");
    btn.disabled = on;
    btn.classList.toggle("loading", on);
    btn.querySelector(".btn-label").textContent = on ? label || "Saving…" : "Save";
    $("fdDelete").disabled = on;
  }

  dlg.querySelectorAll(".fd-type-btn").forEach((b) => b.addEventListener("click", () => {
    if (b.dataset.type !== dlgType) setType(b.dataset.type);
    if (!fund.editing) $("fundDlgTitle").textContent = dlgType === "expense" ? "Add expense" : "Add income";
  }));
  $("fdCats").addEventListener("click", (e) => {
    const c = e.target.closest(".fd-cat");
    if (!c) return;
    dlgCat = c.dataset.cat;
    $("fdCats").querySelectorAll(".fd-cat").forEach((x) => x.setAttribute("aria-checked", x === c));
    $("fdCatField").classList.remove("is-invalid");
    $("fdError").textContent = "";
    showOther(true);
  });
  $("fdOther").addEventListener("input", () => { $("fdCatField").classList.remove("is-invalid"); $("fdError").textContent = ""; });
  $("fdAmount").addEventListener("input", (e) => {
    e.target.value = e.target.value.replace(/[^\d]/g, "").slice(0, 7);
    $("fdAmountField").classList.remove("is-invalid");
    $("fdError").textContent = "";
  });
  $("fdCancel").addEventListener("click", () => dlg.close());
  dlg.addEventListener("click", (e) => { if (e.target === dlg) dlg.close(); });

  $("fundForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const amount = Number($("fdAmount").value);
    const date = $("fdDate").value;
    let err = "";
    const otherText = $("fdOther").value.replace(/\s+/g, " ").trim();
    if (!amount || amount <= 0) { err = "Enter the amount."; $("fdAmountField").classList.add("is-invalid"); }
    else if (!dlgCat) { err = `Choose the type of ${dlgType === "income" ? "income" : "expense"}.`; $("fdCatField").classList.add("is-invalid"); }
    else if (isOther(dlgCat) && !otherText) {
      err = dlgType === "income" ? "Type where the money came from." : "Type what the expense was for.";
      $("fdCatField").classList.add("is-invalid");
      $("fdOther").focus();
    }
    else if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) err = "Choose the date.";
    if (err) { $("fdError").textContent = err; return; }

    const category = isOther(dlgCat) ? otherText : dlgCat;
    const entry = { id: fund.editing?.id || "", type: dlgType, category, amount, date, note: $("fdNote").value.trim() };
    setSaving(true);
    try {
      const res = await callApi({ action: "saveFund", key: getKey(), entry });
      if (!res.ok) throw new Error(res.error || "Could not save.");
      entry.id = res.id || entry.id;
      const i = fund.entries.findIndex((x) => x.id === entry.id);
      if (i >= 0) fund.entries[i] = entry; else fund.entries.push(entry);
      dlg.close();
      // show the new entry: switch to a period and type that include it
      if (!inPeriod(entry.date)) fund.period = "all";
      if (fund.type !== "all" && fund.type !== entry.type) fund.type = "all";
      document.querySelectorAll("#fundPanel [data-ftype]").forEach((x) => x.setAttribute("aria-pressed", x.dataset.ftype === fund.type));
      render();
      toast(`${entry.type === "income" ? "Income" : "Expense"} of ${rupees(amount)} ${fund.editing ? "updated" : "added"}`, "success");
    } catch (ex) {
      const msg = errMsg(ex);
      $("fdError").textContent = /unknown action/i.test(msg) ? "Update the Google Apps Script code to switch on the club fund (see README)." : msg;
      if (/admin key/i.test(msg)) { dlg.close(); $("logoutBtn").click(); }
    } finally {
      setSaving(false);
    }
  });

  // Delete asks twice: the first tap arms it
  $("fdDelete").addEventListener("click", async () => {
    const del = $("fdDelete");
    if (!deleteArmed) {
      deleteArmed = true;
      del.textContent = "Tap again to delete permanently";
      del.classList.add("armed");
      return;
    }
    const entry = fund.editing;
    if (!entry) return;
    setSaving(true, "Deleting…");
    try {
      const res = await callApi({ action: "deleteFund", key: getKey(), id: entry.id });
      if (!res.ok) throw new Error(res.error || "Could not delete.");
      fund.entries = fund.entries.filter((x) => x.id !== entry.id);
      dlg.close();
      render();
      toast("Entry deleted", "success");
    } catch (ex) {
      $("fdError").textContent = errMsg(ex);
    } finally {
      setSaving(false);
    }
  });

  /* ---------- Wiring to the dashboard ---------- */
  window.addEventListener("admin:tab", (e) => {
    if (e.detail !== "fund") return;
    if (!fund.loaded) load();
    else if (Date.now() - fund.loadedAt > STALE_MS) load({ silent: true });
  });
  window.addEventListener("admin:logout", () => {
    Object.assign(fund, { loaded: false, entries: [], collection: { months: [], totals: {}, paid: {} }, carol: [], loadedAt: 0, category: "" });
    list.innerHTML = "";
    if (dlg.open) dlg.close();
    $("fundSync").textContent = "Loading…";
  });
  // Carol entries changed: fetch fresh totals the next time this tab opens
  window.addEventListener("carol:changed", () => { fund.loadedAt = 0; });
  // admin.js may have opened this tab (from #fund) before this file loaded
  if (currentTab === "fund" && getKey()) load();
})();
