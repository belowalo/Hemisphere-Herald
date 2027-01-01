#!/usr/bin/env python3
"""External supervisor: recover even if Node's event loop stops responding."""
import json
import subprocess
import time
import urllib.request


def main():
    service = subprocess.run(
        ["systemctl", "is-active", "worldpulse"], capture_output=True, text=True
    )
    # Respect an intentional stop; systemd Restart=always covers process exits.
    if service.stdout.strip() != "active":
        return
    started = subprocess.run(
        ["systemctl", "show", "worldpulse", "-p", "ActiveEnterTimestampMonotonic", "--value"],
        capture_output=True, text=True, check=True,
    )
    # A deliberate deployment restart needs time to bind its HTTP listener.
    if time.monotonic() - int(started.stdout.strip()) / 1_000_000 < 45:
        return
    try:
        with urllib.request.urlopen("http://127.0.0.1/healthz", timeout=20) as response:
            health = json.load(response)
        if health.get("collectorHealthy") is True:
            return
        reason = "country collector is stalled"
    except Exception as error:
        reason = str(error)
    print(json.dumps({"event": "external_collector_restart", "reason": reason}), flush=True)
    subprocess.run(["systemctl", "try-restart", "worldpulse"], check=True)


if __name__ == "__main__":
    main()
