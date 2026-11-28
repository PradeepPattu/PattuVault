# PattuVault

Personal Android-first app built with Expo SDK 54, React Native 0.81.5 and TypeScript.

## Current modules

- **Storage:** Google Drive multi-account file manager (current implemented backend).
- **Money:** lending/borrowing records and repayments.
- **Home:** dashboard summaries.
- **Tasks:** reminders and local notifications.
- **Vault:** encrypted local password records.
- **Laddu AI:** optional provider-based assistant.
- **Backup:** encrypted app-data backup.

## Telegram storage status

Telegram Personal Account storage is **not yet operational** in this source snapshot.

The repository contains:
- `src/services/telegram.ts`: a fail-closed JavaScript boundary.
- `TelegramNativeModule.kt`: a placeholder native module; authentication methods reject until TDLib is integrated.
- `android/tdlib.gradle`: checks for generated TDLib Java sources and `libtdjni.so`.

The Android app does **not** currently contain the generated TDLib Java API or the Android `libtdjni.so` binaries. Therefore Telegram login, private-channel discovery, file upload/download, folder metadata, rename and delete are not ready to use. Do not enter API credentials or expect Telegram storage to work until the native TDLib build and bridge are completed and tested.

The next implementation stage is:
1. Build official TDLib for Android using the Android SDK/NDK already installed.
2. Add generated TDLib Java sources and ABI-specific JNI libraries to the Android app.
3. Replace the placeholder `TelegramNativeModule.kt` with a real TDLib client/authentication bridge.
4. Store the TDLib database encryption key and session data securely on-device.
5. Implement private-channel selection and file operations.
6. Add a local metadata database for virtual folders and file-to-message mapping.
7. Connect the Storage screen to Telegram only after authentication and file operations pass device tests.

Google Drive support is intentionally retained until Telegram passes real-device tests and the owner explicitly approves changing the default backend.

## Setup and validation

- Read `docs/SETUP.md` for the existing Google/Android setup.
- Read `docs/TEST_PLAN.md` before testing a release candidate.
- Read `docs/VALIDATION_STATUS.md` for the validation status of this source snapshot.

## Development commands

```powershell
npm ci
npm run typecheck
npx expo-doctor
npx expo prebuild --platform android
npx expo run:android
```

Build and test on a real Android device before relying on storage, authentication, reminders, backup or vault data.

## Security

- Never commit Telegram API hashes, API credentials, login codes, 2FA passwords, signing keys or local secret files.
- Do not paste API credentials into chat.
- Keep personal Telegram sessions private; do not share the TDLib database/session directory.
- No production-readiness or independent security-audit claim is made for this source snapshot.
