// KandyHomes Analytics Collector
// Receives events from the browser tracker (POST /track), validates them,
// adds server-side fields and streams them into ClickHouse in small batches.
const express = require('express');

const app = express();
// sendBeacon posts JSON as a Blob; accept any content type as text and parse it ourselves.
app.use(express.text({ type: '*/*', limit: '20kb' }));

const PORT = process.env.PORT || 3004;
const CH_URL = process.env.CLICKHOUSE_URL || 'http://localhost:8123';
const CH_USER = process.env.CLICKHOUSE_USER || 'default';
const CH_PASSWORD = process.env.CLICKHOUSE_PASSWORD || '';
const CH_DB = process.env.CLICKHOUSE_DB || 'kandyhomes';
const FLUSH_MS = Number(process.env.FLUSH_INTERVAL_MS || 2000);

const EVENT_TYPES = new Set(['page_view', 'property_view', 'filter_click', 'schedule_visit_click', 'enquiry_form', 'contact_click', 'scroll_depth']);
let buffer = [];

async function ch(query, body) {
  const url = `${CH_URL}/?query=${encodeURIComponent(query)}`;
  const r = await fetch(url, {
    method: 'POST',
    headers: { 'X-ClickHouse-User': CH_USER, 'X-ClickHouse-Key': CH_PASSWORD },
    body: body || '',
  });
  if (!r.ok) throw new Error(`ClickHouse ${r.status}: ${(await r.text()).slice(0, 300)}`);
  return r.text();
}

async function initClickHouse() {
  for (let attempt = 1; attempt <= 30; attempt++) {
    try { await ch('SELECT 1'); break; }
    catch (e) { console.log(`Waiting for ClickHouse (attempt ${attempt}): ${e.message}`); await new Promise((r) => setTimeout(r, 2000)); }
  }
  await ch(`CREATE DATABASE IF NOT EXISTS ${CH_DB}`);
  // MergeTree = ClickHouse's main column-oriented table engine, ideal for fast aggregations.
  await ch(`
    CREATE TABLE IF NOT EXISTS ${CH_DB}.web_events (
      event_time      DateTime64(3, 'Asia/Colombo') DEFAULT now64(3),
      event_date      Date DEFAULT toDate(event_time),
      event_type      LowCardinality(String),
      session_id      String,
      visitor_id      String,
      page            LowCardinality(String),
      referrer        String,
      device_type     LowCardinality(String),
      screen_width    UInt16,
      property_id     Nullable(UInt32),
      property_type   LowCardinality(String),
      location        LowCardinality(String),
      price_lkr       Nullable(UInt64),
      price_band      LowCardinality(String),
      source          LowCardinality(String),
      filter_value    LowCardinality(String),
      form_step       LowCardinality(String),
      contact_channel LowCardinality(String),
      scroll_depth    Nullable(UInt8)
    ) ENGINE = MergeTree
    PARTITION BY toYYYYMM(event_date)
    ORDER BY (event_type, event_time)
    TTL event_date + INTERVAL 365 DAY`);
  console.log('ClickHouse table ready');
}

function deviceType(ua, width) {
  if (/tablet|ipad/i.test(ua)) return 'tablet';
  if (/mobi|android|iphone/i.test(ua)) return 'mobile';
  if (width && width < 768) return 'mobile';
  return 'desktop';
}
const str = (v, max = 200) => (v == null ? '' : String(v).slice(0, max));
const int = (v) => (v == null || v === '' || isNaN(Number(v)) ? null : Math.round(Number(v)));

function toRow(e, ua) {
  return {
    event_type: e.event_type,
    session_id: str(e.session_id, 64),
    visitor_id: str(e.visitor_id, 64),
    page: str(e.page, 80),
    referrer: str(e.referrer, 300),
    device_type: deviceType(ua, e.screen_width),
    screen_width: Math.min(int(e.screen_width) || 0, 65535),
    property_id: int(e.property_id),
    property_type: str(e.property_type, 30),
    location: str(e.location, 60),
    price_lkr: int(e.price_lkr),
    price_band: str(e.price_band, 30),
    source: str(e.source, 30),
    filter_value: str(e.filter_value, 30),
    form_step: str(e.form_step, 20),
    contact_channel: str(e.contact_channel, 20),
    scroll_depth: int(e.scroll_depth),
  };
}

async function flush() {
  if (!buffer.length) return;
  const rows = buffer; buffer = [];
  try {
    await ch(`INSERT INTO ${CH_DB}.web_events FORMAT JSONEachRow`, rows.map((r) => JSON.stringify(r)).join('\n'));
  } catch (e) {
    console.error('Insert failed, re-queueing', rows.length, 'events:', e.message);
    buffer = rows.concat(buffer).slice(-10000); // keep at most 10k events in memory
  }
}
setInterval(flush, FLUSH_MS);

app.get('/health', async (req, res) => {
  try { await ch('SELECT 1'); res.json({ status: 'UP', buffered: buffer.length }); }
  catch { res.status(503).json({ status: 'DOWN' }); }
});

app.post('/track', (req, res) => {
  let events;
  try { events = JSON.parse(req.body || '{}'); } catch { return res.status(400).json({ error: 'Invalid JSON' }); }
  events = Array.isArray(events) ? events : [events];
  const ua = req.get('user-agent') || '';
  let accepted = 0;
  for (const e of events.slice(0, 50)) {
    if (!e || !EVENT_TYPES.has(e.event_type)) continue;
    buffer.push(toRow(e, ua));
    accepted++;
  }
  res.status(accepted ? 202 : 400).json({ accepted });
});

// Simple summary used to check data quickly (the real dashboards are in Metabase).
app.get('/track/summary', async (req, res) => {
  const out = await ch(`SELECT event_type, count() AS events FROM ${CH_DB}.web_events GROUP BY event_type ORDER BY events DESC FORMAT JSON`);
  res.type('application/json').send(out);
});

process.on('SIGTERM', async () => { await flush(); process.exit(0); });

initClickHouse()
  .then(() => app.listen(PORT, () => console.log(`Analytics Collector listening on port ${PORT}`)))
  .catch((e) => { console.error('Startup failed', e); process.exit(1); });
