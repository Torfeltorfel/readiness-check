#!/usr/bin/env node
// Usage:
//   readiness-check [directory]          scan with React Doctor (offline) and score
//   readiness-check --report <file>      score a saved `react-doctor --json` report
//   add --json for machine-readable output
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { report } from './model.ts'
import { readReport, runReactDoctor } from './sensors/react-doctor.ts'
import type { ScoreReport, ScoringParams } from './types.ts'

const params: ScoringParams = JSON.parse(readFileSync(new URL('./scoring.json', import.meta.url), 'utf8'))

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    report: { type: 'string' },
    json: { type: 'boolean', default: false },
  },
})

const input = values.report ? readReport(resolve(values.report)) : runReactDoctor(resolve(positionals[0] ?? '.'))
const result = report(input.findings, input.sourceFileCount, params)

if (values.json) {
  console.log(JSON.stringify(result, null, 2))
} else {
  console.log(format(result))
}

function format(r: ScoreReport): string {
  const lines = [
    `Score ${r.score} / 100  ${r.label}`,
    `${r.findingCount} findings in ${r.sourceFileCount} source files`,
    '',
    'By category',
    ...r.categories
      .toSorted((a, b) => a.score - b.score)
      .map((c) => `  ${c.category.padEnd(16)} ${String(c.score).padStart(3)}  ${c.label.padEnd(10)}  ${c.findingCount} findings`),
  ]
  if (r.rules.length) {
    lines.push('', 'Fix first (points gained if the rule had no findings)')
    for (const rule of r.rules.slice(0, 10)) {
      lines.push(`  +${String(rule.pointsIfFixed).padEnd(3)} ${rule.rule} ×${rule.count}`)
    }
  }
  if (r.unmeasuredRules.length) {
    lines.push('', `No measured cost, scored with the fallback weight: ${r.unmeasuredRules.join(', ')}`)
  }
  lines.push('', 'Approximates React Doctor 0.9.23\'s score; computed locally, nothing was sent anywhere.')
  return lines.join('\n')
}
