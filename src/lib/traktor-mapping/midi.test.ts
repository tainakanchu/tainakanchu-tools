import { describe, expect, it } from 'vitest'
import {
  STANDARD_DEFINITION_COUNT,
  buildDefinitions,
  comboDefinition,
  emptyDefinitionSpec,
  extractDefinitionSpec,
  formatMidiAddress,
  noteName,
  parseMidiAddress,
  standardDefinitions,
} from './midi'
import { bitsToFloat } from './binary'

describe('ノート名', () => {
  it('0 = C-1、60 = C4、127 = G9(シャープ表記)', () => {
    expect(noteName(0)).toBe('C-1')
    expect(noteName(1)).toBe('C#-1')
    expect(noteName(59)).toBe('B3')
    expect(noteName(60)).toBe('C4')
    expect(noteName(127)).toBe('G9')
  })

  it('全ノート・全 CC・PitchBend が名前 → アドレス → 名前で戻る', () => {
    for (let ch = 1; ch <= 16; ch++) {
      for (let n = 0; n < 128; n++) {
        for (const a of [
          { channel: ch, cc: n },
          { channel: ch, note: n },
        ]) {
          const name = formatMidiAddress(a)
          expect(parseMidiAddress(name)).toEqual(a)
        }
      }
      expect(
        parseMidiAddress(`Ch${String(ch).padStart(2, '0')}.PitchBend`),
      ).toEqual({
        channel: ch,
        pitchBend: true,
      })
    }
  })

  it('14 bit CC の組み合わせは並び順も保つ', () => {
    expect(parseMidiAddress('Ch01.CC.034+Ch01.CC.002')).toEqual({
      channel: 1,
      cc14: [34, 2],
    })
    expect(formatMidiAddress({ channel: 3, cc14: [2, 34] })).toBe(
      'Ch03.CC.002+Ch03.CC.034',
    )
  })

  it('MIDI でない名前や範囲外は null', () => {
    expect(parseMidiAddress('Shift')).toBeNull()
    expect(parseMidiAddress('Ch17.CC.000')).toBeNull()
    expect(parseMidiAddress('Ch01.CC.128')).toBeNull()
    expect(parseMidiAddress('Ch01.Note.Db3')).toBeNull()
    expect(parseMidiAddress('Ch01.CC.001+Ch02.CC.002')).toBeNull()
  })
})

describe('DDDC の既定の一覧', () => {
  it('チャンネルごとに CC 0〜127 → Note 0〜127 → PitchBend の 4112 件', () => {
    const list = standardDefinitions('in')
    expect(list).toHaveLength(STANDARD_DEFINITION_COUNT)
    expect(list[0].name).toBe('Ch01.CC.000')
    expect(list[128].name).toBe('Ch01.Note.C-1')
    expect(list[256].name).toBe('Ch01.PitchBend')
    expect(list[257].name).toBe('Ch02.CC.000')
    expect(list.at(-1)?.name).toBe('Ch16.PitchBend')
    expect(list[0]).toMatchObject({
      controlType: 7,
      encoderMode: 1,
      controlId: -1,
    })
    expect(bitsToFloat(list[0].maxBits)).toBe(127)
    expect(bitsToFloat(list[256].maxBits)).toBe(16383)
    expect(standardDefinitions('out')[0].controlType).toBe(8)
  })

  it('既定 + 上書き + 末尾の追加分に分解して組み立て直すと元に戻る', () => {
    const spec = emptyDefinitionSpec()
    spec.in.encoderModes.set('Ch01.CC.016', 0)
    spec.in.tail.push(comboDefinition('Ch01.CC.034+Ch01.CC.002', 'in'))
    const built = buildDefinitions(spec)
    expect(built.in).toHaveLength(STANDARD_DEFINITION_COUNT + 1)
    expect(built.in[16].encoderMode).toBe(0)
    const again = extractDefinitionSpec(built)
    expect(again).not.toBeNull()
    expect(buildDefinitions(again ?? emptyDefinitionSpec())).toEqual(built)
  })

  it('既定の定義が末尾へ移された並び(cmdr で編集されたファイル)も表せる', () => {
    const std = standardDefinitions('in')
    const moved = std.find((d) => d.name === 'Ch01.Note.B-1')
    if (!moved) throw new Error('unreachable')
    const set = {
      in: [...std.filter((d) => d !== moved), { ...moved, encoderMode: 0 }],
      out: standardDefinitions('out'),
    }
    const spec = extractDefinitionSpec(set)
    expect(spec?.in.tail.map((d) => d.name)).toEqual(['Ch01.Note.B-1'])
    expect(buildDefinitions(spec ?? emptyDefinitionSpec())).toEqual(set)
  })

  it('既定と形の違う一覧は null', () => {
    const set = {
      in: standardDefinitions('in').slice(1),
      out: standardDefinitions('out'),
    }
    expect(extractDefinitionSpec(set)).toBeNull()
  })
})
