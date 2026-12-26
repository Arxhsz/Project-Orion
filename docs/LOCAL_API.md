# Local Orion API v1

The Python server binds to loopback. The [OpenAPI document](local-api.openapi.json) describes the versioned routes. These routes are available in local mode. GitHub Pages uses static files and browser-accessible feeds.

| GET path | Response |
| --- | --- |
| `/api/v1/provider-status` | `feeds[]` records with `id`, Unix `collected_at`, `age_seconds`, and `status`. Statuses are `pending`, `ready`, `stale`, and `unavailable`. Collection time is the local observation-store timestamp. Feature `time` fields carry upstream observation time where available. |
| `/api/v1/feed-events` | Server-Sent Events named `feeds` with the same JSON as provider status. A connection lasts about 20 seconds and EventSource reconnects. At most eight simultaneous streams are accepted. |
| `/api/v1/hazard-history` | `feed` and `observations[]` sorted newest first. Each observation contains `collected_at` and `features[]`. Defaults to `feed=wildfires`, one day, and 10 observations. Also supports `feed=volcanoes`, Unix `start` and `end`, `limit=1..30`, and optional comma-separated `bbox=west,south,east,north`. Queries cover at most seven days. |
| `/api/v1/transit` | MBTA source, collection stamp, staleness, and `features[]` containing vehicle ID, route, location, and source time. Fresh positions come from Boston-area public transit. |

Malformed history queries return 400. Requests return 503 when the local observation store or transit snapshot is unavailable. JSON responses can negotiate gzip, and successful GET responses provide an encoding-specific ETag. Matching conditional requests receive 304. Existing routes retain their response bodies.

The snapshot builder stages output before publication and records critical feed provenance in `pages-data/live/manifest.json`. A failed validation preserves an existing local build or prevents a Pages deployment. A fresh runner without a previous local copy fails the build when a required feed is empty.

Focused validation uses `npm run test:python` for offline refresh, media, and snapshot fixtures and `npm run test:map-tools` for interaction, comparison, and export coverage. Set `ORION_TEST_URL` to target a running workspace server.

The MBTA layer consumes the agency's [GTFS-Realtime vehicle source](https://github.com/mbta/api#readme). It returns only valid positions with recent observation timestamps.

## Generated browser API and archive

Run `python3 tools/generate_local_api.py` after editing a v1 route in the OpenAPI document. The generator exposes same-origin fetch methods and an EventSource constructor. CI checks that the committed client matches the contract.

The snapshot builder stores the OpenInfraMap world power vector tile as `pages-data/live/intel/powerGrid.pmtiles` alongside the JSON fallback. In local mode Orion prefers the archive when it is present and decodable. The local archive URL supports GET, HEAD, and single byte-range requests. This pilot contains the zoom-zero world tile, so it does not replace detailed viewport power sources.

## Offline event bundle

In a local server session, open Explore and choose **Export offline hazard replay**, then **Download offline replay**. The HTML download embeds the current scene link, viewport, and up to 30 collected observations per hazard feed from the last day. It plays recorded geographic reports without network access. Satellite imagery remains available through Orion's imagery timeline and existing video export.
