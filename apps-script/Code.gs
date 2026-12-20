/**
 * Expense Tracker — Google Sheets sync API (Apps Script Web App).
 *
 * The sheet stays the source the user can read and edit by hand; the mobile
 * app keeps a local copy and syncs through this script.
 *
 *  GET  ?token=…&op=pull            → full snapshot (expenses, income, lists, settings, budgets)
 *  GET  ?token=…&op=ping            → { ok: true }
 *  POST { token, op:'push', changes:[…] } → applies changes (last-write-wins), returns snapshot
 *
 * Every data row carries a hidden sync cell "<uuid>|<updatedAtMillis>".
 * Run setup() once from the editor; it adds those cells and prints the token.
 */

const HEADER_ROW = 4;
const FIRST_ROW = 5;

/** Data tabs the app reads and writes. `fields` maps header text → JSON key. */
const ENTITIES = {
  expense: {
    sheet: 'Expense Entry',
    fields: {
      'Date': 'date', 'Description': 'description', 'Category': 'category',
      'Payment Method': 'paymentMethod', 'Amount (₹)': 'amount', 'Account': 'account', 'Notes': 'notes',
    },
    syncCol: 10,          // J — free column right of the hidden Rank Key (I)
    copyFormulaCols: [8, 9], // H Row Check, I Rank Key — copied down for new rows
  },
  income: {
    sheet: 'Income Tracker',
    fields: {
      'Date': 'date', 'Income Source': 'source', 'Description': 'description',
      'Amount': 'amount', 'Account': 'account', 'Notes': 'notes',
    },
    syncCol: 7,           // G — the empty spacer before the INCOME SUMMARY block
    copyFormulaCols: [],
  },
};

const SYNC_HEADER = '_sync';

// ---------------------------------------------------------------- HTTP

function doGet(e) {
  return handle_(() => {
    auth_(e.parameter.token);
    const op = e.parameter.op || 'pull';
    if (op === 'ping') return { ok: true };
    if (op === 'pull') return snapshot_();
    throw new Error('Unknown op: ' + op);
  });
}

function doPost(e) {
  return handle_(() => {
    const body = JSON.parse(e.postData.contents || '{}');
    auth_(body.token);
    if (body.op !== 'push') throw new Error('Unknown op: ' + body.op);
    const lock = LockService.getScriptLock();
    lock.waitLock(20000);
    try {
      const results = (body.changes || []).map(applyChange_);
      SpreadsheetApp.flush();
      return Object.assign({ results }, snapshot_());
    } finally {
      lock.releaseLock();
    }
  });
}

function handle_(fn) {
  let out;
  try { out = Object.assign({ ok: true }, fn()); }
  catch (err) { out = { ok: false, error: String(err && err.message || err) }; }
  return ContentService.createTextOutput(JSON.stringify(out)).setMimeType(ContentService.MimeType.JSON);
}

function auth_(token) {
  const expected = PropertiesService.getScriptProperties().getProperty('API_TOKEN');
  if (!expected) throw new Error('Server not set up: run setup() first');
  if (!token || token !== expected) throw new Error('Unauthorized');
}

// ---------------------------------------------------------------- read

function snapshot_() {
  return {
    serverTime: Date.now(),
    expenses: readEntity_('expense'),
    income: readEntity_('income'),
    lists: readLists_(),
    settings: readSettings_(),
    budgets: readBudgets_(),
  };
}

/** Column index (1-based) for each field, looked up by header text. */
function columnMap_(sh, cfg) {
  const headers = sh.getRange(HEADER_ROW, 1, 1, sh.getLastColumn()).getDisplayValues()[0]
    .map(h => String(h).trim());
  const map = {};
  Object.keys(cfg.fields).forEach(h => {
    const i = headers.indexOf(h);
    if (i < 0) throw new Error(`Sheet "${cfg.sheet}" is missing header "${h}" in row ${HEADER_ROW}`);
    map[cfg.fields[h]] = i + 1;
  });
  if (headers[cfg.syncCol - 1] !== SYNC_HEADER) {
    throw new Error(`Sheet "${cfg.sheet}" has no ${SYNC_HEADER} column — run setup()`);
  }
  return map;
}

/** Number of data rows = contiguous rows from FIRST_ROW with a date or amount. */
function dataRowCount_(sh, map) {
  const last = sh.getLastRow();
  if (last < FIRST_ROW) return 0;
  const n = last - FIRST_ROW + 1;
  const dates = sh.getRange(FIRST_ROW, map.date, n, 1).getValues();
  const amts = sh.getRange(FIRST_ROW, map.amount, n, 1).getValues();
  let count = 0;
  for (let i = 0; i < n; i++) {
    if (dates[i][0] === '' && amts[i][0] === '') break;
    count = i + 1;
  }
  return count;
}

function readEntity_(key) {
  const cfg = ENTITIES[key];
  const sh = sheet_(cfg.sheet);
  const map = columnMap_(sh, cfg);
  const n = dataRowCount_(sh, map);
  if (!n) return [];
  const width = Math.max(cfg.syncCol, ...Object.values(map));
  const rows = sh.getRange(FIRST_ROW, 1, n, width).getValues();
  return rows.map((r, i) => rowToObj_(r, map, cfg, FIRST_ROW + i));
}

function rowToObj_(r, map, cfg, rowNum) {
  const o = {};
  Object.keys(map).forEach(k => {
    let v = r[map[k] - 1];
    if (k === 'date') v = v instanceof Date ? fmtDate_(v) : String(v || '');
    else if (k === 'amount') v = v === '' ? null : Number(v);
    else v = v === null ? '' : String(v);
    o[k] = v;
  });
  const meta = parseSync_(r[cfg.syncCol - 1]);
  o.id = meta.id;
  o.updatedAt = meta.updatedAt;
  o.row = rowNum;
  return o;
}

function readLists_() {
  const sh = sheet_('Lists & Settings');
  const v = sh.getRange(5, 1, 17, 10).getValues(); // rows 5–21, cols A–J
  const col = c => v.map(r => r[c - 1]).filter(x => x !== '' && x !== null).map(String);
  const categories = v
    .filter(r => r[1] !== '')
    .map(r => ({ name: String(r[1]), type: String(r[2] || 'Non-Essential') }));
  return {
    categories,
    paymentMethods: col(6),
    accounts: col(8),
    incomeSources: col(10),
  };
}

function readSettings_() {
  const sh = sheet_('Lists & Settings');
  const [[threshold], [nearPct], [override]] = sh.getRange('C25:C27').getValues();
  return {
    highValueThreshold: Number(threshold) || 0,
    nearLimitPct: Number(nearPct) || 0.8,
    reportMonthOverride: override instanceof Date ? fmtDate_(override) : '',
  };
}

function readBudgets_() {
  const sh = sheet_('Budget Planner');
  return sh.getRange(6, 1, 17, 2).getValues()
    .filter(r => r[0] !== '')
    .map(r => ({ category: String(r[0]), amount: Number(r[1]) || 0 }));
}

// ---------------------------------------------------------------- write

/**
 * change = { entity:'expense'|'income', op:'upsert', record:{id, updatedAt, …fields} }
 *        | { entity:'expense'|'income', op:'delete', id, updatedAt }
 *        | { entity:'budget', op:'upsert', record:{category, amount} }
 */
function applyChange_(ch) {
  try {
    if (ch.entity === 'budget') return setBudget_(ch.record);
    const cfg = ENTITIES[ch.entity];
    if (!cfg) throw new Error('Unknown entity ' + ch.entity);
    const sh = sheet_(cfg.sheet);
    const map = columnMap_(sh, cfg);
    const n = dataRowCount_(sh, map);
    const id = ch.op === 'delete' ? ch.id : ch.record && ch.record.id;
    if (!id) throw new Error('Missing id');
    const idx = findRow_(sh, cfg, n, id); // 0-based within data, -1 if absent

    if (ch.op === 'delete') {
      if (idx < 0) return { id, status: 'gone' };
      const current = parseSync_(sh.getRange(FIRST_ROW + idx, cfg.syncCol).getValue());
      if (current.updatedAt > (ch.updatedAt || 0)) return { id, status: 'conflict-kept' };
      deleteDataRow_(sh, cfg, map, n, idx);
      return { id, status: 'deleted' };
    }

    if (ch.op === 'upsert') {
      validate_(ch.entity, ch.record);
      if (idx >= 0) {
        const current = parseSync_(sh.getRange(FIRST_ROW + idx, cfg.syncCol).getValue());
        if (current.updatedAt > (ch.record.updatedAt || 0)) return { id, status: 'conflict-kept' };
        writeRow_(sh, cfg, map, FIRST_ROW + idx, ch.record);
        return { id, status: 'updated' };
      }
      const rowNum = FIRST_ROW + n;
      writeRow_(sh, cfg, map, rowNum, ch.record);
      copyFormulas_(sh, cfg, rowNum);
      return { id, status: 'inserted' };
    }
    throw new Error('Unknown op ' + ch.op);
  } catch (err) {
    return { id: ch.id || (ch.record && ch.record.id), status: 'error', error: String(err.message || err) };
  }
}

function validate_(entity, r) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(r.date || '')) throw new Error('Invalid date');
  if (typeof r.amount !== 'number' || !(r.amount > 0)) throw new Error('Amount must be > 0');
}

function findRow_(sh, cfg, n, id) {
  if (!n) return -1;
  const cells = sh.getRange(FIRST_ROW, cfg.syncCol, n, 1).getValues();
  for (let i = 0; i < n; i++) if (parseSync_(cells[i][0]).id === id) return i;
  return -1;
}

function writeRow_(sh, cfg, map, rowNum, rec) {
  Object.keys(map).forEach(k => {
    let v = rec[k];
    if (k === 'date') v = parseDate_(v);
    if (v === undefined || v === null) v = '';
    sh.getRange(rowNum, map[k]).setValue(v);
  });
  sh.getRange(rowNum, cfg.syncCol).setValue(rec.id + '|' + (rec.updatedAt || Date.now()));
}

function copyFormulas_(sh, cfg, rowNum) {
  if (rowNum <= FIRST_ROW) return;
  cfg.copyFormulaCols.forEach(c => {
    const above = sh.getRange(rowNum - 1, c);
    if (above.getFormulaR1C1()) sh.getRange(rowNum, c).setFormulaR1C1(above.getFormulaR1C1());
  });
}

/**
 * Remove a data row WITHOUT deleting the sheet row: other blocks (e.g. the
 * Income summary in H:L) share these rows. Shift input + sync columns up.
 */
function deleteDataRow_(sh, cfg, map, n, idx) {
  const cols = Object.values(map).concat([cfg.syncCol]);
  cols.forEach(c => {
    const below = n - idx - 1;
    if (below > 0) {
      const vals = sh.getRange(FIRST_ROW + idx + 1, c, below, 1).getValues();
      sh.getRange(FIRST_ROW + idx, c, below, 1).setValues(vals);
    }
    sh.getRange(FIRST_ROW + n - 1, c).clearContent();
  });
  // Formula columns of the now-empty last row stay; they evaluate to blank.
}

function setBudget_(rec) {
  const sh = sheet_('Budget Planner');
  const cats = sh.getRange(6, 1, 17, 1).getValues().map(r => String(r[0]));
  const i = cats.indexOf(rec.category);
  if (i < 0) throw new Error('Unknown category ' + rec.category);
  if (typeof rec.amount !== 'number' || rec.amount < 0) throw new Error('Invalid budget');
  sh.getRange(6 + i, 2).setValue(rec.amount);
  return { id: rec.category, status: 'updated' };
}

// ---------------------------------------------------------------- manual edits in Sheets

/**
 * Installable onEdit trigger (created by setup()). Stamps a new id / timestamp
 * on rows edited by hand, so the app sees the change.
 */
function onSheetEdit(e) {
  const sh = e.range.getSheet();
  const key = Object.keys(ENTITIES).find(k => ENTITIES[k].sheet === sh.getName());
  if (!key) return;
  const cfg = ENTITIES[key];
  const top = Math.max(e.range.getRow(), FIRST_ROW);
  const bottom = e.range.getLastRow();
  if (bottom < top || e.range.getColumn() >= cfg.syncCol) return;
  const map = columnMap_(sh, cfg);
  const maxInputCol = Math.max(...Object.values(map));
  if (e.range.getColumn() > maxInputCol) return;
  for (let r = top; r <= bottom; r++) {
    const cell = sh.getRange(r, cfg.syncCol);
    const meta = parseSync_(cell.getValue());
    const hasData = sh.getRange(r, map.date).getValue() !== '' || sh.getRange(r, map.amount).getValue() !== '';
    if (!hasData) continue;
    cell.setValue((meta.id || Utilities.getUuid()) + '|' + Date.now());
  }
}

// ---------------------------------------------------------------- one-time setup

/** Run once from the Apps Script editor. Safe to run again. */
function setup() {
  const props = PropertiesService.getScriptProperties();
  Object.keys(ENTITIES).forEach(k => {
    const cfg = ENTITIES[k];
    const sh = sheet_(cfg.sheet);
    const head = sh.getRange(HEADER_ROW, cfg.syncCol);
    const existing = String(head.getValue()).trim();
    if (existing && existing !== SYNC_HEADER) {
      throw new Error(`${cfg.sheet}: column ${cfg.syncCol} header is "${existing}", expected empty — aborting`);
    }
    head.setValue(SYNC_HEADER);
    const map = columnMap_(sh, cfg);
    const n = dataRowCount_(sh, map);
    if (n) {
      const rng = sh.getRange(FIRST_ROW, cfg.syncCol, n, 1);
      const now = Date.now();
      rng.setValues(rng.getValues().map(([v]) => {
        const m = parseSync_(v);
        return [m.id ? v : Utilities.getUuid() + '|' + now];
      }));
    }
    sh.hideColumns(cfg.syncCol);
  });

  const ss = SpreadsheetApp.getActive();
  if (!ScriptApp.getProjectTriggers().some(t => t.getHandlerFunction() === 'onSheetEdit')) {
    ScriptApp.newTrigger('onSheetEdit').forSpreadsheet(ss).onEdit().create();
  }
  let token = props.getProperty('API_TOKEN');
  if (!token) {
    token = Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '');
    props.setProperty('API_TOKEN', token);
  }
  Logger.log('Setup done. API token (paste into the app settings):\n' + token);
}

/** Rotate the token if it ever leaks. Old app installs stop syncing until updated. */
function rotateToken() {
  PropertiesService.getScriptProperties().deleteProperty('API_TOKEN');
  setup();
}

// ---------------------------------------------------------------- helpers

function sheet_(name) {
  const sh = SpreadsheetApp.getActive().getSheetByName(name);
  if (!sh) throw new Error('Missing sheet: ' + name);
  return sh;
}

function parseSync_(v) {
  const s = String(v || '');
  const i = s.indexOf('|');
  if (i < 0) return { id: s || '', updatedAt: 0 };
  return { id: s.slice(0, i), updatedAt: Number(s.slice(i + 1)) || 0 };
}

function fmtDate_(d) {
  return Utilities.formatDate(d, SpreadsheetApp.getActive().getSpreadsheetTimeZone(), 'yyyy-MM-dd');
}

function parseDate_(s) {
  const [y, m, d] = String(s).split('-').map(Number);
  return new Date(y, m - 1, d);
}
