// Sendfern Node client. No dependencies: global fetch (Node 18+) and node:crypto.
import { createHmac, timingSafeEqual } from "node:crypto";

export class SendfernError extends Error {
  /** @param {{type: string, code: string, message: string, param?: string|null, status: number}} init */
  constructor(init) {
    super(init.message);
    this.name = "SendfernError";
    this.type = init.type;
    this.code = init.code;
    this.param = init.param ?? null;
    this.status = init.status;
  }
}

const enc = encodeURIComponent;
const DEFAULT_BASE_URL = "https://api.sendfern.com";
const VERSION = "0.1.2"; // keep in step with package.json (a test checks)

export class Sendfern {
  /**
   * @param {string} [apiKey] defaults to process.env.SENDFERN_API_KEY
   * @param {{baseUrl?: string, timeoutMs?: number, maxRetries?: number, fetch?: typeof fetch}} [options]
   */
  constructor(apiKey = process.env.SENDFERN_API_KEY, options = {}) {
    if (!apiKey) throw new Error("Pass an API key (sk_live_... or sk_test_...) or set SENDFERN_API_KEY.");
    this.apiKey = apiKey;
    // Sendfern is self-hosted: the API's address is yours (e.g. https://api.example.com).
    const baseUrl = options.baseUrl || process.env.SENDFERN_BASE_URL || DEFAULT_BASE_URL;
    this.baseUrl = baseUrl.replace(/\/$/, "");
    this.timeoutMs = options.timeoutMs ?? 30_000;
    this.maxRetries = options.maxRetries ?? 2;
    this._fetch = options.fetch ?? globalThis.fetch;

    const r = (method, path, body, opts) => this.request(method, path, body, opts);
    const list = (path) => (params) => r("GET", withQuery(path, params));

    this.emails = {
      send: (email, opts) => r("POST", "/v1/emails", email, opts),
      batch: (emails, opts) => r("POST", "/v1/emails/batch", emails, opts),
      get: (id) => r("GET", `/v1/emails/${enc(id)}`),
      list: list("/v1/emails"),
      cancel: (id) => r("POST", `/v1/emails/${enc(id)}/cancel`),
      resend: (id) => r("POST", `/v1/emails/${enc(id)}/resend`),
    };
    this.domains = {
      create: (name) => r("POST", "/v1/domains", { name }),
      list: list("/v1/domains"),
      get: (id) => r("GET", `/v1/domains/${enc(id)}`),
      verify: (id) => r("POST", `/v1/domains/${enc(id)}/verify`),
      update: (id, tracking) => r("PATCH", `/v1/domains/${enc(id)}`, tracking),
      remove: (id) => r("DELETE", `/v1/domains/${enc(id)}`),
    };
    this.templates = {
      create: (t) => r("POST", "/v1/templates", t),
      list: list("/v1/templates"),
      get: (id) => r("GET", `/v1/templates/${enc(id)}`),
      update: (id, t) => r("PATCH", `/v1/templates/${enc(id)}`, t),
      remove: (id) => r("DELETE", `/v1/templates/${enc(id)}`),
      render: (id, variables = {}) => r("POST", `/v1/templates/${enc(id)}/render`, { variables }),
    };
    this.audiences = {
      create: (name) => r("POST", "/v1/audiences", { name }),
      list: list("/v1/audiences"),
      get: (id) => r("GET", `/v1/audiences/${enc(id)}`),
      update: (id, a) => r("PATCH", `/v1/audiences/${enc(id)}`, a),
      remove: (id) => r("DELETE", `/v1/audiences/${enc(id)}`),
    };
    this.contacts = {
      /** Upsert by email. */
      upsert: (audienceId, contact) => r("POST", `/v1/audiences/${enc(audienceId)}/contacts`, contact),
      list: (audienceId, params) => r("GET", withQuery(`/v1/audiences/${enc(audienceId)}/contacts`, params)),
      get: (id) => r("GET", `/v1/contacts/${enc(id)}`),
      update: (id, c) => r("PATCH", `/v1/contacts/${enc(id)}`, c),
      remove: (id) => r("DELETE", `/v1/contacts/${enc(id)}`),
    };
    this.broadcasts = {
      create: (b) => r("POST", "/v1/broadcasts", b),
      list: list("/v1/broadcasts"),
      get: (id) => r("GET", `/v1/broadcasts/${enc(id)}`),
      update: (id, b) => r("PATCH", `/v1/broadcasts/${enc(id)}`, b),
      remove: (id) => r("DELETE", `/v1/broadcasts/${enc(id)}`),
      checks: (id) => r("POST", `/v1/broadcasts/${enc(id)}/checks`),
      send: (id, opts = {}) => r("POST", `/v1/broadcasts/${enc(id)}/send`, opts.scheduledAt ? { scheduled_at: toIso(opts.scheduledAt) } : {}),
      cancel: (id) => r("POST", `/v1/broadcasts/${enc(id)}/cancel`),
      test: (id, to) => r("POST", `/v1/broadcasts/${enc(id)}/test`, { to }),
    };
    this.sections = {
      create: (s) => r("POST", "/v1/sections", s),
      list: list("/v1/sections"),
      get: (id) => r("GET", `/v1/sections/${enc(id)}`),
      remove: (id) => r("DELETE", `/v1/sections/${enc(id)}`),
    };
    this.suppressions = {
      create: (email) => r("POST", "/v1/suppressions", { email }),
      list: list("/v1/suppressions"),
      remove: (id) => r("DELETE", `/v1/suppressions/${enc(id)}`),
    };
    this.webhooks = {
      create: (w) => r("POST", "/v1/webhooks", w),
      list: list("/v1/webhooks"),
      get: (id) => r("GET", `/v1/webhooks/${enc(id)}`),
      update: (id, w) => r("PATCH", `/v1/webhooks/${enc(id)}`, w),
      remove: (id) => r("DELETE", `/v1/webhooks/${enc(id)}`),
      deliveries: (id, params) => r("GET", withQuery(`/v1/webhooks/${enc(id)}/deliveries`, params)),
      test: (id) => r("POST", `/v1/webhooks/${enc(id)}/test`),
      retry: (id, deliveryId) => r("POST", `/v1/webhooks/${enc(id)}/deliveries/${enc(deliveryId)}/retry`),
    };
    this.apiKeys = {
      list: list("/v1/api-keys"),
      revoke: (id) => r("DELETE", `/v1/api-keys/${enc(id)}`),
    };
    this.stats = { get: (params) => r("GET", withQuery("/v1/stats", params)) };
    this.usage = { get: () => r("GET", "/v1/usage") };
  }

  /**
   * Every page of a list, item by item: `for await (const e of sendfern.paginate(p => sendfern.emails.list(p)))`.
   */
  async *paginate(fetchPage, params = {}) {
    let page = await fetchPage(params);
    for (;;) {
      yield* page.data;
      if (!page.has_more || !page.next) return;
      page = await this.request("GET", new URL(page.next).pathname + new URL(page.next).search);
    }
  }

  /**
   * One API call. 429 and 5xx (and network errors) are retried with backoff,
   * except POSTs without an idempotency key, which could otherwise send twice.
   * @param {string} method @param {string} path @param {unknown} [body]
   * @param {{idempotencyKey?: string}} [opts]
   */
  async request(method, path, body, opts = {}) {
    const headers = { Authorization: `Bearer ${this.apiKey}`, Accept: "application/json", "User-Agent": `sendfern-node/${VERSION}` };
    if (body !== undefined) headers["Content-Type"] = "application/json";
    if (opts.idempotencyKey) headers["Idempotency-Key"] = opts.idempotencyKey;
    const safeToRetry = method !== "POST" || Boolean(opts.idempotencyKey);
    for (let attempt = 0; ; attempt++) {
      let res;
      try {
        res = await this._fetch(this.baseUrl + path, {
          method,
          headers,
          body: body === undefined ? undefined : JSON.stringify(body),
          signal: AbortSignal.timeout(this.timeoutMs),
        });
      } catch (err) {
        if (safeToRetry && attempt < this.maxRetries) {
          await sleep(backoff(attempt));
          continue;
        }
        throw new SendfernError({ type: "api_error", code: "network_error", message: `Could not reach Sendfern: ${err.message}`, status: 0 });
      }
      const retryable = res.status === 429 || res.status >= 500;
      if (retryable && (safeToRetry || res.status === 429) && attempt < this.maxRetries) {
        await sleep(Number(res.headers.get("Retry-After")) * 1000 || backoff(attempt));
        continue;
      }
      if (res.status === 204) return null;
      const text = await res.text();
      let data = null;
      try {
        data = text ? JSON.parse(text) : null;
      } catch {
        // Not JSON, e.g. a proxy's HTML error page: report it as an unexpected response.
        if (res.ok) throw new SendfernError({ type: "api_error", code: "unexpected_response", message: `Unexpected response (${res.status})`, status: res.status });
      }
      if (res.ok) return data;
      const e = data?.error ?? {};
      throw new SendfernError({
        type: e.type ?? "api_error",
        code: e.code ?? "unexpected_response",
        message: e.message ?? `Unexpected response (${res.status})`,
        param: e.param ?? null,
        status: res.status,
      });
    }
  }
}

/**
 * Check a webhook's X-Sendfern-Signature (`t=<unix>,v1=<hex>`), HMAC-SHA256 of
 * `${t}.${rawBody}` with the endpoint's secret. Rejects signatures older than
 * `toleranceSeconds` (default 5 minutes).
 * @param {string} secret @param {string} header @param {string} rawBody
 */
export function verifyWebhook(secret, header, rawBody, { toleranceSeconds = 300, now = Date.now() } = {}) {
  const parts = Object.fromEntries(String(header ?? "").split(",").map((p) => p.split("=", 2)));
  const t = Number(parts.t);
  if (!t || !parts.v1) return false;
  if (Math.abs(now / 1000 - t) > toleranceSeconds) return false;
  const expected = Buffer.from(createHmac("sha256", secret).update(`${parts.t}.${rawBody}`).digest("hex"));
  const given = Buffer.from(parts.v1);
  return expected.length === given.length && timingSafeEqual(expected, given);
}

function withQuery(path, params) {
  if (!params) return path;
  const qs = new URLSearchParams(Object.entries(params).filter(([, v]) => v !== undefined && v !== null && v !== "").map(([k, v]) => [k, String(v)]));
  return qs.toString() ? `${path}?${qs}` : path;
}

const toIso = (d) => (d instanceof Date ? d.toISOString() : d);
const backoff = (attempt) => Math.min(8000, 500 * 2 ** attempt) * (0.5 + Math.random() / 2);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export default Sendfern;
