# Hemisphere Herald release operations

## Check a candidate release

Run these checks from the repository root with Node.js 22 and Python 3.13. The GitHub workflow runs the same checks on pull requests and pushes to `main`, with a read-only repository token. Its optional production audit runs on manual dispatch. [GitHub Node.js build and test guide](https://docs.github.com/en/actions/tutorials/build-and-test-code/nodejs)

```sh
npm ci
npm ci --prefix server
npm run typecheck
npm run lint
npm test
python -B tests/collector-watchdog.test.py
npm audit --omit=dev --audit-level=high
npm audit --prefix server --omit=dev --audit-level=high
npm run build
```

Use `npm ci` in a clean checkout or with local preview processes stopped. Unit and watchdog checks use controlled inputs. The historical score replay and network country tests require explicit configuration. For scoring changes, follow the [captured feed replay procedure](coverage-signal-replay.md) and record the capture timestamp and scoring weights.

Record the exact revision, including any uncommitted changes, and the preview URL. Verify country selection, story and source links, and the non-WebGL reader path in a fresh browser session. Record any coverage gaps, skipped checks, and unverified release requirements separately from passes.

## Verify the collector and country data

The Workers URL terminates browser HTTPS and proxies the complete world feed and world diagnostics to Oracle using `WORLD_PULSE_ORIGIN`. The collector serves `/healthz` directly. Use the edge diagnostics for public coverage checks and direct health for collector progress.

```sh
curl --fail --silent --show-error --max-time 10 \
  https://hemisphere-herald.belowalo2005.workers.dev/api/diagnostics/world
```

- A `200` confirms the diagnostics endpoint returned a response. Check `status`, `collectorHealthy`, `countryDataFresh`, `staleCountries`, `missingInhabitedCountries`, and the bootstrap result independently. The diagnostics endpoint returns `200` for a degraded feed as well.
- At collector `/healthz`, `bootstrapping` means the first country cycle is incomplete. `recovering` means the process is making progress while country records are still stale. `stalled` returns `503` and is a recovery signal. The watchdog respects an operator-requested stop.
- Compare per-country scan timestamps across collector cycles and compare article publication times separately from the global timestamp. In the candidate collector feed, `coverage.lastCheckedAt` is the most recent scan attempt, the country record’s `generatedAt` represents its successful scan, `coverage.latestArticleAt` is the most recent available article date, and `coverage.scanStatus` and `coverage.usingRetainedArticles` explain partial coverage or retained reporting. Older collector responses can omit `coverage`. In that case, use the timestamps the response provides and record unknown scan details. Use the map directory and expected-empty entries to distinguish sparse coverage from missing collection.
- In the local test harness, simulate provider timeouts, incomplete initial coverage, and stale records from the persisted-state boundary. In staging, look for `collector_watchdog_restart` or `external_collector_restart` when exercising recovery, then confirm fresh country progress returns while last-good articles remain available. Capture observations before and after a restart. Preserve the existing persisted file for diagnosis.

Run the all-country gate as an explicit release check from a POSIX shell. For PowerShell, set `$env:WORLD_PULSE_LIVE_QA='1'` before running the same `npm exec` command. The test makes read-only HTTP requests against its documented public default. Review reported failures before promoting a release.

```sh
WORLD_PULSE_LIVE_QA=1 npm exec -- vitest run tests/live-country-integrity.network.test.ts
```

## Complete and confirm origin HTTPS

The checked-in `WORLD_PULSE_ORIGIN` uses HTTP. On December 13, 2026 Toronto time, the configured Oracle host returned `200` over HTTP at `/healthz`. A direct port 443 connection timed out before certificate verification, while the public Worker diagnostics returned `200` over HTTPS. Treat the collector connection as an open release blocker. Validate the Worker-to-origin hop independently from edge HTTPS.

1. Prepare an authorized staging collector hostname with a publicly trusted certificate whose names match that hostname. Put an HTTPS listener or TLS-terminating reverse proxy in front of the collector. Preserve `/healthz`, `/api/diagnostics/world`, and `/api/live-news?scope=world-live`. Restrict the collector's backend listener to the intended proxy network or host through the deployment configuration.
2. From outside the collector host, verify the HTTPS listener, certificate chain, and hostname without disabling TLS checks. Confirm both diagnostics and the streamed world response. Keep origin health and public diagnostics limited to operational summaries. Handle staff telemetry through infrastructure access controls.
3. Point the staging Worker’s `WORLD_PULSE_ORIGIN` at the verified HTTPS URL. Check a deployed staging response and verify the configured origin scheme independently from the browser URL. Verify that timeouts fail predictably and country freshness remains visible. Promote the production binding only through the approved rollout. See the [Cloudflare Worker fetch documentation](https://developers.cloudflare.com/workers/runtime-apis/fetch/).

## Recovery and rollback

Before deploying, record the existing Worker version, the collector revision and unit settings, the origin binding, and the location of the last-good data. Verify the staging collector and staging Worker as a compatible pair. Preserve a copy of the persisted data before any planned schema or collector migration.

For a Worker-only regression, select the recorded previous version using the Cloudflare dashboard or the documented rollback command. Check that its bindings, asset paths, and expected feed contract still agree with the active collector. For a collector regression, restore the recorded compatible application revision and unit settings. Keep last-good data available and use the previous data copy only when a compatibility problem requires it. Re-run the same health, diagnostics, all-country and browser checks after the rollback. [Cloudflare rollback documentation](https://developers.cloudflare.com/workers/versions-and-deployments/rollbacks/)

See the [defensive verification record](release-defense-review.md) for observed production behavior and the candidate’s security and monitoring gaps.
