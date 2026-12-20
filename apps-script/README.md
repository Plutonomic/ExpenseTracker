# Apps Script sync API — deploy

Do this on a **copy** of the sheet first (File → Make a copy).

1. Open the sheet → **Extensions → Apps Script**.
2. Replace `Code.gs` with [Code.gs](Code.gs). In Project Settings, tick
   "Show appsscript.json" and paste [appsscript.json](appsscript.json).
3. Select `setup` in the toolbar → **Run** → authorize. The log prints your
   **API token**. It also adds the hidden `_sync` columns (Expense J, Income G)
   and an onEdit trigger.
4. **Deploy → New deployment → Web app**: execute as *Me*, access *Anyone*.
   Copy the `/exec` URL.
5. Test from the repo root (Git Bash):
   ```bash
   EXP_URL="https://script.google.com/macros/s/XXX/exec" EXP_TOKEN="…" ./apps-script/test-api.sh
   ```
   Expect `true` on every step and `false Unauthorized` for the bad token.

After code changes: **Deploy → Manage deployments → edit → New version**
(the URL stays the same). Never commit the token or URL.
