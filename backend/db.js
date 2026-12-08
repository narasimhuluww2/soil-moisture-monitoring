const fs = require('fs');
const path = require('path');
const initSqlJs = require('sql.js');

const DEFAULT_DB_PATH = path.join(__dirname, 'data', 'soil_moisture.db');

let db = null;
let dbFilePath = DEFAULT_DB_PATH;
let persistToDisk = true;

/**
 * Persists the in-memory SQLite database buffer to disk when enabled.
 */
function saveDatabase() {
  if (!db || !persistToDisk) return;
  const dir = path.dirname(dbFilePath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  const data = db.export();
  fs.writeFileSync(dbFilePath, Buffer.from(data));
}

/**
 * Initializes the SQLite database and creates required tables & default settings.
 * Pass `{ inMemory: true }` during automated tests.
 */
async function initDb(options = {}) {
  persistToDisk = !options.inMemory;
  if (options.dbPath) {
    dbFilePath = options.dbPath;
  }

  const SQL = await initSqlJs();

  if (persistToDisk && fs.existsSync(dbFilePath)) {
    const fileBuffer = fs.readFileSync(dbFilePath);
    db = new SQL.Database(fileBuffer);
  } else {
    db = new SQL.Database();
  }

  db.run(`
    CREATE TABLE IF NOT EXISTS readings (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      device_id TEXT NOT NULL,
      moisture REAL NOT NULL,
      raw_value INTEGER,
      temperature REAL,
      humidity REAL,
      condition TEXT NOT NULL,
      alert INTEGER NOT NULL DEFAULT 0,
      pump_state INTEGER NOT NULL DEFAULT 0,
      sensor_error INTEGER NOT NULL DEFAULT 0,
      is_simulated INTEGER NOT NULL DEFAULT 0,
      timestamp TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
  `);

  db.run(`
    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
  `);

  const defaults = {
    moistureThreshold: '30',
    wetThreshold: '70',
    pumpCommand: 'AUTO',
    autoIrrigation: 'true'
  };

  for (const [key, value] of Object.entries(defaults)) {
    db.run(
      'INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)',
      [key, value]
    );
  }

  saveDatabase();
  return db;
}

/**
 * Helper to convert sql.js query results into an array of plain objects.
 */
function queryAll(sql, params = []) {
  const stmt = db.prepare(sql);
  stmt.bind(params);
  const rows = [];
  while (stmt.step()) {
    rows.push(stmt.getAsObject());
  }
  stmt.free();
  return rows;
}

/**
 * Formats a raw database row into the API response shape.
 */
function formatReadingRow(row) {
  return {
    id: row.id,
    deviceId: row.device_id,
    moisture: Number(row.moisture),
    rawValue: row.raw_value !== null ? Number(row.raw_value) : null,
    temperature: row.temperature !== null ? Number(row.temperature) : null,
    humidity: row.humidity !== null ? Number(row.humidity) : null,
    condition: row.condition,
    alert: Boolean(row.alert),
    pumpState: Boolean(row.pump_state),
    sensorError: Boolean(row.sensor_error),
    isSimulated: Boolean(row.is_simulated),
    timestamp: row.timestamp,
    createdAt: row.created_at
  };
}

/**
 * Inserts a new soil moisture reading and returns the saved record.
 */
function insertReading(reading) {
  const nowIso = new Date().toISOString();
  const timestamp = reading.timestamp || nowIso;

  db.run(
    `INSERT INTO readings (
      device_id, moisture, raw_value, temperature, humidity,
      condition, alert, pump_state, sensor_error, is_simulated,
      timestamp, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      reading.deviceId,
      reading.moisture,
      reading.rawValue ?? null,
      reading.temperature ?? null,
      reading.humidity ?? null,
      reading.condition,
      reading.alert ? 1 : 0,
      reading.pumpState ? 1 : 0,
      reading.sensorError ? 1 : 0,
      reading.isSimulated ? 1 : 0,
      timestamp,
      nowIso
    ]
  );

  const inserted = queryAll('SELECT * FROM readings WHERE id = last_insert_rowid()');
  saveDatabase();
  return formatReadingRow(inserted[0]);
}

/**
 * Fetches historical readings ordered newest-first, with optional filters.
 */
function getReadings({ limit = 100, deviceId = null, source = 'all' } = {}) {
  const conditions = [];
  const params = [];

  if (deviceId) {
    conditions.push('device_id = ?');
    params.push(deviceId);
  }
  if (source === 'real') {
    conditions.push('is_simulated = 0');
  } else if (source === 'simulated') {
    conditions.push('is_simulated = 1');
  }

  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  const safeLimit = Math.min(Math.max(Number(limit) || 100, 1), 1000);
  params.push(safeLimit);

  const rows = queryAll(
    `SELECT * FROM readings ${whereClause} ORDER BY id DESC LIMIT ?`,
    params
  );

  return rows.map(formatReadingRow);
}

/**
 * Fetches the single most recent reading, or null if none exist.
 */
function getLatestReading(deviceId = null) {
  const rows = deviceId
    ? queryAll('SELECT * FROM readings WHERE device_id = ? ORDER BY id DESC LIMIT 1', [deviceId])
    : queryAll('SELECT * FROM readings ORDER BY id DESC LIMIT 1');
  return rows.length > 0 ? formatReadingRow(rows[0]) : null;
}

/**
 * Returns the current configuration settings as a typed object.
 */
function getSettings() {
  const rows = queryAll('SELECT key, value FROM settings');
  const map = {};
  for (const row of rows) {
    map[row.key] = row.value;
  }
  return {
    moistureThreshold: Number(map.moistureThreshold ?? 30),
    wetThreshold: Number(map.wetThreshold ?? 70),
    pumpCommand: map.pumpCommand || 'AUTO',
    autoIrrigation: map.autoIrrigation !== 'false'
  };
}

/**
 * Updates one or more settings keys and persists to disk.
 */
function updateSettings(updates) {
  for (const [key, value] of Object.entries(updates)) {
    db.run(
      'INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)',
      [key, String(value)]
    );
  }
  saveDatabase();
  return getSettings();
}

/**
 * Clears all readings (used for test isolation or demo reset).
 */
function clearReadings() {
  db.run('DELETE FROM readings');
  saveDatabase();
}

module.exports = {
  initDb,
  insertReading,
  getReadings,
  getLatestReading,
  getSettings,
  updateSettings,
  clearReadings
};
