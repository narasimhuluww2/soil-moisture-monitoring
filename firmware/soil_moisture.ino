/*
 * ============================================================================
 * Smart Soil Moisture Monitoring System - ESP32 Firmware
 * ============================================================================
 * Description:
 *   Reads analog soil moisture levels from a capacitive/resistive sensor,
 *   applies multi-sample averaging to reduce ADC noise, maps raw readings to
 *   a calibrated moisture percentage (0-100%), classifies soil condition
 *   (DRY, MODERATE, WET), detects sensor faults, controls an optional relay
 *   water pump, and transmits JSON telemetry over Wi-Fi to a REST API.
 *
 * Hardware Connections (ESP32 DevKit v1):
 *   - Soil Moisture Sensor AOUT -> GPIO 34 (ADC1_CH6, input-only)
 *   - Soil Moisture Sensor VCC  -> GPIO 25 (switched power to prevent corrosion)
 *                                  or 3.3V continuous
 *   - Soil Moisture Sensor GND  -> GND
 *   - Relay Module IN (Pump)    -> GPIO 26 (Active LOW or HIGH; configurable)
 *   - Status LED (Built-in)     -> GPIO 2
 *
 * Note:
 *   If physical hardware is unavailable, use simulation/sensor_simulator.py
 *   to stream realistic simulated readings to the backend.
 * ============================================================================
 */

#include <WiFi.h>
#include <HTTPClient.h>
#include <ArduinoJson.h>
#include <time.h>

// ============================================================================
// 1. CONFIGURATION - Update these values for your network & calibration
// ============================================================================

// Wi-Fi Credentials
const char* WIFI_SSID     = "YOUR_WIFI_SSID";
const char* WIFI_PASSWORD = "YOUR_WIFI_PASSWORD";

// Backend REST API Endpoints (replace with your host machine's local IP)
const char* SERVER_BASE_URL = "http://192.168.1.100:5000";
const char* DEVICE_ID       = "esp32-garden-01";

// Pin Definitions
const int SOIL_SENSOR_PIN   = 34;  // ADC1 channel (safe to use alongside Wi-Fi)
const int SENSOR_POWER_PIN  = 25;  // Powers sensor only during measurement
const int RELAY_PUMP_PIN    = 26;  // Relay control pin for water pump
const int STATUS_LED_PIN    = 2;   // Built-in LED on most ESP32 boards

// Relay Logic (most 5V relay modules are Active LOW; set false if Active HIGH)
const bool RELAY_ACTIVE_LOW = true;

// Sensor Calibration Values (12-bit ESP32 ADC: 0 - 4095)
// Measure DRY_VALUE in open air and WET_VALUE in a cup of water.
const int DRY_ADC_VALUE = 3200;    // Raw ADC value in completely dry soil/air
const int WET_ADC_VALUE = 1300;    // Raw ADC value in saturated/wet soil

// Fault Detection Bounds (values outside indicate disconnected/shorted probe)
const int SENSOR_MIN_VALID_ADC = 100;
const int SENSOR_MAX_VALID_ADC = 4050;

// Moisture Thresholds (%)
const float DRY_THRESHOLD_PCT      = 30.0;  // Below 30% -> DRY + Alert
const float WET_THRESHOLD_PCT      = 70.0;  // Above 70% -> WET; 30-70% -> MODERATE
const float MOISTURE_CHANGE_DELTA  = 1.5;   // Minimum % change for immediate push

// Timing Intervals (non-blocking millis)
const unsigned long SAMPLE_INTERVAL_MS     = 5000;   // Read sensor every 5 seconds
const unsigned long HEARTBEAT_INTERVAL_MS  = 30000;  // Force push at least every 30s
const unsigned long WIFI_RETRY_INTERVAL_MS = 10000;  // Retry Wi-Fi every 10s
const unsigned long MAX_PUMP_RUN_MS        = 15000;  // Safety cutoff: 15s max continuous run

// NTP Time Configuration (UTC)
const char* NTP_SERVER = "pool.ntp.org";

// ============================================================================
// 2. GLOBAL STATE
// ============================================================================

unsigned long lastSampleTime    = 0;
unsigned long lastPushTime      = 0;
unsigned long lastWifiRetryTime = 0;
unsigned long pumpStartTime     = 0;

float lastReportedMoisture      = -1.0;
bool  pumpActive                = false;
bool  autoIrrigationEnabled     = true;
bool  manualPumpOverride        = false;

// ============================================================================
// 3. HELPER FUNCTIONS
// ============================================================================

/**
 * Controls the relay pin while respecting Active-LOW or Active-HIGH hardware.
 */
void setPumpState(bool turnOn) {
  if (turnOn && !pumpActive) {
    pumpStartTime = millis();
  }
  pumpActive = turnOn;

  int pinLevel = RELAY_ACTIVE_LOW ? (turnOn ? LOW : HIGH) : (turnOn ? HIGH : LOW);
  digitalWrite(RELAY_PUMP_PIN, pinLevel);
  Serial.printf("[PUMP] State changed -> %s\n", turnOn ? "ON" : "OFF");
}

/**
 * Connects to Wi-Fi with a bounded wait and configures NTP time sync.
 */
void connectToWiFi() {
  if (WiFi.status() == WL_CONNECTED) {
    return;
  }

  Serial.printf("[WIFI] Connecting to %s", WIFI_SSID);
  WiFi.mode(WIFI_STA);
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);

  unsigned long startAttempt = millis();
  while (WiFi.status() != WL_CONNECTED && millis() - startAttempt < 10000) {
    delay(250);
    Serial.print(".");
  }

  if (WiFi.status() == WL_CONNECTED) {
    Serial.printf("\n[WIFI] Connected! IP: %s\n", WiFi.localIP().toString().c_str());
    configTime(0, 0, NTP_SERVER);
  } else {
    Serial.println("\n[WIFI] Connection timed out. Will retry automatically.");
  }
}

/**
 * Returns an ISO-8601 UTC timestamp string using NTP time, or uptime fallback.
 */
String getIsoTimestamp() {
  struct tm timeinfo;
  if (getLocalTime(&timeinfo, 100)) {
    char buffer[30];
    strftime(buffer, sizeof(buffer), "%Y-%m-%dT%H:%M:%SZ", &timeinfo);
    return String(buffer);
  }
  // Fallback if NTP hasn't synced yet; backend will also accept/normalize timestamps
  return "";
}

/**
 * Reads the soil moisture sensor multiple times and returns the trimmed mean
 * to filter out high-frequency ADC noise.
 */
int readFilteredAdc(int samples = 10) {
  // Power on sensor briefly to avoid electrochemical probe corrosion
  digitalWrite(SENSOR_POWER_PIN, HIGH);
  delay(20);  // Allow sensor output to stabilize

  long sum = 0;
  int minVal = 4096;
  int maxVal = -1;

  for (int i = 0; i < samples; i++) {
    int reading = analogRead(SOIL_SENSOR_PIN);
    sum += reading;
    if (reading < minVal) minVal = reading;
    if (reading > maxVal) maxVal = reading;
    delay(10);
  }

  digitalWrite(SENSOR_POWER_PIN, LOW);

  // Drop highest and lowest sample if enough samples were collected
  if (samples >= 5) {
    sum -= (minVal + maxVal);
    return (int)(sum / (samples - 2));
  }
  return (int)(sum / samples);
}

/**
 * Converts a raw ADC value into a clamped moisture percentage (0.0 - 100.0).
 */
float calculateMoisturePercent(int rawAdc) {
  float pct = 100.0f * (float)(DRY_ADC_VALUE - rawAdc) / (float)(DRY_ADC_VALUE - WET_ADC_VALUE);
  if (pct < 0.0f) pct = 0.0f;
  if (pct > 100.0f) pct = 100.0f;
  return pct;
}

/**
 * Classifies soil condition based on configured thresholds.
 */
String classifySoilCondition(float moisturePct, bool sensorError) {
  if (sensorError) return "ERROR";
  if (moisturePct < DRY_THRESHOLD_PCT) return "DRY";
  if (moisturePct <= WET_THRESHOLD_PCT) return "MODERATE";
  return "WET";
}

/**
 * Sends sensor telemetry to the backend REST API and processes pump commands
 * returned in the JSON response.
 */
bool postReadingToApi(
  int rawAdc,
  float moisturePct,
  const String& condition,
  bool alert,
  bool sensorError
) {
  if (WiFi.status() != WL_CONNECTED) {
    Serial.println("[API] Skipped POST: Wi-Fi disconnected.");
    return false;
  }

  HTTPClient http;
  String endpoint = String(SERVER_BASE_URL) + "/api/readings";
  http.begin(endpoint);
  http.addHeader("Content-Type", "application/json");
  http.setTimeout(5000);

  StaticJsonDocument<384> payload;
  payload["deviceId"]    = DEVICE_ID;
  payload["moisture"]    = round(moisturePct * 10.0) / 10.0;
  payload["rawValue"]    = rawAdc;
  payload["condition"]   = condition;
  payload["alert"]       = alert;
  payload["pumpState"]   = pumpActive;
  payload["sensorError"] = sensorError;
  payload["isSimulated"] = false;

  String isoTime = getIsoTimestamp();
  if (isoTime.length() > 0) {
    payload["timestamp"] = isoTime;
  }

  String requestBody;
  serializeJson(payload, requestBody);

  int httpCode = http.POST(requestBody);

  if (httpCode > 0) {
    String responseBody = http.getString();
    Serial.printf("[API] POST %d -> %s\n", httpCode, responseBody.c_str());

    // Check if backend returned a manual pump command
    StaticJsonDocument<256> resDoc;
    DeserializationError err = deserializeJson(resDoc, responseBody);
    if (!err && resDoc.containsKey("pumpCommand")) {
      const char* cmd = resDoc["pumpCommand"];
      if (strcmp(cmd, "ON") == 0) {
        manualPumpOverride = true;
        setPumpState(true);
      } else if (strcmp(cmd, "OFF") == 0) {
        manualPumpOverride = false;
        setPumpState(false);
      }
    }

    http.end();
    return (httpCode >= 200 && httpCode < 300);
  } else {
    Serial.printf("[API] POST failed: %s\n", http.errorToString(httpCode).c_str());
    http.end();
    return false;
  }
}

// ============================================================================
// 4. ARDUINO LIFECYCLE (setup / loop)
// ============================================================================

void setup() {
  Serial.begin(115200);
  delay(500);
  Serial.println("\n=== Smart Soil Moisture Monitoring System (ESP32) ===");

  pinMode(SENSOR_POWER_PIN, OUTPUT);
  digitalWrite(SENSOR_POWER_PIN, LOW);

  pinMode(RELAY_PUMP_PIN, OUTPUT);
  setPumpState(false);

  pinMode(STATUS_LED_PIN, OUTPUT);
  digitalWrite(STATUS_LED_PIN, LOW);

  // Configure 12-bit ADC attenuation for full 0 - 3.3V range
  analogReadResolution(12);
  analogSetAttenuation(ADC_11db);

  connectToWiFi();
}

void loop() {
  unsigned long now = millis();

  // 1. Automatic Wi-Fi Reconnection
  if (WiFi.status() != WL_CONNECTED) {
    digitalWrite(STATUS_LED_PIN, LOW);
    if (now - lastWifiRetryTime >= WIFI_RETRY_INTERVAL_MS) {
      lastWifiRetryTime = now;
      connectToWiFi();
    }
  } else {
    digitalWrite(STATUS_LED_PIN, HIGH);
  }

  // 2. Safety Cutoff for Water Pump (prevents flooding on sensor failure)
  if (pumpActive && (now - pumpStartTime >= MAX_PUMP_RUN_MS)) {
    Serial.println("[SAFETY] Max pump runtime reached. Turning pump OFF.");
    manualPumpOverride = false;
    setPumpState(false);
  }

  // 3. Periodic Non-Blocking Sensor Sampling
  if (now - lastSampleTime >= SAMPLE_INTERVAL_MS) {
    lastSampleTime = now;

    int rawAdc = readFilteredAdc(10);
    bool sensorError = (rawAdc < SENSOR_MIN_VALID_ADC || rawAdc > SENSOR_MAX_VALID_ADC);
    float moisturePct = sensorError ? 0.0f : calculateMoisturePercent(rawAdc);
    String condition  = classifySoilCondition(moisturePct, sensorError);
    bool alert        = (!sensorError && moisturePct < DRY_THRESHOLD_PCT);

    Serial.printf(
      "[SENSOR] Raw: %d | Moisture: %.1f%% | Condition: %s | Error: %s | Alert: %s\n",
      rawAdc,
      moisturePct,
      condition.c_str(),
      sensorError ? "YES" : "NO",
      alert ? "LOW_MOISTURE" : "NONE"
    );

    // Automatic irrigation logic (disabled if sensor has an error)
    if (sensorError) {
      if (pumpActive) setPumpState(false);
    } else if (!manualPumpOverride && autoIrrigationEnabled) {
      if (moisturePct < DRY_THRESHOLD_PCT && !pumpActive) {
        setPumpState(true);
      } else if (moisturePct >= (DRY_THRESHOLD_PCT + 10.0f) && pumpActive) {
        // Hysteresis (+10%) avoids rapid relay chattering
        setPumpState(false);
      }
    }

    // Push only when moisture changes meaningfully or heartbeat interval elapses
    bool significantChange = (lastReportedMoisture < 0.0f) ||
                             (fabs(moisturePct - lastReportedMoisture) >= MOISTURE_CHANGE_DELTA);
    bool heartbeatDue      = (now - lastPushTime >= HEARTBEAT_INTERVAL_MS);

    if (significantChange || heartbeatDue || sensorError) {
      if (postReadingToApi(rawAdc, moisturePct, condition, alert, sensorError)) {
        lastReportedMoisture = moisturePct;
        lastPushTime = now;
      }
    }
  }
}
