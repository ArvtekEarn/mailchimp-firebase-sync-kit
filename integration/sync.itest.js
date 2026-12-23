// End-to-end on the Firebase Emulator Suite: Auth and Firestore events run the kit's deployed functions,
// which call the fake Mailchimp API. Settings are in run.sh (.env.local), as `ext:export` would write them.
const crypto = require("crypto");
const { getApps, initializeApp } = require("firebase-admin/app");
const { getAuth } = require("firebase-admin/auth");
const { getFirestore } = require("firebase-admin/firestore");

const PROJECT = "demo-kit";
const MC = `http://127.0.0.1:${process.env.FAKE_MAILCHIMP_PORT || 12400}`;
if (!getApps().length) initializeApp({ projectId: PROJECT });
const db = getFirestore();
const auth = getAuth();

const md5 = (e) => crypto.createHash("md5").update(e.toLowerCase()).digest("hex");
const calls = async () => (await fetch(`${MC}/__calls`)).json();
let n = 0;
const email = () => `user${Date.now()}-${n++}@example.com`;

async function waitForCalls(check, ms = 20000) {
  const end = Date.now() + ms;
  let last;
  do {
    last = await calls();
    if (check(last)) return last;
    await new Promise((r) => setTimeout(r, 250));
  } while (Date.now() < end);
  throw new Error(`timed out; calls: ${JSON.stringify(last)}`);
}
const forMember = (e) => (list) => list.filter((c) => c.path.includes(md5(e)) || (c.body && c.body.email_address === e));

beforeEach(async () => { await fetch(`${MC}/__calls`, { method: "DELETE" }); });

test("deployed under the extension's names, in the .env's region", async () => {
  // The functions emulator's /backends endpoint (used by its UI) lists the loaded triggers.
  const text = await (await fetch("http://127.0.0.1:5001/backends")).text();
  for (const fn of ["addUserToList", "removeUserFromList", "memberTagsHandler", "mergeFieldsHandler", "memberEventsHandler"]) {
    expect(text).toContain(`ext-${process.env.INSTANCE_ID || "mailchimp-firebase-sync"}-${fn}`);
  }
  expect(text).toContain("us-central1");
});

test("addUserToList: a new Auth user is added to the audience with the configured status", async () => {
  const e = email();
  await auth.createUser({ email: e });
  const list = await waitForCalls((l) => l.some((c) => c.method === "POST" && c.body && c.body.email_address === e));
  const call = list.find((c) => c.body && c.body.email_address === e);
  expect(call).toEqual({ method: "POST", path: "/3.0/lists/aud123/members", body: { email_address: e, status: "subscribed" } });
});

test("removeUserFromList: deleting the Auth user deletes the member (by MD5 of the email)", async () => {
  const e = email();
  const user = await auth.createUser({ email: e });
  await waitForCalls((l) => l.some((c) => c.method === "POST" && c.body && c.body.email_address === e));
  await auth.deleteUser(user.uid);
  const list = await waitForCalls((l) => l.some((c) => c.method === "DELETE"));
  expect(list.find((c) => c.method === "DELETE").path).toBe(`/3.0/lists/aud123/members/${md5(e)}`);
});

test("memberTagsHandler: tags added and removed as the document changes", async () => {
  const e = email();
  await auth.createUser({ email: e });
  await waitForCalls((l) => l.some((c) => c.body && c.body.email_address === e));
  const ref = db.collection("registrations").doc();
  await ref.set({ emailAddress: e, jobTitle: "engineer", domainKnowledge: ["firebase", "mailchimp"] });
  let list = await waitForCalls((l) => l.some((c) => c.path.endsWith("/tags")));
  expect(list.find((c) => c.path.endsWith("/tags"))).toEqual({
    method: "POST",
    path: `/3.0/lists/aud123/members/${md5(e)}/tags`,
    body: { tags: ["engineer", "firebase", "mailchimp"].map((name) => ({ name, status: "active" })) },
  });
  await fetch(`${MC}/__calls`, { method: "DELETE" });
  await ref.update({ jobTitle: "manager", domainKnowledge: ["firebase"] });
  list = await waitForCalls((l) => l.some((c) => c.path.endsWith("/tags")));
  const tags = list.find((c) => c.path.endsWith("/tags")).body.tags;
  expect(tags).toEqual(expect.arrayContaining([
    { name: "engineer", status: "inactive" },
    { name: "mailchimp", status: "inactive" },
    { name: "manager", status: "active" },
  ]));
  expect(tags).toHaveLength(3);
});

test("mergeFieldsHandler: changed fields, 'always' fields and the boolean status go in one PUT", async () => {
  const e = email();
  const ref = db.collection("users").doc();
  await ref.set({ email: e, firstName: "Ada", lastName: "Lovelace", plan: "pro", marketing: true });
  const list = await waitForCalls((l) => l.some((c) => c.method === "PUT"));
  expect(forMember(e)(list).find((c) => c.method === "PUT")).toEqual({
    method: "PUT",
    path: `/3.0/lists/aud123/members/${md5(e)}`,
    body: {
      email_address: e,
      status_if_new: "subscribed",
      status: "subscribed",
      merge_fields: { FNAME: "Ada", LNAME: "Lovelace", PLAN: "pro" },
    },
  });
});

test("mergeFieldsHandler: opting out sets status unsubscribed", async () => {
  const e = email();
  const ref = db.collection("users").doc();
  await ref.set({ email: e, firstName: "Grace", marketing: true });
  await waitForCalls((l) => l.some((c) => c.method === "PUT"));
  await fetch(`${MC}/__calls`, { method: "DELETE" });
  await ref.update({ marketing: false });
  const list = await waitForCalls((l) => l.some((c) => c.method === "PUT"));
  const put = list.find((c) => c.method === "PUT");
  expect(put.body.status).toBe("unsubscribed");
  // Same as the extension 0.5.4: "always" fields are re-sent, and a mapped field missing from the document is
  // sent as "" on every write (null before vs "" after counts as a change). Kept for compatibility.
  expect(put.body.merge_fields).toEqual({ LNAME: "", PLAN: "" });
});

test("memberEventsHandler: each new event name is posted once", async () => {
  const e = email();
  await auth.createUser({ email: e });
  await waitForCalls((l) => l.some((c) => c.body && c.body.email_address === e));
  const ref = db.collection("activity").doc();
  await ref.set({ email: e, events: ["signed_up"] });
  await waitForCalls((l) => l.some((c) => c.path.endsWith("/events")));
  await ref.update({ events: ["signed_up", "upgraded"] });
  const list = await waitForCalls((l) => l.filter((c) => c.path.endsWith("/events")).length >= 2);
  expect(list.filter((c) => c.path.endsWith("/events")).map((c) => c.body)).toEqual([{ name: "signed_up" }, { name: "upgraded" }]);
});

test("existing member: 'Member Exists' is handled, addUserToList is not retried", async () => {
  const e = email();
  // The member is already in the audience (e.g. signed up through a Mailchimp form).
  await fetch(`${MC}/3.0/lists/aud123/members`, {
    method: "POST",
    headers: { Authorization: `Basic ${Buffer.from("x:testkey123-us9").toString("base64")}`, "Content-Type": "application/json" },
    body: JSON.stringify({ email_address: e, status: "subscribed" }),
  });
  await fetch(`${MC}/__calls`, { method: "DELETE" });
  await auth.createUser({ email: e });
  await waitForCalls((l) => l.some((c) => c.body && c.body.email_address === e));
  await new Promise((r) => setTimeout(r, 2000));
  expect(forMember(e)(await calls())).toHaveLength(1);
});
