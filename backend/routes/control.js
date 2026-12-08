const express = require('express');
const router = express.Router();
const db = require('../db');

/**
 * GET /api/settings
 * Returns current threshold and irrigation control settings.
 */
router.get('/settings', (req, res) => {
  res.json(db.getSettings());
});

/**
 * PUT /api/settings
 * Updates moisture alert threshold, wet threshold, or auto-irrigation flag.
 */
router.put('/settings', (req, res) => {
  const { moistureThreshold, wetThreshold, autoIrrigation } = req.body || {};
  const updates = {};

  if (moistureThreshold !== undefined) {
    const val = Number(moistureThreshold);
    if (Number.isNaN(val) || val < 5 || val > 95) {
      return res.status(400).json({ error: 'moistureThreshold must be between 5 and 95.' });
    }
    updates.moistureThreshold = val;
  }

  if (wetThreshold !== undefined) {
    const val = Number(wetThreshold);
    if (Number.isNaN(val) || val < 10 || val > 100) {
      return res.status(400).json({ error: 'wetThreshold must be between 10 and 100.' });
    }
    updates.wetThreshold = val;
  }

  if (autoIrrigation !== undefined) {
    updates.autoIrrigation = Boolean(autoIrrigation);
  }

  const updated = db.updateSettings(updates);
  return res.json({ success: true, settings: updated });
});

/**
 * POST /api/pump
 * Sets manual water pump command (ON, OFF, or AUTO).
 */
router.post('/pump', (req, res) => {
  const { command } = req.body || {};
  const normalized = typeof command === 'string' ? command.toUpperCase() : '';

  if (!['ON', 'OFF', 'AUTO'].includes(normalized)) {
    return res.status(400).json({ error: 'command must be one of ON, OFF, or AUTO.' });
  }

  const updated = db.updateSettings({ pumpCommand: normalized });
  return res.json({ success: true, pumpCommand: updated.pumpCommand, settings: updated });
});

/**
 * DELETE /api/readings
 * Clears reading history (useful for resetting demo data).
 */
router.delete('/readings', (req, res) => {
  db.clearReadings();
  res.json({ success: true, message: 'All readings cleared.' });
});

module.exports = router;
