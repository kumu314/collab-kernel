"""Run: python3 -B sdk/python/test_client.py (no HTTP server or credentials)."""
import unittest
from unittest.mock import patch
from urllib.parse import parse_qs, urlsplit
from collab_kernel import CollabKernel


class SdkRequestTest(unittest.TestCase):
    @patch("collab_kernel.http.client.HTTPConnection")
    def test_prefixed_urls_and_query_values_round_trip(self, conn):
        wire = conn.return_value
        wire.getresponse.return_value.read.return_value = b'{"ok":true}'
        sdk = CollabKernel("http://localhost:4321/kernel/")
        team = "工程 & QA+2"
        for call, path, params in (
            (lambda: sdk.state(team), "/kernel/state", {"tenant": [team]}),
            (lambda: sdk.tasks(team, "in progress"), "/kernel/tasks", {"tenant": [team], "status": ["in progress"]}),
            (lambda: sdk.query(team, 3, "A&B"), "/kernel/events", {"tenant": [team], "limit": ["3"], "kind": ["A&B"]}),
            (lambda: sdk.healthz(), "/kernel/healthz", {}),
        ):
            with self.subTest(path=path):
                self.assertEqual(call(), {"ok": True})
                target = urlsplit(wire.request.call_args.args[1])
                self.assertEqual(target.path, path)
                self.assertEqual(parse_qs(target.query), params)


if __name__ == "__main__":
    unittest.main()
