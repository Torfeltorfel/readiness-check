import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { OFFLINE_FLAGS, parseReport } from '../src/sensors/react-doctor.ts'

describe('React Doctor sensor', () => {
  it('turns diagnostics into findings and reads the source file count', () => {
    const result = parseReport({
      diagnostics: [
        { plugin: 'react-doctor', rule: 'no-array-index-as-key', severity: 'warning', category: 'Bugs', filePath: 'src/List.tsx', line: 12 },
        { plugin: 'react-hooks-js', rule: 'todo', severity: 'error', category: 'Performance', filePath: 'src/useX.ts', line: 3 },
      ],
      projects: [{ project: { sourceFileCount: 148 } }],
    })
    assert.equal(result.sourceFileCount, 148)
    assert.deepEqual(result.findings[1], {
      rule: 'react-hooks-js/todo',
      severity: 'error',
      category: 'Performance',
      file: 'src/useX.ts',
      line: 3,
    })
  })

  it('rejects a category the model does not know', () => {
    assert.throws(
      () => parseReport({ diagnostics: [{ plugin: 'x', rule: 'y', severity: 'warning', category: 'Style', filePath: 'a.ts' }], projects: [] }),
      /Unknown React Doctor category "Style"/,
    )
  })

  it('always runs React Doctor without the score API and supply-chain lookup', () => {
    assert.deepEqual([...OFFLINE_FLAGS], ['--no-score', '--no-supply-chain'])
  })
})
