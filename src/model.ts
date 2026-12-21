import { CATEGORIES, type Finding, type RuleContribution, type ScoreReport, type ScoringParams, type Severity } from './types.ts'

/**
 * Points lost for a set of findings, before rounding.
 *
 * Shape, fitted to React Doctor's score API (see calibration/observations.json):
 * 1. Each rule costs its weight; an error costs at least `errorFloor`.
 * 2. Repeats of the same rule grow the cost logarithmically, not linearly.
 * 3. Rules combine through a power mean (close to the worst rule) plus a small
 *    bonus per extra rule, so a mild finding barely moves a bad score.
 * 4. The total shrinks as the codebase grows, and is harshest below `minFiles`.
 */
export function penalty(findings: readonly Finding[], sourceFileCount: number, params: ScoringParams): number {
  if (findings.length === 0) return 0

  const groups = new Map<string, { rule: string; severity: Finding['severity']; count: number }>()
  for (const finding of findings) {
    const key = `${finding.rule}|${finding.severity}`
    const group = groups.get(key)
    if (group) group.count++
    else groups.set(key, { rule: finding.rule, severity: finding.severity, count: 1 })
  }

  const costs = [...groups.values()].map(({ rule, severity, count }) =>
    findingCost(rule, severity, params) * (1 + params.repeatGrowth * Math.log(count)),
  )

  const p = params.combineExponent
  const combined = (costs.reduce((sum, cost) => sum + cost ** p, 0) / costs.length) ** (1 / p)
  const spread = params.spreadBonus * Math.log(costs.length)

  const files = Math.max(sourceFileCount, params.minFiles)
  const sizeFactor = 1 + params.sizeSlope * (Math.log(files) - Math.log(params.referenceFiles))

  return (combined + spread) / sizeFactor
}

/**
 * Cost of one finding. Rules are measured at their default severity; a project config
 * can raise or lower that, so other severities are converted with the fitted error terms.
 */
export function findingCost(rule: string, severity: Severity, params: ScoringParams): number {
  const measured = params.ruleCosts[rule] ?? { severity: 'warning', cost: params.fallbackWeight }
  if (severity === measured.severity) return measured.cost
  if (severity === 'error') return Math.max(params.errorFloor, measured.cost + params.errorAdd)
  return Math.max(0, measured.cost - params.errorAdd)
}

/** Score from 0 to 100, rounded like React Doctor's. */
export function score(findings: readonly Finding[], sourceFileCount: number, params: ScoringParams): number {
  return Math.max(0, Math.min(100, Math.round(100 - penalty(findings, sourceFileCount, params))))
}

export function label(value: number, params: ScoringParams): string {
  return params.labels.find((entry) => value >= entry.min)?.label ?? params.labels.at(-1)?.label ?? ''
}

/** Overall score, a score per category, and what fixing each rule would gain. */
export function report(findings: readonly Finding[], sourceFileCount: number, params: ScoringParams): ScoreReport {
  const overall = score(findings, sourceFileCount, params)

  const categories = CATEGORIES.map((category) => {
    const subset = findings.filter((finding) => finding.category === category)
    const value = score(subset, sourceFileCount, params)
    return { category, score: value, label: label(value, params), findingCount: subset.length }
  })

  const ruleIds = [...new Set(findings.map((finding) => finding.rule))]
  const rules: RuleContribution[] = ruleIds
    .map((rule) => {
      const own = findings.filter((finding) => finding.rule === rule)
      const rest = findings.filter((finding) => finding.rule !== rule)
      return {
        rule,
        category: own[0].category,
        count: own.length,
        pointsIfFixed: score(rest, sourceFileCount, params) - overall,
      }
    })
    .sort((a, b) => b.pointsIfFixed - a.pointsIfFixed || b.count - a.count)

  return {
    score: overall,
    label: label(overall, params),
    sourceFileCount,
    findingCount: findings.length,
    categories,
    rules,
    unmeasuredRules: ruleIds.filter((rule) => !(rule in params.ruleCosts)),
  }
}
