export type Severity = 'error' | 'warning'

export const CATEGORIES = ['Security', 'Accessibility', 'Performance', 'Bugs', 'Maintainability'] as const
export type Category = (typeof CATEGORIES)[number]

/** One rule violation, as a sensor reports it. */
export type Finding = {
  /** Fully qualified rule id, e.g. `react-doctor/no-array-index-as-key`. */
  rule: string
  severity: Severity
  category: Category
  file: string
  line?: number
}

/** Model parameters. Every field is fitted by `calibrate` or chosen by hand; see `scoring.json`. */
export type RuleCost = {
  /** The severity the cost was measured at: the rule's default. */
  severity: Severity
  /** Points lost for one finding of this rule at the reference codebase size. */
  cost: number
}

export type ScoringParams = {
  /** Measured per rule by calibration/probe-rules.ts. */
  ruleCosts: Record<string, RuleCost>
  /** Cost of one warning of a rule missing from `ruleCosts`. */
  fallbackWeight: number
  /** A warning raised to an error costs `max(errorFloor, cost + errorAdd)`. */
  errorFloor: number
  errorAdd: number
  /** Repeats of one rule: weight × (1 + repeatGrowth × ln n). */
  repeatGrowth: number
  /** Power mean exponent across rules. 1 is the plain mean; large values approach the worst rule. */
  combineExponent: number
  /** Extra points per additional distinct rule: spreadBonus × ln(rules). */
  spreadBonus: number
  /** Size scaling: penalty / (1 + sizeSlope × (ln max(files, minFiles) − ln referenceFiles)). */
  sizeSlope: number
  minFiles: number
  referenceFiles: number
  /** Lowest score that still gets each label, checked in order. */
  labels: { min: number; label: string }[]
}

export type RuleContribution = {
  rule: string
  category: Category
  count: number
  /** How many points the overall score would rise with this rule's findings gone. */
  pointsIfFixed: number
}

export type ScoreReport = {
  score: number
  label: string
  sourceFileCount: number
  findingCount: number
  categories: { category: Category; score: number; label: string; findingCount: number }[]
  rules: RuleContribution[]
  /** Rules in the findings with no measured cost; they were scored with `fallbackWeight`. */
  unmeasuredRules: string[]
}
