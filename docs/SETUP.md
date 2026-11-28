# PattuVault setup (no server, no Docker)

Everything runs on the phone. You only need a Google OAuth client.

## 1. Google Cloud (one time, about 10 minutes)
1. console.cloud.google.com → create a project **PattuVault**.
2. **APIs & Services → Library** → enable **Google Drive API**.
3. **OAuth consent screen** → External → fill app name + your email. Add scopes:
   `.../auth/drive` and `.../auth/drive.appdata`.
4. **Publishing status: click "Publish app" (In production).**
   If you leave it on *Testing*, Google expires refresh tokens after **7 days** and every
   account will ask to reconnect weekly. For personal use, unverified production is fine:
   Google shows "unverified app" → Advanced → Continue (limit 100 users).
5. **Credentials → Create credentials → OAuth client ID → Android**
   - Package name: `com.pattu.pattuvault`
   - SHA-1: from your signing key (see step 3 below; debug and release keys differ, add both clients if needed)
6. Copy the client ID (`1234-abc.apps.googleusercontent.com`).

## 2. Run the app
```powershell
copy .env.example .env      # paste the client ID
npm install
npx expo prebuild --platform android
npx expo run:android        # real phone with USB debugging, or emulator
```
Expo Go does **not** work (custom Google redirect scheme). Use the dev build above.

## 3. Get the SHA-1
Debug build: `cd android && ./gradlew signingReport` (look for `Variant: debug` SHA1).
Release via EAS: `eas credentials` shows the SHA-1 for the keystore EAS manages.

## 4. Release APK
```powershell
npm i -g eas-cli
eas build -p android --profile preview     # installable APK
```

## Telegram sign-in (Android)

Telegram authentication uses the official TDLib JSON-Java bridge and ARM64 JNI library already included under `android/app/src/main`. Telegram API ID and API hash are required **before** the phone-number verification request; the app cannot safely perform phone/OTP authentication first and add these credentials afterward. Obtain your own API credentials from Telegram's developer portal. Do not commit them or send them in chat.

The app encrypts the credentials and generated TDLib database key with Android Keystore-backed storage. The library currently ships for `arm64-v8a` only. Google remains an alternative sign-in option. Telegram API authentication is not yet a replacement for the device-local Storage browser.

The local media preview uses Expo Video (`expo-video`); installing or updating dependencies requires rebuilding the Android development client/APK.

## Release update source

The Settings profile includes a GitHub Releases check. Configure the `owner` and `repo` constants in `src/services/updates.ts` before expecting it to check a release. When either value is empty, the app truthfully reports **Update source not configured**. The app does not download, validate or silently install APKs; Android's package installer requires an explicit user handoff.

## First-run checklist on a real phone
- Sign in with Google → enable all requested permissions (Drive and app data).
- Add a second Google account in Storage; check combined storage ring.
- Upload a small file, a large (200 MB+) file, download it, trash it.
- Create a reminder 2 minutes ahead; lock phone; confirm the notification rings.
  (Android 12+ may need Settings → Apps → PattuVault → Alarms & reminders → Allow.)
- Add a password, back up, **uninstall**, reinstall, sign in, restore. Verify everything returned.

## After updating to this version (important)
1. `npm install` (adds expo-contacts).
2. `npx expo prebuild --platform android --clean` then `npx expo run:android` (new READ_CONTACTS permission needs a rebuild).
3. On the phone: **Settings → Apps → PattuVault → Storage → Clear data** once.
   The old PIN was saved with a slow hash and the backup key format changed. Test data is wiped; real data is not affected if you had a Drive backup.
