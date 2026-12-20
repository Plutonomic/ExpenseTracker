# Releasing the Android app

## One-time: the signing key
Release builds are signed with `C:\Users\DannBerlinD\.android-keys\expensetracker-release.jks`.
Its passwords are in `android/keystore.properties` (git-ignored) and a copy sits next to the key.

**Back up both files somewhere safe (e.g. a password manager or a USB drive).**
Android only installs an update over an existing install if it is signed with the
same key. Lose the key and you must uninstall (losing app data unless you exported a backup).

Without `keystore.properties` the release build still runs, but produces an unsigned APK.

## Each release
Source code stays in this repo. Users only get binaries, from the public
**Plutonomic/ExpenseTracker-releases** repo, which holds nothing but release files.
The app checks that repo for updates (Settings → App updates).

1. Bump `version` in `package.json` (`1.2.3` becomes versionCode 10203 automatically).
   Every update must have a higher version, or phones will refuse to install it over the old one.
2. `npm test && npm run e2e`
3. `npm run apk:release` (builds the signed APK; an AAB bundle is also built locally for a future Play Store listing, but not published)
4. `npm run release:publish -- "## What's new\n- ..."`
   Creates tag `vX.Y.Z` with `ExpenseTracker-X.Y.Z.apk` in both the releases repo (which the app checks) and this repo (push the branch first).
   Uses the Plutonomic GitHub sign-in saved in git (or `GH_TOKEN`).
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
