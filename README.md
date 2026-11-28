# PattuVault

Personal Android-first app built with Expo SDK 54, React Native 0.81.5 and TypeScript.

## Current modules

- **Storage:** device-local file browser with separate Photos and Files folders. Google Drive remains available for encrypted backups and connected accounts; the local file browser does not sync files to Telegram or Drive.
- **Money:** lending/borrowing records and repayments.
- **Home:** dashboard summaries.
- **Tasks:** reminders and local notifications.
- **Vault:** encrypted local password records.
- **Laddu AI:** optional provider-based assistant.
- **Backup:** encrypted app-data backup.

## Telegram status

The project includes an official TDLib JSON-Java bridge and an ARM64 Android JNI library. Telegram phone authentication requires API ID/API hash before the phone-number request; the app asks for them first, then follows TDLib's actual app/SMS code route and optional two-step password state. Credentials and the generated database encryption key are encrypted in Android Keystore-backed preferences.

The supplied Telegram native artifacts are ARM64-only. Authentication and the post-login `getMe` connection test still need to be exercised on a supported physical Android device with valid Telegram API credentials. Google sign-in remains available as an alternative.

Telegram's native file methods are not connected to the current Storage screen. That screen intentionally continues to browse device-local files; no Telegram cloud upload or sync is claimed.

## Setup and validation

- Read `docs/SETUP.md` for the existing Google/Android setup.
- Read `docs/TELEGRAM-STORAGE-STATUS.md` for Telegram API and storage integration limits.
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
- GitHub release checking is present but disabled until `UPDATE_SOURCE.owner` and `UPDATE_SOURCE.repo` are configured in `src/services/updates.ts`. APKs are not downloaded or installed by the app.
- No production-readiness or independent security-audit claim is made for this source snapshot.
