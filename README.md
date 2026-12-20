# Expense Tracker

Personal, lightweight Android expense tracker (Preact + Capacitor) that syncs
with a Google Sheet. See [docs/PLAN.md](docs/PLAN.md).

## Develop

```bash
npm install
npm run dev        # browser at http://localhost:5173
npm test
npm run android    # build, sync, open Android Studio
```

Android builds need JDK 21 (Android Studio's bundled JBR works):
`JAVA_HOME="C:/Program Files/Android/Android Studio/jbr"`.

Sheet API setup: [apps-script/README.md](apps-script/README.md).
