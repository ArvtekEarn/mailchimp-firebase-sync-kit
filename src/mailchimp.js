/*
 * mailchimp-firebase-sync-kit: a minimal Mailchimp Marketing API client.
 *
 * The extension used @mailchimp/mailchimp_marketing 3.0.80 (last published Nov 2022, on superagent 3.8.1).
 * The kit only needs five endpoints, so it calls them with Node's built-in fetch instead. Same method names
 * and arguments as the SDK, same HTTP requests (Basic auth with the API key, https://<dc>.api.mailchimp.com/3.0).
 *
 * Errors: the SDK rejected with a superagent error (`status`, problem details under `response.body`), so the
 * extension's checks on `err.title` ("Member Exists", "Method Not Allowed") never matched. Here the error carries
 * `status`, `title`, `detail` and `response.body`, so both styles of check work.
 */

const state = { apiKey: undefined, server: undefined, baseUrl: undefined };

function setConfig({ apiKey, server, baseUrl } = {}) {
  state.apiKey = apiKey;
  state.server = server;
  state.baseUrl = baseUrl;
}

function isConfigured() {
  return Boolean(state.apiKey && (state.server || state.baseUrl));
}

function basePath() {
  // MAILCHIMP_API_BASE_URL (kit addition) points the client at a mock server for tests.
  if (state.baseUrl) return state.baseUrl.replace(/\/+$/, "");
  return `https://${state.server}.api.mailchimp.com/3.0`;
}

class MailchimpError extends Error {
  constructor(status, body) {
    const title = body && body.title;
    const detail = body && body.detail;
    super(`Mailchimp API ${status}${title ? `: ${title}` : ""}${detail ? ` - ${detail}` : ""}`);
    this.name = "MailchimpError";
    this.status = status;
    this.title = title;
    this.detail = detail;
    this.response = { status, body };
  }
}

async function request(method, path, body) {
  if (!isConfigured()) throw new Error("Mailchimp client is not configured");
  const headers = {
    Authorization: `Basic ${Buffer.from(`anystring:${state.apiKey}`).toString("base64")}`,
    Accept: "application/json",
  };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  const res = await fetch(basePath() + path, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let data = null;
  if (text) {
    try { data = JSON.parse(text); } catch (e) { data = { detail: text }; }
  }
  if (!res.ok) throw new MailchimpError(res.status, data);
  return data;
}

const enc = encodeURIComponent;
const member = (listId, hash) => `/lists/${enc(listId)}/members/${enc(hash)}`;

const lists = {
  // POST /lists/{list_id}/members
  addListMember: (listId, body) => request("POST", `/lists/${enc(listId)}/members`, body),
  // DELETE /lists/{list_id}/members/{subscriber_hash} (archives the member, as the extension did)
  deleteListMember: (listId, hash) => request("DELETE", member(listId, hash)),
  // POST /lists/{list_id}/members/{subscriber_hash}/tags
  updateListMemberTags: (listId, hash, body) => request("POST", `${member(listId, hash)}/tags`, body),
  // PUT /lists/{list_id}/members/{subscriber_hash} (add or update)
  setListMember: (listId, hash, body) => request("PUT", member(listId, hash), body),
  // POST /lists/{list_id}/members/{subscriber_hash}/events
  createListMemberEvent: (listId, hash, body) => request("POST", `${member(listId, hash)}/events`, body),
};

module.exports = { setConfig, isConfigured, lists, MailchimpError, _state: state };
