# Telegram Storage — implementation status and next build stage

## Verified in the supplied source archive

- Expo SDK: `~54.0.0`
- React Native: `0.81.5`
- Android package: `com.pattu.pattuvault`
- New Architecture: enabled
- A native package named `PattuVaultTelegram` is registered in `MainApplication.kt`.
- `src/services/telegram.ts` calls the native module boundary.
- The current Kotlin module is explicitly a placeholder and rejects configuration/authentication calls.
- `android/tdlib.gradle` expects generated Java files at:
  - `android/app/src/main/java/org/drinkless/tdlib/Client.java`
  - `android/app/src/main/java/org/drinkless/tdlib/TdApi.java`
- It also expects `android/app/src/main/jniLibs/arm64-v8a/libtdjni.so`.

## Missing items

The archive does not contain the generated TDLib Java API under the Android app source tree or any `libtdjni.so` under `android/app/src/main/jniLibs`. The TDLib source tree and Android example build scripts are present, but source code is not a substitute for compiled Android JNI binaries.

## Do not do these things

- Do not add empty/fake `.so` files.
- Do not remove the existing Google Drive implementation.
- Do not put API hash, phone number, OTP or 2FA password in source code, README, Gradle files or Git.
- Do not claim Telegram authentication or storage is working until tested on a device.

## Required implementation sequence

1. Complete a reproducible official TDLib Android build for `arm64-v8a` first.
2. Copy generated Java sources and `libtdjni.so` into the exact locations expected by `android/tdlib.gradle`.
3. Implement a real TDLib client lifecycle and authorization state listener in `TelegramNativeModule.kt`.
4. Persist TDLib's encryption key/session using Android Keystore-backed storage; never expose the key to JS logs.
5. Add API ID/API hash configuration through a local ignored configuration file or secure local setup flow. Do not commit it.
6. Implement private-channel selection and verify that the selected channel is private and owned/accessible by the signed-in account.
7. Implement file transfer with progress, cancellation, retry and network interruption handling.
8. Implement virtual folder metadata locally. Telegram channels do not provide normal nested folders; folder hierarchy must be represented by PattuVault metadata.
9. Implement rename safely: upload replacement, verify it, then delete the previous channel message.
10. Implement delete only after explicit confirmation.
11. Integrate the Storage screen after the native API and metadata layer are complete.
12. Test login, app restart/session persistence, upload, download, preview, folder navigation, rename, delete, offline/retry and logout on the target Android phone.

## Current user data safety

Google Drive remains the active Storage screen backend in this snapshot. Keep it until Telegram passes the above tests and the owner explicitly authorizes a backend switch.
