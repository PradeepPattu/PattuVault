# Telegram authentication and storage status

## What is present

- `src/services/telegram.ts` is the typed JavaScript boundary to the Android bridge.
- `android/app/src/main/java/com/pattu/pattuvault/TelegramNativeModule.kt` implements official TDLib JSON authentication and storage requests.
- `android/app/src/main/java/org/drinkless/tdlib/JsonClient.java` and `android/app/src/main/jniLibs/arm64-v8a/libtdjsonjava.so` are present. The packaged native runtime is ARM64-only.
- Telegram API credentials and a generated database encryption key are encrypted with an Android Keystore AES-GCM key. Login codes, two-step passwords and session values are not written to JavaScript storage.
- The onboarding flow requests API ID/hash before phone verification because Telegram's official MTProto/TDLib flow requires the application credentials to initialize TDLib first. TDLib reports the available code type; an SMS request is offered only when TDLib reports SMS as its next permitted method.
- After login, the connection test calls `getMe` and reports success only after the authorized account response is returned.

## Verification limits

- TypeScript and Android Kotlin compilation do not prove Telegram login works against Telegram's service.
- A physical ARM64 Android device and valid credentials from Telegram's developer portal are required to test app-code delivery, permitted SMS fallback, two-step verification, reconnect/session restoration and account details.
- 32-bit Android devices do not have a matching JNI library in this project.
- Telegram native file operations are not wired into the local Storage screen. The current Photos/Files browser continues to use its existing on-device index. Do not describe those files as Telegram-backed or uploaded.
- Telegram channel folder metadata and file transfer reliability remain separate work; do not switch the active storage backend before those features are integrated and device-tested.

## Safe operating rules

- Never put API hashes, phone numbers, OTPs, 2FA passwords or session data in source, logs, screenshots or ordinary storage.
- Do not claim a Telegram connection until the authorized `getMe` request succeeds.
- SMS is not guaranteed for every account. Follow only the code-delivery state TDLib reports.
- Keep Google sign-in available as the alternative onboarding route.
