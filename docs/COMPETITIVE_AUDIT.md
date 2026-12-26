# Orion UI and feature audit

| Reference | Orion findings | Follow-up |
| --- | --- | --- |
| [NASA Worldview](https://github.com/nasa-gibs/worldview) | Orion already supports timeline playback, export, and A/B imagery. Its split position was adjustable only in the timeline. | Added an on-map swipe handle with pointer and keyboard control. Worldview's opacity and spy comparison modes, still-image snapshots, and distance/area tools remain feature gaps. |
| [TerriaJS](https://github.com/TerriaJS/terriajs) | Orion already has share links, but loading a link could leave additional layers enabled from local preferences. | Share links now restore the exact set of platform layer switches. Broader user-defined data-source catalogs and a 2D map mode remain feature gaps. |

## Confirmed issues addressed

- The HUD's hide button disappeared with the rest of the controls. A visible restore button now supports keyboard and touch.
- Space intercepted normal activation on focused buttons. The timeline shortcut now yields to interactive controls.
- Mobile navigation could remain selected after a drawer closed. The navigation now follows the shell route.
- Narrow-screen timeline mode buttons had four columns regardless of available width. The smallest layout uses two columns, and playback controls have larger touch targets.
- Pages could publish without syntax or unit tests. These checks now run before the snapshot build.

## Open risks

- Pages snapshots are refreshed at deployment. Live provider freshness and individual CameraNet streams require separate operational checks.
- Browser checks remain a separate suite. They depend on a working browser, WebGL, Cesium's CDN, and, for some suites, upstream data.
- `app.js` still combines rendering, telemetry, timeline, and application state, which increases the cost of changes across those areas.
- The older issue inventory predates several fixes, including the addition of provider retry timing. Reproduce its entries before using them as current defects.
