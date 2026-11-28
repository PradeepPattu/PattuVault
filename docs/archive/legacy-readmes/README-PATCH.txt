PattuVault – Aurora Glass + Dashboard Widget Patch
==================================================

This is an overlay patch for the PattuVault-Full-Current.zip source snapshot dated 16 Nov 2026. It preserves files not listed in this archive. Back up the project before applying.

Included in this patch set:
- Aurora-style translucent Android widgets for reminders, payments and quick actions, using the supplied PDF as the visual reference.
- A separate Dashboard home-screen widget (same live summary renderer, opens the Dashboard).
- Horizontal and vertical widget resizing metadata.
- Existing task/payment data bridge and lock masking from the included native widget implementation.
- Dashboard Recent Files section removed and the Dashboard no longer triggers Drive refresh on mount.
- Inactive app tabs are unmounted to reduce retained screen memory; navigating to a tab remounts that screen.
- Fresh Shell launch resets navigation to Dashboard.

Important limitations / verification:
- This patch has NOT been compiled or tested on a physical Android device in this environment. Run an Android build before installing.
- The earlier Kotlin voice bridge compile issue is not certified as fixed by this patch. Inspect/build output before relying on voice capture.
- Dashboard widget uses the compact summary layout (File Manager, reminder/payment record counts), not a full interactive replica of the app dashboard.
- Android RemoteViews cannot provide true live wallpaper backdrop blur. The widget uses translucent layers/gradient-style backgrounds instead.
- The widget mic/voice workflow and full-app voice control are not claimed complete here.

Apply:
1. Close Metro and the app. Back up F:\Android Apps\PattuVault.
2. Extract this ZIP into F:\Android Apps\PattuVault, preserving folder structure and replacing only matching files.
3. Build with `npx expo run:android`.
4. If build fails, stop and share the first complete error block; do not install a failed build.
5. Add widgets from Android Home Screen > Widgets > PattuVault.

No unrelated project files should be deleted.
