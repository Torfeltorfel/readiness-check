import { readFileSync } from 'node:fs'
import { penalty, score } from './model.ts'
import type { Finding, ScoringParams } from './types.ts'

export type Observation = {
  name: string
  /** Null when the probe sent no file count; the API then assumed its own default. */
  sourceFileCount: number | null
  findings: Finding[]
  score: number
  label: string
}

export const OBSERVATIONS_PATH = new URL('../calibration/observations.json', import.meta.url)

export function loadObservations(path: URL = OBSERVATIONS_PATH): Observation[] {
  return JSON.parse(readFileSync(path, 'utf8')).observations
}

/** The API's default file count is unknown, so the fit treats it as the reference size. */
export const filesFor = (observation: Observation, params: ScoringParams) =>
  observation.sourceFileCount ?? params.referenceFiles

export type Accuracy = {
  count: number
  rmse: number
  exact: number
  withinOne: number
  maxError: number
  misses: { name: string; actual: number; predicted: number }[]
}

export function accuracy(params: ScoringParams, observations: readonly Observation[]): Accuracy {
  let squared = 0
  const misses: Accuracy['misses'] = []
  for (const observation of observations) {
    const files = filesFor(observation, params)
    squared += (100 - penalty(observation.findings, files, params) - observation.score) ** 2
    const predicted = score(observation.findings, files, params)
    if (predicted !== observation.score) misses.push({ name: observation.name, actual: observation.score, predicted })
  }
  const errors = misses.map((miss) => Math.abs(miss.predicted - miss.actual))
  return {
    count: observations.length,
    rmse: Math.sqrt(squared / observations.length),
    exact: observations.length - misses.length,
    withinOne: observations.length - errors.filter((error) => error > 1).length,
    maxError: Math.max(0, ...errors),
    misses,
  }
}
