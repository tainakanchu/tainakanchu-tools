import { describe, expect, it } from 'vitest'
import { applyDeviceInput, buildPreview } from './preview'
import type { DeviceInput } from './types'

const input: DeviceInput = {
  name: '',
  inPort: '',
  outPort: '',
  target: 'Focus',
  mixing: 'internal',
}

function doc(mappings: Array<Record<string, unknown>>) {
  return JSON.stringify({
    version: 1,
    device: { comment: 'AI Device', inPort: 'AI In' },
    mappings,
  })
}

const play = {
  midi: { channel: 1, note: 11 },
  direction: 'in',
  command: 'Deck Common > Play/Pause',
  target: 'A',
}

describe('プレビュー', () => {
  it('空なら何も出さない', () => {
    expect(buildPreview('  ', input)).toMatchObject({
      ok: false,
      doc: null,
      rows: [],
      errors: [],
    })
  })

  it('JSON が無ければエラー', () => {
    const r = buildPreview('ごめんなさい、わかりません', input)
    expect(r.errors).toHaveLength(1)
    expect(r.rows).toEqual([])
  })

  it('行に MIDI・コマンド・条件・メモが並ぶ', () => {
    const r = buildPreview(
      doc([
        {
          midi: { channel: 1, note: 10 },
          direction: 'in',
          command: 'Modifier > Modifier #1',
          control: 'button',
          interaction: 'hold',
          value: 1,
        },
        { ...play, modifiers: [{ modifier: 1, value: 0 }], note: '左 PLAY' },
        { ...play, direction: 'out' },
        {
          midi: { channel: 2, cc: 20 },
          direction: 'in',
          command: 'Filter Adjust',
          target: 'B',
        },
      ]),
      input,
    )
    expect(r.ok).toBe(true)
    expect(r.rows.map((x) => x.midiLabel)).toEqual([
      'ch1 Note 10',
      'ch1 Note 11',
      'ch1 Note 11',
      'ch2 CC 20',
    ])
    expect(r.rows[1]).toMatchObject({
      midiName: 'Ch01.Note.B-1',
      conditions: 'M1=0',
      note: '左 PLAY',
      target: 'A',
      flags: [],
    })
    expect(r.rows[2]).toMatchObject({ control: 'LED', interaction: 'output' })
    expect(r.rows[3].command).toBe('Mixer > Mixer FX Adjust')
    expect(r.flaggedCount).toBe(0)
  })

  it('同じ MIDI・同じ条件の in の重複を印す(条件が違えば印さない)', () => {
    const r = buildPreview(
      doc([
        play,
        { ...play, command: 'Deck Common > Cue' },
        { ...play, direction: 'out' },
        {
          midi: { channel: 1, note: 12 },
          direction: 'in',
          command: 'Modifier > Modifier #1',
          value: 1,
          interaction: 'hold',
        },
        {
          ...play,
          midi: { channel: 1, note: 13 },
          modifiers: [{ modifier: 1, value: 0 }],
        },
        {
          ...play,
          midi: { channel: 1, note: 13 },
          command: 'Deck Common > Cue',
          modifiers: [{ modifier: 1, value: 1 }],
        },
      ]),
      input,
    )
    const dup = r.rows.map((x) => x.flags.some((f) => f.kind === 'duplicate'))
    expect(dup).toEqual([true, true, false, false, false, false])
    expect(r.flaggedCount).toBe(2)
  })

  it('同じコマンドをターゲット違いで同時に動かす重複は印さない(ほかのコマンドが混ざれば印す)', () => {
    const fxOn = {
      midi: { channel: 1, note: 20 },
      direction: 'in',
      command: 'Mixer > Mixer FX On',
      control: 'button',
      interaction: 'toggle',
    }
    const ok = buildPreview(
      doc([
        { ...fxOn, target: 'A' },
        { ...fxOn, target: 'B' },
      ]),
      input,
    )
    expect(ok.rows.map((x) => x.flags)).toEqual([[], []])
    expect(ok.flaggedCount).toBe(0)

    const mixed = buildPreview(
      doc([
        { ...fxOn, target: 'A' },
        { ...fxOn, target: 'B' },
        { ...play, midi: { channel: 1, note: 20 } },
        // 同じコマンド・同じターゲットの重複は印す
        { ...fxOn, midi: { channel: 1, note: 21 }, target: 'A' },
        { ...fxOn, midi: { channel: 1, note: 21 }, target: 'A' },
      ]),
      input,
    )
    expect(
      mixed.rows.map((x) => x.flags.some((f) => f.kind === 'duplicate')),
    ).toEqual([true, true, true, true, true])
    expect(mixed.rows[0].flags[0].message).toContain('3 件')
  })

  it('設定されていない Modifier を条件に使っていたら印す', () => {
    const r = buildPreview(
      doc([{ ...play, modifiers: [{ modifier: 2, value: 1 }] }]),
      input,
    )
    expect(r.rows[0].flags.map((f) => f.kind)).toEqual(['modifierUnset'])
  })

  it('壊れたマッピングがあってもほかの行は出す(エラーはパス付き)', () => {
    const r = buildPreview(
      doc([play, { ...play, midi: { channel: 1, note: 'C3' } }]),
      input,
    )
    expect(r.ok).toBe(false)
    expect(r.rows).toHaveLength(1)
    expect(r.errors[0].path).toMatch(/^mappings\[1\]\.midi/)
    expect(r.rows[0].sourceIndex).toBe(0)
  })

  it('画面で入れた機材名・ポート・Device Target で device を上書きする', () => {
    const r = buildPreview(doc([play]), {
      name: 'My DJ',
      inPort: '',
      outPort: 'Out 1',
      target: 'C',
      mixing: 'internal',
    })
    expect(r.doc?.device).toEqual({
      comment: 'My DJ',
      inPort: 'AI In',
      outPort: 'Out 1',
      target: 'C',
    })
  })

  it('空欄の入力は上書きしない', () => {
    expect(
      applyDeviceInput(
        { version: 1, device: { comment: 'Keep' }, mappings: [] },
        input,
      ).device,
    ).toEqual({ comment: 'Keep', target: 'Focus' })
  })

  it('External Mixing なのに Traktor のミキサーを割り当てていたら印を付ける', () => {
    const volume = {
      midi: { channel: 1, cc: 30 },
      direction: 'in',
      command: 'Mixer > Volume Adjust',
      target: 'A',
    }
    const internal = buildPreview(doc([volume, play]), input)
    expect(internal.flaggedCount).toBe(0)
    const external = buildPreview(doc([volume, play]), {
      ...input,
      mixing: 'external',
    })
    expect(external.rows[0].flags.map((f) => f.kind)).toEqual(['externalMixer'])
    expect(external.rows[1].flags).toEqual([])
  })
})
