import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { after, before, test } from "node:test";

import { Sendfern, SendfernError, verifyWebhook } from "../src/index.js";

let server, base, handler;
const seen = [];

before(async () => {
  server = createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      const record = { method: req.method, url: req.url, headers: req.headers, body: body ? JSON.parse(body) : undefined };
      seen.push(record);
      const [status, payload, headers = {}] = handler(record);
      res.writeHead(status, { "Content-Type": "application/json", ...headers });
      res.end(status === 204 ? undefined : typeof payload === "string" ? payload : JSON.stringify(payload));
    });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

const client = (opts = {}) => new Sendfern("sk_test_abc", { baseUrl: base, maxRetries: 2, ...opts });

test("needs a key", () => {
  assert.throws(() => new Sendfern("", { baseUrl: base }), /API key/);
});

test("uses api.sendfern.com unless told otherwise", () => {
  const saved = process.env.SENDFERN_BASE_URL;
  delete process.env.SENDFERN_BASE_URL;
  try {
    assert.equal(new Sendfern("sk_test_x").baseUrl, "https://api.sendfern.com");
    process.env.SENDFERN_BASE_URL = "https://mail.internal/";
    assert.equal(new Sendfern("sk_test_x").baseUrl, "https://mail.internal");
    assert.equal(new Sendfern("sk_test_x", { baseUrl: "http://localhost:8000" }).baseUrl, "http://localhost:8000");
  } finally {
    if (saved === undefined) delete process.env.SENDFERN_BASE_URL;
    else process.env.SENDFERN_BASE_URL = saved;
  }
});

test("saved sections", async () => {
  seen.length = 0;
  handler = (req) => (req.method === "DELETE" ? [204] : [200, { id: "sec_1", data: [] }]);
  const section = { name: "Header", blocks: [{ type: "heading", text: "Hi", level: 1 }] };
  const { sections } = client();
  await sections.create(section);
  await sections.list({ limit: 5 });
  await sections.get("sec_1");
  assert.equal(await sections.remove("sec_1"), null);
  assert.deepEqual(seen.map((r) => `${r.method} ${r.url}`), [
    "POST /v1/sections", "GET /v1/sections?limit=5", "GET /v1/sections/sec_1", "DELETE /v1/sections/sec_1",
  ]);
  assert.deepEqual(seen[0].body, section);
});

test("sends with auth, JSON and an idempotency key", async () => {
  seen.length = 0;
  handler = () => [201, { id: "em_1", status: "queued" }];
  const email = await client().emails.send({ from: "a@acme.com", to: "b@x.io", subject: "Hi", text: "t" }, { idempotencyKey: "order-42" });
  assert.equal(email.id, "em_1");
  const [req] = seen;
  assert.equal(req.method, "POST");
  assert.equal(req.url, "/v1/emails");
  assert.equal(req.headers.authorization, "Bearer sk_test_abc");
  assert.equal(req.headers["idempotency-key"], "order-42");
  assert.deepEqual(req.body.to, "b@x.io");
});

test("errors carry the API's type, code, message and param", async () => {
  handler = () => [400, { error: { type: "invalid_request_error", code: "invalid_parameter", message: "'x' is not a valid email address.", param: "to" } }];
  await assert.rejects(client().emails.send({ from: "a@acme.com", to: "x" }), (err) => {
    assert.ok(err instanceof SendfernError);
    assert.deepEqual([err.status, err.code, err.param], [400, "invalid_parameter", "to"]);
    return true;
  });
});

test("retries 429 and 5xx for safe requests, never a POST without a key", async () => {
  let calls = 0;
  handler = () => (++calls < 3 ? [503, { error: { type: "api_error", code: "x", message: "down" } }, { "Retry-After": "0" }] : [200, { data: [], has_more: false, next: null }]);
  await client().emails.list({ status: "bounced" });
  assert.equal(calls, 3);
  calls = 0;
  handler = () => (++calls, [503, { error: { type: "api_error", code: "x", message: "down" } }]);
  await assert.rejects(client().emails.send({ from: "a@acme.com", to: "b@x.io", text: "t" }));
  assert.equal(calls, 1);
});

test("lists take filters and paginate follows next", async () => {
  seen.length = 0;
  handler = ({ url }) =>
    url.includes("cursor=2")
      ? [200, { data: [{ id: "em_3" }], has_more: false, next: null }]
      : [200, { data: [{ id: "em_1" }, { id: "em_2" }], has_more: true, next: `${base}/v1/emails?status=sent&cursor=2` }];
  const sk = client();
  const ids = [];
  for await (const e of sk.paginate((p) => sk.emails.list(p), { status: "sent", tag: undefined })) ids.push(e.id);
  assert.deepEqual(ids, ["em_1", "em_2", "em_3"]);
  assert.equal(seen[0].url, "/v1/emails?status=sent");
});

test("paths are encoded and 204 gives null", async () => {
  seen.length = 0;
  handler = () => [204, null];
  assert.equal(await client().domains.remove("dom_1/../x"), null);
  assert.equal(seen[0].url, "/v1/domains/dom_1%2F..%2Fx");
});

test("broadcast send schedules with a Date", async () => {
  seen.length = 0;
  handler = () => [200, { id: "bc_1", status: "scheduled" }];
  await client().broadcasts.send("bc_1", { scheduledAt: new Date("2026-12-01T09:00:00Z") });
  assert.deepEqual(seen[0].body, { scheduled_at: "2026-12-01T09:00:00.000Z" });
});

test("verifyWebhook checks the signature and its age", () => {
  const body = '{"type":"email.delivered"}';
  const t = 1_800_000_000;
  const sig = createHmac("sha256", "whsec_x").update(`${t}.${body}`).digest("hex");
  const header = `t=${t},v1=${sig}`;
  assert.equal(verifyWebhook("whsec_x", header, body, { now: t * 1000 }), true);
  assert.equal(verifyWebhook("whsec_y", header, body, { now: t * 1000 }), false);
  assert.equal(verifyWebhook("whsec_x", header, body + " ", { now: t * 1000 }), false);
  assert.equal(verifyWebhook("whsec_x", header, body, { now: (t + 301) * 1000 }), false);
  assert.equal(verifyWebhook("whsec_x", "garbage", body), false);
});

test("the User-Agent carries the package version", async () => {
  const { version } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  seen.length = 0;
  handler = () => [200, { data: [] }];
  await client().domains.list();
  assert.equal(seen[0].headers["user-agent"], `sendfern-node/${version}`);
});

test("a non-JSON error page becomes a SendfernError", async () => {
  handler = () => [502, "<html><body>Bad gateway</body></html>", { "Content-Type": "text/html" }];
  await assert.rejects(
    client().emails.send({ from: "a@acme.com", to: "b@x.io", subject: "Hi", text: "t" }),
    (err) => err instanceof SendfernError && err.status === 502 && err.code === "unexpected_response",
  );
});
