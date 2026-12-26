from importlib.util import find_spec
from pathlib import Path
import tempfile
import threading
import time
import unittest

from camera_providers import CameraProvider
from orion_server import OrionHandler
from power_grid_data import read_power_archive, write_power_archive


class CatalogRefreshTests(unittest.TestCase):
    def test_expired_catalog_serves_previous_data_and_refreshes_once(self):
        started = threading.Event()
        release = threading.Event()

        class FixtureProvider(CameraProvider):
            calls = 0

            def fetch_cameras(self, bbox=None):
                self.calls += 1
                started.set()
                if not release.wait(3):
                    raise TimeoutError("Fixture refresh was not released")
                return [{"id": "new", "lat": 35, "lon": -118}]

            def normalize_camera(self, raw_camera):
                return raw_camera

        provider = FixtureProvider()
        provider.cache = {"timestamp": time.time() - provider.cache_ttl - 1,
                          "data": [{"id": "old", "lat": 35, "lon": -118}]}
        try:
            self.assertEqual("old", provider.get_cameras()[0]["id"])
            self.assertTrue(started.wait(2))
            self.assertEqual("old", provider.get_cameras()[0]["id"])
            self.assertEqual(1, provider.calls)
        finally:
            release.set()
        provider.refresh_future.result(2)
        self.assertEqual("new", provider.get_cameras()[0]["id"])
        self.assertEqual([], provider.get_cameras((0, 0, 1, 1)))


class PowerArchiveTests(unittest.TestCase):
    @unittest.skipUnless(find_spec("pmtiles"), "requires the PMTiles build dependency")
    def test_archive_preserves_mvt_bytes_and_attribution(self):
        with tempfile.TemporaryDirectory() as folder:
            destination = Path(folder) / "power.pmtiles"
            write_power_archive(destination, b"test tile", generated=123)
            tile, meta = read_power_archive(destination)
            self.assertEqual(b"test tile", tile)
            self.assertEqual(123, meta["generated"])
            self.assertIn("OpenStreetMap", meta["attribution"])


class HlsManifestTests(unittest.TestCase):
    def test_legacy_avc_codec_is_written_in_rfc6381_form(self):
        handler = OrionHandler.__new__(OrionHandler)
        master = (b'#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1106066,CODECS="avc1.77.30,mp4a.40.2"\n'
                  b'live-variant.m3u8\n')
        output = handler.rewrite_hls_playlist(master, "https://wzmedia.dot.ca.gov/live/master.m3u8")
        self.assertIn(b'CODECS="avc1.4d001e,mp4a.40.2"', output)
        self.assertIn(b'/camera/hls?url=https%3A%2F%2Fwzmedia.dot.ca.gov%2Flive%2Flive-variant.m3u8', output)
