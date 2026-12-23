# Changelog

## 0.2.0 (23 Dec 2026)

- **firebase-tools 16 support: `withExtensionNames(instanceId)`.** firebase-tools 16.0.0 (16 Dec 2026) refuses the `prefix`
  key in `firebase.json`, which the migration guide used to keep the extension's function names. The codebase's `index.js`
  now does it: `module.exports = require('mailchimp-firebase-sync-kit').withExtensionNames('mailchimp-firebase-sync');`. Same names,
  on 15.x and 16.x. Setups with `prefix` on 15.x keep working; the README says how to switch.
- `prefix` was limited to 30 characters; instance ids that were too long for it now work.
- Guide fixes: `ext:uninstall` needs `--immediate` (without it only `firebase.json` changes), the rollback needs
  `firebase deploy --only extensions`, and `experiments:enable extMigrationFeatures` is not needed (on by default).
- Tests: the integration run installs the packed kit into a codebase as the guide does, on firebase-tools 15.40.0 (Java 21)
  and 16.0.1 (Java 25).

## 0.1.0 (9 Dec 2026)

First release of the kit, from the extension mailchimp-firebase-sync 0.5.4.
- Node 24, firebase-functions 7 (1st-gen API via `firebase-functions/v1`), firebase-admin 14.
- Fetch-based Mailchimp client instead of `@mailchimp/mailchimp_marketing` 3.0.80; same five requests.
- Region from `LOCATION` / `FUNCTION_DEFAULT_REGION`; Firestore triggers on `<WATCH_PATH>/{documentId}` as the
  extension's `extension.yaml` declared; `N/A` treated as `_unused_`.
- `MAILCHIMP_API_KEY` from the `.env` or Secret Manager (bound when the `.env` doesn't set it); client configured on
  first use.
- Security: the API key is no longer logged in clear at startup.
- "Member Exists" / "Method Not Allowed" errors are recognised (the SDK's error had no `title`).
- Tests: the extension's 58 unit tests, 20 new ones, a smoke test, 8 emulator integration tests.
