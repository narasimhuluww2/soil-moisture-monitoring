# IoT-Based Smart Soil Moisture Monitoring System

An end-to-end IoT monitoring and irrigation control platform built with **ESP32 (C/C++)**, **Node.js + Express**, **SQLite**, **React + Vite**, and a **Python Sensor Simulator** for hardware-free testing.

---

## 1. Project Overview

The **Smart Soil Moisture Monitoring System** continuously measures soil moisture levels, classifies soil health into actionable states (`DRY`, `MODERATE`, `WET`, or `ERROR`), raises low-moisture alerts when readings drop below a configurable threshold, and supports both automatic and manual water pump control via a relay module.

When physical ESP32 hardware is unavailable, the included Python simulator (`simulation/sensor_simulator.py`) streams realistic telemetry tagged with `isSimulated: true` so the full software stack can be demonstrated and tested end-to-end.

---

## 2. Problem Statement

Traditional plant watering relies on fixed schedules or guesswork, leading to:
- **Under-watering**, which stresses plants and reduces yield.
- **Over-watering**, which wastes water and causes root rot or nutrient leaching.
- **Lack of remote visibility** into soil conditions and historical trends.

---

## 3. Objectives

1. Measure soil moisture accurately using an analog sensor and 12-bit ADC filtering.
2. Calibrate raw ADC values into a 0–100% moisture scale and classify `DRY`, `MODERATE`, and `WET` conditions.
3. Transmit timestamped telemetry over Wi-Fi to a REST API with automatic reconnection and error handling.
4. Persist readings in SQLite and visualize live metrics, trends, alerts, and pump controls on a responsive React dashboard.
5. Provide a hardware-free simulation mode that clearly distinguishes simulated data from physical sensor readings.

---

## 4. Hardware Requirements

| Component | Specification / Role |
| :--- | :--- |
| **Microcontroller** | ESP32 DevKit v1 (built-in Wi-Fi + 12-bit ADC1) |
| **Soil Moisture Sensor** | Capacitive Soil Moisture Sensor v1.2 (corrosion-resistant) |
| **Relay Module (Optional)** | 1-Channel 5V Relay Module (Active-LOW) |
| **Water Pump (Optional)** | 5V–12V DC Submersible Mini Water Pump + external power supply |
| **Prototyping** | Breadboard and male-to-female / male-to-male jumper wires |
| **Power Supply** | 5V Micro-USB cable / power bank |

---

## 5. Software Requirements

- **Firmware:** Arduino IDE or PlatformIO (`WiFi.h`, `HTTPClient.h`, `ArduinoJson`)
- **Backend:** Node.js (v18+ / v20+), Express, `sql.js` (SQLite), `cors`
- **Frontend:** React 18, Vite, Recharts, Lucide Icons
- **Simulator:** Python 3.10+ (uses standard library only—zero `pip` dependencies)

---

## 6. Circuit Connection Diagram

![Circuit Diagram](docs/circuit_diagram.png)

### Pin Mapping Summary

| Component Pin | ESP32 Pin | Purpose |
| :--- | :--- | :--- |
| Sensor `VCC` | `GPIO 25` | Switched excitation power (prevents probe corrosion) |
| Sensor `GND` | `GND` | Common ground |
| Sensor `AOUT` | `GPIO 34` | 12-bit analog input (`ADC1_CH6`, Wi-Fi safe) |
| Relay `IN` | `GPIO 26` | Digital output to switch water pump |
| Relay `VCC` / `GND` | `VIN (5V)` / `GND` | Relay coil power |

---

## 7. System Architecture

![System Architecture](docs/architecture.png)

### Data Flow
`Soil Moisture Sensor → ESP32 → Wi-Fi → REST API → SQLite Database → Web Dashboard`

1. **Soil Moisture Sensor:** Outputs an analog voltage inversely proportional to volumetric water content.
2. **ESP32 Microcontroller (`firmware/soil_moisture.ino`):**
   - Powers the sensor briefly via `GPIO 25`, averages 10 ADC samples (trimmed mean), and converts raw ADC (`DRY=3200`, `WET=1300`) to `0–100%`.
   - Detects disconnected/shorted probes (`raw < 100` or `raw > 4050`).
   - Controls the relay pump with hysteresis and a 15-second safety cutoff.
   - Reconnects Wi-Fi automatically and posts JSON payloads with NTP UTC timestamps.
3. **REST API Backend (`backend/`):**
   - Built with Express (`server.js`, `routes/readings.js`, `routes/control.js`).
   - Validates incoming payloads, classifies soil condition, evaluates threshold alerts, and returns active pump commands (`ON`, `OFF`, `AUTO`).
4. **SQLite Database (`backend/db.js`):**
   - Stores historical readings and persistent threshold/pump settings in `backend/data/soil_moisture.db`.
5. **React Web Dashboard (`frontend/`):**
   - Polls `/api/readings/latest` and `/api/readings` every 3 seconds.
   - Displays live moisture %, condition badge, temperature/humidity fields, Recharts trend line, low-moisture alert banner, manual pump controls, device online/offline status, and CSV export.
6. **Python Simulator (`simulation/sensor_simulator.py`):**
   - Emulates soil drying/watering cycles and sends payloads marked `isSimulated: true`.

---

## 8. Working Principle

1. Every 5 seconds, the ESP32 samples the soil sensor and computes a noise-filtered moisture percentage.
2. To avoid redundant network traffic, it pushes readings when moisture changes by `>= 1.5%` or when the 30-second heartbeat interval elapses.
3. The backend stores each reading in SQLite and responds with the current `pumpCommand` (`AUTO`, `ON`, or `OFF`) and `moistureThreshold`.
4. The React dashboard visualizes the live state and lets the user adjust thresholds, override the pump, filter hardware vs. simulated records, or export history to CSV.

---

## 9. Setup & Execution Commands

### A. Start the Backend Server
```bash
cd backend
npm install
npm start
```
The API runs on `http://localhost:5000`.

### B. Start the React Dashboard
```bash
cd frontend
npm install
npm run dev
```
Open `http://localhost:5173` in your browser.

### C. Run the Sensor Simulator (No Hardware Required)
```bash
# Normal drying + auto-irrigation cycle
python simulation/sensor_simulator.py --interval 3

# Force dry alert scenario
python simulation/sensor_simulator.py --mode dry --count 10

# Force sensor fault scenario
python simulation/sensor_simulator.py --mode fault --count 5
```

### D. Flash Physical ESP32 Hardware (Optional)
1. Open `firmware/soil_moisture.ino` in Arduino IDE.
2. Install **ArduinoJson** from Library Manager and select **ESP32 Dev Module**.
3. Update `WIFI_SSID`, `WIFI_PASSWORD`, and `SERVER_BASE_URL` (your PC's local IP).
4. Upload to the ESP32 and monitor serial output at `115200` baud.

---

## 10. Testing & Verification

### Running Automated Tests
```bash
# 1. Backend REST API & SQLite integration tests
cd backend
npm test

# 2. Python simulator unit tests
cd ..
python -m unittest discover -s tests -v

# 3. Frontend production build check
cd frontend
npm run build
```

### Observed Test Results
- **Backend API Suite (`tests/api.test.js`):** 7/7 tests passed (health check, `DRY`/`MODERATE`/`WET` classification, `sensorError` fault handling, payload validation, threshold updates, manual pump commands, device status, and CSV export).
- **Simulator Unit Suite (`tests/test_simulator.py`):** 4/4 tests passed (ADC calibration bounds, `isSimulated: true` payload tagging, fault mode, and unreachable-server error handling).
- **End-to-End Integration:** Verified live `server.js` + `sensor_simulator.py` streaming 4 readings into SQLite and querying `/api/readings/latest`.
- **Frontend Build:** `vite build` succeeded cleanly.
- **Hardware Note:** Physical ESP32 + soil probe wiring was **not** executed on live hardware in this environment; hardware behavior is implemented in `firmware/soil_moisture.ino` and mirrored via the Python simulator.

---

## 11. Limitations & Future Enhancements

### Limitations
- Single-node architecture (one active threshold configuration shared globally).
- Local HTTP (unencrypted) suitable for LAN demos; production deployments should use HTTPS/MQTT with TLS.
- Capacitive sensors still require per-soil-type calibration (`DRY_ADC_VALUE` / `WET_ADC_VALUE`).

### Future Enhancements
- MQTT broker integration (Mosquitto) with WebSocket push updates to the dashboard.
- Multi-zone / multi-plant profiles with per-device thresholds.
- Weather API integration to skip irrigation before rainfall.
- Deep-sleep battery optimization on ESP32 for solar-powered field nodes.

---

## 12. Individual Contribution

As the sole developer on this project, I designed and implemented:
- **Embedded Firmware (`firmware/soil_moisture.ino`):** ADC trimmed-mean filtering, switched sensor excitation, fault detection, hysteresis pump control with safety cutoff, and resilient Wi-Fi/HTTP telemetry.
- **Backend API & Storage (`backend/`):** Express REST endpoints, input validation, threshold classification, SQLite persistence, and CSV export.
- **Frontend Dashboard (`frontend/`):** Responsive React UI with live KPIs, Recharts trend visualization, interactive threshold slider, manual pump controls, and hardware/simulated source filtering.
- **Simulation & Automated Testing (`simulation/`, `tests/`):** Hardware-free Python telemetry simulator and automated test suites for API and simulator logic.

---

## 13. Screenshots

Place captured dashboard screenshots in `docs/screenshots/` (for example, `docs/screenshots/dashboard.png`) after running the backend, frontend, and simulator locally.

---

## 14. GitHub Publishing Instructions

```bash
cd soil-moisture-monitoring
git init
git add .
git commit -m "Initial commit: Smart Soil Moisture Monitoring System"
git branch -M main
git remote add origin https://github.com/<your-username>/soil-moisture-monitoring.git
git push -u origin main
```
