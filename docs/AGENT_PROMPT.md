# Prompt for your VS Code agent (copy everything between the lines)

----------------------------------------------------------------------
You are working in an Expo SDK 54 / React Native 0.81 / TypeScript (strict) Android app called PattuVault.
I have customised this project (custom fonts, my own Accounts/Storage screen texts and layout, extra menu items).
**Do not discard my customisations.** A folder `PattuVault-update/` contains reference versions of files that were
fixed. For every file listed in `PattuVault-update/CHANGES.md`:
1. If my file has no custom edits, replace it with the reference file.
2. If my file has custom edits, keep my UI/styling/text and merge only the logic described below.
3. Never delete a file of mine that is not in the update folder.

## Required behaviour (acceptance criteria)

### A. PIN lock must never freeze
- `src/services/security.ts`: PIN hash uses 2,000 PBKDF2 rounds (not 40,000). After a correct PIN, if the stored
  hash used more than 2,000 rounds, silently re-save it with `savePin`.
- `src/screens/Lock.tsx`: wrap `verifyPin` in try/catch/finally so `busy` is always reset; on exception show an error toast and clear the pad.
- `src/lib/crypto.ts`: use synchronous `pbkdf2` from `@noble/hashes/pbkdf2.js` (not `pbkdf2Async`), `KDF_ITERATIONS = 50_000`,
  `yieldUI()` (80 ms timeout) before deriving, and export `makeBackupKey`, `sealWithBackupKey`, `openWithPassphrase` returning `{ data, bk }`.
- Backup key is derived ONCE (when the user sets the backup password or restores) and stored in SecureStore under `KEYS.backupKey`.
  Never store the plain backup password. Auto-backup and "Back up now" use the stored key and must not re-derive.
- `src/state/ui.ts`: add `busy`, `withBusy(label, fn)` (sets busy, waits 90 ms, runs fn, clears in finally) and `dismissToast`.
  Render `<BusyOverlay />` in `App.tsx` and inside `Sheet.tsx`. Use `withBusy` around key derivation, restore and import.

### B. Onboarding speed
- In `Onboarding.tsx` `finish()`: do not await `setupNotifications()`; call it after `completeOnboarding` without awaiting.
- Restore during onboarding stores the derived key via `storeBackupKey(bk)` before `applyBackup`.

### C. Bottom nav
- `src/ui/NavBar.tsx`: every tab always shows icon + label stacked vertically with no overlap. Active tab: icon scales up with a spring,
  turns accent colour, label bounces in. Sliding translucent pill behind active tab (native-driver translateX spring, colour tween on a nested JS-driven view). Bar height 70.

### D. Contacts
- `npm i expo-contacts@~15.0.11`; add `['expo-contacts', { contactsPermission: '...' }]` to the plugins in `app.config.ts`.
- New `src/ui/ContactPicker.tsx` (Modal + FlatList + search, asks permission, handles denied / blocked with an "Open phone settings" button, normalises numbers with `/[^\d+]/g`).
- Tasks: for category "call" show a "Choose from contacts" button; selecting fills phone, `contactName`, and sets title to `Call <name>` when the title is empty. Task type gets `contactName?: string`; notification body shows `name · number`.
- Money: person field has a contact icon that fills only the name.

### E. Dashboard cards
- `Card` in `src/ui/kit.tsx`: when `onPress` is set, the `style` prop (width/flex/margins) must be applied to the outer `Pressable`, and only the transform to the inner `Animated.View`.
- Home stat tiles: top-level `Stat` component (not defined inside `Home`), laid out as two rows of two with `flex: 1` and `gap: 12`.

### F. Toasts
- `Toasts` in `kit.tsx`: position at `insets.top + 10` (use `useSafeAreaInsets`), animate in/out, unmount after the exit animation, tap to dismiss, multi-line text allowed.
- Errors stay 5 s, others 2.8 s. Render `<Toasts />` also inside `Sheet.tsx` so messages show above sheets.

### G. Unified multi-account storage (most important)
- Accounts: first Google login = Primary (`primary: true`). More accounts are added from Storage → "Add Google account" or Profile → Google accounts via the same `signInWithGoogle()`.
  If the returned account id is already connected, do NOT add a duplicate; show an info toast telling the user to choose "Use another account" in Google's picker.
- Total used / total free = sum over all connected accounts (`about.get storageQuota`: `limit`, `usage`). Show per-account bars and a combined ring.
- File list: root view merges every account's root listing (folders first); search queries all accounts; inside a folder only that folder's account is used.
- **Upload placement rule (automatic):**
  1. Call `refresh()` to get FRESH quotas before deciding.
  2. Order accounts: primary first, then the others in the order they were added; skip accounts that need re-auth.
  3. Candidates = accounts whose free space (`limit - usage`, or infinite when no limit) is >= the file size.
  4. Upload to the first candidate. If Drive answers 403 quota/storage (`isQuotaError`), automatically try the next candidate.
  5. If no candidate exists, show: "No connected account has room for <file>. Add another Google account."
  6. After success show which account stored the file, and note when the primary was full.
- If the user explicitly picks an account in the upload sheet, use only that account.
- `src/services/drive.ts`: export `isQuotaError`; in `uploadFile`, convert a 403 whose body mentions quota/storage into `DriveError(403, 'This Google account is out of storage.')`.

## Finish
1. Run `npm install`, then `npx tsc --noEmit` and fix every error without changing behaviour above.
2. Run `npx expo export --platform android --output-dir /tmp/pvexport` to confirm the bundle builds.
3. List every file you changed and anything you could not merge automatically.
4. Do NOT run `expo prebuild --clean` or touch `android/` unless I ask.
----------------------------------------------------------------------
