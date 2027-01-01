# Coverage signal replay

December 13, 2026, 9:07 p.m. Toronto time. The same [production feed snapshot](https://worldpulse.belowalo2005.workers.dev/api/live-news?scope=world-live) was replayed through the old and updated scoring code. The feed contained 215 country records, 11,274 country article records, and 545 global article records. Publication age used the captured feed time in both runs. The comparison matched 3,529 scored rows by country and event ID. A story can appear in more than one country.

The weights stayed at **45% corroboration, 25% momentum, 20% freshness, and 10% countries mentioned** for both runs. Scores rose for 915 rows, fell for 100, and stayed the same for 2,514. Of the increases, 891 came from the countries component alone, largely because the revised rule counts recognizable mentions in the card headline even when the story appeared in one country feed. Full momentum awards fell from 18 to zero in this snapshot.

| Story in the feed | Before | After | What changed |
| --- | ---: | ---: | --- |
| Tahiti stopover guide | 61 | 26 | Six publisher entries shared a substantial excerpt. They counted as one estimated reporting origin and received zero momentum. |
| Magnitude 5.0 earthquake near Yigo Village, Guam | 66 | 41 | Two origins published about 81 seconds apart. The burst earned 0.3 out of 25 momentum points, down from 25. |
| Guinea-Bissau election and political instability analysis | 70 | 66 | Five estimated origins covered about 1 hour 45 minutes and retained 16.7 momentum points. “Guinea-Bissau” counted once. |
| Suriname aviation reform and regional diplomacy | 85 | 70 | Seven publisher entries retained seven estimated origins based on available evidence. Their roughly 48-minute window earned 10.1 momentum points, down from 25. |

The audit also surfaced contaminated story clusters. For example, one Central African Republic migration item had an unrelated peacekeeping headline among its grouped links. Restricting the countries component to the headline shown on the card prevents that source headline from raising the geographic score. Cluster membership and hidden syndication remain quality limits. This replay used feed metadata and did not establish editorial independence from full article text.

The label distribution shifted even with unchanged weights. Before the update there were 3 Very strong, 45 Strong, 213 Building, and 3,268 Early rows. After it there were 0 Very strong, 30 Strong, 477 Building, and 3,022 Early rows. This single snapshot supports testing the revised rules in the app. It provides limited evidence for a weight change.

## Replay another capture

Save a complete production world feed locally. Set `HERALD_REPLAY_INPUT` to the capture path and `HERALD_REPLAY_OUTPUT` to an output JSON path, then run `npx vitest run tests/coverage-signal-replay.test.ts`. Use the same capture to compare rule versions.

Snapshot timestamp `2026-12-14T02:07:28.424Z`. SHA-256 `8ddad219e641d27de030927813d8baeb09f9cbda2b3216960f8f32040010e586`.
