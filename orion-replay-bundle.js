(function (window) {
  'use strict';

  function renderReplay() {
    const data = JSON.parse(document.getElementById('replay-data').textContent);
    const title = document.getElementById('replay-title');
    const details = document.getElementById('replay-details');
    const stamp = document.getElementById('replay-time');
    const canvas = document.getElementById('replay-map');
    const context = canvas.getContext('2d');
    const range = document.getElementById('replay-range');
    const play = document.getElementById('replay-play');
    const list = document.getElementById('replay-features');
    let timer;
    title.textContent = data.title;
    details.textContent = 'Recorded wildfire and volcano reports · ' + data.frames.length + ' observations · UTC';
    range.max = String(data.frames.length - 1);

    function draw() {
      const frame = data.frames[Number(range.value)];
      stamp.textContent = new Date(frame.time * 1000).toISOString() + ' · ' + frame.label;
      list.replaceChildren();
      context.fillStyle = '#11191f';
      context.fillRect(0, 0, canvas.width, canvas.height);
      const [west, south, east, north] = data.bounds;
      const width = (east > west ? east - west : east + 360 - west) || 360;
      const height = north - south || 180;
      context.strokeStyle = '#334654';
      for (let i = 1; i < 8; i++) {
        const x = canvas.width * i / 8;
        const y = canvas.height * i / 8;
        context.beginPath();
        context.moveTo(x, 0);
        context.lineTo(x, canvas.height);
        context.moveTo(0, y);
        context.lineTo(canvas.width, y);
        context.stroke();
      }
      for (const feature of frame.features) {
        const offset = ((feature.lon - west) % 360 + 360) % 360;
        if (offset > width || feature.lat < south || feature.lat > north) continue;
        const x = offset / width * canvas.width;
        const y = (north - feature.lat) / height * canvas.height;
        context.beginPath();
        context.fillStyle = frame.feed === 'volcanoes' ? '#92dfe8' : '#ffb259';
        context.arc(x, y, 4, 0, Math.PI * 2);
        context.fill();
        const item = document.createElement('li');
        item.textContent = [feature.name, feature.source, feature.time].filter(Boolean).join(' · ');
        list.append(item);
      }
      if (!list.children.length) {
        const item = document.createElement('li');
        item.textContent = 'No reports in this viewport in the selected observation.';
        list.append(item);
      }
    }
    range.addEventListener('input', draw);
    play.addEventListener('click', () => {
      if (timer) {
        clearInterval(timer);
        timer = null;
        play.textContent = 'Play';
        return;
      }
      play.textContent = 'Pause';
      timer = setInterval(() => {
        range.value = String((Number(range.value) + 1) % data.frames.length);
        draw();
      }, 750);
    });
    play.disabled = data.frames.length < 2;
    draw();
  }

  async function create(title, bounds, scene) {
    const results = await Promise.all(['wildfires', 'volcanoes'].map(async feed => {
      const result = await OrionLocalApi.hazardHistory({ feed, limit: 30 }, { signal: AbortSignal.timeout(8000) });
      return result.observations.map(observation => ({
        feed,
        label: feed === 'wildfires' ? 'NASA EONET wildfire reports' : 'USGS volcano reports',
        time: observation.collected_at,
        features: observation.features.filter(feature => Number.isFinite(feature.lat) && Number.isFinite(feature.lon))
          .map(({ lat, lon, name, source, time }) => ({ lat, lon, name, source, time }))
      }));
    }));
    const frames = results.flat().sort((a, b) => a.time - b.time);
    if (!frames.length) throw new Error('No local observations to export yet.');
    const json = JSON.stringify({ title, bounds, scene, frames }).replace(/</g, '\\u003c');
    return new Blob([`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Orion offline replay</title>
<style>body{margin:auto;max-width:900px;padding:24px;background:#101316;color:#eef3f5;font:16px system-ui}canvas{width:100%;height:auto;border:1px solid #53646c}label{display:block;margin:12px 0}input{width:min(500px,90%)}button{padding:8px 16px}li{margin:4px 0}</style>
<main><h1 id="replay-title"></h1><p id="replay-details"></p><canvas id="replay-map" width="800" height="400" aria-label="Geographic grid of recorded reports"></canvas>
<p id="replay-time" role="status"></p><label>Observation <input id="replay-range" type="range" min="0" step="1" value="0"></label><button id="replay-play" type="button">Play</button><h2>Reports in view</h2><ul id="replay-features"></ul></main>
<script id="replay-data" type="application/json">${json}</script><script>(${renderReplay.toString()})();</script></html>`], { type: 'text/html' });
  }

  window.OrionReplayBundle = { create };
}(window));
