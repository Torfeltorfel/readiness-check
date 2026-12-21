// Measures React Doctor's score for one finding of every rule, plus each rule's priority and tier.
// This is the only part of readiness-check that talks to React Doctor's servers. It is a manual
// calibration step, never part of a normal run. It resumes where it stopped.
//
// Usage: node calibration/probe-rules.ts <rules-list.json>
//   rules-list.json: output of `npx react-doctor@0.9.23 rules list --json`
import { gzipSync } from 'node:zlib'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { setTimeout as sleep } from 'node:timers/promises'

const API = 'https://www.react.doctor/api/score'
const OUT = new URL('./rule-costs.json', import.meta.url)
const PAUSE_MS = 500

/** React Compiler rules come from the compiler, not the rules list; their category is assumed. */
const COMPILER_RULES: [string, 'warning' | 'error'][] = [
  ['component-hook-factories', 'error'], ['error-boundaries', 'error'], ['globals', 'error'], ['hooks', 'error'],
  ['immutability', 'error'], ['incompatible-library', 'error'], ['preserve-manual-memoization', 'error'],
  ['purity', 'error'], ['refs', 'error'], ['set-state-in-effect', 'warning'], ['set-state-in-render', 'error'],
  ['static-components', 'error'], ['todo', 'error'], ['unsupported-syntax', 'error'], ['use-memo', 'error'],
  ['void-use-memo', 'error'],
]

type CatalogEntry = { rule: string; severity: 'warning' | 'error'; category: string }
type RuleCost = CatalogEntry & { score?: number; label?: string; priority?: number | null; tier?: string | null }
type Store = { source: string; probedWith: string; rules: Record<string, RuleCost>; checks: Record<string, number> }

const diagnostic = ({ rule, severity, category }: CatalogEntry, i = 0) => {
  const [plugin, ...rest] = rule.split('/')
  const id = rest.join('/')
  return { plugin, rule: id, severity, category, title: id, message: id, help: '', filePath: `src/f${i}.tsx`, line: 10 + i, column: 1 }
}

let sent = 0
async function score(diagnostics: object[], sourceFileCount?: number) {
  for (let attempt = 0; attempt < 4; attempt++) {
    sent++
    const res = await fetch(API, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'content-encoding': 'gzip', 'user-agent': 'score-probe' },
      body: gzipSync(JSON.stringify(sourceFileCount ? { diagnostics, sourceFileCount } : { diagnostics })),
    })
    await sleep(PAUSE_MS)
    if (res.ok) return (await res.json()) as { score: number; label: string; rules: Record<string, { priority: number | null; tier: string | null }> }
    const wait = res.status === 429 ? 30_000 : 5_000 * (attempt + 1)
    console.error(`  HTTP ${res.status}, retrying in ${wait / 1000}s`)
    await sleep(wait)
  }
  throw new Error('API kept failing; stopping. Run again to resume.')
}

const list: { key: string; category: string; defaultSeverity: string }[] = JSON.parse(readFileSync(process.argv[2], 'utf8'))
const catalog: CatalogEntry[] = [
  ...list.map((r) => ({ rule: r.key, severity: r.defaultSeverity === 'error' ? 'error' as const : 'warning' as const, category: r.category })),
  ...COMPILER_RULES.map(([id, severity]) => ({ rule: `react-hooks-js/${id}`, severity, category: 'Performance' })),
]

const store: Store = existsSync(OUT)
  ? JSON.parse(readFileSync(OUT, 'utf8'))
  : { source: API, probedWith: 'react-doctor 0.9.23 rule catalog, one finding per rule, no file count', rules: {}, checks: {} }
const save = () => writeFileSync(OUT, JSON.stringify(store, null, 2) + '\n')
for (const entry of catalog) store.rules[entry.rule] ??= { ...entry }

// 1. Sanity checks: generic text must reproduce known answers, and category must not matter.
const idx = catalog.find((c) => c.rule === 'react-doctor/no-array-index-as-key')!
const env = catalog.find((c) => c.rule === 'react-doctor/public-env-secret-name')!
const checks: [string, object[], number][] = [
  ['idx generic text (expect 87)', [diagnostic(idx)], 87],
  ['env generic text (expect 67)', [diagnostic(env)], 67],
  ['idx as Security (expect 87 if category is ignored)', [diagnostic({ ...idx, category: 'Security' })], 87],
]
for (const [name, diagnostics, expected] of checks) {
  if (store.checks[name] === undefined) store.checks[name] = (await score(diagnostics)).score
  console.log(`${name}: ${store.checks[name]}${store.checks[name] === expected ? '' : '  <-- differs'}`)
}
save()
if (store.checks[checks[0][0]] !== 87 || store.checks[checks[1][0]] !== 67) {
  throw new Error('Generic finding text does not reproduce known scores; measurements would be off. Stopping.')
}

// 2. Priorities and tiers for every rule in one request.
if (Object.values(store.rules).some((r) => r.priority === undefined)) {
  const res = await score(catalog.map((c, i) => diagnostic(c, i)))
  for (const [rule, meta] of Object.entries(res.rules ?? {})) {
    if (store.rules[rule]) Object.assign(store.rules[rule], { priority: meta.priority, tier: meta.tier })
  }
  for (const r of Object.values(store.rules)) r.priority ??= null
  store.checks['all rules at once'] = res.score
  save()
  console.log(`priorities: ${Object.values(store.rules).filter((r) => r.tier).length} rules got a tier`)
}

// 3. One finding of each rule on its own.
const todo = Object.values(store.rules).filter((r) => r.score === undefined)
console.log(`${todo.length} rules left to measure`)
let done = 0
for (const entry of todo) {
  const res = await score([diagnostic(entry)])
  entry.score = res.score
  entry.label = res.label
  if (++done % 25 === 0) {
    save()
    console.log(`  ${done}/${todo.length}`)
  }
}
save()
console.log(`done: ${sent} requests this run`)
