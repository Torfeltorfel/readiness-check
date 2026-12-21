import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { CATEGORIES, type Category, type Finding } from '../types.ts'

/** The version the weights were calibrated against. Other versions may name or weigh rules differently. */
export const REACT_DOCTOR_VERSION = '0.9.23'

/**
 * Flags that keep React Doctor offline: no score API, no share URL, no crash
 * reporting or telemetry, and no Socket.dev supply-chain lookup. The lint itself
 * always runs locally.
 */
export const OFFLINE_FLAGS = ['--no-score', '--no-supply-chain'] as const

export type SensorResult = { findings: Finding[]; sourceFileCount: number }

type ReactDoctorDiagnostic = {
  plugin: string
  rule: string
  severity: string
  category: string
  filePath: string
  line?: number
}

type ReactDoctorReport = {
  diagnostics: ReactDoctorDiagnostic[]
  projects: { project?: { sourceFileCount?: number }; scannedFileCount?: number }[]
}

const isCategory = (value: string): value is Category => (CATEGORIES as readonly string[]).includes(value)

/** Turns a saved `react-doctor --json` report into findings. */
export function parseReport(report: ReactDoctorReport): SensorResult {
  const findings = report.diagnostics.map((d): Finding => {
    if (!isCategory(d.category)) throw new Error(`Unknown React Doctor category "${d.category}" for ${d.plugin}/${d.rule}`)
    return {
      rule: `${d.plugin}/${d.rule}`,
      severity: d.severity === 'error' ? 'error' : 'warning',
      category: d.category,
      file: d.filePath,
      line: d.line,
    }
  })
  const sourceFileCount = report.projects.reduce(
    (sum, p) => sum + (p.project?.sourceFileCount ?? p.scannedFileCount ?? 0),
    0,
  )
  return { findings, sourceFileCount }
}

export function readReport(path: string): SensorResult {
  return parseReport(JSON.parse(readFileSync(path, 'utf8')))
}

/** Runs React Doctor offline on `directory` and returns its findings. */
export function runReactDoctor(directory: string): SensorResult {
  const outDir = mkdtempSync(join(tmpdir(), 'readiness-check-'))
  const out = join(outDir, 'react-doctor.json')
  try {
    // React Doctor exits non-zero when it finds errors, so the exit code alone means nothing:
    // a missing report is the failure.
    const run = spawnSync(
      'npx',
      ['-y', `react-doctor@${REACT_DOCTOR_VERSION}`, directory, '--json', '--json-out', out, ...OFFLINE_FLAGS],
      { encoding: 'utf8', env: { ...process.env, DO_NOT_TRACK: '1' } },
    )
    if (!existsSync(out)) throw new Error(`React Doctor wrote no report (exit ${run.status}): ${run.stderr || run.error}`)
    return readReport(out)
  } finally {
    rmSync(outDir, { recursive: true, force: true })
  }
}
