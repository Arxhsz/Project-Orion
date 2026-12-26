(function () {
  'use strict';

  var points = [];
  var shapes = [];
  var measuring = false;
  var status;
  var stop;
  var workspace;

  function saveFile(name, blob) {
    var link = document.createElement('a');
    var url = URL.createObjectURL(blob);
    link.download = name;
    link.href = url;
    link.click();
    window.setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
  }

  function clearMeasurement() {
    if (window.viewer) shapes.forEach(function (shape) { viewer.entities.remove(shape); });
    points = [];
    shapes = [];
    measuring = false;
    if (stop) stop.setAttribute('aria-pressed', 'false');
    if (status) status.textContent = '';
    window.viewer?.scene.requestRender();
  }

  function recordMeasurement(cartesian) {
    if (!measuring || !cartesian) return measuring;
    if (points.length >= 100) return true;
    var point = Cesium.Cartographic.fromCartesian(cartesian);
    points.push(point);
    shapes.push(viewer.entities.add({
      position: cartesian,
      point: { pixelSize: 7, color: Cesium.Color.CYAN }
    }));
    var distance = 0;
    var area = 0;
    points.forEach(function (next, index) {
      var prior = points[(index + points.length - 1) % points.length];
      if (index && !Cesium.Cartographic.equals(next, prior)) {
        try { distance += new Cesium.EllipsoidGeodesic(prior, next).surfaceDistance; }
        catch (error) { distance += Cesium.Cartesian3.distance(Cesium.Cartesian3.fromRadians(prior.longitude, prior.latitude), Cesium.Cartesian3.fromRadians(next.longitude, next.latitude)); }
      }
      var angle = Cesium.Math.negativePiToPi(next.longitude - prior.longitude);
      area += angle * (Math.sin(next.latitude) + Math.sin(prior.latitude));
    });
    if (points.length > 1) shapes.push(viewer.entities.add({
      polyline: {
        positions: points.slice(-2).map(function (item) { return Cesium.Cartesian3.fromRadians(item.longitude, item.latitude, 20); }),
        width: 2, material: Cesium.Color.CYAN
      }
    }));
    status.textContent = (distance / 1000).toFixed(2) + ' km' +
      (points.length > 2 ? ' · Approx. ' + (Math.abs(area) * 6371008.8 ** 2 / 2e6).toFixed(2) + ' km²' : '');
    viewer.scene.requestRender();
    return true;
  }

  function exportMeasurement() {
    if (!points.length) { status.textContent = 'Add measurement points first.'; return; }
    var coordinates = points.map(function (point) {
      return [Cesium.Math.toDegrees(point.longitude), Cesium.Math.toDegrees(point.latitude)];
    });
    var features = [{ type: 'Feature', properties: {}, geometry: coordinates.length === 1 ?
      { type: 'Point', coordinates: coordinates[0] } : { type: 'LineString', coordinates: coordinates } }];
    if (coordinates.length >= 3) features.push({
      type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [[...coordinates, coordinates[0]]] }
    });
    saveFile('orion-measurement.geojson', new Blob([JSON.stringify({ type: 'FeatureCollection', features: features })], { type: 'application/geo+json' }));
  }

  function exportImage() {
    if (!window.viewer) return;
    viewer.scene.postRender.addEventListener(function capture() {
      viewer.scene.postRender.removeEventListener(capture);
      var image = document.createElement('canvas');
      image.width = viewer.canvas.width;
      image.height = viewer.canvas.height;
      var context = image.getContext('2d');
      try {
        context.drawImage(viewer.canvas, 0, 0);
        var credits = document.getElementById('cesiumCredit').textContent.trim().replace(/\s+/g, ' ');
        var source = document.getElementById('feedMeta').textContent.trim();
        context.fillStyle = '#101113';
        context.fillRect(0, image.height - 56, image.width, 56);
        context.font = '14px sans-serif';
        context.fillStyle = '#fff';
        context.fillText(document.getElementById('currentDateLabel').textContent + ' · ' + source, 12, image.height - 32, image.width - 24);
        context.fillText('Project Orion · ' + (credits || 'See map data attribution in Orion'), 12, image.height - 12, image.width - 24);
        image.toBlob(function (blob) { if (blob) saveFile('orion-map.png', blob); });
      } catch (error) { status.textContent = 'Map image export is unavailable for the current imagery.'; }
    });
    viewer.scene.requestRender();
  }

  function addButton(label, action) {
    var button = document.createElement('button');
    button.type = 'button';
    button.className = 'ghost-command';
    button.textContent = label;
    button.addEventListener('click', action);
    workspace.querySelector('.action-row').appendChild(button);
    return button;
  }

  function namedStore(key) {
    var items;
    try { items = JSON.parse(localStorage.getItem(key) || '{}'); } catch (error) { items = {}; }
    if (!items || typeof items !== 'object' || Array.isArray(items)) items = {};
    return new Map(Object.entries(items));
  }

  function localApiAvailable() {
    return ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname) &&
      !new URLSearchParams(location.search).has('orionStatic');
  }

  function setupTransit() {
    if (!localApiAvailable()) return;
    var drawn = [];
    var enabled = false;
    var timer;
    var controller;
    function clear() {
      drawn.forEach(function (entity) { viewer.entities.remove(entity); });
      drawn = [];
    }
    async function update() {
      var request = new AbortController();
      controller = request;
      try {
        var data = await OrionLocalApi.transit(null, { signal: AbortSignal.any([request.signal, AbortSignal.timeout(6000)]) });
        if (!enabled || controller !== request) return;
        clear();
        if (!data.stale) drawn = data.features.map(function (vehicle) {
          return viewer.entities.add({
            name: 'MBTA ' + (vehicle.route || 'vehicle'),
            position: Cesium.Cartesian3.fromDegrees(vehicle.lon, vehicle.lat),
            point: { color: Cesium.Color.GOLD, pixelSize: 6, outlineColor: Cesium.Color.BLACK, outlineWidth: 1 }
          });
        });
        status.textContent = data.stale ? 'MBTA position data is delayed.' : drawn.length + ' MBTA vehicles · Boston';
        viewer.scene.requestRender();
      } catch (error) {
        if (enabled && controller === request) status.textContent = 'MBTA vehicles temporarily unavailable.';
      } finally {
        if (enabled && controller === request) timer = window.setTimeout(update, 60000);
      }
    }
    var control = addButton('Boston transit', function () {
      if (!window.viewer) return;
      enabled = !enabled;
      control.setAttribute('aria-pressed', String(enabled));
      if (enabled) {
        viewer.camera.flyTo({ destination: Cesium.Cartesian3.fromDegrees(-71.06, 42.36, 32000) });
        update();
      } else {
        window.clearTimeout(timer);
        controller?.abort();
        clear();
        viewer.scene.requestRender();
      }
    });
    control.setAttribute('aria-pressed', 'false');
  }

  function setupSavedViews() {
    var panel = document.createElement('details');
    panel.className = 'systems-block orion-saved-views';
    panel.innerHTML = '<summary>Presets and watch areas</summary>' +
      '<label>Preset <select id="orionPreset"><option value="">Choose a preset</option><option value="storm">Storm tracking</option>' +
      '<option value="aviation">Aviation</option><option value="infrastructure">Infrastructure</option></select></label>' +
      '<label>Name <input type="text" maxlength="64" id="orionWatchName"></label>' +
      '<div class="action-row"><button type="button" class="ghost-command" id="orionSaveWatch">Save visible area</button>' +
      '<button type="button" class="ghost-command" id="orionSaveEvent">Bookmark scene</button>' +
      '<button type="button" class="ghost-command" id="orionSavePreset">Save layer preset</button></div><ul></ul><p role="status"></p>';
    workspace.after(panel);
    var entries = namedStore('orion:saved-scenes');
    var notices = panel.querySelector('[role="status"]');
    var list = panel.querySelector('ul');
    var presets = {
      storm: ['radar', 'platformWeatherRadar'],
      aviation: ['satellite', 'platformAircraft'],
      infrastructure: ['satellite', 'platformPower', 'platformCables']
    };
    function persist() {
      try { localStorage.setItem('orion:saved-scenes', JSON.stringify(Object.fromEntries(entries))); }
      catch (error) { notices.textContent = 'Storage unavailable. Changes remain available for this session.'; }
    }
    function render() {
      list.replaceChildren();
      entries.forEach(function (entry, name) {
        var item = document.createElement('li');
        var open = document.createElement('button');
        open.type = 'button';
        open.className = 'ghost-command';
        open.textContent = name;
        open.addEventListener('click', function () {
          if (entry.kind === 'area' && window.viewer) {
            if (Array.isArray(entry.values)) applyPreset(entry.values);
            viewer.camera.flyTo({ destination: new Cesium.Rectangle(...entry.bounds) });
          } else if (entry.kind === 'preset' && Array.isArray(entry.values)) {
            applyPreset(entry.values);
          } else if (entry.kind === 'scene' && typeof entry.hash === 'string' && entry.hash.startsWith('#orion&')) {
            history.replaceState(null, '', entry.hash);
            window.OrionMapShare?.restore();
          }
        });
        var remove = document.createElement('button');
        remove.type = 'button';
        remove.className = 'ghost-command';
        remove.textContent = 'Remove';
        remove.setAttribute('aria-label', 'Remove ' + name);
        remove.addEventListener('click', function () { entries.delete(name); persist(); render(); });
        item.append(open, remove);
        list.appendChild(item);
      });
    }
    function applyPreset(preset) {
      var mode = document.getElementById('weatherMapModeSelect');
      if (Array.from(mode.options).some(function (option) { return option.value === preset[0]; })) {
        mode.value = preset[0];
        mode.dispatchEvent(new Event('change', { bubbles: true }));
      }
      document.querySelectorAll('.platform-block input[type="checkbox"]').forEach(function (toggle) {
        if (toggle.checked !== preset.includes(toggle.id)) toggle.click();
      });
    }
    panel.querySelector('#orionPreset').addEventListener('change', function () {
      if (presets[this.value]) applyPreset(presets[this.value]);
      this.selectedIndex = 0;
    });
    function currentPreset() {
      var checked = document.querySelectorAll('.platform-block input[type="checkbox"]:checked');
      return [document.getElementById('weatherMapModeSelect').value,
        ...Array.from(checked, function (toggle) { return toggle.id; })];
    }

    function saveEntry(kind) {
      if (!window.viewer) return;
      var name = panel.querySelector('#orionWatchName').value.trim();
      if (!name) { notices.textContent = 'Enter a name first.'; return; }
      if (entries.size >= 30 && !entries.has(name)) { notices.textContent = 'Remove a saved item before adding another.'; return; }
      if (kind === 'area') {
        var rectangle = viewer.camera.computeViewRectangle();
        if (!rectangle) { notices.textContent = 'Center the map over a visible area.'; return; }
        entries.set(name, { kind: kind, bounds: [rectangle.west, rectangle.south, rectangle.east, rectangle.north],
          values: currentPreset() });
      } else if (kind === 'preset') {
        entries.set(name, { kind: kind, values: currentPreset() });
      } else {
        var url = window.OrionMapShare?.build();
        if (!url) return;
        entries.set(name, { kind: kind, hash: new URL(url).hash });
      }
      notices.textContent = name + ' saved.';
      persist();
      render();
    }
    panel.querySelector('#orionSaveWatch').addEventListener('click', function () { saveEntry('area'); });
    panel.querySelector('#orionSavePreset').addEventListener('click', function () { saveEntry('preset'); });
    panel.querySelector('#orionSaveEvent').addEventListener('click', function () { saveEntry('scene'); });
    if (localApiAvailable()) {
      var matches = new Set();
      var alertHistory = [];
      try {
        var savedAlerts = JSON.parse(localStorage.getItem('orion:watch-alerts') || '[]');
        if (Array.isArray(savedAlerts)) alertHistory = savedAlerts.filter(function (item) {
          return typeof item.key === 'string' && typeof item.label === 'string';
        }).slice(0, 20);
      } catch (error) {}
      var latestReports = new Map();
      var lastCollection = new Map();
      var stream;
      function matchReports() {
        var alerts = [];
        var current = new Set();
        entries.forEach(function (entry, name) {
          if (entry.kind !== 'area' || !Array.isArray(entry.bounds)) return;
          var region = new Cesium.Rectangle(...entry.bounds);
          latestReports.forEach(function (reports, feed) {
            reports.forEach(function (report) {
              if (!Cesium.Rectangle.contains(region, Cesium.Cartographic.fromDegrees(report.lon, report.lat))) return;
              var key = JSON.stringify([name, feed, report.id]);
              current.add(key);
              if (!matches.has(key) && !alertHistory.some(function (item) { return item.key === key; })) {
                alerts.push({ key: key, label: name + ' · ' + report.name });
              }
            });
          });
        });
        matches = current;
        if (alerts.length) {
          alertHistory = [...alerts.slice(0, 20), ...alertHistory].slice(0, 20);
          renderAlerts();
          try { localStorage.setItem('orion:watch-alerts', JSON.stringify(alertHistory)); } catch (error) {}
          notices.textContent = alerts.length + ' hazard matches in saved areas.';
        }
      }
      var monitor = document.createElement('button');
      var recent = document.createElement('ul');
      monitor.className = 'ghost-command';
      monitor.type = 'button';
      monitor.textContent = 'Watch for hazard reports';
      monitor.setAttribute('aria-pressed', 'false');
      recent.className = 'orion-watch-alerts';
      recent.setAttribute('aria-label', 'Recent watch area matches');
      panel.append(monitor, recent);
      function renderAlerts() {
        recent.replaceChildren(...alertHistory.map(function (alert) {
          var row = document.createElement('li');
          row.textContent = alert.label;
          return row;
        }));
      }
      renderAlerts();
      monitor.addEventListener('click', function () {
        if (stream) {
          stream.close();
          stream = null;
          monitor.setAttribute('aria-pressed', 'false');
          return;
        }
        stream = OrionLocalApi.feedEvents();
        monitor.setAttribute('aria-pressed', 'true');
        stream.addEventListener('feeds', async function (event) {
          var connection = stream;
          for (var feed of JSON.parse(event.data).feeds) {
            if (feed.id === 'transit' || feed.status !== 'ready' || lastCollection.get(feed.id) === feed.collected_at) continue;
            try {
              var payload = await OrionLocalApi.hazardHistory({ limit: 1, feed: feed.id }, { signal: AbortSignal.timeout(5000) });
              if (stream !== connection) continue;
              latestReports.set(feed.id, payload.observations[0]?.features || []);
              lastCollection.set(feed.id, feed.collected_at);
              if (window.Cesium) matchReports();
            } catch (error) {
              notices.textContent = 'Could not refresh watch area reports.';
            }
          }
        });
      });
      window.addEventListener('pagehide', function () { stream?.close(); });
    }
    render();
  }

  document.addEventListener('DOMContentLoaded', function () {
    workspace = document.createElement('section');
    workspace.className = 'systems-block';
    workspace.innerHTML = '<h3 class="section-label">Map tools</h3><div class="action-row"></div><p role="status"></p>';
    document.getElementById('workspace-explore').append(workspace);
    status = workspace.querySelector('[role="status"]');
    addButton('Switch 2D / 3D', function () {
      if (!window.viewer || viewer.scene.mode === Cesium.SceneMode.MORPHING) return;
      if (viewer.scene.mode === Cesium.SceneMode.SCENE2D) viewer.scene.morphTo3D(0.65);
      else viewer.scene.morphTo2D(0.65);
    });
    stop = addButton('Measure map', function () {
      if (measuring) {
        measuring = false;
        stop.setAttribute('aria-pressed', 'false');
        return;
      }
      clearMeasurement();
      measuring = true;
      stop.setAttribute('aria-pressed', 'true');
      status.textContent = 'Click the map to measure distance or outline an area.';
    });
    stop.setAttribute('aria-pressed', 'false');
    addButton('Clear measurement', clearMeasurement);
    addButton('Export GeoJSON', exportMeasurement);
    addButton('Save map image', exportImage);
    setupSavedViews();
    setupTransit();
    if (localApiAvailable()) {
      var replayDownload = document.createElement('a');
      replayDownload.className = 'ghost-command';
      replayDownload.textContent = 'Download offline replay';
      replayDownload.download = 'orion-hazard-replay.html';
      replayDownload.hidden = true;
      workspace.appendChild(replayDownload);
      var replayUrl;
      function releaseReplay() {
        if (replayUrl) URL.revokeObjectURL(replayUrl);
        replayUrl = null;
        replayDownload.removeAttribute('href');
        replayDownload.hidden = true;
      }
      window.addEventListener('pagehide', releaseReplay);
      addButton('Export offline hazard replay', async function () {
        if (!window.viewer) return;
        releaseReplay();
        this.disabled = true;
        status.textContent = 'Collecting recorded reports…';
        try {
          var rectangle = viewer.camera.computeViewRectangle() || Cesium.Rectangle.MAX_VALUE;
          var bounds = [rectangle.west, rectangle.south, rectangle.east, rectangle.north].map(Cesium.Math.toDegrees);
          var bundle = await OrionReplayBundle.create('Project Orion hazard replay', bounds, OrionMapShare.build());
          replayUrl = URL.createObjectURL(bundle);
          replayDownload.href = replayUrl;
          replayDownload.hidden = false;
          status.textContent = 'Offline replay ready to download.';
        } catch (error) {
          status.textContent = error.message || 'Unable to export recorded reports.';
        } finally {
          this.disabled = false;
        }
      });
    }
  });

  window.OrionMapTools = { recordMeasurement: recordMeasurement, isMeasuring: function () { return measuring; } };
}());
