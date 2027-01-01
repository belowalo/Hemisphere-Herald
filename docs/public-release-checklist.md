# Hemisphere Herald release checklist

Use this checklist during implementation. Check an item only when its full acceptance condition is verified. Record any partial result or external dependency on the same line.

## Stage 1 · News accuracy and reliability

- [x] Reproduce and fix the recorded deportation/peacekeeping false merge. Verify with the regression tests and captured production replay.
- [x] Preserve the 45/25/20/10 scoring weights and document the real-feed comparison. See [scoring replay](coverage-signal-replay.md).
- [ ] Audit remaining cluster errors and source attribution on multiple days, languages, and regions. Record both false merges and false splits.
- [x] Separate country scan time from article time and distinguish delayed, failed, empty, and retained coverage. Targeted collector and UI tests passed.
- [ ] Verify Åland coverage in the deployed collector. The production audit returned 215 entries and failed this coverage check.
- [ ] Verify production recovery over separate collection cycles, including the hosted rollback procedure.

## Stage 2 · Public reader experience

- [x] Open and share a story in a fresh browser context, with reporting links and a useful unavailable-story state.
- [x] Share country, order, and filter state. Verify search and browser Back in a mobile viewport.
- [x] Separate Latest and Top Stories, and keep the core reading journey usable with WebGL disabled.
- [x] Add browser-local saves and follows, a briefing, public status, attribution, methodology, and a corrections draft flow.
- [x] Verify empty search, saving with browser storage denied, and a missing story's onward links and noindex behavior in a mobile viewport. The streaming preview returned HTTP 200 with the missing-story page.
- [x] Add a shareable original-language filter. Tests verified that a shared French-filtered view opens correctly and that switching to English updates the results and URL.
- [ ] Verify long and right-to-left headlines, expired saved stories, and physical-phone touch flows.
- [ ] Verify real live-media playback and a controlled embed failure. Confirm newsroom and camera availability states.
- [x] Verify live-media directory availability and retry against the local preview. The live endpoints returned 11 newsroom entries and 6 Canadian camera entries. The browser recovered from an injected directory failure and exposed the direct publisher video link. Playback and iframe failure remain separate checks.
- [ ] Verify the public sitemap and metadata on deployed URLs. Connect a real corrections intake if a destination is available.

## Stage 3 · Performance, security, and launch

- [x] Verify compact country data renders before the complete index using recorded feed data. Verify fallback with the older collector.
- [x] Exercise the mobile-sized reader journey in Chromium, Firefox, and WebKit. Country search, Back, saved-story reload, and reopening a shared story passed.
- [ ] Run comparable cold and warm measurements across engines. Local Chromium reached complete feed readiness in 5.6s desktop cold and 5.3s mobile cold. Cold LCP was 5.3s and 5.0s respectively, so startup optimization remains open.
- [x] Record desktop cold and warm complete-feed readiness in all three browser engines on the same local preview. Chromium measured 5.9s/4.0s, Firefox 11.1s/6.0s, and WebKit 4.6s/4.9s. The globe canvas was visible in all six runs. Firefox missed the 10-second target. These individual lab samples do not establish field performance or gesture timing.
- [ ] Finish manual accessibility and physical-device checks. Automated evidence alone leaves full conformance open.
- [x] Run automated WCAG A/AA rules through WCAG 2.2 on the home view, open country picker, and Top Stories popup at 390px and 1440px. All six settled-state scans reported zero violations with Chromium, reduced motion, and WebGL disabled.
- [ ] Verify field Core Web Vitals after a public rollout with sufficient traffic.
- [x] Add local release checks and a release workflow. The build, typecheck, lint, tests, and production dependency checks passed locally in the last verified candidate.
- [x] Verify GitHub-hosted CI. [Build and regression checks passed](https://github.com/belowalo/Hemisphere-Herald/actions/runs/53090086233).
- [ ] Verify staged recovery and rollback. See [operations runbook](release-operations.md).
- [ ] Verify end-to-end HTTPS from Cloudflare to the collector and deploy the approved candidate. The last origin HTTPS probe timed out. See [defensive review](release-defense-review.md).

## Stage 4 · Infrastructure extensions

- [x] Implement a bounded report archive with stable share keys and persistence across collector restarts. Local retention and key tests cover deduplication and expiry.
- [x] Verify collector HTTP archive lookup after a local restart against a persisted fixture with an aged-out report absent from the live index.
- [ ] Verify archive accumulation and link resolution through a full scan and rollover in the hosted staging environment. The archive keeps up to 120 reports per scope within 30 days.
- [ ] Add optional accounts and cross-device sync with a persistent data store.
- [ ] Configure delivery and verify consent, unsubscribe, deduplication, and quiet hours for alerts.
- [ ] Add an authenticated staff corrections queue with a change history.
- [ ] Expand audited language and regional gaps with approved sources and verified attribution.
