"""Bounded local hazard observations shared by polling, status and replay."""
import json
import logging
import sqlite3
import threading
import time
from contextlib import closing

from hazard_provider import hazards
from transit_provider import transit

CATEGORIES = ("wildfires", "volcanoes")
FEED_INTERVALS = {"wildfires": 300, "volcanoes": 300, "transit": 60}
RETENTION_SECONDS = 7 * 86400
MAX_OBSERVATIONS_PER_FEED = 2016
logger = logging.getLogger(__name__)


class FeedStore:
    def __init__(self, path, load=hazards):
        self.path = path
        self.load = load
        self.stop = threading.Event()
        self.threads = []
        self.errors = set()
        self.lock = threading.Lock()
        with closing(self.connect()) as db, db:
            db.execute("""CREATE TABLE IF NOT EXISTS observations (
                category TEXT NOT NULL, observed INTEGER NOT NULL, payload TEXT NOT NULL,
                PRIMARY KEY (category, observed))""")

    def connect(self):
        return sqlite3.connect(self.path, timeout=5)

    def record(self, category, payload, timestamp=None):
        timestamp = int(time.time()) if timestamp is None else timestamp
        with closing(self.connect()) as db, db:
            db.execute("INSERT OR REPLACE INTO observations VALUES (?,?,?)",
                       (category, timestamp, json.dumps(payload, separators=(",", ":"))))
            db.execute("DELETE FROM observations WHERE observed < ?", (timestamp - RETENTION_SECONDS,))
            db.execute("""DELETE FROM observations WHERE category=? AND observed IN (
                SELECT observed FROM observations WHERE category=? ORDER BY observed DESC LIMIT -1 OFFSET ?)""",
                       (category, category, MAX_OBSERVATIONS_PER_FEED))

    def status(self):
        with closing(self.connect()) as db:
            latest = dict(db.execute("SELECT category, MAX(observed) FROM observations GROUP BY category"))
        with self.lock:
            failed = set(self.errors)
        now = int(time.time())
        return {"feeds": [
            {"id": key, "collected_at": latest.get(key), "age_seconds": now - latest[key] if key in latest else None,
             "status": ("stale" if key in failed or now - latest[key] > FEED_INTERVALS[key] * 2 else "ready")
             if key in latest else "unavailable" if key in failed else "pending"}
            for key in FEED_INTERVALS
        ]}

    def latest(self, category):
        with closing(self.connect()) as db:
            row = db.execute("SELECT observed, payload FROM observations WHERE category=? ORDER BY observed DESC LIMIT 1",
                             (category,)).fetchone()
        if row is None or time.time() - row[0] > RETENTION_SECONDS:
            return None
        payload = json.loads(row[1])
        payload["collected_at"] = row[0]
        with self.lock:
            failed = category in self.errors
        payload["stale"] = failed or time.time() - row[0] > FEED_INTERVALS[category] * 2
        if payload["stale"]:
            payload["provider_health"] = "degraded"
        return payload

    def history(self, category, start, end, limit):
        with closing(self.connect()) as db:
            rows = db.execute("""SELECT observed, payload FROM observations
                WHERE category=? AND observed BETWEEN ? AND ? ORDER BY observed DESC LIMIT ?""",
                (category, start, end, limit)).fetchall()
        return {"feed": category, "observations": [
            {"collected_at": stamp, "features": json.loads(payload).get("features", [])}
            for stamp, payload in rows
        ]}

    def run(self, category):
        while not self.stop.is_set():
            try:
                self.record(category, transit() if category == "transit" else self.load(category))
                with self.lock:
                    self.errors.discard(category)
            except (OSError, ValueError, TypeError, KeyError, AttributeError, sqlite3.Error) as error:
                with self.lock:
                    self.errors.add(category)
                logger.warning("Hazard refresh failed for %s (%s)", category, type(error).__name__)
            if self.stop.wait(FEED_INTERVALS[category]):
                break

    def start(self):
        for category in FEED_INTERVALS:
            worker = threading.Thread(target=self.run, args=(category,), daemon=True)
            worker.start()
            self.threads.append(worker)


class RefreshWorker:
    """Refresh a requested feed while in use; keep the last successful result."""

    def __init__(self, name, load, stop, *, interval, max_stale):
        self.name = name
        self.load = load
        self.stop = stop
        self.interval = interval
        self.max_stale = max_stale
        self.condition = threading.Condition()
        self.last_access = 0
        self.collected = 0
        self.payload = None
        self.error = None
        self.running = False

    def read(self, timeout=0):
        with self.condition:
            self.last_access = time.monotonic()
            if not self.running:
                self.running = True
                threading.Thread(target=self.run, daemon=True).start()
            if self.payload is None and self.error is None and timeout:
                self.condition.wait_for(lambda: self.payload is not None or self.error is not None, timeout)
            age = time.monotonic() - self.collected
            if self.payload is None or age > self.max_stale:
                return None
            if self.error or age > self.interval * 2:
                return {**self.payload, "stale": True, "cached": True, "mode": "degraded",
                        "provider_health": "degraded", "stale_age_seconds": int(age)}
            return self.payload

    def failed(self):
        with self.condition:
            return self.error is not None

    def run(self):
        while not self.stop.is_set():
            try:
                payload = self.load()
                with self.condition:
                    self.payload = payload
                    self.collected = time.monotonic()
                    self.error = None
                    self.condition.notify_all()
            except (OSError, ValueError, TypeError, KeyError, AttributeError) as error:
                with self.condition:
                    self.error = type(error).__name__
                    self.condition.notify_all()
                logger.warning("Background refresh failed for %s (%s)", self.name, type(error).__name__)
            if self.stop.wait(self.interval):
                break
            with self.condition:
                if time.monotonic() - self.last_access > self.interval * 3:
                    self.running = False
                    return
        with self.condition:
            self.running = False
            self.condition.notify_all()
