# Plan: Multi-account & money-ownership management

Status: Phase 1b (data layer) **implemented**; UI follows in Phase 2. It extends [PLAN.md](PLAN.md).

## 1. Current state (analysis)

| Area | Today | Impact |
|---|---|---|
| Backend | None. Offline app; IndexedDB on the device (`src/db/`) | All logic lives in the repository layer. No API, no auth. |
| Schema v1 | `expenses`, `income` (separate stores), `categories`, `lists` (account = just a name string), `budgets`, `settings` | Accounts have no balance, type or owner. Expense and income are separate shapes, so transfers and cards don't fit. |
| UI | Only a home screen that shows counts | No screens to preserve yet. **This is the cheapest moment to change the model.** |
| Data on devices | None released | The migration still runs properly (v1 → v2) in case a debug build has data. |

**Conclusion:** before building the Phase 2 screens, replace the
expense/income stores with **one ledger**. Every existing feature (expenses,
income, categories, budgets, suggestions, Excel) then reads from it.

## 2. Core idea: transactions with legs (lightweight double entry)

A **transaction** is what the user enters. It has one or more **legs**. Each
leg moves money in one *(account, owner)* bucket:

```
leg = { accountId, ownerId, amount }   // amount in paise, + = money in, − = money out
```

| Bucket balance | = |
|---|---|
| Account balance | Σ legs where `accountId = A` |
| Owner balance | Σ legs where `ownerId = O` (across all accounts) |
| Owner share of an account | Σ legs where `accountId = A and ownerId = O` |

Because every balance is a sum of the same legs, **the owner shares of an
account always add up to the account balance**. Reconciling owners against the
account is built in; nothing can drift.

Opening balances are legs too (type `opening`). An account can be split across
owners from day one, e.g. IOB opening: Personal ₹12,000 + Business ₹8,000.

### How each transaction type posts

| Type (what the user picks) | Legs | Counts as income/expense? |
|---|---|---|
| **Income** ₹25,000 salary → HDFC, Personal | HDFC/Personal **+25,000** | Income (owner Personal) |
| **Expense** ₹500 from HDFC, Personal | HDFC/Personal **−500** | Expense (category) |
| **Expense on credit card** (purchase) ₹1,000 groceries | HDFC-CC/Personal **−1,000** (card balance goes more negative = outstanding ↑) | Expense **once**, when purchased |
| **Transfer** HDFC → IOB ₹5,000, Personal | HDFC/Personal −5,000, IOB/Personal +5,000 | No |
| **Card bill payment** HDFC → HDFC-CC ₹1,000 | HDFC/Personal −1,000, HDFC-CC/Personal +1,000 | **No.** It's a transfer to a liability, so no double counting |
| **Refund** ₹200 to card, linked to the original | HDFC-CC/Personal +200 | Reduces that category's expense |
| **Owner reallocation** (Mother's ₹2,000 used for personal) in IOB | IOB/Business −2,000, IOB/Personal +2,000 | No. Shown as "moved between owners". Optional: mark as a loan to track repayment |
| **Adjustment** (from reconciliation) | ±diff on account/owner | Shown separately, excluded from income/expense |

The spec's types map onto these: **Credit Card Purchase** = Expense whose
account is a card; **Credit Card Payment** = Transfer into a card. The entry
screen still shows them as separate one-tap choices, but they post as above, so
reports don't need special cases.

Validation (enforced in the repository, inside one IndexedDB transaction):
- Transfer and reallocation legs must sum to 0. Income legs are > 0 and expense legs are < 0.
- Source and destination accounts must differ (transfer), or the owners must differ (reallocation).
- An archived account can't be used for new entries.
- Duplicate guard: same date + amount + account + description within 2 minutes → "Looks like a duplicate. Save anyway?" An optional reference number (UPI ref) must be unique.

### Credit cards

A card is an account with `type: 'credit_card'` and a balance that is ≤ 0.

- Outstanding = −balance
- Available = limit − outstanding
- **Statement amount** = net of card legs between the previous and current statement dates
- **Due** = statement date + grace days. The app shows "₹X due on 12 Jan", and reminders come later
- Purchase history and refunds = filter on the card account

## 3. Schema v2 (IndexedDB migration)

New and changed stores:

```ts
owners        { id, name, kind: 'personal'|'family'|'business'|'shared'|'other',
                color, archived }
              // seeded: Me (personal), Mother's Business (business), Family (family), Shared (shared)

accounts      { id, name, institution, type: 'savings'|'current'|'cash'|'credit_card'|'wallet'|'other',
                holderOwnerId,           // whose name the account is in (≠ who owns the money)
                defaultOwnerId,          // pre-selects the owner on entry
                status: 'active'|'archived', description, order,
                card?: { limit, statementDay, dueDays } }   // credit cards only

transactions  { id, type: 'income'|'expense'|'transfer'|'refund'|'reallocation'|'adjustment'|'opening',
                date, description, category?, paymentMethod?, notes, reference?,
                refundOf?,               // id of the original expense
                createdAt, updatedAt }
              indexes: date, type, category, reference(unique, sparse)

legs          { id, txId, accountId, ownerId, amount, date }   // date copied for range queries
              indexes: txId, accountId, ownerId, [accountId+date], [ownerId+date], [accountId+ownerId]

reconciliations { id, accountId, date, actualBalance, computedBalance, diff, note,
                  resolvedByTxId? }
```

- `categories` gains `scope: ownerKind[]`, so business categories (stock purchase,
  transport, packaging…) show only when the owner is Business. Personal
  categories stay as they are.
- `lists.account` is retired (replaced by `accounts`). Payment methods and income sources stay.
- `budgets` gains `ownerId` (default Me). Budgets are per owner.

**Migration v1 → v2**, in one upgrade transaction:
1. Seed owners. Create accounts from the old account names (HDFC → savings, IOB → savings, Cash → cash).
2. Each old expense becomes an `expense` transaction with 1 leg (account by name, owner Me). Same for income.
3. Copy budgets with owner Me. Delete the old stores.
4. Covered by a test that loads a v1 database, upgrades it, and checks the totals match.

**Performance:** balances are computed by summing legs through indexes. A few
thousand legs take a few milliseconds. If that ever gets slow, cache balances
per (account, owner) and update the cache in the same write transaction.

## 4. Mother's business module

It's the same ledger, filtered to the **Business** owner, so nothing is duplicated.

| Need | How |
|---|---|
| Cash takings | Account "Business Cash" (type cash, holder Mother, default owner Business). Income → it |
| GPay takings | Income into the account GPay settles to (**question below**), owner Business |
| Deposit cash into IOB | Transfer Business Cash → IOB, owner Business (IOB's Business share goes up) |
| Business money withdrawn | Transfer IOB → Business Cash (owner Business); or reallocation if it was taken for personal use |
| Business expenses | Expense, owner Business, business categories |
| Business cash / bank balance | Owner Business share per account |
| Daily / monthly profit | Business income − business expenses, by day or month |

There's a **Business tab**: today's takings (cash vs GPay), expenses, profit, cash
in hand, money held in IOB, and a quick-add that defaults to owner Business.

## 5. Screens (fit into the Phase 2+ UI)

Bottom nav: **Home · Transactions · ＋ · Accounts · More**

- **Add transaction:** a type chip row (Expense · Income · Transfer · Card payment · Refund · Move between owners), then the amount keypad, account, owner (one-tap chips, pre-filled from the account's default owner), category, date, and an optional notes/ref/payment method section.
- **Accounts:** a list with balances grouped by type; credit cards show outstanding, available and due date. The account detail screen has the balance, the owner split bar, the transaction history and a **Reconcile** button.
- **Money Overview** (on Home): total bank, per-account balances, cash, card outstanding; ownership totals (Personal / Business / Family / Shared / Other); income, expense and net savings this month; a 12-month trend; and an owner × account matrix.
- **Reconcile:** enter the actual balance and see the computed balance and the difference. "Show transactions since last reconciliation" helps you investigate. Resolve by editing a transaction **or** by explicitly adding an Adjustment. Nothing changes silently.
- **Filters (everywhere):** account, owner, account type, transaction type, category, date range.
- **Reports** (Phase 4 analytics, and Excel export tabs): account-wise transactions, owner balances, monthly summary, income vs expense, transfer history, card spending.

**Reporting rule used by every total:** income and expense figures include only
`income`, `expense` and `refund` transactions (refunds reduce expense). They are
always filtered by owner, and the default view is **Me**. Transfers,
reallocations, openings and adjustments are never income or expense. This is the
guarantee that "Mother's ₹5,000 is never your income".

## 6. Excel export additions

New tabs: **Accounts** (balances, owner split), **Ledger** (one row per leg),
**Transfers**, **Owner Balances**, **Business** (daily takings and profit). The
expenses and income tabs gain Account, Owner and Type columns. Import reads the
same tabs back for restore.

## 7. Revised roadmap

| # | Phase | Contents |
|---|---|---|
| 0 | ✅ Scaffold | |
| 1 | ✅ Data layer v1 | |
| **1b** | ✅ **Ledger v2** | owners, accounts, transactions + legs, posting rules, balances, credit card maths, reconciliation records, v1→v2 migration. All tests first |
| 2 | ✅ Core UI | add-transaction (all types), transaction list + filters, accounts list/detail, owners & categories management |
| 3 | ✅ Excel | import of the old workbook into the ledger, export with new tabs |
| 4 | ✅ Analytics | Money Overview, owner/account reports, budgets per owner, business dashboard |
| 5 ✅ | Extras | card due reminders, recurring, receipts, lock, auto-backup |
| 6 ✅ | Release | |

### Phase 1b test list
- Multiple accounts and owners: balances, owner shares sum to the account balance
- Transfer: no change to income or expense; both balances move; owner preserved
- Card purchase raises outstanding and lowers available; the bill payment doesn't add another expense
- Refund linked to a purchase reduces the category total; refund larger than the original → rejected
- Reallocation moves the owner share; the account balance is unchanged
- Mother's ₹5,000 into IOB → excluded from Me income, included in Business income and in the bank total
- Reconciliation diff; the adjustment is created only when asked
- Editing or deleting a transaction replaces or removes all of its legs atomically
- Migration v1 → v2 keeps every expense, income and budget
- Existing v1 tests still pass (ported to the new API)
