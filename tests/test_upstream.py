import io
import unittest
from unittest.mock import patch
from urllib.error import HTTPError
from urllib.request import Request

import orion_upstream
import orion_server


class UpstreamTests(unittest.TestCase):
    def test_rate_limit_cools_down_host_and_limits_payloads(self):
        request = Request("https://provider.example/data")
        with patch.dict(orion_upstream._COOLDOWNS, clear=True):
            with patch("orion_upstream.time.monotonic", return_value=100), patch("urllib.request.urlopen") as opener:
                opener.side_effect = HTTPError(request.full_url, 429, "Rate limited", {"Retry-After": "10"}, None)
                with self.assertRaises(HTTPError):
                    orion_upstream.read_provider_json(request, timeout=1, max_bytes=8, open_url=opener)
                with self.assertRaises(OSError):
                    orion_upstream.read_provider_json(request, timeout=1, max_bytes=8, open_url=opener)
                self.assertEqual(1, opener.call_count)
            with patch("orion_upstream.time.monotonic", return_value=111), patch("urllib.request.urlopen") as opener:
                opener.return_value = io.BytesIO(b'{"large":true}')
                with self.assertRaises(ValueError):
                    orion_upstream.read_provider_json(request, timeout=1, max_bytes=8, open_url=opener)

    def test_hls_segment_sends_multiple_bounded_reads(self):
        size = 180 * 1024

        class Response(io.BytesIO):
            headers = {"Content-Type": "video/mp2t", "Content-Length": str(size)}
            reads = []

            def read(self, amount=-1):
                self.reads.append(amount)
                return super().read(amount)

        media = Response(b"x" * size)
        handler = orion_server.OrionHandler.__new__(orion_server.OrionHandler)
        handler.path = "/camera/hls?url=https%3A%2F%2Fvideo.dot.ca.gov%2Flive%2Ftest.ts"
        handler.wfile = io.BytesIO()
        statuses = []
        handler.send_response = statuses.append
        handler.send_header = lambda *_: None
        handler.end_headers = lambda: None
        with patch("orion_server.urlopen", return_value=media):
            handler.proxy_camera_hls()
        self.assertEqual([200], statuses)
        self.assertEqual(size, len(handler.wfile.getvalue()))
        self.assertGreater(len(media.reads), 2)
        self.assertTrue(all(0 < amount <= 64 * 1024 for amount in media.reads))
