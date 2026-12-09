// A fake Mailchimp Marketing API for the emulator tests: the five endpoints the kit calls, with Mailchimp's
// status codes and problem+json errors. GET /__calls returns what it received; DELETE /__calls forgets the calls (members stay).
const http = require("http");

const port = Number(process.argv[2] || 12400);
const KEY = process.env.FAKE_MAILCHIMP_KEY || "testkey123-us9";
const calls = [];
const members = new Map(); // `${list}/${hash}` -> member

function send(res, status, body) {
  res.writeHead(status, { "Content-Type": status >= 400 ? "application/problem+json" : "application/json" });
  res.end(body === undefined ? "" : JSON.stringify(body));
}
const problem = (status, title, detail) => ({ type: "https://mailchimp.com/developer/marketing/docs/errors/", title, status, detail });

http.createServer((req, res) => {
  let raw = "";
  req.on("data", (c) => { raw += c; });
  req.on("end", () => {
    if (req.url === "/__calls") {
      if (req.method === "DELETE") { calls.length = 0; return send(res, 204); }
      return send(res, 200, calls);
    }
    const body = raw ? JSON.parse(raw) : undefined;
    const auth = Buffer.from((req.headers.authorization || "").replace(/^Basic /, ""), "base64").toString();
    if (!auth.endsWith(`:${KEY}`)) return send(res, 401, problem(401, "API Key Invalid", "Your API key may be invalid."));
    calls.push({ method: req.method, path: req.url, body });

    let m;
    if ((m = req.url.match(/^\/3\.0\/lists\/([^/]+)\/members$/)) && req.method === "POST") {
      const hash = require("crypto").createHash("md5").update(body.email_address.toLowerCase()).digest("hex");
      const key = `${m[1]}/${hash}`;
      if (members.has(key)) return send(res, 400, problem(400, "Member Exists", `${body.email_address} is already a list member.`));
      members.set(key, { id: hash, ...body });
      return send(res, 200, members.get(key));
    }
    if ((m = req.url.match(/^\/3\.0\/lists\/([^/]+)\/members\/([^/]+)$/))) {
      const key = `${m[1]}/${m[2]}`;
      if (req.method === "DELETE") {
        if (!members.has(key)) return send(res, 404, problem(404, "Resource Not Found", "The requested resource could not be found."));
        members.delete(key);
        return send(res, 204);
      }
      if (req.method === "PUT") {
        members.set(key, { id: m[2], ...(members.get(key) || {}), ...body });
        return send(res, 200, members.get(key));
      }
    }
    if ((m = req.url.match(/^\/3\.0\/lists\/([^/]+)\/members\/([^/]+)\/(tags|events)$/)) && req.method === "POST") {
      if (!members.has(`${m[1]}/${m[2]}`)) return send(res, 404, problem(404, "Resource Not Found", "The requested resource could not be found."));
      return send(res, 204);
    }
    return send(res, 405, problem(405, "Method Not Allowed", `${req.method} ${req.url}`));
  });
}).listen(port, "127.0.0.1", () => console.log(`fake mailchimp on ${port}`));
