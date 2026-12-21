// Probes how React Doctor combines findings of different rules, and appends each answer to
// observations.json. Manual calibration step; needs rule-costs.json from probe-rules.ts.
// Re-running skips observations that are already recorded.
//
// Usage: node calibration/probe-mixes.ts
import { gzipSync } from 'node:zlib'
import { readFileSync, writeFileSync } from 'node:fs'
import { setTimeout as sleep } from 'node:timers/promises'

const API = 'https://www.react.doctor/api/score'
const OBS = new URL('./observations.json', import.meta.url)
type Probe = { rule: string; severity: 'warning' | 'error'; category: string; score: number }
const probes: Probe[] = Object.values(JSON.parse(readFileSync(new URL('./rule-costs.json', import.meta.url), 'utf8')).rules)
const store = JSON.parse(readFileSync(OBS, 'utf8'))
const known = new Set(store.observations.map((o: { name: string }) => o.name))

const used = new Set<string>()
/** A rule with this cost, severity and category not used yet in the current design, so rules stay distinct. */
function pick(cost: number, category = 'Bugs', severity: Probe['severity'] = 'warning'): Probe {
  const found = probes.find((p) => 100 - p.score === cost && p.category === category && p.severity === severity && !used.has(p.rule))
  if (!found) throw new Error(`no unused ${severity} rule of cost ${cost} in ${category}`)
  used.add(found.rule)
  return found
}
const finding = (p: Probe, i: number) => ({ rule: p.rule, severity: p.severity, category: p.category, file: `src/f${i}.tsx` })

type Design = { name: string; rules: Probe[]; repeat?: number; sourceFileCount?: number }
const designs: Design[] = []
const add = (name: string, build: () => Probe[], extra: Partial<Design> = {}) => {
  used.clear()
  designs.push({ name, rules: build(), ...extra })
}

// A. Pairs of warnings within one category, across cost levels.
const levels = [3, 5, 10, 14, 22]
for (let i = 0; i < levels.length; i++)
  for (let j = i + 1; j < levels.length; j++) add(`mix: Bugs ${levels[i]} + Bugs ${levels[j]}`, () => [pick(levels[i]), pick(levels[j])])
// B. The same costs split across categories.
add('mix: Bugs 3 + Performance 3', () => [pick(3), pick(3, 'Performance')])
add('mix: Bugs 10 + Performance 10', () => [pick(10), pick(10, 'Performance')])
add('mix: Performance 3 + Bugs 10', () => [pick(3, 'Performance'), pick(10)])
add('mix: Bugs 14 + Security 14', () => [pick(14), pick(14, 'Security')])
add('mix: Bugs 22 + Security 22', () => [pick(22), pick(22, 'Security')])
// C. Many distinct rules of equal cost, in one category and spread over two.
for (const k of [2, 3, 4, 6, 10]) add(`mix: ${k} distinct Bugs 10`, () => Array.from({ length: k }, () => pick(10)))
for (const k of [2, 4, 6]) add(`mix: ${k} distinct 10, Bugs/Performance alternating`, () => Array.from({ length: k }, (_, i) => pick(10, i % 2 ? 'Performance' : 'Bugs')))
for (const k of [2, 4]) add(`mix: ${k} distinct Bugs 3`, () => Array.from({ length: k }, () => pick(3)))
// D. Errors mixed with warnings and with each other.
for (const w of [3, 10, 22]) add(`mix: Bugs error 17 + Bugs ${w}`, () => [pick(17, 'Bugs', 'error'), pick(w)])
add('mix: 2 distinct Bugs error 17', () => [pick(17, 'Bugs', 'error'), pick(17, 'Bugs', 'error')])
add('mix: Bugs error 31 + Bugs 10', () => [pick(31, 'Bugs', 'error'), pick(10)])
add('mix: Bugs error 17 x2 same rule', () => [pick(17, 'Bugs', 'error')], { repeat: 2 })
// E. Triples.
for (const t of [[3, 10, 22], [5, 10, 14], [10, 14, 22]]) add(`mix: Bugs ${t.join(' + ')}`, () => t.map((c) => pick(c)))
// F. Mixes at other sizes.
for (const files of [148, 1000]) add(`mix: Bugs 10 + Bugs 22, ${files} files`, () => [pick(10), pick(22)], { sourceFileCount: files })
add('mix: 4 distinct Bugs 10, 148 files', () => Array.from({ length: 4 }, () => pick(10)), { sourceFileCount: 148 })

const todo = designs.filter((d) => !known.has(d.name))
console.log(`${todo.length} of ${designs.length} designs to probe`)
for (const design of todo) {
  const findings = design.rules.flatMap((p, r) => Array.from({ length: design.repeat ?? 1 }, (_, i) => finding(p, r * 10 + i)))
  const diagnostics = findings.map((f, i) => {
    const [plugin, ...rest] = f.rule.split('/')
    const id = rest.join('/')
    return { plugin, rule: id, severity: f.severity, category: f.category, title: id, message: id, help: '', filePath: f.file, line: 10 + i, column: 1 }
  })
  const body = design.sourceFileCount ? { diagnostics, sourceFileCount: design.sourceFileCount } : { diagnostics }
  const res = await fetch(API, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'content-encoding': 'gzip', 'user-agent': 'score-probe' },
    body: gzipSync(JSON.stringify(body)),
  })
  if (!res.ok) throw new Error(`HTTP ${res.status} on "${design.name}"; run again to resume`)
  const answer = (await res.json()) as { score: number; label: string }
  store.observations.push({ name: design.name, sourceFileCount: design.sourceFileCount ?? null, findings, score: answer.score, label: answer.label })
  writeFileSync(OBS, JSON.stringify(store, null, 2) + '\n')
  console.log(`${design.name.padEnd(52)} ${answer.score}`)
  await sleep(500)
}
