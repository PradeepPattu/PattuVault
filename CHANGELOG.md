# Changelog

## Rebuild package — 2026-11-11

- Preserved the React Native / Expo screen-based project and its five-tab navigation.
- Updated local persistence so profile, tasks, money records, account metadata, settings and vault entries are saved together in an authenticated encrypted payload using the device-held key.
- Added migration from the earlier plaintext profile/tasks/money store and separately encrypted vault store; legacy values are removed only after a successful encrypted write.
- Encrypted Laddu chat history at rest and migrated the prior chat-history key on next save.
- Increased the PIN verifier PBKDF2 work factor for newly created/changed PINs; existing PIN records retain their stored iteration count for compatibility.
- Added basic structural validation for encrypted backup records before restore.
- Added Expo AuthSession completion handling.
- Expanded Windows/Android setup, Google OAuth verification, privacy policy drafting, test plan and validation-status documentation.
- Documented Android system Autofill as not implemented in this version.
