# Changelog

## 0.1.0 (unreleased)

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
