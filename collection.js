/* Monthly collection: the "Monthly Collection" tab of the Google Sheet, shown and edited in the dashboard.
   Uses globals from admin.js ($, getKey, state, currentTab, avatarColor, initials) and common.js. */
(() => {
  const POLL_MS = 20000;   // how often edits made in the Google Sheet are picked up
  const SAVE_DELAY = 400;  // edits made close together are saved in one request
  const LAYOUT_KEY = "club_col_layout";
  const SORT_KEY = "club_col_sort";

  const col = {
    loaded: false, loading: false,
    months: [],   // [{ key: "2026-12", label: "Dec 2026" }]
    rows: [],     // [{ id, name, active, values: [number | string | null per month] }]
    month: 0,     // selected month (index into months)
    filter: "all", query: "", layout: "month", sort: "id",
    queue: new Map(),     // edits waiting to be sent: "id|mi" → { id, mi, amount, prev }
    inflight: new Map(),  // edits being saved right now
    justSaved: new Set(),
    timer: null, poll: null, lastSync: null,
  };

  /* ---------- Helpers ---------- */
  const rupees = (n) => "₹" + Math.round(n).toLocaleString("en-IN");
  const isPaid = (v) => v !== null && v !== undefined && v !== "";
  const amountOf = (v) => (typeof v === "number" ? v : isPaid(v) ? parseFloat(String(v).replace(/[^\d.]/g, "")) || 0 : 0);
  const rowTotal = (r) => r.values.reduce((s, v) => s + amountOf(v), 0);
  const cellKey = (id, mi) => `${id}|${mi}`;
  const rowById = (id) => col.rows.find((r) => r.id === id);
  const shown = (v) => (isPaid(v) ? String(v) : "");
  const nowKey = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`; };
  const isFuture = (mi) => col.months[mi].key > nowKey();
  const monthParts = (label) => { const [mon, yr] = String(label).split(" "); return { mon, yr }; };
  const errMsg = (err) => (err.message === "Failed to fetch" ? "Network error. Check your connection." : err.message);

  function defaultMonth() {
    const k = nowKey();
    const i = col.months.findIndex((m) => m.key === k);
    if (i >= 0) return i;
    return col.months.length && k < col.months[0].key ? 0 : Math.max(col.months.length - 1, 0);
  }

  /** Amount the quick "Mark paid" button fills in: what they paid last time, else the club default. */
  function quickAmount(r) {
    for (let i = col.month - 1; i >= 0; i--) if (typeof r.values[i] === "number" && r.values[i] > 0) return r.values[i];
    return Number(CONFIG.MONTHLY_AMOUNT) || 0;
  }

  function monthStats(mi) {
    let total = 0, paid = 0, pending = 0, members = 0;
    for (const r of col.rows) {
      const v = r.values[mi];
      total += amountOf(v);
      if (!r.active) continue; // removed members don't count as paid/pending
      members++;
      isPaid(v) ? paid++ : pending++;
    }
    return { total, paid, pending, members };
  }

  function matchesQuery(r) {
    const q = col.query.trim().toLowerCase();
    return !q || r.name.toLowerCase().includes(q) || r.id.toLowerCase().includes(q);
  }
  function matchesFilter(r) {
    const paid = isPaid(r.values[col.month]);
    if (col.filter === "paid") return paid;
    if (col.filter === "pending") return !paid && r.active;
    return true;
  }
  /* Sorting. Ties fall back to member ID, so the order never jumps around. Rows aren't re-sorted while
     editing (refreshRow updates in place); the new order shows on the next full redraw. */
  const byId = (a, b) => a.id.localeCompare(b.id, "en", { numeric: true });
  const byName = (a, b) => (a.name || a.id).localeCompare(b.name || b.id, "en", { sensitivity: "base" }) || byId(a, b);
  const SORTS = {
    id: byId,
    name: byName,
    "name-desc": (a, b) => byName(b, a),
    pending: (a, b) => Number(isPaid(a.values[col.month])) - Number(isPaid(b.values[col.month])) || byName(a, b),
    paid: (a, b) => Number(isPaid(b.values[col.month])) - Number(isPaid(a.values[col.month])) || byName(a, b),
    "month-desc": (a, b) => amountOf(b.values[col.month]) - amountOf(a.values[col.month]) || byName(a, b),
    "total-desc": (a, b) => rowTotal(b) - rowTotal(a) || byName(a, b),
    "total-asc": (a, b) => rowTotal(a) - rowTotal(b) || byName(a, b),
  };
  const visibleRows = () => col.rows.filter((r) => matchesQuery(r) && matchesFilter(r)).sort(SORTS[col.sort] || byId);
  const pendingRows = (onlySearched) =>
    col.rows.filter((r) => r.active && !isPaid(r.values[col.month]) && (!onlySearched || matchesQuery(r)));

  function cellState(id, mi) {
    const k = cellKey(id, mi);
    if (col.queue.has(k) || col.inflight.has(k)) return "st-saving";
    if (col.justSaved.has(k)) return "st-saved";
    return "";
  }

  /* ---------- Loading ---------- */
  async function load({ silent = false } = {}) {
    const key = getKey();
    if (col.loading || !key) return false;
    col.loading = true;
    if (!col.loaded) renderLoading();
    try {
      const res = await callApi({ action: "collections", key });
      if (!res.ok) throw new Error(res.error || "Could not load the collection sheet.");
      // Keep amounts that are still being saved, so a refresh never undoes a fresh edit
      const local = new Map();
      for (const [k, e] of [...col.inflight, ...col.queue]) local.set(k, e.amount);
      const rows = (res.rows || []).map((r) => ({
        id: String(r.id), name: String(r.name || ""), active: r.active !== false,
        values: (r.values || []).map((v, mi) => (local.has(cellKey(r.id, mi)) ? local.get(cellKey(r.id, mi)) : v)),
      }));
      const first = !col.loaded;
      const changed = JSON.stringify([res.months, rows]) !== JSON.stringify([col.months, col.rows]);
      col.months = res.months || [];
      col.rows = rows;
      col.loaded = true;
      col.lastSync = new Date();
      if (first) col.month = defaultMonth();
      if (col.month >= col.months.length) col.month = defaultMonth();
      if (first || changed) render(first);
      updateSync();
      return true;
    } catch (err) {
      const msg = errMsg(err);
      if (/admin key/i.test(msg)) { toast(msg, "error"); $("logoutBtn").click(); return false; }
      if (!silent) toast(msg, "error");
      if (!col.loaded) renderError(msg);
      return false;
    } finally {
      col.loading = false;
    }
  }

  function updateSync() {
    const el = $("colSync");
    if (col.queue.size || col.inflight.size) { el.textContent = "Saving changes…"; el.className = "sync-saving"; return; }
    if (!col.lastSync) return;
    const t = col.lastSync.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" });
    el.className = "";
    el.textContent = DEMO_MODE
      ? `Updated ${t} · demo data on this device`
      : `Synced with Google Sheets at ${t} · updates automatically`;
  }

  /* Pick up edits made directly in the Google Sheet. Skipped while someone is typing or saving. */
  function tick() {
    if (document.hidden || currentTab !== "collection" || !getKey() || !col.loaded) return;
    if (col.queue.size || col.inflight.size) return;
    if (document.activeElement && document.activeElement.matches(".amt-in, .cg-in")) return;
    load({ silent: true });
  }
  function startPoll() { if (!col.poll) col.poll = setInterval(tick, POLL_MS); }
  function stopPoll() { clearInterval(col.poll); col.poll = null; }
  document.addEventListener("visibilitychange", tick);

  /* ---------- Saving ---------- */
  function queueEdit(id, mi, amount) {
    const r = rowById(id);
    if (!r) return;
    const k = cellKey(id, mi);
    const prev = (col.queue.get(k) || col.inflight.get(k) || { prev: r.values[mi] }).prev;
    r.values[mi] = amount;
    col.justSaved.delete(k);
    col.queue.set(k, { id, mi, amount, prev });
    refreshRow(id);
    clearTimeout(col.timer);
    col.timer = setTimeout(flush, SAVE_DELAY);
  }

  async function flush() {
    if (!col.queue.size) return;
    if (col.inflight.size) { col.timer = setTimeout(flush, SAVE_DELAY); return; }
    const batch = new Map(col.queue);
    col.queue.clear();
    batch.forEach((e, k) => col.inflight.set(k, e));
    updateSync();
    try {
      const res = await callApi({
        action: "saveCollections", key: getKey(),
        edits: [...batch.values()].map((e) => ({ id: e.id, month: col.months[e.mi].key, amount: e.amount })),
      });
      if (!res.ok) throw new Error(res.error || "Could not save.");
      batch.forEach((e, k) => {
        col.inflight.delete(k);
        col.justSaved.add(k);
        setTimeout(() => { col.justSaved.delete(k); paintCell(e.id, e.mi); }, 1600);
        paintCell(e.id, e.mi);
      });
      if (res.missing && res.missing.length) toast(`Some changes weren't saved: ${res.missing.join(", ")} is not in the sheet.`, "error");
    } catch (err) {
      const msg = errMsg(err);
      batch.forEach((e, k) => {
        col.inflight.delete(k);
        const r = rowById(e.id);
        if (r && !col.queue.has(k)) { r.values[e.mi] = e.prev; refreshRow(e.id); } // put the old amount back
      });
      if (/unknown action/i.test(msg)) toast("Update the Google Apps Script code to switch on monthly collection (see README).", "error");
      else toast(`${msg} Your change was not saved.`, "error");
      if (/admin key/i.test(msg)) $("logoutBtn").click();
    }
    updateSync();
    if (col.queue.size) flush();
  }

  /** Reads an amount input and saves it. Returns false if the value isn't a valid amount. */
  function commit(input) {
    const id = input.dataset.id, mi = Number(input.dataset.mi);
    const r = rowById(id);
    if (!r) return true;
    const raw = input.value.trim().replace(/[₹,\s]/g, "");
    if (raw === shown(r.values[mi])) return true; // unchanged
    if (raw !== "" && !/^\d{1,7}$/.test(raw)) {
      input.closest("[data-cell]")?.classList.add("st-bad");
      toast("Enter the amount in whole rupees, e.g. 50", "error");
      return false;
    }
    const amount = raw === "" ? null : Number(raw);
    if (amount !== null && amount > 1000000) { toast("That amount looks too large.", "error"); return false; }
    input.closest("[data-cell]")?.classList.remove("st-bad");
    queueEdit(id, mi, amount);
    return true;
  }

  /* ---------- Rendering ---------- */
  const strip = $("monthStrip"), list = $("colList"), grid = $("colGrid");

  function render(scrollMonth = true) {
    if (!col.loaded) return;
    renderStrip(scrollMonth);
    renderSummary();
    const rows = visibleRows();
    const empty = !rows.length;
    $("colEmpty").hidden = !empty;
    list.hidden = empty || col.layout !== "month";
    grid.hidden = empty || col.layout !== "sheet";
    if (empty) return renderEmpty();
    if (col.layout === "month") list.innerHTML = rows.map(listRowHtml).join("");
    else renderGrid(rows, scrollMonth);
  }

  function renderStrip(scroll) {
    strip.innerHTML = col.months.map((m, i) => {
      const s = monthStats(i);
      const pct = s.members ? Math.round((s.paid / s.members) * 100) : 0;
      const { mon, yr } = monthParts(m.label);
      const cls = ["mchip", i === col.month && "on", m.key === nowKey() && "now", isFuture(i) && "future", s.members && s.paid === s.members && "done"].filter(Boolean).join(" ");
      return `<button type="button" role="radio" class="${cls}" data-mi="${i}" aria-checked="${i === col.month}" tabindex="${i === col.month ? 0 : -1}"
        title="${escapeHtml(m.label)}: ${s.paid} of ${s.members} paid · ${rupees(s.total)}">
        <span class="mchip-mon">${escapeHtml(mon)}</span><span class="mchip-yr">${escapeHtml(yr || "")}</span>
        <span class="mchip-bar"><span style="width:${pct}%"></span></span>
      </button>`;
    }).join("");
    $("monthPrev").disabled = col.month <= 0;
    $("monthNext").disabled = col.month >= col.months.length - 1;
    if (scroll) {
      const on = strip.querySelector(".mchip.on");
      if (on) strip.scrollLeft = on.offsetLeft - strip.clientWidth / 2 + on.offsetWidth / 2;
    }
  }

  function renderSummary() {
    const m = col.months[col.month];
    if (!m) return;
    const s = monthStats(col.month);
    const pct = s.members ? Math.round((s.paid / s.members) * 100) : 0;
    $("cMonthName").textContent = m.label;
    $("cMonthTotal").textContent = rupees(s.total);
    $("cPaid").textContent = s.paid;
    $("cPaidOf").textContent = ` / ${s.members}`;
    $("cMeter").style.width = pct + "%";
    $("cPending").textContent = s.pending;
    $("cGrand").textContent = rupees(col.rows.reduce((t, r) => t + rowTotal(r), 0));

    const searched = col.rows.filter(matchesQuery);
    $("fAll").textContent = searched.length;
    $("fPaid").textContent = searched.filter((r) => isPaid(r.values[col.month])).length;
    $("fPending").textContent = searched.filter((r) => r.active && !isPaid(r.values[col.month])).length;
    const pend = pendingRows(true).length;
    $("markAllBtn").disabled = !pend;
    $("copyPending").disabled = !pendingRows(false).length;
  }

  function actionHtml(r) {
    const v = r.values[col.month];
    const name = escapeHtml(r.name || r.id);
    if (isPaid(v)) {
      return `<button type="button" class="icon-btn" data-clear="${escapeHtml(r.id)}" aria-label="Clear payment for ${name}" title="Clear (mark as not paid)">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg></button>`;
    }
    const amt = quickAmount(r);
    return `<button type="button" class="btn btn-pay" data-pay="${escapeHtml(r.id)}" data-amt="${amt}" aria-label="Mark ${name} as paid, ${rupees(amt)}">
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>Paid ${rupees(amt)}</button>`;
  }

  function listRowHtml(r) {
    const mi = col.month;
    const v = r.values[mi];
    const paid = isPaid(v);
    const name = escapeHtml(r.name || r.id);
    const k = cellKey(r.id, mi);
    return `<div class="crow ${paid ? "is-paid" : "is-pending"}${r.active ? "" : " is-removed"}" data-id="${escapeHtml(r.id)}">
      <span class="avatar" style="background:${avatarColor(r.name)}">${escapeHtml(initials(r.name || "?"))}</span>
      <div class="crow-text">
        <strong>${name}</strong>
        <small>${escapeHtml(r.id)} · Total <b data-rtotal>${rupees(rowTotal(r))}</b>${r.active ? "" : ` · <span class="tag-removed">Removed member</span>`}</small>
      </div>
      <div class="crow-ctrl">
        <span class="pill">${paid ? "Paid" : "Pending"}</span>
        <label class="amt ${cellState(r.id, mi)}" data-cell="${escapeHtml(k)}">
          <span class="amt-pre" aria-hidden="true">₹</span>
          <input class="amt-in" type="text" inputmode="numeric" maxlength="9" autocomplete="off" placeholder="—"
            data-id="${escapeHtml(r.id)}" data-mi="${mi}" value="${escapeHtml(shown(v))}"
            aria-label="Amount paid by ${name} for ${escapeHtml(col.months[mi].label)}" />
          <span class="amt-state" aria-hidden="true"></span>
        </label>
        <span class="crow-act">${actionHtml(r)}</span>
      </div>
    </div>`;
  }

  function gridCellClass(r, mi) {
    const v = r.values[mi];
    return ["cg-cell", isPaid(v) ? "paid" : r.active && !isFuture(mi) ? "due" : "", mi === col.month ? "sel" : "", cellState(r.id, mi)]
      .filter(Boolean).join(" ");
  }

  function renderGrid(rows, scrollMonth) {
    const head = col.months.map((m, i) => {
      const { mon, yr } = monthParts(m.label);
      return `<th scope="col" class="cg-month${i === col.month ? " sel" : ""}"><button type="button" data-pick="${i}" title="Show ${escapeHtml(m.label)}">${escapeHtml(mon)}<small>${escapeHtml(yr || "")}</small></button></th>`;
    }).join("");
    const body = rows.map((r) => {
      const name = escapeHtml(r.name || r.id);
      const cells = r.values.map((v, mi) => `<td class="${gridCellClass(r, mi)}" data-cell="${escapeHtml(cellKey(r.id, mi))}">
          <input class="cg-in" type="text" inputmode="numeric" maxlength="9" autocomplete="off"
            data-id="${escapeHtml(r.id)}" data-mi="${mi}" value="${escapeHtml(shown(v))}"
            aria-label="${name}, ${escapeHtml(col.months[mi].label)}" /></td>`).join("");
      return `<tr data-id="${escapeHtml(r.id)}" class="${r.active ? "" : "is-removed"}">
        <th scope="row" class="cg-name"><strong>${name}</strong><small>${escapeHtml(r.id)}${r.active ? "" : " · removed"}</small></th>
        ${cells}<td class="cg-total" data-rtotal>${rupees(rowTotal(r))}</td></tr>`;
    }).join("");
    const foot = col.months.map((m, i) => `<td data-mt="${i}" class="${i === col.month ? "sel" : ""}">${rupees(monthStats(i).total)}</td>`).join("");
    grid.innerHTML = `<table class="cgrid">
      <thead><tr><th scope="col" class="cg-name">Member</th>${head}<th scope="col" class="cg-total">Total</th></tr></thead>
      <tbody>${body}</tbody>
      <tfoot><tr><th scope="row" class="cg-name">Monthly total</th>${foot}<td class="cg-total" data-gt>${rupees(col.rows.reduce((t, r) => t + rowTotal(r), 0))}</td></tr></tfoot>
    </table>`;
    if (scrollMonth) scrollGridToMonth();
  }

  function scrollGridToMonth() {
    const th = grid.querySelector("thead .cg-month.sel");
    const nameW = grid.querySelector("thead .cg-name")?.offsetWidth || 0;
    if (th) grid.scrollLeft = Math.max(0, th.offsetLeft - nameW - 24);
  }

  /** Updates one member after an edit without rebuilding the list (keeps focus and scroll). */
  function refreshRow(id) {
    const r = rowById(id);
    if (!r) return;
    const sel = `[data-id="${CSS.escape(id)}"]`;
    if (col.layout === "month") {
      const el = list.querySelector(`.crow${sel}`);
      if (el) {
        const paid = isPaid(r.values[col.month]);
        el.classList.toggle("is-paid", paid);
        el.classList.toggle("is-pending", !paid);
        el.querySelector(".pill").textContent = paid ? "Paid" : "Pending";
        el.querySelector("[data-rtotal]").textContent = rupees(rowTotal(r));
        const act = el.querySelector(".crow-act");
        const hadFocus = act.contains(document.activeElement);
        act.innerHTML = actionHtml(r);
        if (hadFocus) act.querySelector("button")?.focus();
      }
    } else {
      const tr = grid.querySelector(`tbody tr${sel}`);
      if (tr) tr.querySelector("[data-rtotal]").textContent = rupees(rowTotal(r));
      grid.querySelectorAll("tfoot [data-mt]").forEach((td) => (td.textContent = rupees(monthStats(Number(td.dataset.mt)).total)));
      const gt = grid.querySelector("[data-gt]");
      if (gt) gt.textContent = rupees(col.rows.reduce((t, x) => t + rowTotal(x), 0));
    }
    r.values.forEach((_, mi) => paintCell(id, mi));
    renderStrip(false);
    renderSummary();
    updateSync();
  }

  /** Refreshes one cell's look (paid / due / saving / saved) and its value if nobody is typing in it. */
  function paintCell(id, mi) {
    const r = rowById(id);
    const el = document.querySelector(`#collectView [data-cell="${CSS.escape(cellKey(id, mi))}"]`);
    if (!r || !el) return;
    if (el.tagName === "TD") el.className = gridCellClass(r, mi);
    else el.className = `amt ${cellState(id, mi)}`;
    const input = el.querySelector("input");
    if (input && document.activeElement !== input) input.value = shown(r.values[mi]);
  }

  function renderLoading() {
    $("colEmpty").hidden = true;
    grid.hidden = true;
    list.hidden = false;
    list.innerHTML = Array.from({ length: 6 }, () => `<div class="crow skeleton-row"><span class="sk sk-av"></span><span class="sk sk-line"></span><span class="sk sk-ctrl"></span></div>`).join("");
  }

  function renderEmpty(title, text) {
    const m = col.months[col.month];
    if (!title) {
      if (!col.rows.length) { title = "No members yet"; text = "Members appear here as soon as they register."; }
      else if (col.filter === "pending" && !col.query.trim()) { title = "Everyone has paid 🎉"; text = `No pending collection for ${m ? m.label : "this month"}.`; }
      else if (col.filter === "paid" && !col.query.trim()) { title = "No payments yet"; text = `Nobody is marked as paid for ${m ? m.label : "this month"}.`; }
      else { title = "No matching members"; text = "Try a different search or filter."; }
    }
    $("colEmptyTitle").textContent = title;
    $("colEmptyText").textContent = text;
  }

  function renderError(msg) {
    list.hidden = true;
    grid.hidden = true;
    $("colEmpty").hidden = false;
    renderEmpty("Couldn't load the collection sheet", /unknown action/i.test(msg)
      ? "Update the Google Apps Script code to switch on monthly collection (see README), then press Refresh."
      : msg + " Press Refresh to try again.");
    $("colSync").textContent = "Not loaded";
  }

  /* ---------- Controls ---------- */
  function selectMonth(mi, focusChip = false) {
    if (mi < 0 || mi >= col.months.length || mi === col.month) return;
    col.month = mi;
    render(true);
    if (focusChip) strip.querySelector(".mchip.on")?.focus();
  }

  strip.addEventListener("click", (e) => {
    const chip = e.target.closest(".mchip");
    if (chip) selectMonth(Number(chip.dataset.mi));
  });
  strip.addEventListener("keydown", (e) => {
    const step = { ArrowLeft: -1, ArrowRight: 1, Home: -col.month, End: col.months.length - 1 - col.month }[e.key];
    if (step === undefined) return;
    e.preventDefault();
    selectMonth(col.month + step, true);
  });
  $("monthPrev").addEventListener("click", () => selectMonth(col.month - 1));
  $("monthNext").addEventListener("click", () => selectMonth(col.month + 1));

  $("colSearch").addEventListener("input", (e) => { col.query = e.target.value; render(false); });

  document.querySelectorAll("#collectPanel [data-filter]").forEach((b) => b.addEventListener("click", () => {
    col.filter = b.dataset.filter;
    document.querySelectorAll("#collectPanel [data-filter]").forEach((x) => x.setAttribute("aria-pressed", x === b));
    render(false);
  }));

  const sortSel = $("colSort");
  function setSort(sort) {
    col.sort = SORTS[sort] ? sort : "id";
    sortSel.value = col.sort;
    try { localStorage.setItem(SORT_KEY, col.sort); } catch {}
  }
  sortSel.addEventListener("change", () => { setSort(sortSel.value); render(false); });
  setSort((() => { try { return localStorage.getItem(SORT_KEY); } catch { return null; } })());

  function setLayout(layout) {
    col.layout = layout === "sheet" ? "sheet" : "month";
    document.querySelectorAll("#collectPanel [data-layout]").forEach((x) => x.setAttribute("aria-pressed", x.dataset.layout === col.layout));
    $("collectPanel").classList.toggle("is-sheet", col.layout === "sheet");
    try { localStorage.setItem(LAYOUT_KEY, col.layout); } catch {}
    render(true);
  }
  document.querySelectorAll("#collectPanel [data-layout]").forEach((b) => b.addEventListener("click", () => setLayout(b.dataset.layout)));
  setLayout((() => { try { return localStorage.getItem(LAYOUT_KEY); } catch { return null; } })());

  // Quick buttons in the month list
  list.addEventListener("click", (e) => {
    const pay = e.target.closest("[data-pay]");
    if (pay) return queueEdit(pay.dataset.pay, col.month, Number(pay.dataset.amt));
    const clear = e.target.closest("[data-clear]");
    if (clear) return queueEdit(clear.dataset.clear, col.month, null);
  });

  // Month headers in the full sheet pick that month
  grid.addEventListener("click", (e) => {
    const pick = e.target.closest("[data-pick]");
    if (pick) selectMonth(Number(pick.dataset.pick));
  });

  // Amount inputs (both layouts): save on change; Enter saves and moves down; Esc undoes typing
  const panel = $("collectPanel");
  panel.addEventListener("change", (e) => { if (e.target.matches(".amt-in, .cg-in")) commit(e.target); });
  panel.addEventListener("focusin", (e) => { if (e.target.matches(".amt-in, .cg-in")) e.target.select(); });
  panel.addEventListener("keydown", (e) => {
    const input = e.target;
    if (!input.matches(".amt-in, .cg-in")) return;
    if (e.key === "Escape") {
      const r = rowById(input.dataset.id);
      input.value = r ? shown(r.values[Number(input.dataset.mi)]) : "";
      input.closest("[data-cell]")?.classList.remove("st-bad");
      input.blur();
      return;
    }
    const down = e.key === "Enter" || e.key === "ArrowDown";
    const up = e.key === "ArrowUp";
    if (!down && !up) return;
    e.preventDefault();
    if (!commit(input)) return;
    const sel = input.classList.contains("cg-in") ? `.cg-in[data-mi="${input.dataset.mi}"]` : ".amt-in";
    const all = [...panel.querySelectorAll(sel)];
    const next = all[all.indexOf(input) + (up ? -1 : 1)];
    if (next) next.focus();
    else if (e.key === "Enter") input.blur();
  });

  $("colRefresh").addEventListener("click", async () => {
    const btn = $("colRefresh");
    btn.disabled = true;
    await flush();
    if (await load()) toast("Collection sheet updated", "success");
    btn.disabled = false;
  });

  /* Copy pending list (names + phone numbers) to send a reminder */
  $("copyPending").addEventListener("click", async () => {
    const m = col.months[col.month];
    const pend = pendingRows(false);
    if (!pend.length) return toast("Nobody is pending for this month", "info");
    const phoneOf = (id) => (state.members.find((x) => x.id === id) || {}).phone;
    const lines = pend.map((r, i) => {
      const p = phoneOf(r.id);
      return `${i + 1}. ${r.name || r.id}${p ? " – " + formatPhone(p) : ""}`;
    });
    const text = `${CONFIG.CLUB_NAME} – ${m.label} collection pending (${pend.length})\n${lines.join("\n")}`;
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const ta = Object.assign(document.createElement("textarea"), { value: text });
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      ta.remove();
    }
    toast(`Copied ${pend.length} pending ${pend.length === 1 ? "member" : "members"}`, "success");
  });

  /* Mark all pending as paid (respects the search box) */
  const bulkDialog = $("bulkDialog");
  $("markAllBtn").addEventListener("click", () => {
    const pend = pendingRows(true);
    if (!pend.length) return;
    const m = col.months[col.month];
    $("bulkCount").textContent = pend.length;
    $("bulkText").textContent = `Records a payment for ${m.label} for every pending member${col.query.trim() ? " matching your search" : ""}. You can change any of them afterwards.`;
    $("bulkAmount").value = CONFIG.MONTHLY_AMOUNT || "";
    bulkDialog.showModal();
    $("bulkAmount").select();
  });
  $("bulkAmount").addEventListener("input", (e) => { e.target.value = e.target.value.replace(/\D/g, ""); });
  bulkDialog.addEventListener("click", (e) => { if (e.target === bulkDialog) bulkDialog.close(); });
  function confirmBulk() {
    const amount = Number($("bulkAmount").value);
    if (!$("bulkAmount").value || !Number.isInteger(amount) || amount <= 0 || amount > 1000000) {
      $("bulkAmount").closest(".field").classList.add("is-invalid");
      return;
    }
    $("bulkAmount").closest(".field").classList.remove("is-invalid");
    const pend = pendingRows(true);
    pend.forEach((r) => queueEdit(r.id, col.month, amount));
    bulkDialog.close();
    clearTimeout(col.timer);
    flush();
    toast(`Marked ${pend.length} ${pend.length === 1 ? "member" : "members"} as paid`, "success");
  }
  $("bulkConfirm").addEventListener("click", confirmBulk);
  $("bulkAmount").addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); confirmBulk(); } });

  /* Export the whole collection sheet */
  $("colExport").addEventListener("click", () => {
    if (!col.rows.length) return toast("Nothing to export", "error");
    const cell = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const rows = [
      ["Member ID", "Member Name", ...col.months.map((m) => m.label), "Total Collected"],
      ...col.rows.map((r) => [r.id, r.name + (r.active ? "" : " (removed)"), ...r.values.map(shown), rowTotal(r)]),
      ["", "MONTHLY TOTAL", ...col.months.map((_, i) => monthStats(i).total), col.rows.reduce((t, r) => t + rowTotal(r), 0)],
    ];
    const csv = "﻿" + rows.map((r) => r.map(cell).join(",")).join("\r\n");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    a.download = `${CONFIG.ID_PREFIX}-monthly-collection-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  });

  /* ---------- Wiring to the dashboard ---------- */
  window.addEventListener("admin:tab", (e) => {
    if (e.detail !== "collection") return;
    startPoll();
    if (!col.loaded) load();
    else tick();
  });
  window.addEventListener("admin:logout", () => {
    stopPoll();
    clearTimeout(col.timer);
    Object.assign(col, { loaded: false, months: [], rows: [], queue: new Map(), inflight: new Map(), lastSync: null });
    list.innerHTML = "";
    grid.innerHTML = "";
    $("colSync").textContent = "Loading…";
  });
  // admin.js may have opened this tab (from #collection) before this file loaded
  if (currentTab === "collection" && getKey()) { startPoll(); load(); }

  // Don't lose an edit that is still waiting to be sent
  window.addEventListener("beforeunload", (e) => {
    if (col.queue.size || col.inflight.size) { flush(); e.preventDefault(); e.returnValue = ""; }
  });
})();
