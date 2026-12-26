import http.client
import io
from pathlib import Path
import tempfile
import threading
import unittest
from unittest.mock import patch

import orion_server


class ServerBoundaryTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.server = orion_server.OrionHTTPServer(("127.0.0.1", 0), orion_server.OrionHandler)
        cls.thread = threading.Thread(target=cls.server.serve_forever, daemon=True)
        cls.thread.start()

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.thread.join()
        cls.server.server_close()

    def status(self, method, path):
        with self.subTest(method=method, path=path):
            connection = http.client.HTTPConnection(*self.server.server_address, timeout=2)
            try:
                connection.request(method, path)
                response = connection.getresponse()
                response.read()
                return response.status
            finally:
                connection.close()

    def test_serves_app_and_brand_assets_without_exposing_project_files(self):
        for path in ("/", "/app.js?v=test", "/assets/orion-mark.svg", "/camera-providers/discovery.json"):
            self.assertEqual(200, self.status("GET", path))
        for path in ("/orion_server.py", "/.git/config", "/assets/", "/tests/", "/assets/../orion_server.py"):
            self.assertEqual(404, self.status("GET", path))
            self.assertEqual(404, self.status("HEAD", path))

    def test_imagery_read_uses_a_size_limit(self):
        with patch.object(orion_server, "MAX_IMAGERY_TILE_BYTES", 4):
            self.assertEqual(b"tile", orion_server.read_imagery_tile(io.BytesIO(b"tile")))
            with self.assertRaises(OSError):
                orion_server.read_imagery_tile(io.BytesIO(b"oversize"))

    def test_imagery_cache_replaces_file_and_removes_temporary_copy(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "tile.png"
            orion_server.cache_imagery_tile(path, b"previous")
            orion_server.cache_imagery_tile(path, b"current")
            self.assertEqual(b"current", path.read_bytes())
            self.assertEqual([path], list(path.parent.iterdir()))
