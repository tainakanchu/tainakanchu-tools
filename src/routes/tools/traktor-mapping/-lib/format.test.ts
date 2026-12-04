import { describe, expect, it } from 'vitest'
import { FALLBACK_FILE_BASE, fileBaseName } from './format'

describe('ファイル名', () => {
  it('使えない文字は _ にし、日本語は残す', () => {
    expect(fileBaseName('DJ-202 / 左右')).toBe('DJ-202 _ 左右')
    expect(fileBaseName('a:b*c?"d"<e>|f')).toBe('a_b_c__d__e__f')
    expect(fileBaseName('  .hidden.  ')).toBe('hidden')
  })

  it('空なら既定の名前', () => {
    expect(fileBaseName('   ')).toBe(FALLBACK_FILE_BASE)
    expect(fileBaseName('...')).toBe(FALLBACK_FILE_BASE)
  })
})
