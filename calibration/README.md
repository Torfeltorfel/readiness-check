# Calibration data

`observations.json` holds 78 answers from React Doctor's score API (`www.react.doctor/api/score`), recorded on 2026-12-13 with react-doctor 0.9.23. Each observation is a set of findings that was sent, the file count sent with it (`null` means none was sent and the API used its own default), and the score and label that came back.

What the probes varied:

- **Single rules:** one finding of each of 5 rules, to get per-rule weights.
- **Repeats:** 1 to 20 findings of one rule, in distinct files and in one file.
- **Mixes:** two, three and five rules together.
- **Severity:** a warning sent as an error.
- **Size:** one finding at 1 to 5,000 source files.
- **Rule mixes:** pairs, triples and up to 10 distinct rules across cost levels, categories and severities (`probe-mixes.ts`).
- **Real scans:** a real app's 14 and 6 findings, the whole set and each category on its own.

`rule-costs.json` holds one answer per rule (923 rules: one finding alone, default severity), plus each rule's priority and tier from the API (`probe-rules.ts`). `rules-0.9.23.json` is the rule list those probes used.

Only rule id, severity and category were kept. File paths are placeholders (`src/f0.tsx`), and no source code, messages or real paths are stored.

To add observations, send the findings to the API exactly as React Doctor does: a gzipped JSON body `{ diagnostics, sourceFileCount }`. Append the result here and run `node src/calibrate.ts`. Keep the number of requests small; this is a third-party service.
