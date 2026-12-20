<p align="center">
  <img src="assets/icon-only.png" width="112" alt="Expense Tracker icon" />
</p>

<h1 align="center">Expense Tracker</h1>

<p align="center">
  A private, offline expense tracker for Android that keeps family and business money apart.<br/>
  Everything stays on your phone. Open your data in Excel whenever you like.
</p>

<p align="center">
  <a href="https://github.com/Plutonomic/ExpenseTracker-releases/releases/latest"><b>⬇ Download the latest APK</b></a>
</p>

---

## Install

1. On your Android phone, open the [latest release](https://github.com/Plutonomic/ExpenseTracker-releases/releases/latest) and download `ExpenseTracker-x.y.z.apk`.
2. Open the file. Android asks once to allow installs from your browser.
3. To update later, install a newer APK over the old one. Your data stays.

The app can tell you when an update is out: **Settings → App updates** (daily, weekly or never).

Requires Android 8.0 or newer.

## Features

**Money in one place**
- Accounts: savings, current, cash, credit cards, wallets.
- Owners ("whose money"): you, a family business, family, shared, or your own. An account's balance and each owner's share are tracked separately, so business money in your bank account stays the business's.
- Transfers and owner-to-owner moves, optionally marked as loans, are not counted as income or spending.
- Credit cards: limit, outstanding, statement and due dates. Paying the bill is a transfer, so nothing is counted twice. Refunds are handled.
- Reconcile an account against your bank balance. Differences are shown, never silently fixed.

**Understand your spending**
- Money overview: net worth, bank, cash, card dues, and each owner's balance.
- Monthly budgets per category, with near-limit and over-budget alerts.
- Insights: 12-month trends, top categories, needs vs wants, savings rate.
- A business view: today's takings, cash in hand, profit.

**Less typing**
- Recurring entries (weekly, monthly or yearly), such as rent, salary and subscriptions, added automatically.
- Receipt photos attached to expenses.
- A daily reminder to log spending, and card due-date reminders.

**Your data, your files**
- Export to Excel (.xlsx) or CSV, and view entries as a spreadsheet in the app.
- Import an existing expense sheet or an app backup. Re-importing never creates duplicates.
- A weekly automatic backup to `Documents/ExpenseTracker/Backups`, keeping the last 5.

**Privacy**
- No account, no server, no ads, no tracking. Data lives in the app's storage on your phone.
- Optional PIN or fingerprint lock. This is a privacy screen, not encryption.
- The only network request is the optional update check, which asks GitHub for the latest version number.

## Development

Built with [Preact](https://preactjs.com) + [Capacitor](https://capacitorjs.com), TypeScript, Vite and IndexedDB.

```bash
npm install
npm run dev        # in the browser at http://localhost:5173
npm test           # unit tests (Vitest)
npm run e2e        # end-to-end smoke test (needs `npm run build` first)
npm run android    # build, sync and open Android Studio
```

Android builds need JDK 21. Android Studio's bundled JBR works:

```bash
export JAVA_HOME="C:/Program Files/Android/Android Studio/jbr"
```

### Project layout

| Path | What's there |
|---|---|
| `src/db/` | Data layer: schema and migrations, the double-entry ledger, the repository, recurrence rules |
| `src/excel/` | Excel/CSV import and export |
| `src/routes/` | Screens |
| `src/ui/` | Shared components and SVG charts |
| `src/lib/` | Money formatting, files, alerts, lock, backup, update check |
| `e2e/` | Browser smoke test (Playwright) |
| `android/` | Capacitor Android project |
| `assets/` | Icon and splash art (`make_icons.py` draws it) |
| `docs/` | Design notes and the release guide |

Money is stored as integer paise. Every entry is a transaction with legs (account, owner, signed amount), so balances by account and by owner always add up.

### Releasing

See [docs/RELEASE.md](docs/RELEASE.md). In short: bump `version` in `package.json`, then run `npm run apk:release` and `npm run release:publish`.

## License

[Apache 2.0](LICENSE)
