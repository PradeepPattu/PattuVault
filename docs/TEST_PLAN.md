# PattuVault validation plan

Do not call a build production-ready until all applicable checks below pass on the exact release candidate.

## Build and static checks

- [ ] `npm ci` completes from the committed lockfile.
- [ ] `npm run typecheck` passes with no TypeScript errors.
- [ ] `npx expo-doctor` passes or every warning is understood and documented.
- [ ] `npx expo prebuild --clean --platform android` completes.
- [ ] `npx expo run:android` builds and installs on a supported Android device.
- [ ] Release/preview APK or AAB builds successfully with the intended signing key.

## Onboarding and security

- [ ] Fresh install: Google consent opens and returns to the app reliably.
- [ ] Profile name, 6-digit PIN and optional biometric enrollment work.
- [ ] Wrong PIN attempts enforce increasing lockout.
- [ ] Lock on background/resume follows each configured timeout.
- [ ] Screenshot blocking behaves as described on the target Android versions.
- [ ] Local app data is stored encrypted; inspect device storage to confirm no plaintext task, money or vault records are written.
- [ ] App data remains readable after normal app restart and device reboot.
- [ ] Reinstall without backup does not silently claim local data was recovered.

## Google Drive

- [ ] Connect two separate Google accounts.
- [ ] Combined storage totals are clearly labelled as combined quota/usage, not a single merged Google quota.
- [ ] Browse root and nested folders for each account.
- [ ] Search returns matching files from every connected account.
- [ ] Pagination loads more than one page without duplicates or omissions.
- [ ] Upload small file and file larger than 200 MB; interrupt and retry network during upload.
- [ ] Download ordinary files and supported Google Workspace exports.
- [ ] Image preview and share/open flows work.
- [ ] Rename and trash affect only the selected account's file.
- [ ] Expired/revoked token prompts reconnect without losing local data.
- [ ] Remove account revokes its refresh token and removes it from the combined view.

## Money and tasks

- [ ] Create lent and borrowed records; verify outstanding totals.
- [ ] Add multiple partial repayments and reject overpayment/invalid values.
- [ ] Edit and delete records; confirm dashboard totals update.
- [ ] Create reminder in the near future; confirm notification arrives when app is foregrounded, backgrounded and device is locked.
- [ ] Test daily, weekly and monthly recurrence, completion and deletion.
- [ ] Reboot phone and confirm scheduled reminders are rescheduled.

## Password vault

- [ ] Add, edit, favourite, search and delete entries.
- [ ] Verify reveal/copy requires the configured re-authentication.
- [ ] Generate passwords with each option combination; check length and character classes.
- [ ] Import a test CSV, skip duplicates and warn user to delete the plaintext export.
- [ ] Confirm passwords are not present in AsyncStorage as plaintext.
- [ ] Test lock/reopen and app process termination.

## Backup and restore

- [ ] Create a backup with a strong passphrase.
- [ ] Confirm stored Drive backup is encrypted (no readable record values in the file).
- [ ] Wrong passphrase is rejected without modifying local data.
- [ ] Corrupt/truncated backup is rejected without modifying local data.
- [ ] Restore on a clean test install and verify reminders, money entries and vault records.
- [ ] Confirm restore replaces local records and clearly warns the user.
- [ ] Export/import `.pvbk` file works offline.
- [ ] Test backup after adding records and after changing records.

## Laddu AI

- [ ] Test each configured provider with a valid key and supported model.
- [ ] Test invalid key, quota exhaustion, network timeout and malformed model errors.
- [ ] Confirm context sharing toggle is respected.
- [ ] Confirm suggested task/money actions are not saved until the user explicitly confirms.
- [ ] Confirm no vault passwords or Drive file contents are included in the AI prompt.
- [ ] Verify API keys are not logged or included in backup/export.

## Release security review

- [ ] Review OAuth scopes and verify only required scopes are requested.
- [ ] Review data flow and privacy policy against actual implementation.
- [ ] Check no secrets, signing files or `.env` values are in the ZIP/repository.
- [ ] Review backup KDF parameters, encryption key lifecycle, PIN lockout and biometric fallback.
- [ ] Review error logs for tokens, API keys, passwords or personal records.
- [ ] Perform dependency vulnerability review and update vulnerable packages.
- [ ] Obtain an independent security review before storing important credentials or releasing publicly.

Record device model, Android version, app version, build ID, date, tester and evidence for each result. A checklist is not passed just because the code contains a feature; it must be exercised on the release candidate.
