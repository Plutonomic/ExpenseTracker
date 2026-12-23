# Releasing the Android app

## One-time: the signing key
Release builds are signed with `C:\Users\DannBerlinD\.android-keys\expensetracker-release.jks`.
Its passwords are in `android/keystore.properties` (git-ignored) and a copy sits next to the key.

**Back up both files somewhere safe (e.g. a password manager or a USB drive).**
Android only installs an update over an existing install if it is signed with the
same key. Lose the key and you must uninstall (losing app data unless you exported a backup).

Without `keystore.properties` the release build still runs, but produces an unsigned APK.

## Each release
Releases are published on this repo's GitHub Releases page: the signed APK and the
app bundle, tagged on the released commit. The app checks this repo's latest release
for updates (Settings → App updates), so the repo must stay public.

1. Bump `version` in `package.json` (`1.2.3` becomes versionCode 10203 automatically).
   Every update must have a higher version, or phones will refuse to install it over the old one.
2. `npm test && npm run e2e`
3. `npm run apk:release` (builds the signed APK and the AAB app bundle)
4. `git push`, then `npm run release:publish -- "## What's new\n- ..."`
   Creates tag `vX.Y.Z` on the pushed commit and uploads `ExpenseTracker-X.Y.Z.apk` and `.aab`.
   Safe to re-run if an upload times out: it reuses the release and skips files already there.
5. Phones running the app see a "Version X.Y.Z is available" banner at their next check.

Before a big update, export a backup from the app (More → Export) just in case.

## Icon and splash
Source art lives in `assets/`. To change it, edit `assets/make_icons.py`, then:
```
C:\Users\DannBerlinD\Python\.venv_docxalca_v3\Scripts\python.exe assets\make_icons.py assets
npx capacitor-assets generate --android --iconBackgroundColor "#4f8cff" --iconBackgroundColorDark "#4f8cff" --splashBackgroundColor "#f4f5f7" --splashBackgroundColorDark "#0f1115"
```
Then set `android:inset="0%"` in `android/app/src/main/res/mipmap-anydpi-v26/ic_launcher*.xml`
(the art already keeps to the adaptive-icon safe zone; the generator's 16.7% inset shrinks it).
