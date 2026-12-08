import os
import sys
import unittest

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "simulation")))

import sensor_simulator as sim  # noqa: E402


class TestSensorSimulator(unittest.TestCase):
    def test_moisture_to_raw_adc_bounds(self):
        self.assertEqual(sim.moisture_to_raw_adc(0.0), sim.DRY_ADC_VALUE)
        self.assertEqual(sim.moisture_to_raw_adc(100.0), sim.WET_ADC_VALUE)
        # Clamping out-of-range inputs
        self.assertEqual(sim.moisture_to_raw_adc(-15.0), sim.DRY_ADC_VALUE)
        self.assertEqual(sim.moisture_to_raw_adc(120.0), sim.WET_ADC_VALUE)

    def test_build_payload_marks_simulated_true(self):
        payload = sim.build_payload("sim-esp32-01", 45.67, pump_state=True, sensor_error=False)
        self.assertEqual(payload["deviceId"], "sim-esp32-01")
        self.assertEqual(payload["moisture"], 45.7)
        self.assertTrue(payload["isSimulated"])
        self.assertTrue(payload["pumpState"])
        self.assertFalse(payload["sensorError"])
        self.assertIn("timestamp", payload)

    def test_build_payload_fault_mode(self):
        payload = sim.build_payload("sim-esp32-01", 0.0, pump_state=False, sensor_error=True)
        self.assertEqual(payload["rawValue"], 4095)
        self.assertTrue(payload["sensorError"])

    def test_post_reading_handles_unreachable_server(self):
        payload = sim.build_payload("sim-esp32-01", 50.0, pump_state=False)
        # Unused local port simulates Wi-Fi / backend disconnection
        result = sim.post_reading("http://127.0.0.1:59999", payload, timeout=0.5)
        self.assertIsNone(result)


if __name__ == "__main__":
    unittest.main()
