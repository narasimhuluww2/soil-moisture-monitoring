const express = require('express');
const router = express.Router();
const db = require('../db');

const DEVICE_OFFLINE_THRESHOLD_MS = 45000;

/**
 * Classifies soil condition from moisture percentage and configured thresholds.
 */
function classifyCondition(moisture, settings, sensorError) {
  if (sensorError) return 'ERROR';
  if (moisture < settings.moistureThreshold) return 'DRY';
  if (moisture <= settings.wetThreshold) return 'MODERATE';
  return 'WET';
}

/**
 * POST /api/readings
 * Ingests a soil moisture reading from ESP32 hardware or the Python simulator.
 */
router.post('/', (req, res) => {
  const {
    deviceId,
    moisture,
    rawValue = null,
    temperature = null,
    humidity = null,
    pumpState = false,
    sensorError = false,
    isSimulated = false,
    timestamp = null
  } = req.body || {};

  if (!deviceId || typeof deviceId !== 'string' || deviceId.trim().length === 0) {
    return res.status(400).json({ error: 'deviceId is required and must be a non-empty string.' });
  }

  const numericMoisture = Number(moisture);
  if (Number.isNaN(numericMoisture) || numericMoisture < 0 || numericMoisture > 100) {
    return res.status(400).json({ error: 'moisture must be a number between 0 and 100.' });
  }

  const settings = db.getSettings();
  const hasError = Boolean(sensorError);
  const condition = classifyCondition(numericMoisture, settings, hasError);
  const alert = !hasError && numericMoisture < settings.moistureThreshold;

  const saved = db.insertReading({
    deviceId: deviceId.trim(),
    moisture: Math.round(numericMoisture * 10) / 10,
    rawValue: rawValue !== null ? Number(rawValue) : null,
    temperature: temperature !== null ? Number(temperature) : null,
    humidity: humidity !== null ? Number(humidity) : null,
    condition,
    alert,
    pumpState: Boolean(pumpState),
    sensorError: hasError,
    isSimulated: Boolean(isSimulated),
    timestamp: timestamp || new Date().toISOString()
  });

  return res.status(201).json({
    success: true,
    reading: saved,
    pumpCommand: settings.pumpCommand,
    moistureThreshold: settings.moistureThreshold
  });
});

/**
 * GET /api/readings
 * Returns historical soil moisture readings (supports ?limit, ?deviceId, ?source).
 */
router.get('/', (req, res) => {
  const { limit = 100, deviceId = null, source = 'all' } = req.query;
  const readings = db.getReadings({ limit, deviceId, source });
  res.json({ count: readings.length, readings });
});

/**
 * GET /api/readings/latest
 * Returns the latest reading along with device connectivity status and settings.
 */
router.get('/latest', (req, res) => {
  const { deviceId = null } = req.query;
  const latest = db.getLatestReading(deviceId);
  const settings = db.getSettings();

  let deviceConnected = false;
  let lastSeenSecondsAgo = null;

  if (latest) {
    const referenceTime = new Date(latest.createdAt || latest.timestamp).getTime();
    const diffMs = Date.now() - referenceTime;
    lastSeenSecondsAgo = Math.max(0, Math.round(diffMs / 1000));
    deviceConnected = diffMs <= DEVICE_OFFLINE_THRESHOLD_MS;
  }

  res.json({
    latest,
    deviceConnected,
    lastSeenSecondsAgo,
    settings
  });
});

/**
 * GET /api/readings/export
 * Downloads sensor history as a CSV file.
 */
router.get('/export', (req, res) => {
  const { limit = 1000, source = 'all' } = req.query;
  const readings = db.getReadings({ limit, source });

  const headers = [
    'ID',
    'Device ID',
    'Moisture (%)',
    'Raw ADC',
    'Temperature (C)',
    'Humidity (%)',
    'Condition',
    'Alert',
    'Pump State',
    'Sensor Error',
    'Source',
    'Timestamp'
  ];

  const escapeCsv = (val) => {
    if (val === null || val === undefined) return '';
    const str = String(val);
    return str.includes(',') || str.includes('"') || str.includes('\n')
      ? `"${str.replace(/"/g, '""')}"`
      : str;
  };

  const lines = [headers.join(',')];
  for (const r of readings) {
    lines.push([
      r.id,
      r.deviceId,
      r.moisture,
      r.rawValue ?? '',
      r.temperature ?? '',
      r.humidity ?? '',
      r.condition,
      r.alert ? 'YES' : 'NO',
      r.pumpState ? 'ON' : 'OFF',
      r.sensorError ? 'YES' : 'NO',
      r.isSimulated ? 'SIMULATED' : 'HARDWARE',
      r.timestamp
    ].map(escapeCsv).join(','));
  }

  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="soil-moisture-history.csv"');
  res.send(lines.join('\n'));
});

module.exports = router;
