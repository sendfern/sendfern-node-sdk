// Types for the Sendfern Node client. Shapes follow docs/03-api-contract.md.

export interface SendfernOptions {
  /** Defaults to SENDFERN_BASE_URL, then https://api.sendfern.com. */
  baseUrl?: string;
  timeoutMs?: number;
  /** Retries for 429, 5xx and network errors (POSTs only with an idempotencyKey). Default 2. */
  maxRetries?: number;
  fetch?: typeof fetch;
}

export interface RequestOptions {
  /** Same key + same body within 24 h replays the first response. */
  idempotencyKey?: string;
}

export interface List<T> {
  data: T[];
  has_more: boolean;
  next: string | null;
}

export type Address = string;
export type Addresses = Address | Address[];

export interface Attachment {
  filename: string;
  /** Base64. */
  content: string;
  content_type?: string;
}

export interface SendEmail {
  from: Address;
  to: Addresses;
  cc?: Addresses;
  bcc?: Addresses;
  reply_to?: Addresses;
  subject?: string;
  html?: string;
  text?: string;
  headers?: Record<string, string>;
  tags?: Record<string, string>;
  attachments?: Attachment[];
  /** ISO 8601, up to 30 days ahead. */
  scheduled_at?: string;
  template_id?: string;
  variables?: Record<string, string | number>;
}

export type EmailStatus =
  | "queued" | "scheduled" | "sending" | "sent" | "delivered"
  | "bounced" | "complained" | "failed" | "canceled" | "suppressed";

export interface Email {
  id: string;
  object: "email";
  mode: "live" | "test";
  status: EmailStatus;
  from: string;
  to: string[];
  cc: string[];
  bcc: string[];
  reply_to: string[];
  subject: string;
  tags: Record<string, string>;
  broadcast_id: string | null;
  error: string | null;
  scheduled_at: string | null;
  sent_at: string | null;
  created_at: string;
}

export interface EmailDetail extends Email {
  html: string;
  text: string;
  body_cleared_at: string | null;
  events: { type: string; recipient: string | null; data: Record<string, unknown>; occurred_at: string }[];
}

export interface Domain {
  id: string;
  name: string;
  status: "pending" | "verified" | "failed";
  region: string;
  records: { record: string; type: string; name: string; value: string; priority?: number }[];
  track_opens: boolean;
  track_clicks: boolean;
  tracking_domain: string;
  verified_at: string | null;
  created_at: string;
}

export type Json = Record<string, unknown>;

/** Newsletter blocks kept for reuse. */
export interface SavedSection {
  id: string;
  name: string;
  blocks: Json[];
  created_at: string;
}

type Params = Record<string, string | number | boolean | undefined>;

export declare class SendfernError extends Error {
  type: string;
  code: string;
  param: string | null;
  /** HTTP status; 0 when Sendfern could not be reached. */
  status: number;
}

export declare class Sendfern {
  constructor(apiKey?: string, options?: SendfernOptions);
  emails: {
    send(email: SendEmail, opts?: RequestOptions): Promise<Email>;
    batch(emails: SendEmail[], opts?: RequestOptions): Promise<{ data: Email[] }>;
    get(id: string): Promise<EmailDetail>;
    list(params?: Params): Promise<List<Email>>;
    cancel(id: string): Promise<Email>;
    resend(id: string): Promise<Email>;
  };
  domains: {
    create(name: string): Promise<Domain>;
    list(params?: Params): Promise<List<Domain>>;
    get(id: string): Promise<Domain>;
    verify(id: string): Promise<Domain>;
    update(id: string, tracking: Partial<Pick<Domain, "track_opens" | "track_clicks" | "tracking_domain">>): Promise<Domain>;
    remove(id: string): Promise<null>;
  };
  templates: {
    create(t: Json): Promise<Json>;
    list(params?: Params): Promise<List<Json>>;
    get(id: string): Promise<Json>;
    update(id: string, t: Json): Promise<Json>;
    remove(id: string): Promise<null>;
    render(id: string, variables?: Record<string, string | number>): Promise<{ subject: string; html: string; text: string }>;
  };
  audiences: {
    create(name: string): Promise<Json>;
    list(params?: Params): Promise<List<Json>>;
    get(id: string): Promise<Json>;
    update(id: string, a: Json): Promise<Json>;
    remove(id: string): Promise<null>;
  };
  contacts: {
    upsert(audienceId: string, contact: { email: string; first_name?: string; last_name?: string; unsubscribed?: boolean }): Promise<Json>;
    list(audienceId: string, params?: Params): Promise<List<Json>>;
    get(id: string): Promise<Json>;
    update(id: string, c: Json): Promise<Json>;
    remove(id: string): Promise<null>;
  };
  broadcasts: {
    create(b: Json): Promise<Json>;
    list(params?: Params): Promise<List<Json>>;
    get(id: string): Promise<Json>;
    update(id: string, b: Json): Promise<Json>;
    remove(id: string): Promise<null>;
    checks(id: string): Promise<Json>;
    send(id: string, opts?: { scheduledAt?: Date | string }): Promise<Json>;
    cancel(id: string): Promise<Json>;
    test(id: string, to: string): Promise<Email>;
  };
  sections: {
    create(section: { name: string; blocks: Json[] }): Promise<SavedSection>;
    list(params?: Params): Promise<List<SavedSection>>;
    get(id: string): Promise<SavedSection>;
    remove(id: string): Promise<null>;
  };
  suppressions: {
    create(email: string): Promise<Json>;
    list(params?: Params): Promise<List<Json>>;
    remove(id: string): Promise<null>;
  };
  webhooks: {
    create(w: { url: string; events?: string[]; enabled?: boolean }): Promise<Json & { secret: string }>;
    list(params?: Params): Promise<List<Json>>;
    get(id: string): Promise<Json>;
    update(id: string, w: Json): Promise<Json>;
    remove(id: string): Promise<null>;
    deliveries(id: string, params?: Params): Promise<List<Json>>;
    test(id: string): Promise<Json>;
    retry(id: string, deliveryId: string): Promise<Json>;
  };
  apiKeys: { list(params?: Params): Promise<List<Json>>; revoke(id: string): Promise<null> };
  stats: { get(params?: Params): Promise<Json> };
  usage: { get(): Promise<{ period_start: string; period_end: string; used: number; quota: number | null }> };
  paginate<T>(fetchPage: (params: Params) => Promise<List<T>>, params?: Params): AsyncGenerator<T>;
  request<T = unknown>(method: string, path: string, body?: unknown, opts?: RequestOptions): Promise<T>;
}

export declare function verifyWebhook(
  secret: string,
  header: string | null | undefined,
  rawBody: string,
  options?: { toleranceSeconds?: number; now?: number },
): boolean;

export default Sendfern;
