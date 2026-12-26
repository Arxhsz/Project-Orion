"""Normalize the MBTA public GTFS-Realtime JSON vehicle feed."""
import math
import time
from urllib.request import Request, urlopen

from orion_upstream import read_provider_json

VEHICLES_URL = "https://cdn.mbta.com/realtime/VehiclePositions_enhanced.json"
MAX_BYTES = 2 * 1024 * 1024


def normalize_vehicles(data, now=None):
    now = int(time.time()) if now is None else now
    vehicles = []
    for entity in data["entity"][:2000]:
        vehicle = entity.get("vehicle") or {}
        position = vehicle.get("position") or {}
        lat, lon = position.get("latitude"), position.get("longitude")
        stamp = vehicle.get("timestamp")
        if not all(type(value) in (int, float) and math.isfinite(value) for value in (lat, lon, stamp)):
            continue
        if not (-90 <= lat <= 90 and -180 <= lon <= 180 and -30 <= now - stamp <= 300):
            continue
        vehicle_id = entity.get("id")
        if not isinstance(vehicle_id, str) or not vehicle_id:
            continue
        route = (vehicle.get("trip") or {}).get("route_id")
        vehicles.append({"id": vehicle_id, "lat": lat, "lon": lon, "time": stamp,
                         "route": str(route or ""), "source": "MBTA"})
    return {"source": "MBTA", "mode": "vehicle-positions", "generated": now,
            "features": vehicles, "count": len(vehicles)}


def transit():
    request = Request(VEHICLES_URL, headers={"User-Agent": "Project-Orion/1.2"})
    return normalize_vehicles(read_provider_json(request, timeout=8, max_bytes=MAX_BYTES, open_url=urlopen))
