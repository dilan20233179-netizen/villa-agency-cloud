// KandyHomes Property Service
// Stores and updates property details in its own MySQL database (propertydb).
const express = require('express');
const mysql = require('mysql2/promise');

const app = express();
app.use(express.json());

// All settings come from environment variables, so the same image works
// on a laptop (Docker Compose) and in Kubernetes (ConfigMap + Secret).
const PORT = process.env.PORT || 3001;
const dbConfig = {
  host: process.env.DB_HOST || 'localhost',
  port: Number(process.env.DB_PORT || 3306),
  user: process.env.DB_USER || 'property_user',
  password: process.env.DB_PASSWORD || 'property_pass',
  database: process.env.DB_NAME || 'propertydb',
  waitForConnections: true,
  connectionLimit: 10,
};

const STATUSES = ['Available', 'Reserved', 'Sold', 'Rented'];
const TYPES = ['Apartment', 'Villa', 'Penthouse', 'Condo'];
let pool;

async function initDb() {
  // Retry until MySQL is ready (it can start slower than this service).
  for (let attempt = 1; attempt <= 30; attempt++) {
    try {
      pool = mysql.createPool(dbConfig);
      await pool.query('SELECT 1');
      break;
    } catch (err) {
      console.log(`Waiting for database (attempt ${attempt}): ${err.message}`);
      await new Promise((r) => setTimeout(r, 2000));
    }
  }
  await pool.query(`
    CREATE TABLE IF NOT EXISTS properties (
      property_id     INT AUTO_INCREMENT PRIMARY KEY,
      title           VARCHAR(150) NOT NULL,
      property_type   VARCHAR(30)  NOT NULL,
      location        VARCHAR(150) NOT NULL,
      price           DECIMAL(15,2) NOT NULL,
      bedrooms        INT NOT NULL,
      bathrooms       INT NOT NULL,
      floor_area_m2   INT NOT NULL,
      status          ENUM('Available','Reserved','Sold','Rented') NOT NULL DEFAULT 'Available',
      agent_id        INT NULL,
      created_at      TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at      TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
    )`);
  const [[{ n }]] = await pool.query('SELECT COUNT(*) AS n FROM properties');
  if (n === 0) {
    // Seed data matching the listings on the KandyHomes website.
    const seed = [
      ['Lake-view luxury villa', 'Villa', 'No. 18, Peradeniya Road, Kandy', 185000000, 8, 8, 545, 1],
      ['Hillside family villa', 'Villa', 'No. 54, Lake Drive, Kandy', 120000000, 6, 5, 450, 1],
      ['Galle Face city villa', 'Villa', 'No. 26, Galle Face Terrace, Colombo 03', 145000000, 5, 4, 225, 2],
      ['Sea-view apartment', 'Apartment', 'No. 12, Marine Drive, Colombo 06', 58500000, 4, 3, 125, 2],
      ['Fort penthouse', 'Penthouse', 'No. 34, Lighthouse Street, Galle Fort', 92500000, 4, 4, 180, 3],
      ['Ward Place modern condo', 'Condo', 'No. 22, Ward Place, Colombo 07', 45000000, 3, 2, 165, 2],
    ];
    await pool.query(
      `INSERT INTO properties (title, property_type, location, price, bedrooms, bathrooms, floor_area_m2, agent_id) VALUES ?`,
      [seed]
    );
    console.log('Seeded sample properties');
  }
}

function validate(body, partial = false) {
  const required = ['title', 'property_type', 'location', 'price', 'bedrooms', 'bathrooms', 'floor_area_m2'];
  if (!partial) {
    const missing = required.filter((f) => body[f] === undefined);
    if (missing.length) return `Missing fields: ${missing.join(', ')}`;
  }
  if (body.property_type && !TYPES.includes(body.property_type)) return `property_type must be one of ${TYPES.join(', ')}`;
  if (body.status && !STATUSES.includes(body.status)) return `status must be one of ${STATUSES.join(', ')}`;
  return null;
}

// Health check - used later by Kubernetes liveness/readiness probes.
app.get('/health', async (req, res) => {
  try { await pool.query('SELECT 1'); res.json({ status: 'UP' }); }
  catch { res.status(503).json({ status: 'DOWN' }); }
});

// List properties, optionally filtered: /api/properties?type=Villa&status=Available
app.get('/api/properties', async (req, res) => {
  const where = []; const params = [];
  if (req.query.type) { where.push('property_type = ?'); params.push(req.query.type); }
  if (req.query.status) { where.push('status = ?'); params.push(req.query.status); }
  if (req.query.agent_id) { where.push('agent_id = ?'); params.push(req.query.agent_id); }
  const sql = 'SELECT * FROM properties' + (where.length ? ' WHERE ' + where.join(' AND ') : '') + ' ORDER BY property_id';
  const [rows] = await pool.query(sql, params);
  res.json(rows);
});

app.get('/api/properties/:id', async (req, res) => {
  const [rows] = await pool.query('SELECT * FROM properties WHERE property_id = ?', [req.params.id]);
  if (!rows.length) return res.status(404).json({ error: 'Property not found' });
  res.json(rows[0]);
});

app.post('/api/properties', async (req, res) => {
  const err = validate(req.body);
  if (err) return res.status(400).json({ error: err });
  const b = req.body;
  const [r] = await pool.query(
    `INSERT INTO properties (title, property_type, location, price, bedrooms, bathrooms, floor_area_m2, status, agent_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [b.title, b.property_type, b.location, b.price, b.bedrooms, b.bathrooms, b.floor_area_m2, b.status || 'Available', b.agent_id || null]
  );
  res.status(201).json({ property_id: r.insertId });
});

// Update any fields of a property (e.g. price, status, assigned agent).
app.put('/api/properties/:id', async (req, res) => {
  const err = validate(req.body, true);
  if (err) return res.status(400).json({ error: err });
  const allowed = ['title', 'property_type', 'location', 'price', 'bedrooms', 'bathrooms', 'floor_area_m2', 'status', 'agent_id'];
  const fields = Object.keys(req.body).filter((k) => allowed.includes(k));
  if (!fields.length) return res.status(400).json({ error: 'No valid fields to update' });
  const [r] = await pool.query(
    `UPDATE properties SET ${fields.map((f) => `${f} = ?`).join(', ')} WHERE property_id = ?`,
    [...fields.map((f) => req.body[f]), req.params.id]
  );
  if (!r.affectedRows) return res.status(404).json({ error: 'Property not found' });
  res.json({ updated: true });
});

app.delete('/api/properties/:id', async (req, res) => {
  const [r] = await pool.query('DELETE FROM properties WHERE property_id = ?', [req.params.id]);
  if (!r.affectedRows) return res.status(404).json({ error: 'Property not found' });
  res.status(204).end();
});

app.use((err, req, res, next) => { console.error(err); res.status(500).json({ error: 'Internal error' }); });

initDb()
  .then(() => app.listen(PORT, () => console.log(`Property Service listening on port ${PORT}`)))
  .catch((e) => { console.error('Startup failed', e); process.exit(1); });
