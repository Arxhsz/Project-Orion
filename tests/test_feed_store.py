import json
import os
from pathlib import Path
import tempfile
import threading
import unittest

from build_pages_data import publish_snapshots, write_json
from orion_feed_store import FeedStore, RefreshWorker, RETENTION_SECONDS
from orion_server import prune_imagery_cache
from transit_provider import normalize_vehicles


class FeedStoreTests(unittest.TestCase):
    def test_observations_persist_and_expire(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "store.sqlite"
            store = FeedStore(path)
            store.record("wildfires", {"features": [{"id": "older"}]}, 100)
            store.record("wildfires", {"features": [{"id": "recent"}]}, 200 + RETENTION_SECONDS)
            reopened = FeedStore(path)
            result = reopened.history("wildfires", 0, 300 + RETENTION_SECONDS, 10)
            self.assertEqual([{"id": "recent"}], result["observations"][0]["features"])
            self.assertEqual(1, len(result["observations"]))

    def test_transit_preserves_timestamp_and_skips_invalid_and_stale_positions(self):
        def vehicle(identifier, stamp, lat):
            return {"id": identifier, "vehicle": {"timestamp": stamp, "position": {"latitude": lat, "longitude": -71.1}}}
        result = normalize_vehicles({"entity": [vehicle("good", 950, 42.3), vehicle("old", 600, 42.3),
                                                vehicle("invalid", 950, 97)]}, now=1000)
        self.assertEqual([("good", 950)], [(item["id"], item["time"]) for item in result["features"]])

    def test_background_worker_shares_payload_and_stops_when_requested(self):
        stop = threading.Event()
        calls = []
        def load():
            calls.append(True)
            return {"states": [{"id": "fixture"}]}
        worker = RefreshWorker("fixture", load, stop, interval=30, max_stale=60)
        try:
            self.assertEqual({"states": [{"id": "fixture"}]}, worker.read(timeout=1))
            self.assertEqual(worker.read(), worker.read())
            self.assertEqual(1, len(calls))
            self.assertFalse(worker.failed())
        finally:
            stop.set()

    def test_imagery_budget_preserves_newest_tile_and_ignores_database(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            old = root / "gibs" / "old.png"
            new = root / "gibs" / "new.png"
            old.parent.mkdir()
            old.write_bytes(b"old")
            os.utime(old, (100, 100))
            new.write_bytes(b"new")
            database = root / "observations.sqlite3"
            database.write_bytes(b"history")
            prune_imagery_cache(root, max_bytes=3)
            self.assertFalse(old.exists())
            self.assertTrue(new.exists())
            self.assertTrue(database.exists())

    def test_snapshot_validation_rolls_back_and_retains_last_usable_feed(self):
        with tempfile.TemporaryDirectory() as directory:
            output = Path(directory) / "live"
            feeds = ("aircraft.json", "cameras-index.json", "weather/radar.json", "satellites/stations.json",
                     "intel/powerGrid.json")

            def build(staging):
                for filename in feeds:
                    write_json(staging / filename, {"count": 1, "mode": "snapshot"})

            publish_snapshots(output, build)
            self.assertEqual(set(feeds), set(json.loads((output / "manifest.json").read_text())["feeds"]))

            def empty_aircraft(staging):
                write_json(staging / "aircraft.json", {"count": 0})
            publish_snapshots(output, empty_aircraft)
            self.assertEqual("pages-stale-if-error", json.loads((output / "aircraft.json").read_text())["mode"])

            def interrupted(staging):
                write_json(staging / "aircraft.json", {"count": 50})
                raise RuntimeError("interrupted build")
            with self.assertRaises(RuntimeError):
                publish_snapshots(output, interrupted)
            self.assertEqual(1, json.loads((output / "aircraft.json").read_text())["count"])
