const API_BASE = '/api';

export async function fetchLatestStatus() {
  const res = await fetch(`${API_BASE}/readings/latest`);
  if (!res.ok) throw new Error(`Failed to fetch latest status (${res.status})`);
  return res.json();
}

export async function fetchReadings({ limit = 60, source = 'all' } = {}) {
  const params = new URLSearchParams({ limit: String(limit), source });
  const res = await fetch(`${API_BASE}/readings?${params.toString()}`);
  if (!res.ok) throw new Error(`Failed to fetch readings (${res.status})`);
  return res.json();
}

export async function updateSettings(payload) {
  const res = await fetch(`${API_BASE}/settings`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });
  if (!res.ok) throw new Error(`Failed to update settings (${res.status})`);
  return res.json();
}

export async function sendPumpCommand(command) {
  const res = await fetch(`${API_BASE}/pump`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ command })
  });
  if (!res.ok) throw new Error(`Failed to send pump command (${res.status})`);
  return res.json();
}

export function getCsvExportUrl(source = 'all') {
  return `${API_BASE}/readings/export?source=${encodeURIComponent(source)}`;
}
