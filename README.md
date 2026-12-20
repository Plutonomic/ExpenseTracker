# Expense Tracker

Personal, lightweight Android expense tracker (Preact + Capacitor) that works offline
and exports to Excel. Data is stored on-device (IndexedDB). See [docs/PLAN.md](docs/PLAN.md).

## Develop

```bash
npm install
npm run dev        # browser at http://localhost:5173
npm test
npm run android    # build, sync, open Android Studio
```

Android builds need JDK 21 (Android Studio's bundled JBR works):
`JAVA_HOME="C:/Program Files/Android/Android Studio/jbr"`.

