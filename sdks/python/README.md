# KonFeaturely for Python

Check feature flags from your app with one line. The client fetches every flag for
a user in one request, keeps the answers in memory, and refreshes them in a
background thread. Checking a flag never waits on the network, and if the API
can't be reached you get the last answers it gave, or your defaults.

Python 3.9 or later. No dependencies.

## Install

The package isn't on PyPI yet. Until it is, install it from this folder:

```sh
pip install ./sdks/python
```

## One user at a time (desktop apps, scripts, CLIs)

```python
from konfeaturely import KonFeaturely

flags = KonFeaturely("kf_ck_...", "demo", "production")
flags.identify({"key": "user-1234", "attributes": {"country": "GB", "plan": "pro"}})

if flags.is_enabled("new-checkout"):
    show_new_checkout()

banner = flags.get_value("banner-text", "Welcome")  # falls back to "Welcome"
max_upload = flags.get_value("max-upload-mb", 10)
```

`identify()` waits for the first answer (or failure), then refreshes every minute
in a daemon thread. `on_change(callback)` calls you when new flags arrive.

## Many users (servers)

Use a server key and call `evaluate()` on each request. Each user's flags are
cached for `refresh_interval` seconds.

```python
kf = KonFeaturely(os.environ["KONFEATURELY_KEY"], "demo", "production")

@app.get("/checkout")
def checkout(request):
    flags = kf.evaluate({"key": request.user.id, "attributes": {"plan": request.user.plan}})
    return render("checkout-v2" if flags.is_enabled("new-checkout") else "checkout")
```

## Options

| Option | Default | What it does |
| --- | --- | --- |
| `api_key` | required | A client (`kf_ck_`) or server (`kf_sk_`) key. |
| `project` | required | The project's ID or key. |
| `environment` | required | The environment's ID or key. |
| `base_url` | `https://konfeaturely.vercel.app` | Where the API is. |
| `refresh_interval` | `60.0` | Seconds between background refreshes, and how long `evaluate()` caches a user. `0` turns both off. |
| `timeout` | `5.0` | Seconds to wait for the API. |
| `on_error` | none | Called with a `KonFeaturelyError` (with `status`, `code`, and `request_id`) when a request fails. |
| `transport` | `urllib` | A function that sends the request, for proxies or tests. |

## What you get back

- `is_enabled(flag, default=False)`: `True` only when the flag's value is `True`.
- `get_value(flag, default=None)`: the value, or `default` when the flag is unknown,
  the API hasn't answered, or the value's type doesn't match `default`'s.
- `get_detail(flag)`: the API's full result, including `variation`, `reason`, and
  `rule_id`.
- `flags()`: the current snapshot. `all()` on it gives every value by flag key.
- `close()`: stops refreshing. The client is also a context manager.

## Tests

```sh
python -m unittest discover -s sdks/python/tests
```

The repo's `npm test` also runs these against the real API.

## License

MIT. See [LICENSE](LICENSE).
