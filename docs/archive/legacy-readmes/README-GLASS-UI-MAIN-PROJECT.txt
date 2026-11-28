PattuVault direct-to-main-project UI update

Copy/merge the contents of this patch into the ROOT of the existing PattuVault project folder.
This patch intentionally contains only changed files and preserves all other source files.

Changes:
- Bottom navigation is a floating translucent glass capsule with icon-only tabs and a raised circular selected item.
- Widget background/text are changed from dark blue/black aurora styling to light translucent glass with large readable dark text.
- Dashboard Recent Files section and its Google Drive refresh dependency are removed. Dashboard order remains File Manager/Storage, Reminder Details, Payment, Password Vault, Laddu AI.
- Existing Google multi-account implementation is not removed.
- Telegram integration is not included in this UI patch.

After overlaying, run: npm run typecheck
Then build/test on Android. This patch has not been built on the user's device.
