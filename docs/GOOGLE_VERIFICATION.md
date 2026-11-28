# Google OAuth verification — personal use vs public release

PattuVault asks for broad Google Drive access so it can show and manage existing files across connected accounts. Google classifies `https://www.googleapis.com/auth/drive` as a **restricted** Drive scope. The `drive.appdata` scope is used for PattuVault's private backup file area.

Official references:
- Drive scope classifications: <https://developers.google.com/workspace/drive/api/guides/api-specific-auth>
- Sensitive scope verification: <https://developers.google.com/identity/protocols/oauth2/production-readiness/sensitive-scope-verification>
- Restricted scope verification: <https://developers.google.com/identity/protocols/oauth2/production-readiness/restricted-scope-verification>
- Brand verification: <https://developers.google.com/identity/protocols/oauth2/production-readiness/brand-verification>

## If this is only for your own Google accounts

Google documents a personal-use exception for an app used only by its developer or a small group of personally known users. You may be able to use the app without completing public verification, but Google may still show an **Unverified app** warning and enforce a user cap. This is not equivalent to Google approving the app for public distribution.

For development/testing mode:

1. Keep the OAuth app in **Testing**.
2. Add every Gmail account you intend to connect under Test users.
3. Expect tester warning screens.
4. Google says authorizations for test users expire seven days after consent when the app is in Testing. You may need to reconnect weekly.
5. Do not assume publishing to Production automatically removes the unverified warning for restricted scopes.

For personal use, the fastest route is usually to keep the app restricted to your own accounts and accept the warning, rather than claim public verification has been completed.

## If you intend to distribute PattuVault publicly

Do not distribute broadly until Google verification and the relevant Play Store requirements are complete.

### Prepare the app identity

- A public home page that describes PattuVault and is accessible without sign-in.
- A public privacy policy explaining exactly what Drive data is accessed, why, where it is processed/stored, retention/deletion, third-party AI providers, and how users revoke access.
- A support contact email.
- App name, icon and branding that match the app and public website.
- Domain ownership verified in Google Search Console for domains used in the OAuth consent configuration.
- Working app flows that reviewers can test, plus a demo video showing the OAuth flow and each restricted-scope feature.

A starter privacy policy outline is in `PRIVACY_POLICY_TEMPLATE.md`. It is not legal advice and must be completed with your real contact details and actual data practices before publishing.

### Submit the verification request

1. In Google Cloud Console, select the correct PattuVault project.
2. Complete the OAuth branding fields (app name, logo if requested, support email, home page, privacy policy and developer contact).
3. Verify the authorized domain in Search Console.
4. In Google Auth Platform → Data Access, declare every scope actually requested by the shipped app.
5. Request verification for the restricted Drive scope and provide a clear justification for why `drive.file` is insufficient: PattuVault's main Storage feature browses existing files across multiple Drive accounts, not only files created/opened through a file picker.
6. Provide the requested screen-recorded demo showing consent, listing existing files, folder navigation, upload, rename, trash and encrypted app-data backup.
7. Explain the data flow accurately. In this architecture, the app calls Google APIs directly from the Android client; PattuVault does not send Drive file contents to a PattuVault-operated server. Do not make this claim if the architecture changes.
8. Respond to any Google reviewer questions and fix all policy/branding findings.
9. Publish branding only after the status is ready, then complete the data-access verification workflow.

Google says restricted-scope access through or from a server can trigger an annual independent security assessment by a Google-approved assessor. This app's current serverless design is intended to avoid a PattuVault server handling Drive content, but Google makes the final determination based on the actual data flow and policies. Do not promise an exemption.

## Why `drive.file` is not a drop-in replacement

`drive.file` is narrower and preferable when it meets the app's needs. It only covers files created by the app or specifically opened/shared with the app through supported flows. It does not grant general access to every existing file in a user's Drive. Switching to it would require changing the product: use Google Picker / file-by-file grants rather than a full Drive browser.

## Important distinction

- **OAuth app publishing status** is configured in Google Cloud.
- **Google OAuth verification** evaluates branding and requested Google data scopes.
- **Google Play review** evaluates the Android app and Play policies.
- **Security audit** is a separate assessment that may be required for restricted-scope data handling.

Passing one does not automatically pass the others. Google controls approval; PattuVault cannot guarantee a review outcome or timeline.
