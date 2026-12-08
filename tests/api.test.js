const { describe, it, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { app, initDb } = require('../backend/server');
const db = require('../backend/db');

let server;
let baseUrl;

describe('Soil Moisture Monitoring REST API Tests', () => {
  before(async () => {
    await initDb({ inMemory: true });
    await new Promise((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const { port } = server.address();
        baseUrl = `http://127.0.0.1:${port}`;
        resolve();
      });
    });
  });

  after(async () => {
    if (server) {
      await new Promise((resolve) => server.close(resolve));
    }
  });

  beforeEach(() => {
    db.clearReadings();
    db.updateSettings({
      moistureThreshold: 30,
      wetThreshold: 70,
      pumpCommand: 'AUTO',
      autoIrrigation: true
    });
  });

  it('GET /api/health returns service status ok', async () => {
    const res = await fetch(`${baseUrl}/api/health`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.status, 'ok');
  });

  it('POST /api/readings classifies DRY soil and triggers alert below threshold', async () => {
    const res = await fetch(`${baseUrl}/api/readings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        deviceId: 'esp32-test-01',
        moisture: 18.5,
        rawValue: 2850,
        temperature: 27.4,
        humidity: 55.0,
        isSimulated: false
      })
    });

    assert.equal(res.status, 201);
    const body = await res.json();
    assert.equal(body.success, true);
    assert.equal(body.reading.condition, 'DRY');
    assert.equal(body.reading.alert, true);
    assert.equal(body.reading.isSimulated, false);
  });

  it('POST /api/readings classifies MODERATE and WET soil conditions accurately', async () => {
    const modRes = await fetch(`${baseUrl}/api/readings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ deviceId: 'esp32-test-01', moisture: 50.0 })
    });
    const modBody = await modRes.json();
    assert.equal(modBody.reading.condition, 'MODERATE');
    assert.equal(modBody.reading.alert, false);

    const wetRes = await fetch(`${baseUrl}/api/readings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ deviceId: 'esp32-test-01', moisture: 84.2 })
    });
    const wetBody = await wetRes.json();
    assert.equal(wetBody.reading.condition, 'WET');
    assert.equal(wetBody.reading.alert, false);
  });

  it('POST /api/readings handles sensorError safely without false moisture alerts', async () => {
    const res = await fetch(`${baseUrl}/api/readings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        deviceId: 'esp32-test-01',
        moisture: 0,
        rawValue: 4095,
        sensorError: true
      })
    });

    assert.equal(res.status, 201);
    const body = await res.json();
    assert.equal(body.reading.condition, 'ERROR');
    assert.equal(body.reading.sensorError, true);
    assert.equal(body.reading.alert, false);
  });

  it('POST /api/readings rejects invalid moisture or missing deviceId', async () => {
    const badMoisture = await fetch(`${baseUrl}/api/readings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ deviceId: 'esp32-test-01', moisture: 150 })
    });
    assert.equal(badMoisture.status, 400);

    const missingDevice = await fetch(`${baseUrl}/api/readings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ moisture: 45 })
    });
    assert.equal(missingDevice.status, 400);
  });

  it('PUT /api/settings updates threshold and POST /api/pump updates pump command', async () => {
    const setRes = await fetch(`${baseUrl}/api/settings`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ moistureThreshold: 40 })
    });
    assert.equal(setRes.status, 200);
    const setBody = await setRes.json();
    assert.equal(setBody.settings.moistureThreshold, 40);

    const pumpRes = await fetch(`${baseUrl}/api/pump`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ command: 'ON' })
    });
    assert.equal(pumpRes.status, 200);
    const pumpBody = await pumpRes.json();
    assert.equal(pumpBody.pumpCommand, 'ON');

    const badPumpRes = await fetch(`${baseUrl}/api/pump`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ command: 'INVALID' })
    });
    assert.equal(badPumpRes.status, 400);
  });

  it('GET /api/readings/latest reports deviceConnected and GET /api/readings/export returns CSV', async () => {
    await fetch(`${baseUrl}/api/readings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        deviceId: 'sim-esp32-01',
        moisture: 42.3,
        isSimulated: true
      })
    });

    const latestRes = await fetch(`${baseUrl}/api/readings/latest`);
    assert.equal(latestRes.status, 200);
    const latestBody = await latestRes.json();
    assert.equal(latestBody.deviceConnected, true);
    assert.equal(latestBody.latest.isSimulated, true);

    const csvRes = await fetch(`${baseUrl}/api/readings/export?source=simulated`);
    assert.equal(csvRes.status, 200);
    assert.match(csvRes.headers.get('content-type'), /text\/csv/);
    const csvText = await csvRes.text();
    assert.match(csvText, /sim-esp32-01/);
    assert.match(csvText, /SIMULATED/);
  });
});
