# Public release progress

The repository includes country scan status and separate article timestamps, conservative story grouping, shareable story and filtered country views, news search, device-local saves and follows, a briefing, and public status and corrections pages. The collector and edge have a bounded read-only country route that the browser can use while loading the complete index. Older collectors fall back to the full feed.

- The 215-country production audit returned 11,293 articles and failed on Åland coverage. The public audit used read-only requests.
- On the captured real feed, the Central African Republic deportation cluster fell from 15 matched outlets to 4. The unrelated peacekeeping story became its own cluster. Scoring weights remain 45/25/20/10.
- The production build, typecheck, lint, and the local suite passed. Focused reader URL and proxy tests passed as well. In a mobile Chromium viewport, a reader found a country, used browser Back, retained saved stories across reload, and reopened a live story link in a fresh browser context. The same journey passed with WebGL disabled. A separate recorded-feed test held back the full response and confirmed that the compact response rendered real story records first.
- Release CI and the operations runbook record the repeatable release checks. [GitHub Actions](https://github.com/belowalo/Hemisphere-Herald/actions/workflows/release-checks.yml) runs these checks on pushes to main and on pull requests.
- Production rollout remains open. The collector requires end-to-end TLS and a staged rollout of the coverage and compact-route changes. Recheck Åland and country freshness after rollout.
- Public launch still needs physical-device and screen-reader verification, field performance data, and staged collector recovery and rollback. Durable story history, cross-device sync, outbound alerts, and staff moderation require supporting infrastructure.

See [release operations](release-operations.md), [defensive verification](release-defense-review.md), and [coverage scoring replay](coverage-signal-replay.md).
