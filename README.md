# mailchimp-firebase-sync-kit

[![ci](https://github.com/ArvtekEarn/mailchimp-firebase-sync-kit/actions/workflows/ci.yml/badge.svg)](https://github.com/ArvtekEarn/mailchimp-firebase-sync-kit/actions/workflows/ci.yml) [![npm](https://img.shields.io/npm/v/mailchimp-firebase-sync-kit)](https://www.npmjs.com/package/mailchimp-firebase-sync-kit)

**Docs: https://arvtekearn.github.io/mailchimp-firebase-sync-kit/** · [10-minute migration](https://arvtekearn.github.io/mailchimp-firebase-sync-kit/migrate/) · ["Runtime nodejs18 is decommissioned" fix](https://arvtekearn.github.io/mailchimp-firebase-sync-kit/node-18-runtime-error/) · [Alternatives](https://arvtekearn.github.io/mailchimp-firebase-sync-kit/alternatives/)

A maintained replacement for the **Manage Marketing with Mailchimp** Firebase Extension (`mailchimp/mailchimp-firebase-sync`),
shipped as ordinary Cloud Functions you deploy from your own repo. Same settings, same function names, same behaviour:
new Firebase Auth users join your Mailchimp audience, deleted users leave it, and Firestore writes update member
tags, merge fields and events.

Why it exists:
- The extension still runs on **Node.js 18**, which Cloud Functions decommissioned on 31 Oct 2025
  ([runtime schedule](https://cloud.google.com/functions/docs/runtime-support)). Installing or reconfiguring it fails
  ([mailchimp/Firebase#84](https://github.com/mailchimp/Firebase/issues/84), open since Nov 2025, no answer from the
  publisher; the last commit is from Jan 2024).
- "The Firebase Extensions service is deprecated and will shut down on March 31, 2027"
  ([Firebase FAQ](https://firebase.google.com/docs/extensions/faq-and-troubleshooting)), and extensions.dev says of this
  one: "No publisher authored function kit replacement for this extension is available."

What's different from the extension 0.5.4:
- Node 24, firebase-functions 7, firebase-admin 14.
- The Mailchimp API is called with Node's `fetch` (five endpoints, same requests) instead of
  `@mailchimp/mailchimp_marketing` 3.0.80 (last release Nov 2022, on superagent 3.8). `npm audit`: 0 vulnerabilities.
- The extension logged its whole configuration at startup, **API key included**. The kit masks the key.
- "Member Exists" (user already in the audience) is now recognised and logged as info; the extension logged it as an
  error because the SDK's error object had no `title`.
- The API key can stay in the `.env` (what the export writes) or move to Secret Manager.

Everything else is the extension's code, unchanged, with its tests (58) passing.

> Status: 0.2.0 on [npm](https://www.npmjs.com/package/mailchimp-firebase-sync-kit). Unit, smoke and emulator integration tests pass (see [Tests](#tests)); not yet run
> against a real Mailchimp account by us: try it on a staging project or a test audience first.

## Migrate from the extension in 10 minutes

You need firebase-tools 15.38 or later, 16.x included (tested in the emulator on 15.40.0 and 16.0.1), and the project on
the Blaze plan (it already is if the extension runs).
The steps assume the default instance id `mailchimp-firebase-sync`; use yours if you renamed it (`firebase ext:list`).

**The trick:** `withExtensionNames('mailchimp-firebase-sync')` in step 2 exports the five functions under exactly the
extension's names (`ext-mailchimp-firebase-sync-addUserToList`, `...-memberTagsHandler`, ...). Because the names are
the same, the extension must be uninstalled before the kit deploys (step 4): plan a gap of 2–5 minutes.

1. **Export the extension's config** into a new codebase folder:
   ```
   firebase ext:export --mode functions --instance mailchimp-firebase-sync --outputDir mailchimp-sync
   ```
   You get `mailchimp-sync/.env.<project-id>` with `MAILCHIMP_API_KEY`, `MAILCHIMP_AUDIENCE_ID`,
   `MAILCHIMP_CONTACT_STATUS`, `MAILCHIMP_RETRY_ATTEMPTS`, the three `..._WATCH_PATH` and three `..._CONFIG` values, and
   `LOCATION` or `FUNCTION_DEFAULT_REGION`. The kit reads exactly these names. Keep a copy of this file: it is also
   your rollback.

2. **Add the kit as a codebase.** In `mailchimp-sync/`:
   ```json
   {
     "name": "mailchimp-sync",
     "private": true,
     "main": "index.js",
     "engines": { "node": "24" },
     "dependencies": { "mailchimp-firebase-sync-kit": "^0.2.0" }
   }
   ```
   `index.js`:
   ```js
   module.exports = require('mailchimp-firebase-sync-kit').withExtensionNames('mailchimp-firebase-sync');
   ```
   Then `cd mailchimp-sync && npm install`.

3. **Register it in `firebase.json`** next to your existing functions:
   ```json
   "functions": [
     { "source": "functions", "codebase": "default" },
     { "source": "mailchimp-sync", "codebase": "mailchimp-sync" }
   ]
   ```

4. **Swap:** uninstall the extension, then deploy the kit right after.
   ```
   firebase ext:uninstall mailchimp-firebase-sync --immediate
   firebase deploy --only functions:mailchimp-sync
   ```
   `--immediate` matters: without it, `ext:uninstall` only edits `firebase.json` and the extension stays installed.

5. **Check** (2 minutes): sign up a test user in your app and see them in the audience; write a document in your
   tags collection; `firebase functions:log --only ext-mailchimp-firebase-sync-addUserToList`.

**During the gap** (between uninstall and the end of the deploy): users who sign up are not added to Mailchimp and
Firestore writes in that window are not synced. Re-save those documents afterwards, or add the users by hand.

**Optional: move the API key to Secret Manager.** Delete the `MAILCHIMP_API_KEY=` line from the `.env`, run
`firebase functions:secrets:set MAILCHIMP_API_KEY`, paste the key, and deploy again. The kit binds the secret
automatically when the `.env` doesn't set the key (the CLI refuses a name that is both).

**Rollback.** Remove the codebase from `firebase.json`, delete the kit's functions and reinstall the extension with the values from the `.env` you kept:
```
firebase functions:delete --force ext-mailchimp-firebase-sync-addUserToList ext-mailchimp-firebase-sync-removeUserFromList ext-mailchimp-firebase-sync-memberTagsHandler ext-mailchimp-firebase-sync-mergeFieldsHandler ext-mailchimp-firebase-sync-memberEventsHandler
firebase ext:install mailchimp/mailchimp-firebase-sync
firebase deploy --only extensions
```
Note that the reinstall itself may fail on the Node 18 runtime (issue #84 above), and extensions can no longer be
installed after 31 Mar 2027.

### Already migrated with `"prefix"` in firebase.json?

Guides before 0.2.0 put `"prefix": "ext-mailchimp-firebase-sync"` in `firebase.json`. firebase-tools 16 refuses that key:
`'prefix' is not supported in firebase.json functions configuration.` To move to 16, in one go:
1. `npm install mailchimp-firebase-sync-kit@^0.2.0` in `mailchimp-sync/`;
2. in `mailchimp-sync/index.js`: `module.exports = require('mailchimp-firebase-sync-kit').withExtensionNames('mailchimp-firebase-sync');`
3. delete the `"prefix"` line from `firebase.json` (keeping both would double the names on 15.x);
4. `firebase deploy --only functions:mailchimp-sync`. The names are the same, so the functions are updated in place.

Staying on 15.x with `prefix` keeps working with this version too.

`firebase ext:migrate` is not a way to install this kit: it names functions `kit-<instance id>-…`, and refuses 1st-gen
functions, which this kit uses, like the extension.

### Stay on the extension, or move?

| | Leave the extension as is | Move to this kit |
|---|---|---|
| Today | Runs if it was installed before Node 18 was retired; can't be reinstalled or reconfigured ([#84](https://github.com/mailchimp/Firebase/issues/84)) | Deploys on Node 24 |
| After 31 Mar 2027 | Keeps running, but "you will lose all ability to update, reconfigure, or uninstall" it ([FAQ](https://firebase.google.com/docs/extensions/faq-and-troubleshooting)) | Edit `.env`, redeploy |
| Rotate the Mailchimp key, change the audience or a mapping | Fails today (Node 18), impossible after 31 Mar 2027 | Edit `.env` / the secret, redeploy |
| API key in the logs | Logged in clear at every cold start | Masked |
| Fixes | None since Jan 2024 | Maintained here |
| Work | None now; a forced migration later, without the export tool | ~10 minutes now |

## Settings

Same names and values as the extension, read from the codebase's `.env`. Details and JSON examples for the three
`..._CONFIG` settings: [docs/CONFIGURATION.md](docs/CONFIGURATION.md) (the extension's own reference).

| Variable | Default | Meaning |
|---|---|---|
| `MAILCHIMP_API_KEY` | (required) | Mailchimp API key or OAuth token, `<key>-<dc>` (e.g. `…-us6`). In `.env` or as a secret |
| `MAILCHIMP_AUDIENCE_ID` | (required) | Audience (list) id, e.g. `27735fc60a` |
| `MAILCHIMP_CONTACT_STATUS` | `subscribed` | Status of new members: `subscribed` or `pending` (double opt-in) |
| `MAILCHIMP_RETRY_ATTEMPTS` | `2` | Retries on 404 (race between user creation and later updates), 0–9 |
| `MAILCHIMP_MEMBER_TAGS_WATCH_PATH` / `..._CONFIG` | `_unused_` / `{}` | Collection whose writes set member tags |
| `MAILCHIMP_MERGE_FIELDS_WATCH_PATH` / `..._CONFIG` | `_unused_` / `{}` | Collection whose writes set merge fields and status |
| `MAILCHIMP_MEMBER_EVENTS_WATCH_PATH` / `..._CONFIG` | `_unused_` / `{}` | Collection whose writes create member events |
| `LOCATION` / `FUNCTION_DEFAULT_REGION` | `us-central1` | Region of all five functions |

As in the extension, the functions listen to `<WATCH_PATH>/{documentId}`; `_unused_` (or `N/A`) means the feature is
off. Fresh install (no extension to migrate): write these in `mailchimp-sync/.env`, set the key as a secret, and deploy
(with a plain `module.exports = require('mailchimp-firebase-sync-kit');` in `index.js` if you don't need the old names).

## Tests

```
npm test                  # 87 unit tests: the extension's 58 + kit changes + the HTTP client
npm run smoke             # what the Firebase CLI sees before a deploy (5 functions, triggers, region, secret)
npm run test:integration  # 8 end-to-end tests on the Firebase Emulator Suite, no Mailchimp account
```
CI runs the integration tests on firebase-tools 15.40.0 and 16.0.1, with the packed kit installed in a codebase as in the
guide (`FIREBASE_TOOLS_VERSION=15.40.0 npm run test:integration` picks the version; `NAMES=prefix` tests the old setup).
The integration run starts the Auth, Firestore and Functions emulators with the kit deployed under the extension's
names, and `integration/fake-mailchimp.js` as the Mailchimp API (same paths, status codes and `problem+json` errors;
it checks the Basic auth key). Needs Java 25 with firebase-tools 16 (Java 21 is enough for 15.x). Not covered without a real account:
Mailchimp-side validation of merge field values and tag names.

Kept as in the extension (for compatibility, may change later): a merge field mapped in the config but missing from the
document is sent as `""` on every write of that document.

## Licence

Apache-2.0, as the original. See [NOTICE](NOTICE). Not affiliated with or endorsed by Mailchimp (Intuit) or Google.
