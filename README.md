# Hemisphere Herald

Explore news across **215 mapped countries and territories** on a 3D globe. Select a country to see its leading stories, compare publication times, and open the original reporting. Each country’s color shows the topic with the strongest coverage.

[**Open the live globe**](https://hemisphere-herald.belowalo2005.workers.dev/) · [Architecture](docs/architecture.md) · [Scoring study](docs/coverage-signal-replay.md) · [Release checks](https://github.com/belowalo/Hemisphere-Herald/actions/workflows/release-checks.yml)

[![Hemisphere Herald globe artwork showing illuminated cities and connections across continents](public/og-globe.png)](https://hemisphere-herald.belowalo2005.workers.dev/)

## When six headlines tell one story

Six publishers carried a Tahiti travel story with overlapping excerpts. Counting each publisher separately inflated the coverage score. Grouping the shared text as one likely reporting origin brought the score **from 61 to 26**.

That example comes from a [replay of 3,529 matched country and event pairs](docs/coverage-signal-replay.md). The [scoring model](docs/news-signal-scoring.md) weights estimated reporting origins (45%), sustained coverage (25%), freshness (20%), and countries named in the headline (10%).

A high score means the available feeds show broad or sustained coverage. It cannot establish accuracy or editorial independence. Feeds vary by region, and automated grouping can merge unrelated stories.

## How a headline reaches the globe

| Stage | Implementation |
| --- | --- |
| Collect | A [TypeScript service](server/) scans country feeds in the background and refreshes global headlines every five minutes. It keeps recent results available during temporary provider outages. |
| Deliver | A [Cloudflare Worker](worker/live-news.ts) serves the index through the site’s own domain. Selecting a country can use cached results without starting a new search across publishers. |
| Rank | The [news processor](lib/live-news.ts) groups related headlines and [scores coverage](lib/scoring.ts) using feed metadata. |
| Explore | [React and MapLibre](components/world-map-maplibre.tsx) draw country boundaries, capital markers and connections for selected stories. Capitals provide geographic context and may be far from the event. |

## Run locally

Use Node.js 22.13 or newer. From the repository root, run the following commands and open the URL printed by the development server.

~~~sh
npm ci
npm run dev
~~~

For the optional FastAPI and PostgreSQL stack, see the [development guide](docs/development.md). The hosted globe uses a separate live collector.

## Tests and operations

~~~sh
npm ci --prefix server
npm run typecheck
npm run lint
npm test
python -B tests/collector-watchdog.test.py
npm run build
~~~

Run these after installing the web dependencies above. CI uses Python 3.13 for the watchdog tests. The [release runbook](docs/release-operations.md) covers dependency audits and the optional live country check.

[Provider interface](docs/news-provider-interface.md) · [Release checklist](docs/public-release-checklist.md) · [Verification notes](docs/public-release-progress.md)
