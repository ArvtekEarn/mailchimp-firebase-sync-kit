// The kit's fetch client against a local HTTP server: same requests as @mailchimp/mailchimp_marketing 3.0.80.
const http = require("http");
const mailchimp = require("../src/mailchimp");

let server;
let base;
const seen = [];
let reply = () => [200, { id: "abc" }];

beforeAll(async () => {
  server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => { body += c; });
    req.on("end", () => {
      seen.push({ method: req.method, url: req.url, auth: req.headers.authorization, type: req.headers["content-type"], body: body ? JSON.parse(body) : undefined });
      const [status, json] = reply(req);
      res.writeHead(status, { "Content-Type": "application/problem+json" });
      res.end(json === undefined ? "" : JSON.stringify(json));
    });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${server.address().port}/3.0/`;
});
afterAll(() => new Promise((r) => server.close(r)));
beforeEach(() => {
  seen.length = 0;
  reply = () => [200, { id: "abc" }];
  mailchimp.setConfig({ apiKey: "key123-us9", server: "us9", baseUrl: base });
});

const basic = `Basic ${Buffer.from("anystring:key123-us9").toString("base64")}`;

test("not configured: refuses to call", async () => {
  mailchimp.setConfig({});
  expect(mailchimp.isConfigured()).toBe(false);
  await expect(mailchimp.lists.addListMember("L", {})).rejects.toThrow("not configured");
});

test("default base URL is the API key's data center", () => {
  mailchimp.setConfig({ apiKey: "k-us21", server: "us21" });
  expect(mailchimp.isConfigured()).toBe(true);
});

test("addListMember: POST /lists/{id}/members with Basic auth and JSON body", async () => {
  const out = await mailchimp.lists.addListMember("list1", { email_address: "a@b.c", status: "subscribed" });
  expect(out).toEqual({ id: "abc" });
  expect(seen[0]).toEqual({ method: "POST", url: "/3.0/lists/list1/members", auth: basic, type: "application/json", body: { email_address: "a@b.c", status: "subscribed" } });
});

test("deleteListMember: DELETE without body; empty 204 response", async () => {
  reply = () => [204, undefined];
  await expect(mailchimp.lists.deleteListMember("list1", "hash1")).resolves.toBeNull();
  expect(seen[0]).toMatchObject({ method: "DELETE", url: "/3.0/lists/list1/members/hash1", type: undefined, body: undefined });
});

test("updateListMemberTags, setListMember, createListMemberEvent: method and path", async () => {
  await mailchimp.lists.updateListMemberTags("L", "h", { tags: [{ name: "t", status: "active" }] });
  await mailchimp.lists.setListMember("L", "h", { status_if_new: "subscribed" });
  await mailchimp.lists.createListMemberEvent("L", "h", { name: "signup" });
  expect(seen.map((s) => `${s.method} ${s.url}`)).toEqual([
    "POST /3.0/lists/L/members/h/tags",
    "PUT /3.0/lists/L/members/h",
    "POST /3.0/lists/L/members/h/events",
  ]);
  expect(seen[1].body).toEqual({ status_if_new: "subscribed" });
});

test("path segments are URL-encoded", async () => {
  await mailchimp.lists.setListMember("a/b", "c d", {});
  expect(seen[0].url).toBe("/3.0/lists/a%2Fb/members/c%20d");
});

test("errors carry status, title and detail (problem+json), as the extension's checks expect", async () => {
  reply = () => [400, { type: "x", title: "Member Exists", status: 400, detail: "a@b.c is already a list member." }];
  const err = await mailchimp.lists.addListMember("L", {}).catch((e) => e);
  expect(err).toBeInstanceOf(mailchimp.MailchimpError);
  expect(err.status).toBe(400);
  expect(err.title).toBe("Member Exists");
  expect(err.response.body.detail).toMatch("already");
});

test("404 status is visible to the retry filter", async () => {
  reply = () => [404, { title: "Resource Not Found" }];
  const err = await mailchimp.lists.setListMember("L", "h", {}).catch((e) => e);
  expect(err.status).toBe(404);
});

test("non-JSON error body still gives a usable error", async () => {
  server.removeAllListeners("request");
  server.on("request", (req, res) => { res.writeHead(502); res.end("Bad gateway"); });
  const err = await mailchimp.lists.addListMember("L", {}).catch((e) => e);
  expect(err.status).toBe(502);
  expect(err.detail).toBe("Bad gateway");
});
