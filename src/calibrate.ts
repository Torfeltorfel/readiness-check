// Rebuilds src/scoring.json offline from recorded calibration data:
// - per-rule costs come straight from calibration/rule-costs.json (one finding per rule),
// - the shared parameters (repeats, mixing, size, error conversion) are fitted to
//   calibration/observations.json.
//
// Usage: node src/calibrate.ts [--dry-run]
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { accuracy, filesFor, loadObservations, type Observation } from './calibration.ts'
import { penalty } from './model.ts'
import type { RuleCost, ScoringParams, Severity } from './types.ts'

const RULE_COSTS_PATH = new URL('../calibration/rule-costs.json', import.meta.url)

/** Labels seen in the API's answers; "Critical" below 50 is a guess. */
const LABELS = [
  { min: 85, label: 'Great' },
  { min: 50, label: 'Needs work' },
  { min: 0, label: 'Critical' },
]

type Probe = { severity: Severity; score?: number }

/** One finding scored S at the reference size costs 100 − S. */
export function loadRuleCosts(path: URL = RULE_COSTS_PATH): Record<string, RuleCost> {
  if (!existsSync(path)) return {}
  const probes: Record<string, Probe> = JSON.parse(readFileSync(path, 'utf8')).rules
  return Object.fromEntries(
    Object.entries(probes)
      .filter(([, probe]) => probe.score !== undefined)
      .map(([rule, probe]) => [rule, { severity: probe.severity, cost: 100 - probe.score! }]),
  )
}

const median = (values: number[]) => {
  const sorted = values.toSorted((a, b) => a - b)
  return sorted.length ? sorted[Math.floor(sorted.length / 2)] : 6.5
}

const SCALARS = ['errorFloor', 'errorAdd', 'repeatGrowth', 'combineExponent', 'spreadBonus', 'sizeSlope', 'logMinFiles', 'logReferenceFiles'] as const
const START = [15, 6, 0.33, 10, 2.4, 0.35, Math.log(70), Math.log(267)]

function toParams(vector: number[], ruleCosts: Record<string, RuleCost>, fallbackWeight: number): ScoringParams {
  const at = (name: (typeof SCALARS)[number]) => vector[SCALARS.indexOf(name)]
  return {
    ruleCosts,
    fallbackWeight,
    errorFloor: Math.abs(at('errorFloor')),
    errorAdd: Math.abs(at('errorAdd')),
    repeatGrowth: Math.abs(at('repeatGrowth')),
    combineExponent: 1 + Math.abs(at('combineExponent')),
    spreadBonus: Math.abs(at('spreadBonus')),
    sizeSlope: Math.abs(at('sizeSlope')),
    minFiles: Math.exp(at('logMinFiles')),
    referenceFiles: Math.exp(at('logReferenceFiles')),
    labels: LABELS,
  }
}

function loss(params: ScoringParams, observations: readonly Observation[]): number {
  let total = 0
  for (const o of observations) total += (100 - penalty(o.findings, filesFor(o, params), params) - o.score) ** 2
  return total
}

/** Plain Nelder–Mead; deterministic for a given start. */
function minimize(f: (x: number[]) => number, start: number[], iterations = 6000): number[] {
  const n = start.length
  let simplex = [start, ...start.map((_, i) => start.map((v, j) => (j === i ? v + (Math.abs(v) * 0.3 || 0.3) : v)))]
  let values = simplex.map(f)
  for (let it = 0; it < iterations; it++) {
    const order = values.map((_, i) => i).sort((a, b) => values[a] - values[b])
    simplex = order.map((i) => simplex[i])
    values = order.map((i) => values[i])
    const centroid = Array.from({ length: n }, (_, j) => simplex.slice(0, n).reduce((s, x) => s + x[j], 0) / n)
    const worst = simplex[n]
    const reflected = centroid.map((c, j) => 2 * c - worst[j])
    const fr = f(reflected)
    if (fr < values[0]) {
      const expanded = centroid.map((c, j) => 3 * c - 2 * worst[j])
      const fe = f(expanded)
      ;[simplex[n], values[n]] = fe < fr ? [expanded, fe] : [reflected, fr]
    } else if (fr < values[n - 1]) {
      simplex[n] = reflected
      values[n] = fr
    } else {
      const contracted = centroid.map((c, j) => (c + worst[j]) / 2)
      const fc = f(contracted)
      if (fc < values[n]) {
        simplex[n] = contracted
        values[n] = fc
      } else {
        for (let i = 1; i <= n; i++) {
          simplex[i] = simplex[i].map((v, j) => (v + simplex[0][j]) / 2)
          values[i] = f(simplex[i])
        }
      }
    }
  }
  return simplex[0]
}

export function fit(observations: readonly Observation[], ruleCosts = loadRuleCosts(), rounds = 4): ScoringParams {
  const fallbackWeight = median(Object.values(ruleCosts).filter((c) => c.severity === 'warning').map((c) => c.cost))
  let vector = START
  for (let round = 0; round < rounds; round++) {
    vector = minimize((x) => loss(toParams(x, ruleCosts, fallbackWeight), observations), vector)
  }
  return toParams(vector, ruleCosts, fallbackWeight)
}

const round2 = (value: number) => Math.round(value * 100) / 100

function rounded(params: ScoringParams): ScoringParams {
  return {
    ...params,
    errorFloor: round2(params.errorFloor),
    errorAdd: round2(params.errorAdd),
    repeatGrowth: round2(params.repeatGrowth),
    combineExponent: round2(params.combineExponent),
    spreadBonus: round2(params.spreadBonus),
    sizeSlope: round2(params.sizeSlope),
    minFiles: Math.round(params.minFiles),
    referenceFiles: Math.round(params.referenceFiles),
  }
}

if (import.meta.main) {
  const observations = loadObservations()
  const params = rounded(fit(observations))
  const result = accuracy(params, observations)
  console.log(`${Object.keys(params.ruleCosts).length} measured rule costs, fallback ${params.fallbackWeight}.`)
  console.log(
    `Fitted ${observations.length} observations: RMSE ${result.rmse.toFixed(2)}, ` +
      `${result.exact} exact, ${result.withinOne} within ±1, worst miss ${result.maxError}.`,
  )
  for (const miss of result.misses) console.log(`  ${miss.name.padEnd(42)} ${miss.actual} → ${miss.predicted}`)
  const { ruleCosts, ...shared } = params
  if (process.argv.includes('--dry-run')) {
    console.log(JSON.stringify(shared, null, 2))
  } else {
    writeFileSync(new URL('./scoring.json', import.meta.url), JSON.stringify({ ...shared, ruleCosts }, null, 2) + '\n')
    console.log('Wrote src/scoring.json')
  }
}
