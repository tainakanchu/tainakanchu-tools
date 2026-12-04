import { describe, expect, it } from 'vitest'
import {
  COMMANDS,
  COMMAND_ALIASES,
  commandLabel,
  findCommand,
  formatCatalogForPrompt,
  getCommand,
  normalizeCommandText,
  suggestCommands,
} from './catalog'

describe('コマンドカタログ', () => {
  it('ID が重複せず、ラベルも一意', () => {
    expect(new Set(COMMANDS.map((c) => c.id)).size).toBe(COMMANDS.length)
    expect(new Set(COMMANDS.map((c) => c.label)).size).toBe(COMMANDS.length)
  })

  it('よく使うコマンドが引ける', () => {
    expect(getCommand(100)?.label).toBe('Deck Common > Play/Pause')
    expect(getCommand(2548)?.label).toBe('Modifier > Modifier #1')
    expect(commandLabel(113)).toBe('#113')
  })

  it('ラベル・ID・表記揺れで引ける', () => {
    expect(findCommand('Deck Common > Play/Pause')).toMatchObject({
      ok: true,
      id: 100,
    })
    expect(findCommand('deck common>play / pause')).toMatchObject({
      ok: true,
      id: 100,
    })
    expect(findCommand('#100')).toMatchObject({ ok: true, id: 100 })
    expect(findCommand(100)).toMatchObject({ ok: true, id: 100 })
    expect(findCommand('Tempo Adjust')).toMatchObject({ ok: true, id: 123 })
  })

  it('同名のコマンドは候補付きで曖昧と返す', () => {
    const r = findCommand('Play/Pause')
    expect(r.ok).toBe(false)
    if (!r.ok) {
      expect(r.reason).toBe('ambiguous')
      expect(r.candidates.map((c) => c.id)).toContain(100)
    }
  })

  it('見つからないときは似たコマンドを候補に出す', () => {
    const r = findCommand('Deck Common > Play Pause Toggle')
    expect(r.ok).toBe(false)
    expect(suggestCommands('Volume Adjst').map((c) => c.id)).toContain(102)
  })

  it('プロンプト用の一覧はカテゴリごとにまとまり、連番は畳まれる', () => {
    const text = formatCatalogForPrompt()
    expect(text).toContain('## Deck Common')
    expect(text).toContain('- Play/Pause')
    expect(text).toMatch(/Modifier #1 〜 Modifier #8/)
    const outOnly = formatCatalogForPrompt({ direction: 'out' })
    expect(outOnly).toContain('Hotcue 1 Type')
    expect(formatCatalogForPrompt({ direction: 'in' })).not.toContain(
      'Hotcue 1 Type',
    )
  })

  it('フィルターは Mixer FX の別名で引ける(Traktor 3 以降の名前)', () => {
    for (const q of [
      'Filter Adjust',
      'Mixer > Filter Adjust',
      'mixer>filter adjust',
      'Filter',
    ]) {
      const r = findCommand(q)
      expect(r).toMatchObject({ ok: true, id: 320 })
      if (r.ok) expect(r.note).toContain('Mixer > Mixer FX Adjust')
    }
    expect(findCommand('Filter On')).toMatchObject({ ok: true, id: 319 })
    expect(findCommand('Mixer > Filter On')).toMatchObject({
      ok: true,
      id: 319,
    })
    // 本来の名前はそのまま(note なし)で引ける
    expect(findCommand('Mixer > Mixer FX Adjust')).toEqual({
      ok: true,
      id: 320,
      command: getCommand(320),
    })
    // リミックスデッキのスロットのフィルターは別名に吸われない
    expect(findCommand('Slot Filter Adjust').ok).toBe(true)
    expect(findCommand('Slot Filter Adjust')).not.toMatchObject({ id: 320 })
  })

  it('別名はカタログの名前・ラベルと衝突しない', () => {
    const names = new Set(
      COMMANDS.flatMap((c) => [
        normalizeCommandText(c.label),
        normalizeCommandText(c.name),
      ]),
    )
    for (const [alias, id] of COMMAND_ALIASES) {
      expect(names.has(normalizeCommandText(alias))).toBe(false)
      expect(getCommand(id)).toBeDefined()
    }
  })

  it('一覧にフィルターの別名の補足が付き、出力専用だけにも絞れる', () => {
    const text = formatCatalogForPrompt({ direction: 'in' })
    expect(text).toMatch(/- Mixer FX Adjust .*デッキのフィルターノブ/)
    expect(text).toMatch(/- Mixer FX On .*フィルターのオン\/オフ/)
    const outOnly = formatCatalogForPrompt({
      direction: 'out',
      excludeBoth: true,
    })
    expect(outOnly).not.toContain('- Play/Pause')
    expect(outOnly).toContain('Hotcue 1 Type')
    expect(outOnly.length).toBeLessThan(
      formatCatalogForPrompt({ direction: 'out' }).length,
    )
  })

  it('enum のコマンドに値の意味が付き、一覧に「値:」で出る', () => {
    expect(getCommand(2196)?.valueHint).toContain('3=1/4')
    expect(getCommand(2372)?.valueHint).toContain('12=Loop')
    expect(getCommand(2302)?.valueHint).toContain('2=Stem Deck')
    const text = formatCatalogForPrompt({ direction: 'in' })
    expect(text).toMatch(/- Loop Size Selector \[.*\] 値: 0=1\/32/)
    expect(text).toMatch(
      /- Beatjump \[.*\] 値: 正=前へ.*button の hold で value に ±6〜±13/,
    )
    expect(text).toMatch(
      /- Select\/Set\+Store Hotcue \[.*\] 値: button の hold で使う。0=Hotcue 1/,
    )
    expect(text).not.toContain(' value: ')
    const out = formatCatalogForPrompt({ direction: 'out', excludeBoth: true })
    expect(out).toMatch(/Hotcue 1 Type 〜 Hotcue 8 Type .* 値: -1=なし/)
  })

  it('範囲の確かな enum だけ valueRange を持つ', () => {
    expect(getCommand(2196)?.valueRange).toEqual({ min: 0, max: 10 })
    expect(getCommand(2333)?.valueRange).toEqual({ min: -1, max: 5 })
    // 番号と拍数の対応が未確認のものは範囲を持たない
    expect(getCommand(2380)?.valueRange).toBeUndefined()
    expect(getCommand(362)?.valueRange).toBeUndefined()
  })

  it('名前未確認でも実データで広く使われているものは印付きで既定の一覧に載る', () => {
    const text = formatCatalogForPrompt({ direction: 'in' })
    expect(text).toMatch(
      /- Effect 1 Selector 〜 Effect 3 Selector \[.*\] \(名前未確認\) 値: 0=エフェクトなし/,
    )
    expect(text).toMatch(/- Scratch \[.*\] \(名前未確認\)/)
    // 1 ファイルでしか使われていないものは載らない(includeUncertain なら載る)
    expect(text).not.toContain('(id 335)')
    expect(
      formatCatalogForPrompt({ direction: 'in', includeUncertain: true }),
    ).toContain('(id 335)')
  })

  it('ジョグの Rotary Sensitivity の既定はコマンド別に持つ', () => {
    expect(getCommand(120)?.defaultRotarySensitivity).toBe(1)
    expect(getCommand(100)?.defaultRotarySensitivity).toBeUndefined()
  })
})
