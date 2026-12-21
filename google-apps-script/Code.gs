/**
 * Club Registration — Google Apps Script backend
 * ------------------------------------------------
 * Paste this whole file into Extensions → Apps Script of your Google Sheet.
 * Set your admin key in Project Settings → Script Properties:
 *     Property: ADMIN_KEY     Value: <your secret key>
 * Then run `setup` once from the editor, and
 * Deploy → New deployment → Web app (Execute as: Me, Who has access: Anyone).
 * See README.md for step-by-step instructions.
 *
 * No Aadhaar data is collected or stored. Each mobile number can register only once.
 * Running `setup` removes the old Aadhaar columns and the AADHAAR_SECRET property, if present.
 */

const SHEET_NAME = 'Members';
const ID_PREFIX = 'KAASC';    // Member IDs look like KAASC-0001
const HEADERS = ['Member ID', 'Registered On', 'Name', 'Phone', 'Date of Birth', 'Age'];
const COL_PHONE = 4;

// Monthly collection tab: one row per member, one column per month, totals by formula.
// Admins can edit amounts here directly or from the admin dashboard; both stay in sync.
const COLLECTION_SHEET = 'Monthly Collection';
const COLLECTION_START = { year: 2026, month: 12 }; // first month column (Dec 2026)
const COLLECTION_END = { year: 2027, month: 12 };   // last month column (Dec 2027)
const C_ID = 'Member ID';
const C_NAME = 'Member Name';
const C_TOTAL = 'Total Collected';
const C_TOTAL_ROW = 'MONTHLY TOTAL';
const C_FIRST_ROW = 3; // row 1 = headers, row 2 = monthly totals, members from row 3
const MAX_AMOUNT = 1000000;
const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

// Club fund: one row per income or expense, added from the admin dashboard (or typed in the sheet).
// Monthly collection money is NOT entered here: the dashboard adds it from the Monthly Collection tab.
const FUND_SHEET = 'Club Fund';
const FUND_HEADERS = ['Entry ID', 'Date', 'Type', 'Category', 'Note', 'Amount', 'Added On'];
const FUND_MAX_ROWS = 5000;

// Carol collection: one row per day's collection or expense during the Christmas carol, added from
// the admin dashboard's Carol tab (or typed in the sheet). Its totals show in the Club fund by themselves,
// so carol money is never typed into the Club Fund tab as well.
const CAROL_SHEET = 'Carol Collection';
const CAROL_HEADERS = ['Entry ID', 'Date', 'Type', 'Category', 'Note', 'Amount', 'Added On'];
const CAROL_MAX_ROWS = 5000;

// Photo gallery: admins upload photos from the dashboard. Each photo is saved in a Google Drive
// folder (shared as "anyone with the link can view") and listed in the Gallery tab.
// Photos marked "Show in Hero" play as the slideshow at the top of the home page.
const GALLERY_SHEET = 'Gallery';
const GALLERY_HEADERS = ['Photo ID', 'Drive File ID', 'Album', 'Caption', 'Show in Hero', 'Width', 'Height', 'Added On'];
const GALLERY_FOLDER_NAME = 'KAASC Gallery';
const GALLERY_MAX_BYTES = 6 * 1024 * 1024; // the dashboard shrinks photos to well under this
const GALLERY_MAX_PHOTOS = 1500;

// Public home page: tabs the admin fills in directly in the sheet (headers are created by `setup`).
// Only these tabs and members' NAMES are ever sent to the public home page.
const PUBLIC_TABS = {
  'Fixtures': ['Date', 'Time', 'Opponent', 'Competition', 'Venue', 'Home or Away', 'Our Score', 'Their Score', 'Notes'],
  'News': ['Date', 'Title', 'Message'],
  'Training': ['Day', 'Time', 'Place', 'Notes'],
};
// "Season" tab: the season record typed in by hand (Stat | Value). A filled value overrides what
// the home page works out from the Fixtures results; leave a value blank to use the Fixtures figure.
// Form = results oldest to newest, e.g. "W W W W L" (the last one is the latest game).
const SEASON_SHEET = 'Season';
const SEASON_STATS = [
  // [label in the sheet, key sent to the home page, starting value]
  ['Played', 'played', 5],
  ['Won', 'won', 4],
  ['Drawn', 'drawn', 0],
  ['Lost', 'lost', 1],
  ['Goals For', 'goalsFor', 7],
  ['Goals Against', 'goalsAgainst', 0],
  ['Form', 'form', 'W W W W L'],
];
const HOME_CACHE_KEY = 'public_home_v1';
const HOME_CACHE_SECONDS = 60; // edits in the sheet show on the home page within a minute

// Wrong admin keys allowed before admin login is locked, and for how long
const ADMIN_MAX_FAILS = 5;
const ADMIN_LOCK_SECONDS = 15 * 60;

/* ---------- Entry points ---------- */
function doGet() {
  return json({ ok: true, message: 'Club registration API is running.' });
}

function doPost(e) {
  let body;
  try {
    body = JSON.parse(e.postData.contents);
  } catch (err) {
    return json({ ok: false, error: 'Invalid request.' });
  }
  try {
    if (body.action === 'home') return json(publicHome());
    if (body.action === 'register') return json(register(body.data || {}));
    if (body.action === 'list') return json(listMembers(body.key));
    if (body.action === 'delete') return json(deleteMember(body.key, body.id));
    if (body.action === 'collections') return json(listCollections(body.key));
    if (body.action === 'saveCollections') return json(saveCollections(body.key, body.edits));
    if (body.action === 'fund') return json(listFund(body.key));
    if (body.action === 'saveFund') return json(saveFund(body.key, body.entry));
    if (body.action === 'deleteFund') return json(deleteFund(body.key, body.id));
    if (body.action === 'carol') return json(listCarol(body.key));
    if (body.action === 'saveCarol') return json(saveCarol(body.key, body.entry));
    if (body.action === 'deleteCarol') return json(deleteCarol(body.key, body.id));
    if (body.action === 'gallery') return json(listGallery(body.key));
    if (body.action === 'uploadPhoto') return json(uploadPhoto(body.key, body.photo));
    if (body.action === 'updatePhoto') return json(updatePhoto(body.key, body.photo));
    if (body.action === 'deletePhoto') return json(deletePhoto(body.key, body.id));
    return json({ ok: false, error: 'Unknown action.' });
  } catch (err) {
    console.error(err && err.message); // never log request bodies: they contain personal details
    return json({ ok: false, error: 'Something went wrong. Please try again.' });
  }
}

/* ---------- Actions ---------- */

/** True if this mobile number is already in the sheet (compares the last 10 digits). */
function isPhoneRegistered(sheet, phone) {
  const last = sheet.getLastRow();
  if (last < 2) return false;
  return sheet.getRange(2, COL_PHONE, last - 1, 1).getValues().some(function (r) {
    return String(r[0]).replace(/\D/g, '').slice(-10) === phone;
  });
}

function register(data) {
  const name = String(data.name || '').trim().replace(/\s+/g, ' ');
  const phone = String(data.phone || '').replace(/\D/g, '');
  const dob = String(data.dob || '');

  // Server-side validation (never trust the browser alone)
  if (name.length < 3 || name.length > 80 || !/^[A-Za-z][A-Za-z .'-]*$/.test(name)) {
    return { ok: false, error: 'Please enter a valid name.' };
  }
  if (!/^[6-9]\d{9}$/.test(phone)) return { ok: false, error: 'Please enter a valid 10-digit mobile number.' };
  const age = calcAge(dob);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dob) || isNaN(age) || age < 0 || age > 120) {
    return { ok: false, error: 'Please enter a valid date of birth.' };
  }

  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const sheet = getSheet();
    const last = sheet.getLastRow();

    // One membership per mobile number.
    // Checked inside the lock, so two people submitting at once can't both get through.
    if (isPhoneRegistered(sheet, phone)) {
      return { ok: false, code: 'DUPLICATE_PHONE', error: 'This mobile number is already registered' };
    }

    const props = PropertiesService.getScriptProperties();
    const next = Number(props.getProperty('NEXT_ID') || last) + 1;
    props.setProperty('NEXT_ID', String(next));
    const memberId = ID_PREFIX + '-' + ('0000' + next).slice(-4);

    // Leading apostrophe keeps numbers/dates stored as plain text
    sheet.appendRow([memberId, new Date(), name, "'" + phone, "'" + dob, age]);

    // Add the new member to the Monthly Collection tab. A problem there must never fail
    // the registration: the admin dashboard adds any missing members when it loads.
    try {
      syncCollections();
    } catch (err) {
      console.error('Collection sync after register: ' + (err && err.message));
    }
    clearHomeCache(); // the new name shows on the home page straight away
    return { ok: true, memberId: memberId };
  } finally {
    lock.releaseLock();
  }
}

/** Returns an error response if the admin key is wrong or login is locked, otherwise null. */
function checkAdmin(key) {
  const adminKey = PropertiesService.getScriptProperties().getProperty('ADMIN_KEY');
  if (!adminKey) return { ok: false, error: 'Admin key is not set up yet. Add ADMIN_KEY in Script Properties.' };

  const cache = CacheService.getScriptCache();
  const fails = Number(cache.get('admin_fails') || 0);
  if (fails >= ADMIN_MAX_FAILS) {
    return { ok: false, code: 'LOCKED', error: 'Too many wrong admin keys. Admin login is locked for 15 minutes.' };
  }
  if (!key || String(key) !== adminKey) {
    cache.put('admin_fails', String(fails + 1), ADMIN_LOCK_SECONDS);
    Utilities.sleep(800); // slow down guessing
    return { ok: false, error: 'Invalid admin key.' };
  }
  if (fails) cache.remove('admin_fails');
  return null;
}

/** Permanently removes one member's row, found by Member ID. Admin only. */
function deleteMember(key, id) {
  const denied = checkAdmin(key);
  if (denied) return denied;
  id = String(id || '').trim();
  if (!id) return { ok: false, error: 'No member selected.' };

  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const sheet = getSheet();
    const last = sheet.getLastRow();
    if (last < 2) return { ok: false, error: 'Member not found. It may already be deleted.' };
    const ids = sheet.getRange(2, 1, last - 1, 1).getValues();
    for (let i = 0; i < ids.length; i++) {
      if (String(ids[i][0]) === id) {
        sheet.deleteRow(i + 2);
        clearHomeCache();
        return { ok: true };
      }
    }
    return { ok: false, error: 'Member not found. It may already be deleted.' };
  } finally {
    lock.releaseLock();
  }
}

function listMembers(key) {
  const denied = checkAdmin(key);
  if (denied) return denied;

  const sheet = getSheet();
  const last = sheet.getLastRow();
  if (last < 2) return { ok: true, members: [] };

  const rows = sheet.getRange(2, 1, last - 1, HEADERS.length).getValues();
  const members = rows
    .filter(function (r) { return r[0]; })
    .map(function (r) {
      const dob = r[4] instanceof Date
        ? Utilities.formatDate(r[4], Session.getScriptTimeZone(), 'yyyy-MM-dd')
        : String(r[4]);
      return {
        id: String(r[0]),
        timestamp: r[1] instanceof Date ? r[1].toISOString() : String(r[1]),
        name: String(r[2]),
        phone: String(r[3]),
        dob: dob,
        age: calcAge(dob),
      };
    });
  return { ok: true, members: members };
}

/* ---------- Monthly collection ---------- */

/** Months from COLLECTION_START to COLLECTION_END: [{ key: '2026-12', label: 'Dec 2026' }, ...] */
function collectionMonths() {
  const out = [];
  let y = COLLECTION_START.year, m = COLLECTION_START.month;
  while (y < COLLECTION_END.year || (y === COLLECTION_END.year && m <= COLLECTION_END.month)) {
    out.push({ key: y + '-' + ('0' + m).slice(-2), label: MONTH_NAMES[m - 1] + ' ' + y });
    m++;
    if (m > 12) { m = 1; y++; }
  }
  return out;
}

function columnLetter(n) {
  let s = '';
  while (n > 0) { const r = (n - 1) % 26; s = String.fromCharCode(65 + r) + s; n = Math.floor((n - 1) / 26); }
  return s;
}

function getCollectionSheet() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName(COLLECTION_SHEET);
  if (!sheet) sheet = ss.insertSheet(COLLECTION_SHEET);
  if (sheet.getLastRow() === 0) buildCollectionSheet(sheet);
  return sheet;
}

/** Writes headers, the MONTHLY TOTAL row and formatting on an empty tab. */
function buildCollectionSheet(sheet) {
  const months = collectionMonths();
  const headers = [C_ID, C_NAME].concat(months.map(function (m) { return m.label; }), [C_TOTAL]);
  const n = headers.length;
  const firstM = columnLetter(3), lastM = columnLetter(2 + months.length);

  // Plain text, so Sheets doesn't turn "Dec 2026" into a date
  sheet.getRange(1, 1, 1, n).setNumberFormat('@').setValues([headers])
    .setFontWeight('bold').setBackground('#0369a1').setFontColor('#ffffff').setHorizontalAlignment('center');

  const totals = ['', C_TOTAL_ROW];
  months.forEach(function (m, i) {
    const c = columnLetter(3 + i);
    totals.push('=SUM(' + c + C_FIRST_ROW + ':' + c + ')');
  });
  totals.push('=SUM(' + firstM + '2:' + lastM + '2)');
  sheet.getRange(2, 1, 1, n).setValues([totals])
    .setFontWeight('bold').setBackground('#e0f2fe').setFontColor('#082f49');

  sheet.getRange(2, 3, sheet.getMaxRows() - 1, months.length + 1).setNumberFormat('#,##0').setHorizontalAlignment('center');
  sheet.getRange(1, n, sheet.getMaxRows(), 1).setFontWeight('bold');
  sheet.setFrozenRows(2);
  sheet.setFrozenColumns(2);
  sheet.setColumnWidth(1, 110);
  sheet.setColumnWidth(2, 210);
  sheet.setColumnWidths(3, months.length, 90);
  sheet.setColumnWidth(n, 130);
}

/** Finds each column by its header text, so admins can move or add columns in the sheet. */
function collectionLayout(sheet) {
  const lastCol = Math.max(sheet.getLastColumn(), 1);
  const head = sheet.getRange(1, 1, 1, lastCol).getDisplayValues()[0]
    .map(function (h) { return String(h).trim().toLowerCase(); });
  const find = function (label) { return head.indexOf(String(label).toLowerCase()) + 1; };
  const months = collectionMonths()
    .map(function (m) { return { key: m.key, label: m.label, col: find(m.label) }; })
    .filter(function (m) { return m.col > 0; });
  const layout = { idCol: find(C_ID), nameCol: find(C_NAME), totalCol: find(C_TOTAL), months: months, lastCol: lastCol };
  if (!layout.idCol || !layout.nameCol || !months.length) {
    throw new Error('The "' + COLLECTION_SHEET + '" tab is missing its Member ID, Member Name or month headers.');
  }
  return layout;
}

/** Map of Member ID → sheet row in the collection tab. */
function collectionRowIndex(sheet, layout) {
  const index = {};
  const last = sheet.getLastRow();
  if (last < C_FIRST_ROW) return index;
  sheet.getRange(C_FIRST_ROW, layout.idCol, last - C_FIRST_ROW + 1, 1).getValues()
    .forEach(function (r, i) { const id = String(r[0]).trim(); if (id) index[id] = C_FIRST_ROW + i; });
  return index;
}

/** [{ id, name }] from the Members tab. */
function registeredMembers() {
  const sheet = getSheet();
  const last = sheet.getLastRow();
  if (last < 2) return [];
  return sheet.getRange(2, 1, last - 1, 3).getValues()
    .filter(function (r) { return String(r[0]).trim(); })
    .map(function (r) { return { id: String(r[0]).trim(), name: String(r[2]).trim() }; });
}

/**
 * Adds every registered member who has no row yet to the collection tab
 * (and fills in a blank name). Never removes rows: payment records are kept
 * even if a member is deleted. The caller must hold the script lock.
 */
function syncCollections() {
  const sheet = getCollectionSheet();
  const layout = collectionLayout(sheet);
  const index = collectionRowIndex(sheet, layout);
  const members = registeredMembers();

  members.forEach(function (m) {
    const row = index[m.id];
    if (row && m.name && !String(sheet.getRange(row, layout.nameCol).getValue()).trim()) {
      sheet.getRange(row, layout.nameCol).setValue(m.name);
    }
  });

  const missing = members.filter(function (m) { return !index[m.id]; });
  if (!missing.length) return 0;

  const start = Math.max(sheet.getLastRow() + 1, C_FIRST_ROW);
  const firstM = columnLetter(layout.months[0].col);
  const lastM = columnLetter(layout.months[layout.months.length - 1].col);
  const rows = missing.map(function (m, i) {
    const r = new Array(layout.lastCol).fill('');
    r[layout.idCol - 1] = m.id;
    r[layout.nameCol - 1] = m.name;
    if (layout.totalCol) r[layout.totalCol - 1] = '=SUM(' + firstM + (start + i) + ':' + lastM + (start + i) + ')';
    return r;
  });
  sheet.getRange(start, 1, rows.length, layout.lastCol).setValues(rows);
  return missing.length;
}

/** A month cell as the dashboard sees it: a number, null (blank = not paid), or the text typed in the sheet. */
function collectionCell(v) {
  if (v === '' || v === null || v === undefined) return null;
  if (typeof v === 'number') return v;
  if (v instanceof Date) return Utilities.formatDate(v, Session.getScriptTimeZone(), 'dd MMM yyyy');
  const s = String(v).trim();
  if (!s) return null;
  const num = Number(s.replace(/[₹,\s]/g, ''));
  return isNaN(num) ? s : num;
}

/** The whole collection grid for the admin dashboard. Adds new members first. */
function listCollections(key) {
  const denied = checkAdmin(key);
  if (denied) return denied;

  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  let sheet, layout, data;
  try {
    syncCollections();
    sheet = getCollectionSheet();
    layout = collectionLayout(sheet);
    const last = sheet.getLastRow();
    data = last >= C_FIRST_ROW ? sheet.getRange(C_FIRST_ROW, 1, last - C_FIRST_ROW + 1, layout.lastCol).getValues() : [];
  } finally {
    lock.releaseLock();
  }

  const active = {};
  registeredMembers().forEach(function (m) { active[m.id] = true; });
  const rows = data
    .filter(function (r) { return String(r[layout.idCol - 1]).trim(); })
    .map(function (r) {
      const id = String(r[layout.idCol - 1]).trim();
      return {
        id: id,
        name: String(r[layout.nameCol - 1]).trim(),
        active: !!active[id],
        values: layout.months.map(function (m) { return collectionCell(r[m.col - 1]); }),
      };
    });
  return {
    ok: true,
    months: layout.months.map(function (m) { return { key: m.key, label: m.label }; }),
    rows: rows,
  };
}

/**
 * Saves amounts from the dashboard. edits = [{ id, month: '2027-01', amount: 50 | null }].
 * null clears the cell (marks the month as not paid).
 */
function saveCollections(key, edits) {
  const denied = checkAdmin(key);
  if (denied) return denied;
  if (!Array.isArray(edits) || !edits.length) return { ok: false, error: 'Nothing to save.' };
  if (edits.length > 2000) return { ok: false, error: 'Too many changes at once.' };

  for (let i = 0; i < edits.length; i++) {
    const a = edits[i].amount;
    if (a !== null && (typeof a !== 'number' || !isFinite(a) || a < 0 || a > MAX_AMOUNT || Math.round(a) !== a)) {
      return { ok: false, error: 'Amounts must be whole rupees between 0 and ' + MAX_AMOUNT + '.' };
    }
  }

  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const sheet = getCollectionSheet();
    const layout = collectionLayout(sheet);
    const monthCol = {};
    layout.months.forEach(function (m) { monthCol[m.key] = m.col; });
    let index = collectionRowIndex(sheet, layout);

    let synced = false;
    const missing = [];
    let saved = 0;
    edits.forEach(function (e) {
      const id = String(e.id || '').trim();
      const col = monthCol[String(e.month)];
      if (!id || !col) { missing.push(id || '?'); return; }
      if (!index[id] && !synced) { syncCollections(); index = collectionRowIndex(sheet, layout); synced = true; }
      const row = index[id];
      if (!row) { missing.push(id); return; }
      sheet.getRange(row, col).setValue(e.amount === null ? '' : e.amount);
      saved++;
    });
    if (missing.length && !saved) return { ok: false, error: 'Member or month not found in the collection sheet.' };
    return { ok: true, saved: saved, missing: missing };
  } finally {
    lock.releaseLock();
  }
}

/* ---------- Club fund ---------- */

function getFundSheet() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName(FUND_SHEET);
  if (!sheet) sheet = ss.insertSheet(FUND_SHEET);
  if (sheet.getLastRow() === 0) {
    sheet.getRange(1, 1, 1, FUND_HEADERS.length).setValues([FUND_HEADERS])
      .setFontWeight('bold').setBackground('#0369a1').setFontColor('#ffffff');
    sheet.setFrozenRows(1);
    sheet.setColumnWidths(1, FUND_HEADERS.length, 130);
    sheet.setColumnWidth(5, 320);
    sheet.getRange(2, 2, sheet.getMaxRows() - 1, 1).setNumberFormat('yyyy-mm-dd');
    sheet.getRange(2, 6, sheet.getMaxRows() - 1, 1).setNumberFormat('#,##0');
    sheet.getRange(2, 3, sheet.getMaxRows() - 1, 1).setDataValidation(
      SpreadsheetApp.newDataValidation().requireValueInList(['Income', 'Expense'], true).setAllowInvalid(false).build());
  }
  return sheet;
}

/** Sheet text can't start a formula: a leading = + - @ is kept as plain text. */
function plainText(s, max) {
  s = String(s == null ? '' : s).replace(/\s+/g, ' ').trim().slice(0, max);
  return /^[=+\-@]/.test(s) ? "'" + s : s;
}

function fundDate(v) {
  if (v instanceof Date) return Utilities.formatDate(v, Session.getScriptTimeZone(), 'yyyy-MM-dd');
  const s = String(v || '').trim();
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return m[1] + '-' + ('0' + m[2]).slice(-2) + '-' + ('0' + m[3]).slice(-2);
  m = s.match(/^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{4})$/); // 24/12/2026
  if (m) return m[3] + '-' + ('0' + m[2]).slice(-2) + '-' + ('0' + m[1]).slice(-2);
  return '';
}

function fundType(v) {
  const s = String(v || '').trim().toLowerCase();
  if (s.indexOf('exp') === 0) return 'expense';
  if (s.indexOf('inc') === 0) return 'income';
  return '';
}

/** Total collected per month from the Monthly Collection tab: { '2026-12': 2750, ... } */
function collectionMonthTotals() {
  const sheet = getCollectionSheet();
  const layout = collectionLayout(sheet);
  const last = sheet.getLastRow();
  const totals = {};
  const paid = {};
  layout.months.forEach(function (m) { totals[m.key] = 0; });
  if (last < C_FIRST_ROW) return { totals: totals, paid: paid };
  const data = sheet.getRange(C_FIRST_ROW, 1, last - C_FIRST_ROW + 1, layout.lastCol).getValues();
  data.forEach(function (r) {
    if (!String(r[layout.idCol - 1]).trim()) return;
    layout.months.forEach(function (m) {
      const v = collectionCell(r[m.col - 1]);
      if (typeof v === 'number' && v > 0) { totals[m.key] += v; paid[m.key] = (paid[m.key] || 0) + 1; }
    });
  });
  return { totals: totals, paid: paid };
}

/** Every fund entry, plus monthly collection totals. Gives an Entry ID to rows typed in the sheet without one. */
function listFund(key) {
  const denied = checkAdmin(key);
  if (denied) return denied;

  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  let rows;
  try {
    const sheet = getFundSheet();
    const last = sheet.getLastRow();
    rows = last >= 2 ? sheet.getRange(2, 1, last - 1, FUND_HEADERS.length).getValues() : [];
    rows.forEach(function (r, i) {
      if (!String(r[0]).trim() && (r[2] || r[5])) {
        r[0] = newFundId();
        sheet.getRange(i + 2, 1).setValue(r[0]);
      }
    });
  } finally {
    lock.releaseLock();
  }

  const entries = [];
  rows.forEach(function (r) {
    const type = fundType(r[2]);
    const amount = collectionCell(r[5]);
    if (!type || typeof amount !== 'number' || !(amount > 0)) return; // skip blank or half-typed rows
    entries.push({
      id: String(r[0]).trim(),
      date: fundDate(r[1]),
      type: type,
      category: String(r[3]).trim() || (type === 'income' ? 'Other income' : 'Other expense'),
      note: String(r[4]).trim(),
      amount: amount,
    });
  });

  let collection = { months: [], totals: {}, paid: {} };
  try {
    const c = collectionMonthTotals();
    collection = { months: collectionMonths(), totals: c.totals, paid: c.paid };
  } catch (err) { /* no collection tab yet: the fund still works */ }
  let carol = [];
  try { carol = carolMonthTotals(); } catch (err) { /* no carol tab yet: the fund still works */ }
  return { ok: true, entries: entries, collection: collection, carol: carol };
}

function newFundId() {
  return 'F-' + Utilities.getUuid().replace(/-/g, '').slice(0, 10).toUpperCase();
}

/** Adds an entry, or updates it when entry.id is given. */
function saveFund(key, entry) {
  const denied = checkAdmin(key);
  if (denied) return denied;
  entry = entry || {};
  const type = fundType(entry.type);
  const amount = Number(entry.amount);
  const date = fundDate(entry.date);
  const category = plainText(entry.category, 40);
  const note = plainText(entry.note, 200);
  if (!type) return { ok: false, error: 'Choose Income or Expense.' };
  if (!isFinite(amount) || amount <= 0 || amount > MAX_AMOUNT || Math.round(amount) !== amount) {
    return { ok: false, error: 'Enter the amount in whole rupees, up to ' + MAX_AMOUNT + '.' };
  }
  if (!date) return { ok: false, error: 'Choose a valid date.' };
  if (!category) return { ok: false, error: 'Choose a category.' };

  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const sheet = getFundSheet();
    const values = [date, type === 'income' ? 'Income' : 'Expense', category, note, amount];
    const id = String(entry.id || '').trim();
    if (id) {
      const row = fundRow(sheet, id);
      if (!row) return { ok: false, error: 'This entry was deleted from the sheet. Refresh and try again.' };
      sheet.getRange(row, 2, 1, values.length).setValues([values]);
      return { ok: true, id: id };
    }
    if (sheet.getLastRow() > FUND_MAX_ROWS) return { ok: false, error: 'The Club Fund tab is full.' };
    const newId = newFundId();
    sheet.appendRow([newId].concat(values).concat([new Date()]));
    return { ok: true, id: newId };
  } finally {
    lock.releaseLock();
  }
}

function deleteFund(key, id) {
  const denied = checkAdmin(key);
  if (denied) return denied;
  id = String(id || '').trim();
  if (!id) return { ok: false, error: 'No entry selected.' };
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const sheet = getFundSheet();
    const row = fundRow(sheet, id);
    if (!row) return { ok: false, error: 'Entry not found. It may already be deleted.' };
    sheet.deleteRow(row);
    return { ok: true };
  } finally {
    lock.releaseLock();
  }
}

/** Sheet row of an entry, found by Entry ID (0 if missing). */
function fundRow(sheet, id) {
  const last = sheet.getLastRow();
  if (last < 2) return 0;
  const ids = sheet.getRange(2, 1, last - 1, 1).getValues();
  for (let i = 0; i < ids.length; i++) if (String(ids[i][0]).trim() === id) return i + 2;
  return 0;
}

/* ---------- Carol collection ---------- */

function getCarolSheet() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName(CAROL_SHEET);
  if (!sheet) sheet = ss.insertSheet(CAROL_SHEET);
  if (sheet.getLastRow() === 0) {
    sheet.getRange(1, 1, 1, CAROL_HEADERS.length).setValues([CAROL_HEADERS])
      .setFontWeight('bold').setBackground('#b91c1c').setFontColor('#ffffff');
    sheet.setFrozenRows(1);
    sheet.setColumnWidths(1, CAROL_HEADERS.length, 130);
    sheet.setColumnWidth(5, 320);
    sheet.getRange(2, 2, sheet.getMaxRows() - 1, 1).setNumberFormat('yyyy-mm-dd');
    sheet.getRange(2, 6, sheet.getMaxRows() - 1, 1).setNumberFormat('#,##0');
    sheet.getRange(2, 3, sheet.getMaxRows() - 1, 1).setDataValidation(
      SpreadsheetApp.newDataValidation().requireValueInList(['Collection', 'Expense'], true).setAllowInvalid(false).build());
  }
  return sheet;
}

/** "Collection" / "Expense" typed in the sheet → 'in' / 'out' ('' if neither). */
function carolType(v) {
  const s = String(v || '').trim().toLowerCase();
  if (s.indexOf('exp') === 0 || s === 'out') return 'out';
  if (s.indexOf('col') === 0 || s.indexOf('inc') === 0 || s === 'in') return 'in';
  return '';
}

/** Every complete row of the Carol Collection tab. Gives an Entry ID to rows typed in the sheet without one. */
function readCarol() {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  let rows;
  try {
    const sheet = getCarolSheet();
    const last = sheet.getLastRow();
    rows = last >= 2 ? sheet.getRange(2, 1, last - 1, CAROL_HEADERS.length).getValues() : [];
    rows.forEach(function (r, i) {
      if (!String(r[0]).trim() && (r[2] || r[5])) {
        r[0] = newCarolId();
        sheet.getRange(i + 2, 1).setValue(r[0]);
      }
    });
  } finally {
    lock.releaseLock();
  }
  const entries = [];
  rows.forEach(function (r) {
    const type = carolType(r[2]);
    const amount = collectionCell(r[5]);
    const date = fundDate(r[1]);
    if (!type || !date || typeof amount !== 'number' || !(amount > 0)) return; // skip blank or half-typed rows
    entries.push({
      id: String(r[0]).trim(), date: date, type: type,
      category: String(r[3]).trim() || (type === 'out' ? 'Other expense' : ''),
      note: String(r[4]).trim(), amount: amount,
    });
  });
  return entries;
}

function listCarol(key) {
  const denied = checkAdmin(key);
  if (denied) return denied;
  return { ok: true, entries: readCarol() };
}

/** Carol money per month, for the Club fund: [{ month: '2026-12', collected, spent, lastIn, lastOut, days, expenses }] */
function carolMonthTotals() {
  const by = {};
  readCarol().forEach(function (e) {
    const k = e.date.slice(0, 7);
    const m = by[k] || (by[k] = { month: k, collected: 0, spent: 0, lastIn: '', lastOut: '', dayset: {}, expenses: 0 });
    if (e.type === 'in') {
      m.collected += e.amount; m.dayset[e.date] = true;
      if (e.date > m.lastIn) m.lastIn = e.date;
    } else {
      m.spent += e.amount; m.expenses++;
      if (e.date > m.lastOut) m.lastOut = e.date;
    }
  });
  return Object.keys(by).sort().map(function (k) {
    const m = by[k];
    return { month: k, collected: m.collected, spent: m.spent, lastIn: m.lastIn, lastOut: m.lastOut,
      days: Object.keys(m.dayset).length, expenses: m.expenses };
  });
}

function newCarolId() {
  return 'C-' + Utilities.getUuid().replace(/-/g, '').slice(0, 10).toUpperCase();
}

/** Adds an entry, or updates it when entry.id is given. type: 'in' (collection) or 'out' (expense). */
function saveCarol(key, entry) {
  const denied = checkAdmin(key);
  if (denied) return denied;
  entry = entry || {};
  const type = carolType(entry.type);
  const amount = Number(entry.amount);
  const date = fundDate(entry.date);
  const category = plainText(entry.category, 40);
  const note = plainText(entry.note, 200);
  if (!type) return { ok: false, error: 'Choose Collection or Expense.' };
  if (!isFinite(amount) || amount <= 0 || amount > MAX_AMOUNT || Math.round(amount) !== amount) {
    return { ok: false, error: 'Enter the amount in whole rupees, up to ' + MAX_AMOUNT + '.' };
  }
  if (!date) return { ok: false, error: 'Choose a valid date.' };
  if (type === 'out' && !category) return { ok: false, error: 'Choose the type of expense.' };

  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const sheet = getCarolSheet();
    const values = [date, type === 'in' ? 'Collection' : 'Expense', category, note, amount];
    const id = String(entry.id || '').trim();
    if (id) {
      const row = fundRow(sheet, id);
      if (!row) return { ok: false, error: 'This entry was deleted from the sheet. Refresh and try again.' };
      sheet.getRange(row, 2, 1, values.length).setValues([values]);
      return { ok: true, id: id };
    }
    if (sheet.getLastRow() > CAROL_MAX_ROWS) return { ok: false, error: 'The Carol Collection tab is full.' };
    const newId = newCarolId();
    sheet.appendRow([newId].concat(values).concat([new Date()]));
    return { ok: true, id: newId };
  } finally {
    lock.releaseLock();
  }
}

function deleteCarol(key, id) {
  const denied = checkAdmin(key);
  if (denied) return denied;
  id = String(id || '').trim();
  if (!id) return { ok: false, error: 'No entry selected.' };
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const sheet = getCarolSheet();
    const row = fundRow(sheet, id);
    if (!row) return { ok: false, error: 'Entry not found. It may already be deleted.' };
    sheet.deleteRow(row);
    return { ok: true };
  } finally {
    lock.releaseLock();
  }
}

/* ---------- Photo gallery ---------- */

function getGallerySheet() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName(GALLERY_SHEET);
  if (!sheet) sheet = ss.insertSheet(GALLERY_SHEET);
  if (sheet.getLastRow() === 0) {
    sheet.getRange(1, 1, 1, GALLERY_HEADERS.length).setValues([GALLERY_HEADERS])
      .setFontWeight('bold').setBackground('#0369a1').setFontColor('#ffffff');
    sheet.setFrozenRows(1);
    sheet.setColumnWidths(1, GALLERY_HEADERS.length, 130);
    sheet.setColumnWidth(2, 280);
    sheet.setColumnWidth(4, 320);
    sheet.getRange(2, 5, sheet.getMaxRows() - 1, 1).insertCheckboxes();
  }
  return sheet;
}

/** The Drive folder that holds the photos. Created on first use; its ID is kept in Script Properties. */
function getGalleryFolder() {
  const props = PropertiesService.getScriptProperties();
  const id = props.getProperty('GALLERY_FOLDER_ID');
  if (id) {
    try {
      const f = DriveApp.getFolderById(id);
      if (!f.isTrashed()) return f;
    } catch (err) { /* deleted: make a new one */ }
  }
  const folder = DriveApp.createFolder(GALLERY_FOLDER_NAME);
  props.setProperty('GALLERY_FOLDER_ID', folder.getId());
  return folder;
}

const isTrue = function (v) { return v === true || /^(true|yes|y|1|✓)$/i.test(String(v).trim()); };

/** Every photo, newest first: [{ id, file, album, caption, hero, w, h }] */
function readGallery() {
  const sheet = getGallerySheet();
  const last = sheet.getLastRow();
  if (last < 2) return [];
  return sheet.getRange(2, 1, last - 1, GALLERY_HEADERS.length).getValues()
    .filter(function (r) { return String(r[0]).trim() && String(r[1]).trim(); })
    .map(function (r) {
      return {
        id: String(r[0]).trim(),
        file: String(r[1]).trim(),
        album: String(r[2]).trim() || 'Club',
        caption: String(r[3]).trim(),
        hero: isTrue(r[4]),
        w: Number(r[5]) || 0,
        h: Number(r[6]) || 0,
      };
    })
    .reverse();
}

function listGallery(key) {
  const denied = checkAdmin(key);
  if (denied) return denied;
  return { ok: true, photos: readGallery() };
}

/** photo = { data: base64 JPEG, album, caption, hero, w, h }. Saves it to Drive and lists it. */
function uploadPhoto(key, photo) {
  const denied = checkAdmin(key);
  if (denied) return denied;
  photo = photo || {};
  const data = String(photo.data || '');
  if (!data) return { ok: false, error: 'No photo received.' };
  if (data.length * 0.75 > GALLERY_MAX_BYTES) return { ok: false, error: 'This photo is too large.' };
  let bytes;
  try { bytes = Utilities.base64Decode(data); } catch (err) { return { ok: false, error: 'This photo could not be read.' }; }
  // JPEG files start with FF D8 FF (the dashboard always sends JPEG)
  if (bytes.length < 4 || bytes[0] !== -1 || bytes[1] !== -40 || bytes[2] !== -1) {
    return { ok: false, error: 'Only photos (JPEG) can be uploaded.' };
  }
  const album = plainText(photo.album, 40) || 'Club';
  const caption = plainText(photo.caption, 120);
  const w = Math.max(0, Math.min(10000, Math.round(Number(photo.w) || 0)));
  const h = Math.max(0, Math.min(10000, Math.round(Number(photo.h) || 0)));

  if (getGallerySheet().getLastRow() > GALLERY_MAX_PHOTOS) {
    return { ok: false, error: 'The gallery is full (' + GALLERY_MAX_PHOTOS + ' photos). Delete some old ones first.' };
  }
  const id = 'P-' + Utilities.getUuid().replace(/-/g, '').slice(0, 10).toUpperCase();
  const file = getGalleryFolder().createFile(Utilities.newBlob(bytes, 'image/jpeg', id + '.jpg'));
  try {
    file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
  } catch (err) {
    file.setTrashed(true);
    return { ok: false, error: 'Google Drive would not share the photo publicly. Check the Drive sharing settings of the club account.' };
  }

  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    getGallerySheet().appendRow([id, file.getId(), album, caption, !!photo.hero, w, h, new Date()]);
  } finally {
    lock.releaseLock();
  }
  clearHomeCache();
  return { ok: true, photo: { id: id, file: file.getId(), album: album, caption: caption, hero: !!photo.hero, w: w, h: h } };
}

/** Changes a photo's album, caption or hero setting. */
function updatePhoto(key, photo) {
  const denied = checkAdmin(key);
  if (denied) return denied;
  photo = photo || {};
  const id = String(photo.id || '').trim();
  if (!id) return { ok: false, error: 'No photo selected.' };
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const sheet = getGallerySheet();
    const row = galleryRow(sheet, id);
    if (!row) return { ok: false, error: 'This photo was deleted. Refresh and try again.' };
    if (photo.album !== undefined) sheet.getRange(row, 3).setValue(plainText(photo.album, 40) || 'Club');
    if (photo.caption !== undefined) sheet.getRange(row, 4).setValue(plainText(photo.caption, 120));
    if (photo.hero !== undefined) sheet.getRange(row, 5).setValue(!!photo.hero);
  } finally {
    lock.releaseLock();
  }
  clearHomeCache();
  return { ok: true };
}

/** Removes a photo from the gallery and moves its file to the Drive bin. */
function deletePhoto(key, id) {
  const denied = checkAdmin(key);
  if (denied) return denied;
  id = String(id || '').trim();
  if (!id) return { ok: false, error: 'No photo selected.' };
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  let fileId;
  try {
    const sheet = getGallerySheet();
    const row = galleryRow(sheet, id);
    if (!row) return { ok: false, error: 'Photo not found. It may already be deleted.' };
    fileId = String(sheet.getRange(row, 2).getValue()).trim();
    sheet.deleteRow(row);
  } finally {
    lock.releaseLock();
  }
  try { if (fileId) DriveApp.getFileById(fileId).setTrashed(true); } catch (err) { /* already gone */ }
  clearHomeCache();
  return { ok: true };
}

function galleryRow(sheet, id) {
  const last = sheet.getLastRow();
  if (last < 2) return 0;
  const ids = sheet.getRange(2, 1, last - 1, 1).getValues();
  for (let i = 0; i < ids.length; i++) if (String(ids[i][0]).trim() === id) return i + 2;
  return 0;
}

/* ---------- Public home page ---------- */

/** Creates a public tab with its headers if it doesn't exist yet. */
function getPublicTab(name) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName(name);
  if (!sheet) sheet = ss.insertSheet(name);
  if (sheet.getLastRow() === 0) {
    const headers = PUBLIC_TABS[name];
    sheet.getRange(1, 1, 1, headers.length).setValues([headers])
      .setFontWeight('bold').setBackground('#0369a1').setFontColor('#ffffff');
    sheet.setFrozenRows(1);
    sheet.setColumnWidths(1, headers.length, 140);
    if (headers[0] === 'Date') sheet.getRange(2, 1, sheet.getMaxRows() - 1, 1).setNumberFormat('yyyy-mm-dd');
    if (name === 'News') sheet.setColumnWidth(3, 420);
  }
  return sheet;
}

/** Rows of a public tab as objects keyed by header, e.g. { date, time, opponent, ... }. */
function readPublicTab(name, limit) {
  const sheet = getPublicTab(name);
  const last = sheet.getLastRow();
  if (last < 2) return [];
  const headers = PUBLIC_TABS[name];
  const keys = headers.map(function (h) { return h.toLowerCase().replace(/[^a-z]+(.)/g, function (_, c) { return c.toUpperCase(); }); });
  const range = sheet.getRange(2, 1, Math.min(last - 1, limit || 200), headers.length);
  const values = range.getValues();
  const shown = range.getDisplayValues();
  const tz = Session.getScriptTimeZone();
  return values
    .map(function (row, i) {
      const o = {};
      keys.forEach(function (k, j) {
        const v = row[j];
        if (k === 'date' && v instanceof Date) o[k] = Utilities.formatDate(v, tz, 'yyyy-MM-dd');
        else if (k === 'time' && v instanceof Date) o[k] = Utilities.formatDate(v, tz, 'HH:mm');
        else o[k] = String(shown[i][j]).trim();
      });
      return o;
    })
    .filter(function (o) { return Object.keys(o).some(function (k) { return o[k]; }); });
}

/** Creates the Season tab (filled with the starting values) if it doesn't exist yet. */
function getSeasonTab() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName(SEASON_SHEET);
  if (!sheet) sheet = ss.insertSheet(SEASON_SHEET);
  if (sheet.getLastRow() === 0) {
    sheet.getRange(1, 1, 1, 2).setValues([['Stat', 'Value']])
      .setFontWeight('bold').setBackground('#0369a1').setFontColor('#ffffff');
    sheet.setFrozenRows(1);
    sheet.getRange(2, 1, SEASON_STATS.length, 2).setValues(SEASON_STATS.map(function (s) { return [s[0], s[2]]; }));
    sheet.getRange(2, 1, SEASON_STATS.length, 1).setFontWeight('bold');
    sheet.getRange(2, 2, SEASON_STATS.length, 1).setNumberFormat('@').setHorizontalAlignment('left');
    sheet.setColumnWidths(1, 2, 160);
    sheet.getRange(SEASON_STATS.length + 3, 1)
      .setValue('Form: results oldest to newest, e.g. W W W W L (last = latest game). Leave a value blank to work it out from the Fixtures tab.')
      .setFontStyle('italic').setFontColor('#64748b');
  }
  return sheet;
}

/** The Season tab as { played: '5', ..., form: 'W W W W L' }, only the values that are filled in. */
function readSeason() {
  const sheet = getSeasonTab();
  const last = sheet.getLastRow();
  if (last < 2) return {};
  const byLabel = {};
  SEASON_STATS.forEach(function (s) { byLabel[s[0].toLowerCase()] = s[1]; });
  const out = {};
  sheet.getRange(2, 1, last - 1, 2).getDisplayValues().forEach(function (r) {
    const key = byLabel[String(r[0]).trim().toLowerCase()];
    const value = String(r[1]).trim();
    if (key && value) out[key] = value;
  });
  return out;
}

/**
 * Everything the public home page shows: members' names only (never IDs or phones),
 * plus the Fixtures, News and Training tabs. Cached for a minute so busy days stay fast.
 */
function publicHome() {
  const cache = CacheService.getScriptCache();
  const hit = cache.get(HOME_CACHE_KEY);
  if (hit) return JSON.parse(hit);

  const sheet = getSheet();
  const last = sheet.getLastRow();
  const rows = last >= 2 ? sheet.getRange(2, 1, last - 1, 3).getValues() : [];
  const now = new Date();
  let newThisMonth = 0;
  const names = [];
  rows.forEach(function (r) {
    if (!String(r[0]).trim() || !String(r[2]).trim()) return;
    names.push(String(r[2]).trim());
    const d = r[1] instanceof Date ? r[1] : new Date(r[1]);
    if (!isNaN(d) && d.getMonth() === now.getMonth() && d.getFullYear() === now.getFullYear()) newThisMonth++;
  });
  names.sort(function (a, b) { return a.localeCompare(b); });

  const out = {
    ok: true,
    members: names,
    newThisMonth: newThisMonth,
    fixtures: readPublicTab('Fixtures', 200),
    news: readPublicTab('News', 50),
    training: readPublicTab('Training', 30),
    season: readSeason(),
    gallery: readGallery().slice(0, 400), // photos only: file IDs, albums and captions
    updatedAt: now.toISOString(),
  };
  try { cache.put(HOME_CACHE_KEY, JSON.stringify(out), HOME_CACHE_SECONDS); } catch (e) { /* too big to cache: fine */ }
  return out;
}

function clearHomeCache() {
  try { CacheService.getScriptCache().remove(HOME_CACHE_KEY); } catch (e) {}
}

/* ---------- Removing the old Aadhaar data ---------- */

/**
 * Deletes every Aadhaar column ("Aadhaar (last 4)", "Aadhaar Fingerprint", or an older
 * "Aadhaar" column) from the Members tab, and the AADHAAR_SECRET script property.
 * This permanently erases that data. Safe to run more than once.
 * Returns the number of columns deleted.
 */
function removeAadhaarData() {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const sheet = getSheet();
    const width = sheet.getLastColumn();
    const header = width ? sheet.getRange(1, 1, 1, width).getValues()[0] : [];
    let removed = 0;
    // Right to left, so deleting one column doesn't shift the ones still to check
    for (let c = header.length; c >= 1; c--) {
      if (/aadha+r/i.test(String(header[c - 1]))) {
        sheet.deleteColumn(c);
        removed++;
      }
    }
    sheet.getRange(1, 1, 1, HEADERS.length).setValues([HEADERS])
      .setFontWeight('bold').setBackground('#4f46e5').setFontColor('#ffffff');
    PropertiesService.getScriptProperties().deleteProperty('AADHAAR_SECRET');
    return removed;
  } finally {
    lock.releaseLock();
  }
}

/* ---------- Helpers ---------- */
function getSheet() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName(SHEET_NAME);
  if (!sheet) sheet = ss.insertSheet(SHEET_NAME);
  if (sheet.getLastRow() === 0) {
    sheet.appendRow(HEADERS);
    sheet.setFrozenRows(1);
    sheet.getRange(1, 1, 1, HEADERS.length)
      .setFontWeight('bold').setBackground('#4f46e5').setFontColor('#ffffff');
    sheet.setColumnWidths(1, HEADERS.length, 150);
  }
  return sheet;
}

function calcAge(dobStr) {
  const p = String(dobStr).split('-').map(Number);
  if (p.length !== 3 || p.some(isNaN)) return NaN;
  const now = new Date();
  let age = now.getFullYear() - p[0];
  const m = now.getMonth() + 1 - p[1];
  if (m < 0 || (m === 0 && now.getDate() < p[2])) age--;
  return age;
}

function json(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

/* ---------- Run these from the editor ---------- */

/**
 * Run once after pasting this code (safe to run again):
 * creates the tabs and removes any old Aadhaar columns and AADHAAR_SECRET.
 */
function setup() {
  getSheet();
  const removed = removeAadhaarData();
  Logger.log(removed
    ? 'Removed ' + removed + ' Aadhaar column(s) from the "' + SHEET_NAME + '" tab, and AADHAAR_SECRET.'
    : 'No Aadhaar columns found. "' + SHEET_NAME + '" tab is ready.');

  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const added = syncCollections();
    Logger.log('"' + COLLECTION_SHEET + '" tab ready. Added ' + added + ' member(s) to it.');
  } finally {
    lock.releaseLock();
  }

  getFundSheet();
  Logger.log('"' + FUND_SHEET + '" tab ready for club income and expenses.');

  getCarolSheet();
  Logger.log('"' + CAROL_SHEET + '" tab ready for carol collections and expenses.');

  getGallerySheet();
  const folder = getGalleryFolder();
  Logger.log('"' + GALLERY_SHEET + '" tab ready. Photos are saved in the Drive folder "' + folder.getName() + '": ' + folder.getUrl());

  Object.keys(PUBLIC_TABS).forEach(getPublicTab);
  getSeasonTab();
  clearHomeCache();
  Logger.log('Home page tabs ready: ' + Object.keys(PUBLIC_TABS).concat(SEASON_SHEET).join(', ') + '. Fill them in to show fixtures, news, training and the season record.');
  if (!PropertiesService.getScriptProperties().getProperty('ADMIN_KEY')) {
    Logger.log('Now set ADMIN_KEY in Project Settings → Script Properties.');
  }
}

/** If admin login got locked by wrong keys, run this to unlock it straight away. */
function unlockAdmin() {
  CacheService.getScriptCache().remove('admin_fails');
  Logger.log('Admin login unlocked.');
}
