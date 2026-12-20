# Expense Tracker — Plan

Android app (Preact + Capacitor) that uses the existing Google Sheet as its
database. Local-first: the phone keeps a full SQLite copy and syncs with the
sheet through a Google Apps Script Web App.

## Sheet → app mapping

| Tab | Range | App use |
|---|---|---|
| Expense Entry | header row 4, data row 5+, cols A–G; H/I formulas; **J = `_sync`** (hidden) | read/write |
| Income Tracker | header row 4, data row 5+, cols A–F; **G = `_sync`** (hidden); H–L summary block | read/write |
| Lists & Settings | B5:C21 categories+type, F payment methods, H accounts, J income sources; C25 high-value ₹, C26 near-limit %, C27 month override | read (v1) |
| Budget Planner | A6:A22 category, B6:B22 monthly budget | read/write budget |
| Dashboard, analysis tabs, Calc | formulas | not touched — app computes its own analytics |

`_sync` cell = `<uuid>|<updatedAtMillis>`. Rows typed by hand in Sheets get one
from the `onSheetEdit` trigger. Conflicts: last write wins by `updatedAt`.
Deleting a row shifts only the data + sync columns (never deletes the sheet row)
because summary blocks share those rows.

Lists stay **read-only in v1**: the workbook's formulas assume exactly 17
category slots. Editing lists in the app comes after we decide whether to keep
the formula tabs.

## Architecture

```
Preact UI → signals store → SQLite (device) ⇄ sync engine ⇄ HTTPS ⇄ Apps Script ⇄ Google Sheet
```

- Pull = full snapshot (small data); local rows absent from the snapshot and
  with no pending change are treated as deleted in Sheets.
- Push = queue of pending changes (`upsert` / `delete`), sent in one batch.
- Sync on app open, pull-to-refresh, network regained, and periodically.

## Stack

Vite · Preact 11 · TypeScript · @preact/signals · preact-iso · Capacitor 9
(Android) · @capacitor-community/sqlite · @capacitor/network · @capacitor/preferences
· uPlot/SVG charts · Vitest · GitHub Actions (CI + release APK).

## Phases (GitHub milestones)

| # | Phase | Done when |
|---|---|---|
| 0 | Scaffold | ✅ web build + tests + debug APK + CI |
| 1 | Apps Script API | ✅ code written · ⏳ deployed on a **copy** of the sheet and `test-api.sh` passes |
| 2 | Local data layer | SQLite schema, repositories, first import |
| 3 | Sync engine | outbox, pull/merge, conflict rule, sync status UI |
| 4 | Core UI | quick-add, list, filters, income, settings |
| 5 | Analytics & budgets | dashboard KPIs, trends, category/essential split, budget alerts |
| 6 | Pro extras | recurring, receipts, transfers/balances, CSV/PDF export, biometric lock, reminders |
| 7 | Release | signing, icon/splash, GitHub Release APK |

## Risks

- Structural edits to the sheet (moving header row, renaming headers) → the
  script fails loudly by header name rather than corrupting data.
- Token lives on the device: fine for personal use; use `rotateToken()` if leaked.
  Move to Google OAuth if the app is ever shared.
