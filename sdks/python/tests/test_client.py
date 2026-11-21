"""Tests for the Python SDK.

The unit tests use a fake transport. The tests in ``AgainstTheApi`` run only when
``KONFEATURELY_BASE_URL`` and ``KONFEATURELY_CLIENT_KEY`` are set; the repo's
Vitest suite (tests/sdk-python.test.ts) sets them and points them at the real
API served on localhost.

Run with: python -m unittest discover -s sdks/python/tests
"""

import json
import os
import sys
import threading
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))

from konfeaturely import Flags, KonFeaturely, KonFeaturelyError  # noqa: E402


def result(flag, value, reason="DEFAULT"):
    return {"flag": flag, "value": value, "variation": "v", "reason": reason, "rule_id": None}


class Scripted:
    """A transport that answers from a list of responses. The last one repeats."""

    def __init__(self, *answers):
        self.answers = list(answers)
        self.calls = []

    def __call__(self, url, headers, body, timeout):
        self.calls.append({"url": url, "headers": headers, "body": json.loads(body), "timeout": timeout})
        answer = self.answers.pop(0) if len(self.answers) > 1 else self.answers[0]
        if isinstance(answer, Exception):
            raise answer
        if isinstance(answer, int):
            error = {"error": {"code": "invalid_api_key", "message": "Bad key.", "request_id": "req_x"}}
            return answer, {}, json.dumps(error).encode()
        return 200, {}, json.dumps({"data": answer}).encode()


def client(transport, **extra):
    options = {"refresh_interval": 0, "transport": transport}
    options.update(extra)
    return KonFeaturely("kf_ck_abc", "demo", "staging", **options)


class FlagsTests(unittest.TestCase):
    def test_returns_default_for_mismatched_types(self):
        flags = Flags([result("n", 10), result("s", "x"), result("j", {"a": 1}), result("l", ["a"]), result("b", True)])
        self.assertEqual(flags.get_value("n", "text"), "text")
        self.assertEqual(flags.get_value("n", 0), 10)
        self.assertFalse(flags.is_enabled("s"))
        self.assertFalse(flags.is_enabled("n"))
        self.assertEqual(flags.get_value("j", {}), {"a": 1})
        self.assertEqual(flags.get_value("j", []), [])
        self.assertEqual(flags.get_value("l", []), ["a"])
        self.assertTrue(flags.is_enabled("b"))
        self.assertEqual(flags.get_value("b", 0), 0)
        self.assertEqual(flags.get_value("n"), 10)

    def test_flag_not_found_uses_default(self):
        flags = Flags([result("gone", False, reason="FLAG_NOT_FOUND")])
        self.assertTrue(flags.is_enabled("gone", True))
        self.assertTrue(flags.is_enabled("unknown", True))


class ClientTests(unittest.TestCase):
    def test_sends_key_project_environment_and_context(self):
        transport = Scripted([result("x", True)])
        kf = client(transport)
        kf.identify({"key": "u", "attributes": {"plan": "pro"}})
        call = transport.calls[0]
        self.assertTrue(call["url"].endswith("/v1/evaluate/batch"))
        self.assertEqual(call["headers"]["Authorization"], "Bearer kf_ck_abc")
        self.assertEqual(
            call["body"], {"project": "demo", "environment": "staging", "context": {"key": "u", "attributes": {"plan": "pro"}}}
        )
        self.assertTrue(kf.is_enabled("x"))
        self.assertIsNotNone(kf.flags().fetched_at)

    def test_reports_errors_and_falls_back(self):
        errors = []
        kf = client(Scripted(401), on_error=errors.append)
        flags = kf.identify({"key": "u"})
        self.assertIsNone(flags.fetched_at)
        self.assertEqual(kf.get_value("banner", "Hello"), "Hello")
        self.assertEqual(errors[0].status, 401)
        self.assertEqual(errors[0].code, "invalid_api_key")
        self.assertEqual(errors[0].request_id, "req_x")

    def test_keeps_last_good_flags_when_refresh_fails(self):
        errors = []
        kf = client(Scripted([result("x", True)], OSError("network down")), on_error=errors.append)
        kf.identify({"key": "u"})
        kf.refresh()
        self.assertTrue(kf.is_enabled("x"))
        self.assertIsInstance(errors[0], KonFeaturelyError)
        self.assertIn("couldn't reach the API", str(errors[0]))
        self.assertIsNone(errors[0].status)

    def test_on_change(self):
        kf = client(Scripted([result("x", False)], [result("x", True)]))
        seen = []
        stop = kf.on_change(seen.append)
        kf.identify({"key": "u"})
        stop()
        kf.refresh()
        self.assertEqual(len(seen), 1)
        self.assertTrue(kf.is_enabled("x"))

    def test_evaluate_caches_per_context_and_serves_stale_in_an_outage(self):
        transport = Scripted([result("x", True)], [result("x", False)], OSError("down"))
        kf = client(transport, refresh_interval=60)
        self.assertTrue(kf.evaluate({"key": "a", "attributes": {"p": 1, "q": 2}}).is_enabled("x"))
        self.assertTrue(kf.evaluate({"key": "a", "attributes": {"q": 2, "p": 1}}).is_enabled("x"))
        self.assertFalse(kf.evaluate({"key": "b"}).is_enabled("x"))
        self.assertEqual(len(transport.calls), 2)

        kf2 = client(Scripted([result("x", True)], OSError("down")))
        kf2.evaluate({"key": "a"})
        self.assertTrue(kf2.evaluate({"key": "a"}).is_enabled("x"))
        self.assertFalse(kf2.evaluate({"key": "new"}).is_enabled("x"))

    def test_refreshes_in_the_background(self):
        refreshed = threading.Event()
        transport = Scripted([result("x", False)], [result("x", True)])
        with client(transport, refresh_interval=0.05) as kf:
            kf.on_change(lambda flags: flags.is_enabled("x") and refreshed.set())
            kf.identify({"key": "u"})
            self.assertTrue(refreshed.wait(2))
            self.assertTrue(kf.is_enabled("x"))
        count = len(transport.calls)
        threading.Event().wait(0.2)
        self.assertEqual(len(transport.calls), count)

    def test_requires_settings(self):
        with self.assertRaises(ValueError):
            KonFeaturely("", "demo", "production")
        with self.assertRaises(RuntimeError):
            client(Scripted([])).refresh()


@unittest.skipUnless(
    os.environ.get("KONFEATURELY_BASE_URL") and os.environ.get("KONFEATURELY_CLIENT_KEY"),
    "set KONFEATURELY_BASE_URL and KONFEATURELY_CLIENT_KEY to run against the API",
)
class AgainstTheApi(unittest.TestCase):
    def make(self, key=None, **extra):
        return KonFeaturely(
            key or os.environ["KONFEATURELY_CLIENT_KEY"],
            "demo",
            "production",
            base_url=os.environ["KONFEATURELY_BASE_URL"],
            refresh_interval=0,
            **extra,
        )

    def test_identify_against_the_seeded_demo_project(self):
        kf = self.make()
        kf.identify({"key": "user-1", "attributes": {"email": "ada@konfeaturely.dev", "country": "US", "plan": "pro"}})
        self.assertTrue(kf.is_enabled("new-checkout"))
        self.assertEqual(kf.get_detail("new-checkout")["reason"], "RULE_MATCH")
        self.assertFalse(kf.is_enabled("dark-mode", True))
        self.assertEqual(kf.get_value("banner-text", ""), "Free shipping through December 31")
        self.assertEqual(kf.get_value("max-upload-mb", 0), 50)
        self.assertEqual(sorted(kf.flags().all()), ["banner-text", "dark-mode", "max-upload-mb", "new-checkout"])

    def test_evaluate_many_users(self):
        kf = self.make()
        self.assertEqual(kf.evaluate({"key": "a", "attributes": {"country": "GB"}}).get_value("banner-text", ""), "Welcome back")

    def test_bad_key(self):
        errors = []
        kf = self.make(key="kf_ck_not-a-real-key", on_error=errors.append)
        kf.identify({"key": "u"})
        self.assertFalse(kf.is_enabled("new-checkout"))
        self.assertEqual(errors[0].status, 401)
        self.assertTrue(errors[0].request_id.startswith("req_"))


if __name__ == "__main__":
    unittest.main()
