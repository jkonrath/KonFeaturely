"""The KonFeaturely client.

It asks the API for every flag at once (``POST /v1/evaluate/batch``), keeps the
answers in memory, and answers ``is_enabled()`` and ``get_value()`` from that
copy, so checking a flag never waits on the network. If the API can't be
reached, you get the last answers it gave, or your default values if it never
answered.

Only the standard library is used.
"""

from __future__ import annotations

import json
import threading
import time
import urllib.error
import urllib.request
from collections import OrderedDict
from datetime import datetime, timezone
from typing import Any, Callable, Dict, List, Mapping, Optional, Tuple

DEFAULT_BASE_URL = "https://konfeaturely.vercel.app"
MAX_CACHED_CONTEXTS = 1000
RETRY_AFTER_FAILURE = 5.0

Context = Mapping[str, Any]
"""``{"key": "user-1234", "attributes": {"country": "GB", "plan": "pro"}}``"""

Transport = Callable[[str, Dict[str, str], bytes, float], Tuple[int, Dict[str, str], bytes]]
"""Sends a POST: ``(url, headers, body, timeout) -> (status, headers, body)``.
Raises an exception when the API can't be reached."""


class KonFeaturelyError(Exception):
    """A failed request to the API. Flag checks never raise it; it goes to ``on_error``."""

    def __init__(
        self,
        message: str,
        *,
        status: Optional[int] = None,
        code: Optional[str] = None,
        request_id: Optional[str] = None,
    ) -> None:
        super().__init__(message)
        #: The HTTP status, or None when the API couldn't be reached.
        self.status = status
        #: The API's error code, such as ``invalid_api_key``.
        self.code = code
        #: The API's request ID (``req_...``), useful when asking for help.
        self.request_id = request_id


def _same_type(value: Any, default: Any) -> bool:
    if default is None:
        return True
    if isinstance(default, bool):
        return isinstance(value, bool)
    if isinstance(default, (int, float)):
        return isinstance(value, (int, float)) and not isinstance(value, bool)
    if isinstance(default, str):
        return isinstance(value, str)
    if isinstance(default, list):
        return isinstance(value, list)
    if isinstance(default, dict):
        return isinstance(value, dict)
    return True


class Flags:
    """A snapshot of every flag's result for one context."""

    def __init__(self, results: Optional[List[Dict[str, Any]]] = None, fetched_at: Optional[datetime] = None) -> None:
        self._results: Dict[str, Dict[str, Any]] = {r["flag"]: r for r in (results or [])}
        #: When the API answered, or None if it never has (every flag gets its default).
        self.fetched_at = fetched_at

    def is_enabled(self, flag: str, default: bool = False) -> bool:
        """True when the flag's value is ``True``. Returns ``default`` if the flag is unknown or not a boolean."""
        return self.get_value(flag, default)

    def get_value(self, flag: str, default: Any = None) -> Any:
        """The flag's value. Returns ``default`` if the flag is unknown, the API
        hasn't answered, or the value isn't the same type as ``default``."""
        result = self._results.get(flag)
        if result is None or result.get("reason") == "FLAG_NOT_FOUND" or result.get("value") is None:
            return default
        value = result["value"]
        return value if _same_type(value, default) else default

    def get_detail(self, flag: str) -> Optional[Dict[str, Any]]:
        """The full result for a flag (value, variation, reason, rule_id), or None if it's unknown."""
        return self._results.get(flag)

    def all(self) -> Dict[str, Any]:
        """Every flag's value, keyed by flag key."""
        return {key: r.get("value") for key, r in self._results.items()}


def _urllib_transport(url: str, headers: Dict[str, str], body: bytes, timeout: float) -> Tuple[int, Dict[str, str], bytes]:
    request = urllib.request.Request(url, data=body, headers=headers, method="POST")
    try:
        with urllib.request.urlopen(request, timeout=timeout) as response:
            return response.status, dict(response.headers.items()), response.read()
    except urllib.error.HTTPError as error:
        return error.code, dict(error.headers.items()), error.read()


def _context_key(context: Context) -> str:
    return json.dumps([context.get("key"), sorted((context.get("attributes") or {}).items())], default=str)


class KonFeaturely:
    """The KonFeaturely client. Create one per app and reuse it.

    In a desktop app, script, or anything else with one user at a time, call
    ``identify(user)`` once, then check flags with ``is_enabled()`` and
    ``get_value()``. In a server handling many users, call ``evaluate(user)``
    on each request; it caches each user's flags for ``refresh_interval``.

    It's also a context manager, which calls ``close()`` on exit.
    """

    def __init__(
        self,
        api_key: str,
        project: str,
        environment: str,
        *,
        base_url: str = DEFAULT_BASE_URL,
        refresh_interval: float = 60.0,
        timeout: float = 5.0,
        on_error: Optional[Callable[[KonFeaturelyError], None]] = None,
        transport: Optional[Transport] = None,
    ) -> None:
        """
        :param api_key: A client key (``kf_ck_...``) or a server key (``kf_sk_...``).
        :param project: The project's ID or key, such as ``demo``.
        :param environment: The environment's ID or key, such as ``production``.
        :param base_url: Defaults to https://konfeaturely.vercel.app.
        :param refresh_interval: How often to fetch fresh flags, in seconds. Also how
            long ``evaluate()`` keeps a context's flags before asking again.
            0 turns background refreshing off.
        :param timeout: How long to wait for the API, in seconds.
        :param on_error: Called whenever a request fails. The client keeps going with
            cached or default values.
        :param transport: Sends the HTTP request. Defaults to ``urllib``.
        """
        if not api_key:
            raise ValueError("KonFeaturely: api_key is required.")
        if not project:
            raise ValueError("KonFeaturely: project is required.")
        if not environment:
            raise ValueError("KonFeaturely: environment is required.")
        self._api_key = api_key
        self._project = project
        self._environment = environment
        self._base_url = base_url.rstrip("/")
        self._refresh_interval = refresh_interval
        self._timeout = timeout
        self._on_error = on_error
        self._transport: Transport = transport or _urllib_transport

        self._lock = threading.Lock()
        self._context: Optional[Context] = None
        self._current = Flags()
        self._listeners: List[Callable[[Flags], None]] = []
        self._cache: "OrderedDict[str, Tuple[Flags, float]]" = OrderedDict()
        self._stop = threading.Event()
        self._thread: Optional[threading.Thread] = None

    # ---- One user at a time ----

    def identify(self, context: Context) -> Flags:
        """Sets the current user and loads their flags. Returns once the API
        answers or fails; it never raises for a failed request. Then refreshes in
        a background thread every ``refresh_interval`` seconds."""
        with self._lock:
            self._context = context
            self._current = Flags()
        flags = self.refresh()
        self._start_thread()
        return flags

    def refresh(self) -> Flags:
        """Fetches the current user's flags now. Keeps the old ones if the request fails."""
        context = self._context
        if context is None:
            raise RuntimeError("KonFeaturely: call identify(context) before refresh().")
        try:
            flags = self._fetch(context)
        except KonFeaturelyError as error:
            self._report(error)
            return self._current
        with self._lock:
            if self._context is not context or self._stop.is_set():
                return self._current
            self._current = flags
            listeners = list(self._listeners)
        for listener in listeners:
            listener(flags)
        return flags

    def is_enabled(self, flag: str, default: bool = False) -> bool:
        """True when the flag is on for the current user."""
        return self._current.is_enabled(flag, default)

    def get_value(self, flag: str, default: Any = None) -> Any:
        """The flag's value for the current user, or ``default``."""
        return self._current.get_value(flag, default)

    def get_detail(self, flag: str) -> Optional[Dict[str, Any]]:
        """The flag's full result for the current user."""
        return self._current.get_detail(flag)

    def flags(self) -> Flags:
        """The current user's flags."""
        return self._current

    def on_change(self, listener: Callable[[Flags], None]) -> Callable[[], None]:
        """Calls ``listener`` each time fresh flags arrive. Returns a function that stops it."""
        with self._lock:
            self._listeners.append(listener)

        def remove() -> None:
            with self._lock:
                if listener in self._listeners:
                    self._listeners.remove(listener)

        return remove

    # ---- Many users (servers) ----

    def evaluate(self, context: Context) -> Flags:
        """Every flag for one context. Answers from cache when the context was
        evaluated in the last ``refresh_interval`` seconds. If the API fails,
        returns the last answer for this context, or a snapshot where every flag
        gets its default. Never raises for a failed request."""
        key = _context_key(context)
        with self._lock:
            cached = self._cache.get(key)
        if cached and cached[1] > time.monotonic():
            return cached[0]
        try:
            flags = self._fetch(context)
        except KonFeaturelyError as error:
            self._report(error)
            if not cached:
                return Flags()
            # Wait a little before asking again, so an outage doesn't add a request to every call.
            self._remember(key, cached[0], time.monotonic() + min(RETRY_AFTER_FAILURE, self._refresh_interval))
            return cached[0]
        self._remember(key, flags, time.monotonic() + self._refresh_interval)
        return flags

    def close(self) -> None:
        """Stops background refreshing and drops cached flags."""
        self._stop.set()
        thread = self._thread
        if thread and thread is not threading.current_thread():
            thread.join(timeout=self._timeout + 1)
        with self._lock:
            self._listeners.clear()
            self._cache.clear()

    def __enter__(self) -> "KonFeaturely":
        return self

    def __exit__(self, *exc: Any) -> None:
        self.close()

    # ---- Internals ----

    def _remember(self, key: str, flags: Flags, expires_at: float) -> None:
        with self._lock:
            self._cache.pop(key, None)
            self._cache[key] = (flags, expires_at)
            while len(self._cache) > MAX_CACHED_CONTEXTS:
                self._cache.popitem(last=False)

    def _start_thread(self) -> None:
        if self._thread or self._stop.is_set() or self._refresh_interval <= 0:
            return
        self._thread = threading.Thread(target=self._run, name="konfeaturely-refresh", daemon=True)
        self._thread.start()

    def _run(self) -> None:
        while not self._stop.wait(self._refresh_interval):
            try:
                self.refresh()
            except Exception:  # a listener raised; keep refreshing
                pass

    def _report(self, error: KonFeaturelyError) -> None:
        if self._on_error:
            self._on_error(error)

    def _fetch(self, context: Context) -> Flags:
        body = json.dumps(
            {"project": self._project, "environment": self._environment, "context": dict(context)}
        ).encode("utf-8")
        headers = {
            "Authorization": f"Bearer {self._api_key}",
            "Content-Type": "application/json",
            "Accept": "application/json",
            "User-Agent": "konfeaturely-python",
        }
        try:
            status, response_headers, raw = self._transport(
                f"{self._base_url}/v1/evaluate/batch", headers, body, self._timeout
            )
        except Exception as error:
            raise KonFeaturelyError(f"KonFeaturely: couldn't reach the API ({error}).") from error

        try:
            parsed = json.loads(raw.decode("utf-8")) if raw else None
        except ValueError:
            parsed = None
        data = parsed.get("data") if isinstance(parsed, dict) else None
        if status >= 300 or not isinstance(data, list):
            err = (parsed or {}).get("error") if isinstance(parsed, dict) else None
            err = err if isinstance(err, dict) else {}
            lower = {k.lower(): v for k, v in response_headers.items()}
            raise KonFeaturelyError(
                f"KonFeaturely: {err.get('message') or f'the API returned {status}.'}",
                status=status,
                code=err.get("code"),
                request_id=err.get("request_id") or lower.get("x-request-id"),
            )
        return Flags(data, datetime.now(timezone.utc))
