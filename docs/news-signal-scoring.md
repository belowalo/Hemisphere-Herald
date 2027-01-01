# Coverage signal

Hemisphere Herald scores the strength and recency of available news coverage on a 0–100 scale. The score describes the reporting the service found. Severity, human impact, and whether a claim is true require separate judgment.

## Formula

| Component | Weight | How it is calculated |
| --- | --- | --- |
| Estimated reporting origins | 45% | Count each publisher once. Group different publishers when their reports share an article URL or an identical, substantial feed excerpt. The logarithmic scale reaches its maximum at eight origins. |
| Sustained reporting momentum | 25% | Use the earliest available publication time for each origin. Divide the number of additional origins by the elapsed hours between the first and latest origins. Three new origins per hour reaches the rate cap. For a window shorter than two hours, multiply the result by the fraction of those two hours covered. Zero elapsed time or one origin earns zero momentum. |
| Freshness | 20% | Decay linearly over seven days from the newest matched report. |
| Countries mentioned | 10% | Count recognizable country mentions in the headline shown on the story card. Longer country names take precedence over nested names. One or zero countries earns zero points. Six reaches the maximum. A country feed assignment by itself contributes no mention. |

A substantial excerpt has at least 80 normalized characters and 12 words once any repeated headline prefix has been removed. Short summaries and identical headlines give insufficient evidence for grouping. Publisher prominence and recency help select which five links are shown. Matched publisher count is separate from the estimate of reporting origins.

Each weighted contribution is rounded to one decimal, then the sum is rounded and clamped to 0–100.

## Labels

| Score | Label |
| --- | --- |
| 75–100 | Very strong |
| 55–74 | Strong |
| 35–54 | Building |
| 0–34 | Early |

“Why this signal?” shows matched publishers, estimated reporting origins, named countries, the rate and elapsed window, and points by component.

## Limits

Feed metadata can omit a shared reporting source, and rewritten copies may lack both a shared URL and a matching excerpt. Estimated origins therefore should not be read as verified independent reporting. Country lookup uses headline names and aliases, which can be ambiguous and indicate mentions only. Coverage varies by country and language. The score reflects the available, matched articles under those limits.
