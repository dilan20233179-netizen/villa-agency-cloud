// KandyHomes Viewing & Enquiry Service
// Stores customer enquiries and viewing requests in its own MySQL database (enquirydb).
// When a property receives more than ENQUIRY_THRESHOLD enquiries, it triggers a
// serverless function that writes a notification record to cloud object storage.
const express = require('express');
const mysql = require('mysql2/promise');

const app = express();
app.use(express.json());

const PORT = process.env.PORT || 3003;
const THRESHOLD = Number(process.env.ENQUIRY_THRESHOLD || 10);
const PROPERTY_SERVICE_URL = process.env.PROPERTY_SERVICE_URL || 'http://localhost:3001';
// URL of the serverless function (e.g. an AWS Lambda Function URL). Empty = log only.
const NOTIFY_FUNCTION_URL = process.env.NOTIFY_FUNCTION_URL || '';
const NOTIFY_FUNCTION_KEY = process.env.NOTIFY_FUNCTION_KEY || '';
const STATUSES = ['New', 'Contacted', 'Viewing Scheduled', 'Closed'];

const dbConfig = {
  host: process.env.DB_HOST || 'localhost',
  port: Number(process.env.DB_PORT || 3306),
  user: process.env.DB_USER || 'enquiry_user',
  password: process.env.DB_PASSWORD || 'enquiry_pass',
  database: process.env.DB_NAME || 'enquirydb',
  waitForConnections: true,
  connectionLimit: 10,
  dateStrings: true,
};
let pool;

async function initDb() {
  for (let attempt = 1; attempt <= 30; attempt++) {
    try { pool = mysql.createPool(dbConfig); await pool.query('SELECT 1'); break; }
    catch (err) { console.log(`Waiting for database (attempt ${attempt}): ${err.message}`); await new Promise((r) => setTimeout(r, 2000)); }
  }
  await pool.query(`
    CREATE TABLE IF NOT EXISTS enquiries (
      enquiry_id           INT AUTO_INCREMENT PRIMARY KEY,
      property_id          INT NOT NULL,
      customer_name        VARCHAR(100) NOT NULL,
      customer_email       VARCHAR(150) NOT NULL,
      contact_number       VARCHAR(30)  NOT NULL,
      preferred_viewing_at DATETIME NULL,
      enquiry_message      TEXT,
      created_at           TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      enquiry_status       ENUM('New','Contacted','Viewing Scheduled','Closed') NOT NULL DEFAULT 'New',
      INDEX idx_property (property_id)
    )`);
  // Remembers which properties already triggered the function, so the agent
  // is not notified again for every enquiry after the threshold.
  await pool.query(`
    CREATE TABLE IF NOT EXISTS threshold_notifications (
      property_id      INT PRIMARY KEY,
      agent_id         INT NULL,
      total_enquiries  INT NOT NULL,
      notified_at      TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )`);
}

async function checkThreshold(propertyId) {
  const [[{ total }]] = await pool.query('SELECT COUNT(*) AS total FROM enquiries WHERE property_id = ?', [propertyId]);
  if (total <= THRESHOLD) return { total, triggered: false };
  const [already] = await pool.query('SELECT 1 FROM threshold_notifications WHERE property_id = ?', [propertyId]);
  if (already.length) return { total, triggered: false };

  // Look up the assigned agent from the Property Service (no shared database).
  let agentId = null;
  try {
    const r = await fetch(`${PROPERTY_SERVICE_URL}/api/properties/${propertyId}`);
    if (r.ok) agentId = (await r.json()).agent_id;
  } catch (e) { console.warn('Property Service unavailable:', e.message); }

  const payload = { property_id: Number(propertyId), agent_id: agentId, timestamp: new Date().toISOString(), total_enquiries: total };
  if (NOTIFY_FUNCTION_URL) {
    try {
      const r = await fetch(NOTIFY_FUNCTION_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(NOTIFY_FUNCTION_KEY ? { 'x-api-key': NOTIFY_FUNCTION_KEY } : {}) },
        body: JSON.stringify(payload),
      });
      if (!r.ok) throw new Error(`function returned ${r.status}`);
      console.log('Serverless function triggered:', JSON.stringify(payload));
    } catch (e) {
      console.error('Failed to trigger serverless function, will retry on next enquiry:', e.message);
      return { total, triggered: false };
    }
  } else {
    console.log('[NOTIFY_FUNCTION_URL not set] would trigger function with:', JSON.stringify(payload));
  }
  await pool.query('INSERT INTO threshold_notifications (property_id, agent_id, total_enquiries) VALUES (?, ?, ?)', [propertyId, agentId, total]);
  return { total, triggered: true, payload };
}

app.get('/health', async (req, res) => {
  try { await pool.query('SELECT 1'); res.json({ status: 'UP' }); }
  catch { res.status(503).json({ status: 'DOWN' }); }
});

app.get('/api/enquiries', async (req, res) => {
  const where = []; const params = [];
  if (req.query.property_id) { where.push('property_id = ?'); params.push(req.query.property_id); }
  if (req.query.status) { where.push('enquiry_status = ?'); params.push(req.query.status); }
  const [rows] = await pool.query('SELECT * FROM enquiries' + (where.length ? ' WHERE ' + where.join(' AND ') : '') + ' ORDER BY enquiry_id DESC', params);
  res.json(rows);
});

app.get('/api/enquiries/stats', async (req, res) => {
  const [rows] = await pool.query('SELECT property_id, COUNT(*) AS total_enquiries FROM enquiries GROUP BY property_id ORDER BY total_enquiries DESC');
  res.json({ threshold: THRESHOLD, properties: rows });
});

app.get('/api/enquiries/:id', async (req, res) => {
  const [rows] = await pool.query('SELECT * FROM enquiries WHERE enquiry_id = ?', [req.params.id]);
  if (!rows.length) return res.status(404).json({ error: 'Enquiry not found' });
  res.json(rows[0]);
});

app.post('/api/enquiries', async (req, res) => {
  const b = req.body;
  if (!b.property_id || !b.customer_name || !b.customer_email || !b.contact_number)
    return res.status(400).json({ error: 'property_id, customer_name, customer_email and contact_number are required' });
  const [r] = await pool.query(
    `INSERT INTO enquiries (property_id, customer_name, customer_email, contact_number, preferred_viewing_at, enquiry_message)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [b.property_id, b.customer_name, b.customer_email, b.contact_number, b.preferred_viewing_at || null, b.enquiry_message || null]
  );
  const threshold = await checkThreshold(b.property_id);
  res.status(201).json({ enquiry_id: r.insertId, total_enquiries_for_property: threshold.total, function_triggered: threshold.triggered });
});

app.patch('/api/enquiries/:id/status', async (req, res) => {
  if (!STATUSES.includes(req.body.enquiry_status)) return res.status(400).json({ error: `enquiry_status must be one of ${STATUSES.join(', ')}` });
  const [r] = await pool.query('UPDATE enquiries SET enquiry_status = ? WHERE enquiry_id = ?', [req.body.enquiry_status, req.params.id]);
  if (!r.affectedRows) return res.status(404).json({ error: 'Enquiry not found' });
  res.json({ updated: true });
});

app.use((err, req, res, next) => { console.error(err); res.status(500).json({ error: 'Internal error' }); });

initDb()
  .then(() => app.listen(PORT, () => console.log(`Enquiry Service listening on port ${PORT} (threshold ${THRESHOLD})`)))
  .catch((e) => { console.error('Startup failed', e); process.exit(1); });
