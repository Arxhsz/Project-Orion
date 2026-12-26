# Orion backend and API audit

This audit records the original findings. The [local API reference](LOCAL_API.md) documents the current feed workers, generated API client, PMTiles pilot, and replay export.

Reviewed the loopback HTTP server, CameraNet catalog and probes, weather forecast normalization, aircraft and satellite feeds, imagery cache, static snapshot builder, and Pages workflow. Findings below come from code inspection and targeted tests. Provider latency and availability were not benchmarked.

## Implemented

- **Local static content boundary.** The server used to fall through to the repository-wide file handler. GET and HEAD now serve the entry point, JS and CSS, asset directories, generated Pages data, and the public camera discovery catalog. Source files and directory listings outside those paths return 404.
- **Camera health concurrency.** The old cache lock covered the network probe. Concurrent checks now share one probe for the same camera while other cameras can complete independently. Existing freshness and cooldown rules still apply.
- **Forecast concurrency.** A refresh now locks only the selected model. Requests for different models can proceed independently, and normalization of a warm cache entry runs outside the refresh lock. A cold refresh reuses the normalized result it already built for validation.
- **Imagery cache correctness.** NASA GIBS, OSM, and Esri tile fetches have a 4 MiB response limit. Cached tiles are published with an atomic replacement so a concurrent reader sees a complete file.

## Recommended backend work, in order

| Priority | Finding | Proposed change and acceptance check |
| --- | --- | --- |
| High | Local request handling and provider aggregation each own their concurrency. CameraNet creates a pool of up to 24 workers per multi-provider aggregation. Its deadline can end the request while already-running calls continue. Many feed caches check freshness before fetching, so simultaneous misses can duplicate upstream work. | Add separate request budgets for live feeds, catalogs, and media. Deduplicate refreshes by provider and stable query key. Serve a labeled last-known-good response within an explicit age limit. In a cold-cache burst, measure active workers, outbound calls per key, and time to first response. |
| High | The local aircraft fallback tries up to ten sample areas per provider with a four-second timeout per call. The build follows a similar serial path. A partial result can mask how many sample areas failed. | Enforce an end-to-end deadline and provider-specific polling limits. Return sampled area count, successful area count, and observation age so the UI can explain partial coverage. Verify that one slow region cannot consume the full request budget. |
| High | A successful Pages deployment proves the files were published. The workflow runs on pushes or manually, and build steps can publish degraded snapshots. The `pages-data/live` path also contains snapshots which can age between builds. | Generate a manifest with provider, observation time, generation time, completeness, and freshness targets. Keep the last good artifact when a critical feed fails. Refresh provider snapshots independently of code releases where licenses and rate limits permit. Test a simulated failed refresh and verify the hosted UI can explain the stale data. |
| High | The local HLS proxy buffers complete upstream responses. The camera catalog refresh route can initiate an expensive aggregation. Several upstream JSON reads also lack size limits. | Before any network-facing deployment, bound playlist and segment reads, validate each redirect destination against provider policy, and protect or remove the administrative refresh route. Keep same-origin playback tests and add load tests that track response bytes, worker count, and cancellation. |
| Medium | Several routes use prefix matching. API errors use different envelopes and status choices. The frontend and the snapshot builder both implement provider decisions, increasing the chance local and Pages results diverge. | Register exact routes and typed parameters, preserve legacy endpoint aliases during migration, and publish a small versioned response contract. Use shared normalization and contract fixtures across local and snapshot modes. |
| Medium | The checked workspace had about 116 MiB of imagery in 22,089 cache files. There is no general byte budget, expiration sweep, or negative-cache eviction policy. Several bounding-box caches can also grow with the variety of requested viewports. | Add per-provider byte and age limits with predictable eviction. Track cache hit rate, expiry, and constrained upstream retries. Verify the limits with synthetic old and oversized caches. |
| Medium | Request logging suppresses the main provider routes. The browser exposes some health state, but lacks enough local diagnostics to distinguish cache hits, rate limits, empty coverage, fallback, and true provider failure. | Record redacted provider and route metrics with duration, outcome, cache result, and observation age. Keep stream URLs, tokens, and request coordinates out of default diagnostics. Add a local status endpoint for route and provider health. |
| Medium | Forecast responses repeat wind arrays alongside each requested field. Layer changes can download and parse substantially overlapping data. Several weather endpoints coexist. | First measure transfer size and parse cost. Then use compression and conditional GETs, and consider shared wind frame references or per-field lazy fetches. Retain source time and units on every frame. |

## Feature candidates

1. **Provider health and coverage panel.** Show current source, last successful observation, cache age, and partial coverage. Build it on the shared manifest and health model.
2. **Saved watch areas.** Let users draw or save an area and filter hazards, aircraft, cameras, and infrastructure to it. Start with local storage and explicit viewport budgets before adding notifications.
3. **Map measurements and export.** Add geodesic distance and area tools, a still-image export with attribution, and GeoJSON export for supported selections. These improve everyday map work with little upstream load.
4. **Event replay.** Save a small event bundle containing view, layers, source times, and available imagery frames. Use provider retention limits to make replay availability explicit.
5. **2D operations view.** Add a flat view for precise area work while keeping the globe as the default. Reuse route, time, and selection state.

Recommended first milestone: shared provider budgets and freshness metadata, paired with the provider health panel. These changes make the next features easier to verify because they expose what data is actually available.
