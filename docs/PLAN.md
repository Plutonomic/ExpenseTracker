# Expense Tracker — Plan (v2: offline, IndexedDB + Excel export)

Android app (Preact + Capacitor). All data lives **on the phone** in
IndexedDB. No server, no Google account, no network needed. Excel is an
**output and backup format**: the app generates an `.xlsx` workbook from its
data, which the user can view in-app, save, share, or open in Excel / Google
Sheets.

> v1 (Google Sheet as DB via Apps Script) was dropped. See git history for
> `apps-script/`.

## Architecture

```
Preact UI ─► signals store ─► repository layer ─► IndexedDB (idb)
                                   │
                                   ├─► Excel export  (write-excel-file, lazy-loaded)
                                   │       └─► Filesystem (Documents/ExpenseTracker/*.xlsx)
                                   │               └─► Share / "Open with" → Excel, Sheets, WPS…
                                   ├─► In-app sheet viewer (virtualised table, no Excel needed)
                                   └─► Excel import  (read-excel-file, lazy-loaded)
                                           └─► one-time migration of "Expense tracker.xlsx"
                                               + restore from an exported backup
```

An exported file can't stay live-linked to the app: once Excel opens it, it's
a copy. Edits in Excel come back only by re-importing (with a merge
preview). The app is always the source of truth.

## Data model (IndexedDB `expense-tracker`, v1)

| Store | Key | Fields | Indexes |
|---|---|---|---|
| `expenses` | `id` (uuid) | date `YYYY-MM-DD`, description, category, paymentMethod, amount (paise, int), account, notes, receiptPath?, recurringId?, createdAt, updatedAt | date, category, account, [date+category] |
| `income` | `id` | date, source, description, amount, account, notes, createdAt, updatedAt | date, source |
| `categories` | `name` | type (Essential / Non-Essential / Investment), color, icon, order, archived | — |
| `lists` | `kind+name` | kind: paymentMethod / account / incomeSource, order, archived | kind |
| `budgets` | `category` | monthlyAmount | — |
| `recurring` | `id` | template fields, rule (monthly day N / weekly), nextDate | nextDate |
| `settings` | `key` | highValueThreshold (₹5000), nearLimitPct (0.8), theme, lockEnabled, lastBackupAt | — |

Money is stored as integer paise to avoid float rounding. Seed data =
the current categories, methods, accounts and sources from the workbook.
Unlike the workbook, there's **no 17-category limit**.

## Excel features

**Export (download).** One workbook, shaped like the user's current sheet:

| Sheet | Content |
|---|---|
| Expenses | Date · Description · Category · Payment Method · Amount (₹) · Account · Notes |
| Income | Date · Source · Description · Amount · Account · Notes |
| Category Summary | total, count, avg, max, % of total, type |
| Monthly | per month: spending, investments, income, net, savings rate |
| Budget | budget vs actual for the chosen month, status |
| Lists | categories+type, methods, accounts, sources (makes the file re-importable) |

- Real date and number cells, ₹ format, bold frozen header, column widths.
- Scope: all time / a month / a custom range / the current filtered list.
- Saved to `Documents/ExpenseTracker/Expenses_YYYY-MM-DD.xlsx`, then a share
  sheet with **Open in Excel / Sheets**, Save to Drive, WhatsApp, etc.
- Also CSV for any app.

**View as Excel (in-app).** A spreadsheet-style screen: sticky header, sortable
columns, filters, column totals, horizontal scroll. Fast with thousands of rows
because only the visible rows are rendered. Tap a row to edit it.

**Import.**
1. *Migration*: pick the existing `Expense tracker.xlsx`. The app reads the
   `Expense Entry` / `Income Tracker` / `Lists & Settings` / `Budget Planner` tabs
   (header row 4, data row 5+), shows a preview, then imports.
2. *Restore*: re-import an app-exported workbook. Rows are matched by a hidden
   ID column, so edits made in Excel update existing entries instead of
   duplicating them.

**Backup.** Because IndexedDB lives inside the app, uninstalling the app or
clearing its storage erases the data. To reduce that risk:
- request persistent storage (`navigator.storage.persist()`)
- optional automatic weekly `.xlsx` backup to Documents, plus a "last backup X
  days ago" nudge on the dashboard

## Stack

Vite · Preact 11 · TypeScript · @preact/signals · preact-iso · **idb** (~1 KB)
· **write-excel-file / read-excel-file** (lazy chunks, loaded only on
export/import) · Capacitor 9: filesystem, share, file picker, local-notifications,
biometric · uPlot/SVG charts · Vitest + fake-indexeddb · GitHub Actions.

Target: app JS < 120 KB gzip at startup. APK ≈ 5 MB.

## Phases

| # | Phase | Done when |
|---|---|---|
| 0 | Scaffold | ✅ web build, tests, debug APK, CI |
| 1 | ✅ Data layer | IndexedDB schema + migrations, repositories, seed lists, unit tests (fake-indexeddb) |
| 2 | Core UI | quick-add (keypad first, smart defaults), list grouped by day, edit/delete/duplicate, search & filters, income, manage lists |
| 3 | Excel | import existing workbook (migration), export workbook + CSV, share/open-with, in-app sheet viewer |
| 4 | Analytics & budgets | dashboard KPIs, monthly/weekly trends, category & essential split, budget screen + 80%/over alerts |
| 5 | Pro extras | recurring entries, receipt photos, account balances/transfers, biometric lock, daily reminder, auto-backup |
| 6 | Release | app icon/splash, signing key, GitHub Release APK |

## Risks

- **Data loss on uninstall / clear data** → backups as above.
- **WebView storage eviction** → `persist()`; Android rarely evicts app WebView storage.
- **Excel edits are not live** → covered by import-with-merge.
