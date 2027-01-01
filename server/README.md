# Hemisphere Herald live server

This service continuously rotates through every country in `public/countries.geojson`, refreshes the global feed every five minutes, and atomically persists last-known-good records for restart recovery. The public `world-live` endpoint remains unavailable until every country has been attempted once, so the website never switches to a partially bootstrapped server.

The Oracle deployment runs as a restricted system user under `systemd`. It exposes `GET /api/live-news?scope=world-live`, `GET /api/diagnostics/world`, and `GET /healthz`; clicking a country in the website never starts provider work. Each country refresh expands the five leading events plus one rotating event with focused topic searches. A thin first pass automatically expands across additional search feeds when fewer than five distinct matching publishers are found, and the ready-to-read world feed retains up to five sources per priority event.

Provider deadlines cover both requests and response bodies, with explicit promise deadlines in addition to network cancellation. Each country has a two-minute watchdog deadline; three minutes without country progress or an unexpected collector-loop exit terminates the process for systemd recovery. The external `worldpulse-watchdog.timer` probes every minute and recovers an unresponsive event loop as well. It respects an intentionally stopped service. Persisted last-good data survives restarts. Health reports `recovering` while country scans are older than two hours; global timestamps do not determine country freshness.

Install the watchdog script under `/opt/worldpulse/server/` and its service/timer units under `/etc/systemd/system/`, then run `systemctl daemon-reload` and `systemctl enable --now worldpulse-watchdog.timer`. The collector service must retain `Restart=always`.

Use the [release operations guide](../docs/release-operations.md) to verify collector progress, country freshness, origin HTTPS, and recovery in staging.
