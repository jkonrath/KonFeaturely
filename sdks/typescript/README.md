# KonFeaturely for TypeScript and JavaScript

Check feature flags from your app with one line. The SDK fetches every flag for a
user in one request, keeps the answers in memory, and refreshes them in the
background. Checking a flag never waits on the network, and if the API can't be
reached you get the last answers it gave, or your defaults.

No dependencies. Works anywhere `fetch` does: Node 18+, Deno, Bun, and React
Native. Web pages can't use it yet, because the API doesn't send CORS headers.

## Install

The package isn't on npm yet. Until it is, build it from this folder:

```sh
npm install && npm run build   # writes dist/
```

## One user at a time (mobile, desktop, scripts)

Use a client key (`kf_ck_...`). It can only evaluate flags, so it's safe to ship.

```ts
import { KonFeaturely } from "konfeaturely";

const flags = new KonFeaturely({
  apiKey: "kf_ck_...",
  project: "demo",
  environment: "production",
});

await flags.identify({ key: user.id, attributes: { country: "GB", plan: "pro" } });

if (flags.isEnabled("new-checkout")) {
  showNewCheckout();
}

const banner = flags.getValue("banner-text", "Welcome");  // falls back to "Welcome"
const maxUpload = flags.getValue("max-upload-mb", 10);
```

`identify()` waits for the first answer (or failure), then refreshes every minute.
To redraw when flags change, subscribe:

```ts
const stop = flags.onChange(() => render());
```

## Many users (servers)

Use a server key (`kf_sk_...`) and call `evaluate()` on each request. Each user's
flags are cached for `refreshInterval`, so repeat visits don't hit the API.

```ts
const kf = new KonFeaturely({ apiKey: process.env.KONFEATURELY_KEY!, project: "demo", environment: "production" });

app.get("/checkout", async (req, res) => {
  const flags = await kf.evaluate({ key: req.user.id, attributes: { plan: req.user.plan } });
  res.render(flags.isEnabled("new-checkout") ? "checkout-v2" : "checkout");
});
```

## Options

| Option | Default | What it does |
| --- | --- | --- |
| `apiKey` | required | A client or server key. |
| `project` | required | The project's ID or key. |
| `environment` | required | The environment's ID or key. |
| `baseUrl` | `https://konfeaturely.vercel.app` | Where the API is. |
| `refreshInterval` | `60000` | Milliseconds between background refreshes, and how long `evaluate()` caches a user. `0` turns both off. |
| `timeout` | `5000` | Milliseconds to wait for the API. |
| `fetch` | global `fetch` | A `fetch` to use instead. |
| `onError` | none | Called with a `KonFeaturelyError` (with `status`, `code`, and `requestId`) when a request fails. |

## What you get back

- `isEnabled(flag, fallback = false)`: `true` only when the flag's value is `true`.
- `getValue(flag, fallback)`: the value, or `fallback` when the flag is unknown, the
  API hasn't answered, or the value's type doesn't match `fallback`'s.
- `getDetail(flag)`: the API's full result, including `variation`, `reason`
  (`RULE_MATCH`, `ROLLOUT`, `DEFAULT`, `OFF`, or `FLAG_NOT_FOUND`), and `rule_id`.
- `flags()`: the current snapshot. `all()` on it gives every value by flag key.
- `close()`: stops refreshing.

The API allows 60 requests a minute per key. The default refresh of once a
minute uses one of them per running app.
