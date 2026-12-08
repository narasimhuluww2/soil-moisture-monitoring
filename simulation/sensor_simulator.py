"""
Smart Soil Moisture Sensor Simulator
====================================
Simulates an ESP32 node streaming soil moisture, raw ADC values, temperature,
and humidity to the REST API backend when physical hardware is unavailable.

All readings sent by this script are explicitly marked with `isSimulated: true`
so the dashboard and CSV exports clearly distinguish them from real hardware.

Usage:
  python sensor_simulator.py
  python sensor_simulator.py --url http://localhost:5000 --interval 3 --count 10
  python sensor_simulator.py --mode dry --count 5
"""

import argparse
from datetime import datetime, timezone
import json
import random
import time
import urllib.error
import urllib.request

DRY_ADC_VALUE = 3200
WET_ADC_VALUE = 1300


def moisture_to_raw_adc(moisture_pct: float) -> int:
    """Converts moisture percentage (0-100) back to an equivalent 12-bit ESP32 ADC value."""
    clamped = max(0.0, min(100.0, moisture_pct))
    raw = DRY_ADC_VALUE - (clamped / 100.0) * (DRY_ADC_VALUE - WET_ADC_VALUE)
    return int(round(raw))


def build_payload(
    device_id: str,
    moisture: float,
    pump_state: bool,
    sensor_error: bool = False,
) -> dict:
    """Constructs a telemetry JSON payload matching the ESP32 firmware schema."""
    raw_adc = 4095 if sensor_error else moisture_to_raw_adc(moisture)
    temperature = round(random.uniform(23.5, 31.0), 1)
    humidity = round(random.uniform(45.0, 72.0), 1)

    return {
        "deviceId": device_id,
        "moisture": round(moisture, 1),
        "rawValue": raw_adc,
        "temperature": temperature,
        "humidity": humidity,
        "pumpState": pump_state,
        "sensorError": sensor_error,
        "isSimulated": True,
        "timestamp": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
    }


def post_reading(server_url: str, payload: dict, timeout: float = 5.0) -> dict | None:
    """Sends a POST request to /api/readings and returns the parsed JSON response."""
    endpoint = f"{server_url.rstrip('/')}/api/readings"
    data = json.dumps(payload).encode("utf-8")
    req = urllib.request.Request(
        endpoint,
        data=data,
        headers={"Content-Type": "application/json"},
        method="POST",
    )

    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            body = resp.read().decode("utf-8")
            return json.loads(body)
    except urllib.error.HTTPError as err:
        print(f"[SIM][HTTP ERROR] {err.code}: {err.read().decode('utf-8', errors='ignore')}")
    except urllib.error.URLError as err:
        print(f"[SIM][NETWORK ERROR] Could not reach {endpoint}: {err.reason}")
    except Exception as err:  # noqa: BLE001
        print(f"[SIM][ERROR] Unexpected failure: {err}")
    return None


def run_simulation(
    server_url: str,
    device_id: str,
    interval: float,
    count: int,
    mode: str,
) -> int:
    """Runs the simulation loop for `count` iterations (0 = infinite)."""
    moisture = 52.0 if mode == "normal" else (18.0 if mode == "dry" else 82.0)
    pump_active = False
    pump_command = "AUTO"
    threshold = 30.0
    sent_ok = 0
    iteration = 0

    print(f"=== Soil Moisture Simulator Started (mode={mode}, device={device_id}) ===")
    print(f"Target API: {server_url} | Interval: {interval}s | Simulated flag: TRUE\n")

    try:
        while count == 0 or iteration < count:
            iteration += 1
            sensor_error = mode == "fault"

            if mode == "normal":
                if pump_active:
                    moisture = min(85.0, moisture + random.uniform(4.5, 8.0))
                else:
                    moisture = max(10.0, moisture - random.uniform(1.5, 3.5))
            elif mode == "dry":
                moisture = max(5.0, min(28.0, moisture + random.uniform(-2.0, 1.5)))
            elif mode == "wet":
                moisture = max(72.0, min(98.0, moisture + random.uniform(-1.5, 2.0)))

            payload = build_payload(
                device_id=device_id,
                moisture=0.0 if sensor_error else moisture,
                pump_state=False if sensor_error else pump_active,
                sensor_error=sensor_error,
            )

            response = post_reading(server_url, payload)
            if response and response.get("success"):
                sent_ok += 1
                pump_command = response.get("pumpCommand", "AUTO")
                threshold = float(response.get("moistureThreshold", 30.0))
                reading = response["reading"]

                # Follow backend pump command or AUTO hysteresis
                if sensor_error:
                    pump_active = False
                elif pump_command == "ON":
                    pump_active = True
                elif pump_command == "OFF":
                    pump_active = False
                else:
                    if moisture < threshold:
                        pump_active = True
                    elif moisture >= threshold + 15.0:
                        pump_active = False

                print(
                    f"[SIM #{iteration}] Moisture={reading['moisture']}% "
                    f"(ADC={reading['rawValue']}) | Condition={reading['condition']} | "
                    f"Pump={'ON' if pump_active else 'OFF'} ({pump_command}) | "
                    f"Simulated=True"
                )
            else:
                print(f"[SIM #{iteration}] Failed to deliver reading. Retrying after {interval}s...")

            if count == 0 or iteration < count:
                time.sleep(interval)
    except KeyboardInterrupt:
        print("\n[SIM] Stopped by user.")

    return sent_ok


def main() -> None:
    parser = argparse.ArgumentParser(description="Simulate ESP32 soil moisture telemetry.")
    parser.add_argument("--url", default="http://localhost:5000", help="Backend API base URL")
    parser.add_argument("--device-id", default="sim-esp32-01", help="Simulated device ID")
    parser.add_argument("--interval", type=float, default=3.0, help="Seconds between readings")
    parser.add_argument("--count", type=int, default=0, help="Number of readings (0 = continuous)")
    parser.add_argument(
        "--mode",
        choices=["normal", "dry", "wet", "fault"],
        default="normal",
        help="Simulation scenario",
    )
    args = parser.parse_args()

    run_simulation(
        server_url=args.url,
        device_id=args.device_id,
        interval=args.interval,
        count=args.count,
        mode=args.mode,
    )


if __name__ == "__main__":
    main()
