import React, { useEffect, useState, useCallback } from 'react';
import {
  Droplets,
  Thermometer,
  Wind,
  AlertTriangle,
  Power,
  Download,
  RefreshCw,
  Wifi,
  WifiOff,
  Cpu
} from 'lucide-react';
import {
  ResponsiveContainer,
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ReferenceLine
} from 'recharts';
import {
  fetchLatestStatus,
  fetchReadings,
  updateSettings,
  sendPumpCommand,
  getCsvExportUrl
} from './api.js';

function getConditionBadgeClass(condition) {
  switch (condition) {
    case 'DRY':
      return 'badge badge-dry';
    case 'MODERATE':
      return 'badge badge-moderate';
    case 'WET':
      return 'badge badge-wet';
    default:
      return 'badge badge-error';
  }
}

function getProgressColor(moisture, threshold) {
  if (moisture < threshold) return '#ef4444';
  if (moisture <= 70) return '#10b981';
  return '#3b82f6';
}

function formatTime(isoString) {
  if (!isoString) return '—';
  const date = new Date(isoString);
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

export default function App() {
  const [latest, setLatest] = useState(null);
  const [deviceConnected, setDeviceConnected] = useState(false);
  const [lastSeenSecondsAgo, setLastSeenSecondsAgo] = useState(null);
  const [readings, setReadings] = useState([]);
  const [settings, setSettings] = useState({
    moistureThreshold: 30,
    wetThreshold: 70,
    pumpCommand: 'AUTO',
    autoIrrigation: true
  });
  const [sourceFilter, setSourceFilter] = useState('all');
  const [thresholdDraft, setThresholdDraft] = useState(30);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [busyAction, setBusyAction] = useState(false);

  const loadDashboard = useCallback(async () => {
    try {
      const [statusData, historyData] = await Promise.all([
        fetchLatestStatus(),
        fetchReadings({ limit: 50, source: sourceFilter })
      ]);

      setLatest(statusData.latest);
      setDeviceConnected(statusData.deviceConnected);
      setLastSeenSecondsAgo(statusData.lastSeenSecondsAgo);
      if (statusData.settings) {
        setSettings(statusData.settings);
        setThresholdDraft((prev) =>
          busyAction ? prev : statusData.settings.moistureThreshold
        );
      }
      setReadings(historyData.readings || []);
      setError(null);
    } catch (err) {
      setError(err.message || 'Unable to reach backend API');
    } finally {
      setLoading(false);
    }
  }, [sourceFilter, busyAction]);

  useEffect(() => {
    loadDashboard();
    const timer = setInterval(loadDashboard, 3000);
    return () => clearInterval(timer);
  }, [loadDashboard]);

  const handleThresholdSave = async (newVal) => {
    setBusyAction(true);
    try {
      const res = await updateSettings({ moistureThreshold: Number(newVal) });
      setSettings(res.settings);
      await loadDashboard();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusyAction(false);
    }
  };

  const handlePumpCommand = async (command) => {
    setBusyAction(true);
    try {
      const res = await sendPumpCommand(command);
      setSettings(res.settings);
      await loadDashboard();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusyAction(false);
    }
  };

  // Reverse chronological list for left-to-right time series chart
  const chartData = [...readings]
    .reverse()
    .map((r) => ({
      time: formatTime(r.timestamp),
      moisture: r.moisture,
      temperature: r.temperature,
      isSimulated: r.isSimulated
    }));

  const currentMoisture = latest ? latest.moisture : 0;
  const isBelowThreshold = latest && !latest.sensorError && currentMoisture < settings.moistureThreshold;

  return (
    <div className="container">
      {/* Header */}
      <header className="header">
        <div className="header-title">
          <div className="header-icon">
            <Droplets size={24} />
          </div>
          <div>
            <h1>Smart Soil Moisture Monitoring</h1>
            <p>IoT Telemetry, Threshold Alerts &amp; Irrigation Control</p>
          </div>
        </div>

        <div className="header-actions">
          <span className={`status-pill ${deviceConnected ? 'online' : 'offline'}`}>
            {deviceConnected ? <Wifi size={14} /> : <WifiOff size={14} />}
            <span className="dot" />
            {deviceConnected
              ? `Device Online (${lastSeenSecondsAgo ?? 0}s ago)`
              : 'Device Offline'}
          </span>

          {latest?.isSimulated && (
            <span className="status-pill simulated">
              <Cpu size={14} />
              Simulated Stream
            </span>
          )}

          <button className="btn" onClick={loadDashboard} title="Refresh now">
            <RefreshCw size={15} />
            Refresh
          </button>

          <a className="btn btn-primary" href={getCsvExportUrl(sourceFilter)} download>
            <Download size={15} />
            Export CSV
          </a>
        </div>
      </header>

      {/* API Error Banner */}
      {error && (
        <div className="alert-banner">
          <div className="alert-left">
            <AlertTriangle size={20} />
            <span>
              <strong>Connection Error:</strong> {error}
            </span>
          </div>
        </div>
      )}

      {/* Sensor Fault Banner */}
      {latest?.sensorError && (
        <div className="alert-banner warning">
          <div className="alert-left">
            <AlertTriangle size={20} />
            <span>
              <strong>Sensor Fault Detected:</strong> Raw ADC reading ({latest.rawValue}) is out of
              valid range. Check probe wiring; automatic irrigation paused.
            </span>
          </div>
        </div>
      )}

      {/* Low Moisture Alert Banner */}
      {isBelowThreshold && (
        <div className="alert-banner">
          <div className="alert-left">
            <AlertTriangle size={20} />
            <span>
              <strong>Low Soil Moisture Alert:</strong> Current moisture ({latest.moisture}%) is
              below the configured threshold ({settings.moistureThreshold}%). Watering recommended!
            </span>
          </div>
          <button
            className="btn btn-danger"
            onClick={() => handlePumpCommand('ON')}
            disabled={busyAction}
          >
            Activate Pump
          </button>
        </div>
      )}

      {/* KPI Cards */}
      <section className="grid-kpi">
        <div className="card">
          <div className="kpi-header">
            <span>Soil Moisture</span>
            <Droplets size={18} color="#10b981" />
          </div>
          <div className="kpi-value">{latest ? `${latest.moisture}%` : '—'}</div>
          <div className="kpi-sub">
            {latest
              ? `Device: ${latest.deviceId} • Raw ADC: ${latest.rawValue ?? 'N/A'}`
              : 'Waiting for telemetry...'}
          </div>
          <div className="progress-track">
            <div
              className="progress-fill"
              style={{
                width: `${Math.min(100, Math.max(0, currentMoisture))}%`,
                backgroundColor: getProgressColor(currentMoisture, settings.moistureThreshold)
              }}
            />
          </div>
        </div>

        <div className="card">
          <div className="kpi-header">
            <span>Soil Condition</span>
            <Cpu size={18} color="#3b82f6" />
          </div>
          <div className="kpi-value" style={{ fontSize: '1.5rem', marginTop: '6px' }}>
            {latest ? (
              <span className={getConditionBadgeClass(latest.condition)}>{latest.condition}</span>
            ) : (
              '—'
            )}
          </div>
          <div className="kpi-sub" style={{ marginTop: '14px' }}>
            Dry &lt; {settings.moistureThreshold}% • Wet &gt; {settings.wetThreshold}%
          </div>
        </div>

        <div className="card">
          <div className="kpi-header">
            <span>Ambient Temperature</span>
            <Thermometer size={18} color="#f59e0b" />
          </div>
          <div className="kpi-value">
            {latest?.temperature !== null && latest?.temperature !== undefined
              ? `${latest.temperature}°C`
              : 'N/A'}
          </div>
          <div className="kpi-sub">Optional DHT11/DHT22 sensor field</div>
        </div>

        <div className="card">
          <div className="kpi-header">
            <span>Air Humidity</span>
            <Wind size={18} color="#8b5cf6" />
          </div>
          <div className="kpi-value">
            {latest?.humidity !== null && latest?.humidity !== undefined
              ? `${latest.humidity}%`
              : 'N/A'}
          </div>
          <div className="kpi-sub">
            Pump Status:{' '}
            <strong>{latest?.pumpState ? 'RUNNING (ON)' : 'IDLE (OFF)'}</strong>
          </div>
        </div>
      </section>

      {/* Chart + Controls */}
      <section className="grid-main">
        <div className="card">
          <h2 className="card-title">Moisture Trend Over Time</h2>
          <p className="card-subtitle">
            Real-time moisture percentage with alert threshold reference ({settings.moistureThreshold}%)
          </p>
          {chartData.length === 0 ? (
            <div className="empty-state">
              {loading
                ? 'Loading telemetry...'
                : 'No readings yet. Start the ESP32 or run python simulation/sensor_simulator.py.'}
            </div>
          ) : (
            <div style={{ width: '100%', height: 280 }}>
              <ResponsiveContainer>
                <LineChart data={chartData} margin={{ top: 10, right: 16, left: -12, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#334155" />
                  <XAxis dataKey="time" stroke="#94a3b8" fontSize={12} />
                  <YAxis domain={[0, 100]} stroke="#94a3b8" fontSize={12} unit="%" />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#0f172a',
                      borderColor: '#334155',
                      borderRadius: '8px',
                      color: '#f8fafc'
                    }}
                  />
                  <ReferenceLine
                    y={settings.moistureThreshold}
                    stroke="#ef4444"
                    strokeDasharray="4 4"
                    label={{ value: 'Alert Threshold', fill: '#fca5a5', fontSize: 11 }}
                  />
                  <Line
                    type="monotone"
                    dataKey="moisture"
                    stroke="#10b981"
                    strokeWidth={2.5}
                    dot={{ r: 3 }}
                    activeDot={{ r: 5 }}
                    isAnimationActive={false}
                  />
                </LineChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>

        <div className="card">
          <h2 className="card-title">Irrigation &amp; Alert Controls</h2>
          <p className="card-subtitle">Configure moisture alert threshold and relay pump</p>

          <div className="control-group">
            <div className="control-label">
              <span>Dry Alert Threshold</span>
              <strong>{thresholdDraft}%</strong>
            </div>
            <input
              type="range"
              min="10"
              max="80"
              value={thresholdDraft}
              onChange={(e) => setThresholdDraft(Number(e.target.value))}
              onMouseUp={(e) => handleThresholdSave(e.target.value)}
              onTouchEnd={(e) => handleThresholdSave(e.target.value)}
              className="range-input"
            />
            <button
              className="btn"
              style={{ marginTop: '10px', width: '100%', justifyContent: 'center' }}
              onClick={() => handleThresholdSave(thresholdDraft)}
              disabled={busyAction}
            >
              Apply Threshold ({thresholdDraft}%)
            </button>
          </div>

          <div className="control-group">
            <div className="control-label">
              <span>Manual Pump Control (Relay)</span>
              <strong>Mode: {settings.pumpCommand}</strong>
            </div>
            <div className="btn-group">
              <button
                className={`btn ${settings.pumpCommand === 'ON' ? 'btn-active' : ''}`}
                onClick={() => handlePumpCommand('ON')}
                disabled={busyAction}
              >
                <Power size={14} />
                ON
              </button>
              <button
                className={`btn ${settings.pumpCommand === 'OFF' ? 'btn-danger' : ''}`}
                onClick={() => handlePumpCommand('OFF')}
                disabled={busyAction}
              >
                OFF
              </button>
              <button
                className={`btn ${settings.pumpCommand === 'AUTO' ? 'btn-primary' : ''}`}
                onClick={() => handlePumpCommand('AUTO')}
                disabled={busyAction}
              >
                AUTO
              </button>
            </div>
          </div>

          <div className="kpi-sub" style={{ marginTop: '12px' }}>
            In <strong>AUTO</strong> mode, the ESP32 or simulator activates the pump below{' '}
            {settings.moistureThreshold}% and stops with hysteresis.
          </div>
        </div>
      </section>

      {/* Historical Readings Table */}
      <section className="card">
        <div className="table-header">
          <div>
            <h2 className="card-title">Historical Sensor Readings</h2>
            <p className="card-subtitle" style={{ marginBottom: 0 }}>
              Showing latest {readings.length} records from SQLite storage
            </p>
          </div>

          <select
            className="filter-select"
            value={sourceFilter}
            onChange={(e) => setSourceFilter(e.target.value)}
          >
            <option value="all">All Sources</option>
            <option value="real">Hardware Only</option>
            <option value="simulated">Simulated Only</option>
          </select>
        </div>

        <div className="table-wrapper">
          {readings.length === 0 ? (
            <div className="empty-state">No historical readings recorded yet.</div>
          ) : (
            <table>
              <thead>
                <tr>
                  <th>Timestamp</th>
                  <th>Device ID</th>
                  <th>Moisture</th>
                  <th>Raw ADC</th>
                  <th>Condition</th>
                  <th>Temp / Humidity</th>
                  <th>Pump</th>
                  <th>Source</th>
                </tr>
              </thead>
              <tbody>
                {readings.slice(0, 20).map((r) => (
                  <tr key={r.id}>
                    <td>{formatTime(r.timestamp)}</td>
                    <td>{r.deviceId}</td>
                    <td>
                      <strong>{r.moisture}%</strong>
                    </td>
                    <td>{r.rawValue ?? '—'}</td>
                    <td>
                      <span className={getConditionBadgeClass(r.condition)}>{r.condition}</span>
                    </td>
                    <td>
                      {r.temperature !== null ? `${r.temperature}°C` : '—'} /{' '}
                      {r.humidity !== null ? `${r.humidity}%` : '—'}
                    </td>
                    <td>{r.pumpState ? 'ON' : 'OFF'}</td>
                    <td>
                      <span className={`badge ${r.isSimulated ? 'badge-sim' : 'badge-hw'}`}>
                        {r.isSimulated ? 'SIMULATED' : 'HARDWARE'}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </section>
    </div>
  );
}
