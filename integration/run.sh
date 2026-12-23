#!/usr/bin/env bash
# Integration tests with no Mailchimp account: Firebase Emulator Suite (auth, firestore, functions) running the
# packed kit as a codebase under the extension's names, and integration/fake-mailchimp.js as the Mailchimp API.
# Needs: Node 24, Java 25 (firebase-tools 16; Java 21 is enough for 15.x), firebase-tools (npx, no login: demo-* project ids
# never reach Google).
set -euo pipefail
cd "$(dirname "$0")/.."
KIT=$PWD
PORT=${FAKE_MAILCHIMP_PORT:-12400}
export FAKE_MAILCHIMP_PORT=$PORT
# Pinned, not @latest: 16.0.0 broke the guide's "prefix" key overnight. CI runs 15.40.0 (Java 21) and 16.0.1 (Java 25).
FIREBASE=${FIREBASE:-"npx -y firebase-tools@${FIREBASE_TOOLS_VERSION:-16.0.1}"}
# The codebase, set up as the README's migration guide says, with the packed kit instead of the npm version.
#   INSTANCE_ID=<id>   a renamed extension instance (default mailchimp-firebase-sync)
#   NAMES=helper       names from withExtensionNames() (default; firebase-tools 15 and 16)
#   NAMES=prefix       names from "prefix" in firebase.json, the guide before this release (firebase-tools 15 only)
export INSTANCE_ID=${INSTANCE_ID:-mailchimp-firebase-sync}
NAMES=${NAMES:-helper}
CODEBASE=$KIT/integration/codebase
rm -rf "$CODEBASE" && mkdir -p "$CODEBASE"
npm pack --silent --pack-destination "$CODEBASE" >/dev/null
mv "$CODEBASE"/*.tgz "$CODEBASE/kit.tgz"
cat > "$CODEBASE/package.json" <<JSON
{ "name": "codebase", "private": true, "main": "index.js", "engines": { "node": "24" },
  "dependencies": { "mailchimp-firebase-sync-kit": "file:./kit.tgz" } }
JSON
CONFIG=firebase.json
if [ "$NAMES" = prefix ]; then
  echo "module.exports = require('mailchimp-firebase-sync-kit');" > "$CODEBASE/index.js"
  CONFIG=firebase.prefix.json
  sed "s/\"codebase\": \"kit\"/\"codebase\": \"kit\", \"prefix\": \"ext-$INSTANCE_ID\"/" integration/firebase.json > "integration/$CONFIG"
else
  echo "module.exports = require('mailchimp-firebase-sync-kit').withExtensionNames('$INSTANCE_ID');" > "$CODEBASE/index.js"
fi
(cd "$CODEBASE" && npm install --silent --no-audit --no-fund)
node integration/fake-mailchimp.js $PORT >/tmp/fake-mailchimp.log 2>&1 &
FM_PID=$!
sleep 1
cleanup() { kill $FM_PID 2>/dev/null || true; rm -rf "$CODEBASE" "$KIT/integration/firebase.prefix.json"; }
trap cleanup EXIT
# The instance's settings as `firebase ext:export --mode functions` writes them (the API key is a plain param,
# so it lands in the .env), plus the kit's test-only MAILCHIMP_API_BASE_URL.
cat > "$CODEBASE/.env.local" <<ENV
LOCATION=us-central1
MAILCHIMP_API_KEY=testkey123-us9
MAILCHIMP_AUDIENCE_ID=aud123
MAILCHIMP_CONTACT_STATUS=subscribed
MAILCHIMP_RETRY_ATTEMPTS=2
MAILCHIMP_MEMBER_TAGS_WATCH_PATH=registrations
MAILCHIMP_MEMBER_TAGS_CONFIG={"memberTags":["jobTitle","domainKnowledge"],"subscriberEmail":"emailAddress"}
MAILCHIMP_MERGE_FIELDS_WATCH_PATH=users
MAILCHIMP_MERGE_FIELDS_CONFIG={"mergeFields":{"firstName":"FNAME","lastName":"LNAME","plan":{"mailchimpFieldName":"PLAN","when":"always"}},"statusField":{"documentPath":"marketing","statusFormat":"boolean"},"subscriberEmail":"email"}
MAILCHIMP_MEMBER_EVENTS_WATCH_PATH=activity
MAILCHIMP_MEMBER_EVENTS_CONFIG={"memberEvents":["events"],"subscriberEmail":"email"}
MAILCHIMP_API_BASE_URL=http://127.0.0.1:$PORT/3.0
ENV
cd integration
$FIREBASE emulators:exec --config "$CONFIG" --project demo-kit --only auth,firestore,functions \
  "npx jest -c jest.config.js $*"
