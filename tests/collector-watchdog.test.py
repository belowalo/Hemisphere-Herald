"""Run with python3 tests/collector-watchdog.test.py (standard library only)."""
import importlib.util
from pathlib import Path
from types import SimpleNamespace
import unittest
from unittest.mock import MagicMock, patch

spec = importlib.util.spec_from_file_location(
    "watchdog", Path(__file__).resolve().parents[1] / "server" / "collector-watchdog.py"
)
watchdog = importlib.util.module_from_spec(spec)
spec.loader.exec_module(watchdog)


class WatchdogTests(unittest.TestCase):
    def run_watchdog(self, health=None, error=None, active="active", startup=False):
        with patch.object(watchdog.subprocess, "run") as run, \
             patch.object(watchdog.urllib.request, "urlopen") as urlopen, \
             patch.object(watchdog.time, "monotonic", return_value=1000), \
             patch.object(watchdog.json, "load", return_value=health):
            run.side_effect = [
                SimpleNamespace(stdout=active),
                SimpleNamespace(stdout="990000000" if startup else "100000000"),
                SimpleNamespace(returncode=0),
            ]
            urlopen.return_value = MagicMock()
            if error:
                urlopen.side_effect = error
            watchdog.main()
            return run.call_args_list, urlopen.call_count

    def test_healthy_recovering_server_is_not_restarted(self):
        calls, probes = self.run_watchdog({"collectorHealthy": True, "countryDataFresh": False})
        self.assertEqual(len(calls), 2)
        self.assertEqual(probes, 1)

    def test_stalled_or_unresponsive_server_is_restarted(self):
        for health, error in [({"collectorHealthy": False}, None), (None, TimeoutError("blocked event loop"))]:
            calls, _ = self.run_watchdog(health, error)
            self.assertEqual(calls[-1].args[0], ["systemctl", "try-restart", "worldpulse"])

    def test_intentional_stop_and_startup_are_respected(self):
        for active, startup, expected_calls in [("inactive", False, 1), ("active", True, 2)]:
            calls, probes = self.run_watchdog(active=active, startup=startup)
            self.assertEqual(len(calls), expected_calls)
            self.assertEqual(probes, 0)


if __name__ == "__main__":
    unittest.main()
