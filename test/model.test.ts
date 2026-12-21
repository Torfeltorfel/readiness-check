import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { accuracy, loadObservations } from '../src/calibration.ts'
import { report, score } from '../src/model.ts'
import type { Finding, ScoringParams } from '../src/types.ts'

const params: ScoringParams = JSON.parse(readFileSync(new URL('../src/scoring.json', import.meta.url), 'utf8'))
const observations = loadObservations()

const finding = (rule: string, overrides: Partial<Finding> = {}): Finding => ({
  rule: `react-doctor/${rule}`,
  severity: 'warning',
  category: 'Bugs',
  file: 'src/a.tsx',
  ...overrides,
})
const repeat = (n: number, rule: string) => Array.from({ length: n }, (_, i) => finding(rule, { file: `src/f${i}.tsx` }))

describe('agreement with React Doctor', () => {
  const result = accuracy(params, observations)

  it('stays within the recorded accuracy on every observation', () => {
    assert.ok(result.rmse <= 2.1, `RMSE ${result.rmse.toFixed(2)}`)
    assert.ok(result.maxError <= 6, `worst miss ${result.maxError}: ${JSON.stringify(result.misses)}`)
    assert.ok(result.withinOne >= 38, `${result.withinOne} of ${result.count} within ±1`)
  })

  it('reproduces the real app scans', () => {
    const real = (name: string) => observations.find((o) => o.name === name)!
    for (const name of ['calibrate: real 14 + sourceFileCount', 'remaining 6 real, sfc 148']) {
      const o = real(name)
      assert.ok(Math.abs(score(o.findings, o.sourceFileCount!, params) - o.score) <= 4, name)
    }
  })
})

describe('model behaviour', () => {
  it('scores a codebase with no findings 100', () => {
    assert.equal(score([], 148, params), 100)
  })

  it('never improves when a rule fires more often', () => {
    let previous = 100
    for (const n of [1, 2, 3, 5, 10, 20, 50]) {
      const value = score(repeat(n, 'no-array-index-as-key'), 148, params)
      assert.ok(value <= previous, `${n} findings scored ${value}, more than ${previous}`)
      previous = value
    }
  })

  it('judges the same findings more leniently in a bigger codebase', () => {
    const findings = repeat(3, 'no-array-index-as-key')
    let previous = 0
    for (const files of [10, 50, 148, 500, 1000, 5000]) {
      const value = score(findings, files, params)
      assert.ok(value >= previous, `${files} files scored ${value}, less than ${previous}`)
      previous = value
    }
  })

  it('charges an error at least as much as the same warning', () => {
    for (const rule of ['no-transition-all', 'no-array-index-as-key', 'some-unknown-rule']) {
      const warning = score([finding(rule)], 148, params)
      const error = score([finding(rule, { severity: 'error' })], 148, params)
      assert.ok(error <= warning, `${rule}: error ${error} vs warning ${warning}`)
    }
  })

  it('reproduces every measured rule on its own at the reference size', () => {
    const wrong = Object.entries(params.ruleCosts).filter(([rule, { severity, cost }]) => {
      const one: Finding = { rule, severity, category: 'Bugs', file: 'a.tsx' }
      return score([one], params.referenceFiles, params) !== Math.round(100 - cost)
    })
    assert.deepEqual(wrong, [])
  })

  it('uses the fallback weight for rules it has never seen', () => {
    const unknown = score([finding('brand-new-rule')], params.referenceFiles, params)
    assert.equal(unknown, Math.round(100 - params.fallbackWeight))
  })
})

describe('report', () => {
  const findings = [
    finding('public-env-secret-name', { category: 'Security' }),
    ...repeat(2, 'no-array-index-as-key'),
    finding('no-transition-all', { category: 'Performance' }),
  ]
  const r = report(findings, 148, params)

  it('scores each category on its own findings', () => {
    const byName = Object.fromEntries(r.categories.map((c) => [c.category, c]))
    assert.equal(byName.Maintainability.score, 100)
    assert.equal(byName.Security.findingCount, 1)
    assert.equal(byName.Security.score, score([findings[0]], 148, params))
  })

  it('scores the whole set no better than its best category', () => {
    const best = Math.max(...r.categories.filter((c) => c.findingCount).map((c) => c.score))
    assert.ok(r.score <= best, `overall ${r.score} above best category ${best}`)
  })

  it('ranks the rule whose fix gains most first', () => {
    assert.equal(r.rules[0].rule, 'react-doctor/public-env-secret-name')
    assert.ok(r.rules[0].pointsIfFixed > 0)
  })
})
