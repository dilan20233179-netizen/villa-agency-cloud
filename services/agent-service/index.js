// KandyHomes Agent Service
// Stores and manages the real-estate agents in its own MySQL database (agentdb).
const express = require('express');
const mysql = require('mysql2/promise');

const app = express();
app.use(express.json());

const PORT = process.env.PORT || 3002;
// Other services are reached by their Kubernetes/Compose service name.
const PROPERTY_SERVICE_URL = process.env.PROPERTY_SERVICE_URL || 'http://localhost:3001';
const dbConfig = {
  host: process.env.DB_HOST || 'localhost',
  port: Number(process.env.DB_PORT || 3306),
  user: process.env.DB_USER || 'agent_user',
  password: process.env.DB_PASSWORD || 'agent_pass',
  database: process.env.DB_NAME || 'agentdb',
  waitForConnections: true,
  connectionLimit: 10,
};
let pool;

async function initDb() {
  for (let attempt = 1; attempt <= 30; attempt++) {
    try { pool = mysql.createPool(dbConfig); await pool.query('SELECT 1'); break; }
    catch (err) { console.log(`Waiting for database (attempt ${attempt}): ${err.message}`); await new Promise((r) => setTimeout(r, 2000)); }
  }
  await pool.query(`
    CREATE TABLE IF NOT EXISTS agents (
      agent_id                 INT AUTO_INCREMENT PRIMARY KEY,
      agent_name               VARCHAR(100) NOT NULL,
      email                    VARCHAR(150) NOT NULL UNIQUE,
      contact_number           VARCHAR(30)  NOT NULL,
      specialization           VARCHAR(100) NOT NULL,
      assigned_property_count  INT NOT NULL DEFAULT 0,
      created_at               TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at               TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
    )`);
  const [[{ n }]] = await pool.query('SELECT COUNT(*) AS n FROM agents');
  if (n === 0) {
    const seed = [
      ['Nimal Perera', 'nimal@kandyhomes.lk', '+94 77 123 4501', 'Luxury villas - Kandy', 2],
      ['Ayesha Fernando', 'ayesha@kandyhomes.lk', '+94 77 123 4502', 'Apartments & condos - Colombo', 3],
      ['Kasun Silva', 'kasun@kandyhomes.lk', '+94 77 123 4503', 'Penthouses - Southern coast', 1],
    ];
    await pool.query('INSERT INTO agents (agent_name, email, contact_number, specialization, assigned_property_count) VALUES ?', [seed]);
    console.log('Seeded sample agents');
  }
}

app.get('/health', async (req, res) => {
  try { await pool.query('SELECT 1'); res.json({ status: 'UP' }); }
  catch { res.status(503).json({ status: 'DOWN' }); }
});

app.get('/api/agents', async (req, res) => {
  const [rows] = await pool.query('SELECT * FROM agents ORDER BY agent_id');
  res.json(rows);
});

app.get('/api/agents/:id', async (req, res) => {
  const [rows] = await pool.query('SELECT * FROM agents WHERE agent_id = ?', [req.params.id]);
  if (!rows.length) return res.status(404).json({ error: 'Agent not found' });
  res.json(rows[0]);
});

app.post('/api/agents', async (req, res) => {
  const { agent_name, email, contact_number, specialization } = req.body;
  if (!agent_name || !email || !contact_number || !specialization)
    return res.status(400).json({ error: 'agent_name, email, contact_number and specialization are required' });
  try {
    const [r] = await pool.query(
      'INSERT INTO agents (agent_name, email, contact_number, specialization) VALUES (?, ?, ?, ?)',
      [agent_name, email, contact_number, specialization]
    );
    res.status(201).json({ agent_id: r.insertId });
  } catch (e) {
    if (e.code === 'ER_DUP_ENTRY') return res.status(409).json({ error: 'Email already exists' });
    throw e;
  }
});

app.put('/api/agents/:id', async (req, res) => {
  const allowed = ['agent_name', 'email', 'contact_number', 'specialization', 'assigned_property_count'];
  const fields = Object.keys(req.body).filter((k) => allowed.includes(k));
  if (!fields.length) return res.status(400).json({ error: 'No valid fields to update' });
  const [r] = await pool.query(
    `UPDATE agents SET ${fields.map((f) => `${f} = ?`).join(', ')} WHERE agent_id = ?`,
    [...fields.map((f) => req.body[f]), req.params.id]
  );
  if (!r.affectedRows) return res.status(404).json({ error: 'Agent not found' });
  res.json({ updated: true });
});

app.delete('/api/agents/:id', async (req, res) => {
  const [r] = await pool.query('DELETE FROM agents WHERE agent_id = ?', [req.params.id]);
  if (!r.affectedRows) return res.status(404).json({ error: 'Agent not found' });
  res.status(204).end();
});

// Recalculate assigned_property_count by asking the Property Service.
// Services never read each other's databases; they talk over HTTP.
app.post('/api/agents/:id/sync-count', async (req, res) => {
  try {
    const r = await fetch(`${PROPERTY_SERVICE_URL}/api/properties?agent_id=${encodeURIComponent(req.params.id)}`);
    if (!r.ok) throw new Error(`Property Service returned ${r.status}`);
    const props = await r.json();
    const [u] = await pool.query('UPDATE agents SET assigned_property_count = ? WHERE agent_id = ?', [props.length, req.params.id]);
    if (!u.affectedRows) return res.status(404).json({ error: 'Agent not found' });
    res.json({ agent_id: Number(req.params.id), assigned_property_count: props.length });
  } catch (e) {
    res.status(502).json({ error: `Could not reach Property Service: ${e.message}` });
  }
});

app.use((err, req, res, next) => { console.error(err); res.status(500).json({ error: 'Internal error' }); });

initDb()
  .then(() => app.listen(PORT, () => console.log(`Agent Service listening on port ${PORT}`)))
  .catch((e) => { console.error('Startup failed', e); process.exit(1); });
