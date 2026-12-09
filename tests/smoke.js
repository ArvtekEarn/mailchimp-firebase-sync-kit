// Smoke test of what the Firebase CLI sees when it loads the kit before a deploy: five 1st-gen functions,
// their triggers, region and secret binding. Run with plain node (no jest): `npm run smoke`.
const assert = require("assert");

process.env.GCLOUD_PROJECT = process.env.GCLOUD_PROJECT || "demo-kit";
process.env.LOCATION = "europe-west1";
process.env.MAILCHIMP_AUDIENCE_ID = "aud";
process.env.MAILCHIMP_MEMBER_TAGS_WATCH_PATH = "registrations";
delete process.env.MAILCHIMP_API_KEY; // as during a deploy with the key in Secret Manager

const kit = require("../src/index");
const expected = {
  addUserToList: "providers/firebase.auth/eventTypes/user.create",
  removeUserFromList: "providers/firebase.auth/eventTypes/user.delete",
  memberTagsHandler: "providers/cloud.firestore/eventTypes/document.write",
  mergeFieldsHandler: "providers/cloud.firestore/eventTypes/document.write",
  memberEventsHandler: "providers/cloud.firestore/eventTypes/document.write",
};
const found = Object.keys(kit).filter((k) => kit[k] && kit[k].__endpoint);
assert.deepStrictEqual(found.sort(), Object.keys(expected).sort());
for (const [name, type] of Object.entries(expected)) {
  const ep = kit[name].__endpoint;
  assert.strictEqual(ep.platform, "gcfv1", name);
  assert.deepStrictEqual(ep.region, ["europe-west1"], name);
  assert.strictEqual(ep.eventTrigger.eventType, type, name);
  assert.deepStrictEqual(ep.secretEnvironmentVariables, [{ key: "MAILCHIMP_API_KEY" }], name);
}
assert.match(kit.memberTagsHandler.__endpoint.eventTrigger.eventFilters.resource, /documents\/registrations\/\{documentId\}$/);
console.log(`smoke ok: ${found.length} functions`);
