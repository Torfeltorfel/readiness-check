# readiness-check

A CLI that scores how ready a codebase is for coding agents.

## Status: metric engine

The first working piece is the scoring engine. For now its only sensor is [React Doctor](https://github.com/millionco/react-doctor), run offline. The engine computes a local copy of React Doctor's 0–100 score, a score per category, and which rule to fix first. Nothing leaves the machine except the npm download of React Doctor itself.

```sh
pnpm install
node src/cli.ts ../path/to/repo           # scan with React Doctor offline, then score
node src/cli.ts --report react-doctor.json  # score a saved `react-doctor --json` report
node src/cli.ts ../path/to/repo --json    # machine-readable output
```

**Why a copy.** React Doctor works out its score on its own server (`react.doctor/api/score`), which means sending the findings out. Our CLI always runs it with `--no-score --no-supply-chain`. These flags turn off the score API, crash reporting, telemetry and the Socket.dev lookup. The engine then scores the raw findings locally.

**How it scores** ([src/model.ts](src/model.ts)), all parameters in [src/scoring.json](src/scoring.json):

1. Each rule has a measured cost: the points React Doctor takes off for one finding of that rule on its own, at its default severity. All 923 rules of 0.9.23 are measured ([calibration/rule-costs.json](calibration/rule-costs.json)). Typical warnings cost 3, 8 or 10 points; Security warnings up to 33 and Security errors up to 58. A rule raised or lowered from its default severity is converted with the fitted `errorFloor` and `errorAdd`.
2. Repeats of one rule add cost logarithmically.
3. Rules combine through a power mean with exponent ≈ 2.3, plus a bonus per extra rule. So a mild finding can lower the penalty of a bad one, as React Doctor does.
4. The penalty shrinks as the codebase grows. Below about 60 files it stays at its harshest.
5. Each category is the same model applied to that category's findings alone.

**How close it is.** Per-rule costs reproduce every single-rule answer exactly. The shared parameters are fitted to 78 recorded answers with several findings ([calibration/observations.json](calibration/observations.json)):

| Measure | Result |
|---|---|
| Error on the 78 recorded answers (RMSE) | 2.0 points |
| Within ±1 point | 39 of 78 (20 exact) |
| Worst miss | 6 points |
| A real app, 14 findings | 64 (React Doctor: 61) |
| The same app, 6 findings | 74 (React Doctor: 78) |

**Why it can't be exact.** React Doctor computes the score on a closed server, and its client calls the result "the real model's number". How rules combine depends on more than their cost. Paired with `no-direct-state-mutation` (cost 22 alone), state, effect and hook rules compound almost like a Euclidean norm: 22 and 22 give 31. Unrelated rules dilute it instead: 22 and 3 give 19. That grouping isn't in React Doctor's rule metadata. A model with a hand-measured "state and effects" group fitted the pair data better, but not the realistic mixes, so it isn't used. The pair data is kept in [calibration/pairs-no-direct-state-mutation.json](calibration/pairs-no-direct-state-mutation.json).

**Limits.**
- Expect a few points off on real repos, more when many unrelated rules mix.
- Calibrated against React Doctor 0.9.23, which is pinned in the sensor. A newer version may add or rename rules, and React Doctor can change its server-side scoring at any time. Rules without a measured cost use `fallbackWeight` (8, the median warning), and the CLI lists them.
- The labels (Great ≥ 85, Needs work ≥ 50) are inferred from the answers. "Critical" below 50 is a guess.

**Recalibrating.** Measure rule costs with `node calibration/probe-rules.ts calibration/rules-0.9.23.json` (about 930 requests, resumable) and mixes with `node calibration/probe-mixes.ts`, then run `node src/calibrate.ts`. It refits offline in a few seconds, rewrites `src/scoring.json` and prints the misses. `pnpm test` fails if the fit gets worse than the limits above. Getting new observations means sending made-up findings to React Doctor's API, so that is a deliberate, manual step and never part of a normal run.

## Design principles

- **Ignore the target repo's lint setup.** The CLI runs ESLint programmatically with its own built-in config and low thresholds, then reads raw values from the messages (for example "has a complexity of 14"). It works on repos with no ESLint config at all.
- **Sensors return raw numbers, not scores.** Planned sensors:
  - ESLint metrics
  - `tsc --noEmit`
  - `type-coverage`
  - jscpd
  - dependency-cruiser
  - test-file mapping
- **Scoring is a separate config.** The weights in the original research have no evidence behind them, so they must be easy to swap.
- **Ratchet.** Compare against a git base and fail when the score drops.

## Borrow from eslint-plugin-ai-guard

Source: MIT, reviewed at commit `0b61d7b`. Fork or use as reference:

- **`cli/utils/test-integrity.ts`: test sabotage from the diff.** Compares each test file before and after a change, test by test, and flags:
  - removed or weakened assertions
  - newly skipped tests and `.only`
  - rewritten snapshots
  - test configs that gained exclusions

  This is the "test sabotage" sensor from the research.
- **`cli/utils/baseline.ts` and `git-diff.ts`.** Baseline and changed-files handling, useful for the ratchet.
- **`cli/utils/eslint-runner.ts`.** Runs ESLint with no config in the target repo, which is the same approach this CLI takes.

Not a competitor: ai-guard's score only counts errors and warnings, and doesn't measure structure, complexity or cohesion.

## Gaps

These come from the research summary, updated after the plugin review on 2026-11-16:

- **Closed:**
  - Large assertion blocks (`vitest/max-expects`).
  - Test sabotage: the static part (vitest rules plus the ai-guard assertion rules) and the diff part (ai-guard's `test-integrity`).
  - Placeholder or stub code (ai-guard).
- **Partly closed:** LCOM4 cohesion. `code-complete/low-function-cohesion` measures per function only.
- **Still open:**
  - Bumpy Road and Brain Method
  - Oversized React components (hook and prop counts)
  - Prop drilling
  - Context fragmentation

## React Doctor's licence

This is an unofficial project, not affiliated with Million Software. `calibration/rules-0.9.23.json` is React Doctor's own rule list, covered by its modified MIT licence, copied in [LICENSE-react-doctor](LICENSE-react-doctor). Without written permission from Million Software, that licence does not allow using React Doctor to train, evaluate or improve AI systems, or selling it as a product or hosted service.

The rule costs are our own measurements of answers from React Doctor's score API.
