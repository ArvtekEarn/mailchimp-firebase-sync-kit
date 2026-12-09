#!/usr/bin/env bash
# Integration tests with no Mailchimp account: Firebase Emulator Suite (auth, firestore, functions) running the
# kit as a codebase with the extension's prefix, and integration/fake-mailchimp.js as the Mailchimp API.
# Needs: Node 24 (22 works), Java 21 (Firestore emulator), firebase-tools (npx, no login: demo-* project ids
# never reach Google).
set -euo pipefail
cd "$(dirname "$0")/.."
KIT=$PWD
PORT=${FAKE_MAILCHIMP_PORT:-12400}
export FAKE_MAILCHIMP_PORT=$PORT
FIREBASE=${FIREBASE:-"npx -y firebase-tools@latest"}
node integration/fake-mailchimp.js $PORT >/tmp/fake-mailchimp.log 2>&1 &
FM_PID=$!
sleep 1
cleanup() { kill $FM_PID 2>/dev/null || true; rm -f "$KIT/.env.local"; }
trap cleanup EXIT
# The instance's settings as `firebase ext:export --mode functions` writes them (the API key is a plain param,
# so it lands in the .env), plus the kit's test-only MAILCHIMP_API_BASE_URL.
cat > "$KIT/.env.local" <<ENV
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
$FIREBASE emulators:exec --project demo-kit --only auth,firestore,functions \
  "npx jest -c jest.config.js $*"
