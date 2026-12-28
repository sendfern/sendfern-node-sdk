# Sendfern for Node.js

The official Node.js client for the [Sendfern](https://sendfern.com) email API.
Send transactional email, manage domains, and run newsletters from Node 18+.
It has no dependencies (it uses the built-in `fetch`) and ships TypeScript types.

- [Documentation](https://sendfern.com/docs/sdks/node)
- [API reference](https://sendfern.com/docs/api)

## Install

```bash
npm install @sendfernv1/sdk
# or
pnpm add @sendfernv1/sdk
# or
yarn add @sendfernv1/sdk
```

## Quickstart

Create an API key in the dashboard, then:

```js
import { Sendfern } from "@sendfernv1/sdk";

const sendfern = new Sendfern(process.env.SENDFERN_API_KEY);

const email = await sendfern.emails.send(
  {
    from: "Acme <hello@acme.com>",
    to: "user@example.com",
    subject: "Welcome to Acme",
    html: "<p>Thanks for signing up.</p>",
  },
  { idempotencyKey: `welcome-${user.id}` },
);
console.log(email.id); // em_...
```

The From address must be on a domain you have verified. A test key
(`sk_test_...`) accepts the same calls but sends nothing, so you can try the
API before your domain is ready.

## Configuration

```js
new Sendfern(apiKey, { baseUrl, timeoutMs, maxRetries, fetch });
```

| Option | Environment variable | Default |
|---|---|---|
| `apiKey` (first argument) | `SENDFERN_API_KEY` | required |
| `baseUrl` | `SENDFERN_BASE_URL` | `https://api.sendfern.com` |
| `timeoutMs` | | `30000` |
| `maxRetries` | | `2` |
| `fetch` | | the global `fetch` |

## Resources

| Resource | Methods |
|---|---|
| `emails` | `send`, `batch`, `get`, `list`, `cancel`, `resend` |
| `domains` | `create`, `list`, `get`, `verify`, `update` (tracking), `remove` |
| `templates` | `create`, `list`, `get`, `update`, `remove`, `render` |
| `audiences`, `contacts` | create, list, get, update, remove; `contacts.upsert(audienceId, {...})` |
| `broadcasts` | create, list, get, update, remove, `checks`, `send({ scheduledAt })`, `cancel`, `test` |
| `sections` | create, list, get, remove (newsletter blocks saved for reuse) |
| `suppressions`, `webhooks`, `apiKeys` | the same operations as the API (`webhooks.test`, `.retry`, `.deliveries`) |
| `stats.get`, `usage.get` | sending statistics and plan usage |

Send with a stored template:

```js
await sendfern.emails.send({
  from: "Acme <hello@acme.com>",
  to: "user@example.com",
  template_id: "tpl_...",
  variables: { first_name: "Jane" },
});
```

Walk every page of a list:

```js
for await (const email of sendfern.paginate((p) => sendfern.emails.list(p), { status: "bounced" })) {
  console.log(email.to);
}
```

## Errors and retries

A failed call throws `SendfernError` with the API's `type`, `code`, `message`
and `param`, plus the HTTP `status` (0 when the API could not be reached).

```js
import { SendfernError } from "@sendfernv1/sdk";

try {
  await sendfern.emails.send({ ... });
} catch (err) {
  if (err instanceof SendfernError) console.error(err.status, err.code, err.message);
}
```

Rate limits (429) are retried for every method, honouring `Retry-After`. Server errors
(5xx) and network errors are retried twice with backoff, but a `POST` only when
it has an `idempotencyKey`, so a retry can never send the same email twice.

## Verify webhooks

Sendfern signs every webhook with the endpoint's secret. Check the signature
against the raw request body before you trust the payload:

```js
import { verifyWebhook } from "@sendfernv1/sdk";

// rawBody: the request body exactly as received, before JSON.parse
if (!verifyWebhook(process.env.SENDFERN_WEBHOOK_SECRET, req.headers["x-sendfern-signature"], rawBody)) {
  return res.status(400).end();
}
```

Signatures older than 5 minutes are refused (`toleranceSeconds`).

## Develop

```bash
npm test
```

The tests use Node's built-in test runner against a local HTTP server.

## License

MIT
