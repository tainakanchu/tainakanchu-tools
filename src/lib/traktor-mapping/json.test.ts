import { describe, expect, it } from 'vitest'
import {
  extractJsonValue,
  formatIssuesForAi,
  parseMappingJson,
  validateMappingJson,
} from './json'

const minimal = {
  version: 1,
  device: { comment: 'Test' },
  mappings: [
    {
      midi: { channel: 1, note: 11 },
      direction: 'in',
      command: 'Deck Common > Play/Pause',
      target: 'A',
    },
  ],
}

function paths(r: { errors: Array<{ path: string }> }): Array<string> {
  return r.errors.map((e) => e.path)
}

describe('AI の出力から JSON を取り出す', () => {
  it('フェンスと前後の文章を取り除く', () => {
    const text = `はい、作りました。\n\n\`\`\`json\n${JSON.stringify(minimal, null, 2)}\n\`\`\`\n\n不明点があれば教えてください。`
    const r = parseMappingJson(text)
    expect(r.ok).toBe(true)
    expect(r.doc?.mappings[0].command).toBe('Deck Common > Play/Pause')
  })

  it('末尾カンマ・コメント・スマートクォートを許す', () => {
    const text = `{
      // マッピング
      "version": 1,
      "device": { "comment": "Test", },
      "mappings": [
        { "midi": { "channel": 1, "cc": 16 }, "direction": "in", "command": “Mixer > Volume Adjust”, "target": "B", },
      ],
    }`
    const r = parseMappingJson(text)
    expect(r.errors).toEqual([])
    expect(r.doc?.mappings[0]).toMatchObject({
      command: 'Mixer > Volume Adjust',
      target: 'B',
      control: 'fader',
    })
  })

  it('JSON が無ければ全体のエラー', () => {
    const r = parseMappingJson('すみません、わかりません')
    expect(r.ok).toBe(false)
    expect(r.errors[0].path).toBe('')
    expect(extractJsonValue('abc')).toBeUndefined()
  })
})

describe('検証', () => {
  it('省略された control / interaction をコマンドの既定で埋める', () => {
    const r = validateMappingJson(minimal)
    expect(r.ok).toBe(true)
    expect(r.doc?.mappings[0]).toMatchObject({
      control: 'button',
      interaction: 'toggle',
    })
    expect(r.resolved?.mappings[0]).toMatchObject({
      midiName: 'Ch01.Note.B-1',
      commandId: 100,
      target: 0,
    })
  })

  it('16 進の番号と "Ch01.CC.016" 形式を受け付ける', () => {
    const r = validateMappingJson({
      ...minimal,
      mappings: [
        {
          midi: { channel: 1, cc: '0x10' },
          direction: 'in',
          command: 'Mixer > Volume Adjust',
          target: 'A',
        },
        {
          midi: 'Ch02.Note.C4',
          direction: 'out',
          command: 'Deck Common > Play/Pause',
          target: 'Deck B',
        },
      ],
    })
    expect(r.errors).toEqual([])
    expect(r.resolved?.mappings.map((m) => m.midiName)).toEqual([
      'Ch01.CC.016',
      'Ch02.Note.C4',
    ])
    expect(r.resolved?.mappings[1].target).toBe(1)
  })

  it('音名でのノート指定と channel 0 はパス付きのエラー', () => {
    const r = validateMappingJson({
      ...minimal,
      mappings: [
        {
          midi: { channel: 1, note: 'C3' },
          direction: 'in',
          command: 'Deck Common > Play/Pause',
          target: 'A',
        },
        {
          midi: { channel: 0, cc: 1 },
          direction: 'in',
          command: 'Deck Common > Play/Pause',
          target: 'A',
        },
      ],
    })
    expect(paths(r)).toEqual([
      'mappings[0].midi.note',
      'mappings[1].midi.channel',
    ])
    expect(r.errors[0].message).toContain('番号')
    expect(r.errors[1].message).toContain('1〜16')
  })

  it('知らないコマンドは候補付きのエラー', () => {
    const r = validateMappingJson({
      ...minimal,
      mappings: [
        {
          midi: { channel: 1, cc: 1 },
          direction: 'in',
          command: 'Mixer > Volume Adjst',
          target: 'A',
        },
      ],
    })
    expect(paths(r)).toEqual(['mappings[0].command'])
    expect(r.errors[0].message).toContain('Mixer > Volume Adjust')
  })

  it('control と interaction の組み合わせを確かめる', () => {
    const r = validateMappingJson({
      ...minimal,
      mappings: [
        {
          midi: { channel: 1, cc: 1 },
          direction: 'in',
          command: 'Mixer > Volume Adjust',
          target: 'A',
          control: 'fader',
          interaction: 'toggle',
        },
      ],
    })
    expect(paths(r)).toEqual(['mappings[0].interaction'])
  })

  it('Focus はマッピングではなく device.target に書かせる', () => {
    const r = validateMappingJson({
      ...minimal,
      mappings: [{ ...minimal.mappings[0], target: 'Focus' }],
    })
    expect(r.errors[0].path).toBe('mappings[0].target')
    expect(r.errors[0].message).toContain('device.target')
  })

  it('target を省略すると Device にして注意を出す', () => {
    const r = validateMappingJson({
      ...minimal,
      mappings: [
        {
          midi: { channel: 1, note: 11 },
          direction: 'in',
          command: 'Deck Common > Play/Pause',
        },
      ],
    })
    expect(r.ok).toBe(true)
    expect(r.resolved?.mappings[0].target).toBe(-1)
    expect(r.warnings.map((w) => w.path)).toContain('mappings[0].target')
  })

  it('条件は 2 個まで、空き枠は null で書ける', () => {
    const ok = validateMappingJson({
      ...minimal,
      mappings: [
        {
          ...minimal.mappings[0],
          modifiers: [null, { modifier: 2, value: 1 }],
        },
      ],
    })
    expect(ok.errors).toEqual([])
    expect(ok.resolved?.mappings[0].conditions).toEqual([
      { id: 0, target: 0, valueBits: 0 },
      { id: 2549, target: 0, valueBits: 1 },
    ])
    const ng = validateMappingJson({
      ...minimal,
      mappings: [
        {
          ...minimal.mappings[0],
          modifiers: [
            { modifier: 1, value: 1 },
            { modifier: 2, value: 1 },
            { modifier: 3, value: 1 },
          ],
        },
      ],
    })
    expect(paths(ng)).toEqual(['mappings[0].modifiers'])
  })

  it('出力系コマンドの状態を条件にできる', () => {
    const r = validateMappingJson({
      ...minimal,
      mappings: [
        {
          ...minimal.mappings[0],
          modifiers: [
            {
              condition: 'Track Deck > Cue > Hotcue 1 Type',
              target: 'A',
              value: 0,
            },
          ],
        },
      ],
    })
    expect(r.errors).toEqual([])
    expect(r.resolved?.mappings[0].conditions[0]).toEqual({
      id: 2333,
      target: 0,
      valueBits: 0,
    })
  })

  it('14 bit CC は入力だけ', () => {
    const r = validateMappingJson({
      ...minimal,
      mappings: [
        {
          midi: { channel: 1, cc14: [34, 2] },
          direction: 'out',
          command: 'Mixer > Volume Adjust',
          target: 'A',
        },
      ],
    })
    expect(paths(r)).toEqual(['mappings[0].midi.cc14'])
  })

  it('同じコントロールでエンコーダーモードが食い違うとエラー', () => {
    const base = {
      midi: { channel: 1, cc: 5 },
      direction: 'in',
      command: 'Deck Common > Jog Turn',
      target: 'A',
    }
    const r = validateMappingJson({
      ...minimal,
      mappings: [
        { ...base, encoderMode: '3Fh/41h' },
        { ...base, target: 'B', encoderMode: '7Fh/01h' },
      ],
    })
    expect(paths(r)).toEqual(['mappings[1].encoderMode'])
  })

  it('壊れたマッピングだけを除いて残りは返す', () => {
    const r = validateMappingJson({
      ...minimal,
      mappings: [
        minimal.mappings[0],
        {
          midi: { channel: 1 },
          direction: 'in',
          command: 'Deck Common > Play/Pause',
        },
      ],
    })
    expect(r.ok).toBe(false)
    expect(r.doc?.mappings).toHaveLength(1)
    expect(r.resolved?.mappings).toHaveLength(1)
  })

  it('知らないキーは注意として知らせる', () => {
    const r = validateMappingJson({
      ...minimal,
      mappings: [{ ...minimal.mappings[0], colour: 'red' }],
    })
    expect(r.ok).toBe(true)
    expect(r.warnings.map((w) => w.path)).toContain('mappings[0].colour')
  })

  it('AI に貼り戻す文章にパスとメッセージが入る', () => {
    const text = formatIssuesForAi(
      [{ path: 'mappings[3].command', message: 'コマンドがありません' }],
      [{ path: 'mappings[0].target', message: 'Device にしました' }],
    )
    expect(text).toContain('- mappings[3].command: コマンドがありません')
    expect(text).toContain('- mappings[0].target: Device にしました')
    expect(text.indexOf('mappings[3]')).toBeLessThan(
      text.indexOf('mappings[0]'),
    )
  })
})

describe('フィルターの別名', () => {
  it('"Mixer > Filter Adjust" は Mixer FX Adjust として読み、注意を出す', () => {
    const r = parseMappingJson(
      JSON.stringify({
        ...minimal,
        mappings: [
          {
            midi: { channel: 1, cc: 20 },
            direction: 'in',
            command: 'Mixer > Filter Adjust',
            target: 'A',
          },
        ],
      }),
    )
    expect(r.ok).toBe(true)
    expect(r.doc?.mappings[0].command).toBe('Mixer > Mixer FX Adjust')
    expect(r.warnings.map((w) => w.path)).toContain('mappings[0].command')
  })
})

describe('enum の値の範囲と 14 bit CC の順', () => {
  function parse(mappings: Array<Record<string, unknown>>) {
    return parseMappingJson(JSON.stringify({ ...minimal, mappings }))
  }

  it('範囲の確かな enum で範囲外の value に注意を出す(エラーにはしない)', () => {
    const r = parse([
      {
        midi: { channel: 1, note: 20 },
        direction: 'in',
        command: 'Deck Common > Loop > Loop Size Selector',
        target: 'A',
        control: 'button',
        interaction: 'direct',
        value: 11,
      },
      {
        midi: { channel: 1, note: 21 },
        direction: 'in',
        command: 'Deck Common > Loop > Loop Size Selector',
        target: 'A',
        control: 'button',
        interaction: 'direct',
        value: 10,
      },
    ])
    expect(r.ok).toBe(true)
    const w = r.warnings.filter((x) => x.path.endsWith('.value'))
    expect(w).toHaveLength(1)
    expect(w[0].path).toBe('mappings[0].value')
    expect(w[0].message).toContain('0〜10')
  })

  it('範囲の確かでない enum(Beatjump)には注意を出さない', () => {
    const r = parse([
      {
        midi: { channel: 1, note: 20 },
        direction: 'in',
        command: 'Deck Common > Move > Beatjump',
        target: 'A',
        control: 'button',
        interaction: 'hold',
        value: -13,
      },
    ])
    expect(r.warnings.filter((x) => x.path.endsWith('.value'))).toEqual([])
  })

  it('LED の min / max と条件の値も範囲を確かめる', () => {
    const r = parse([
      {
        midi: { channel: 1, note: 20 },
        direction: 'out',
        command: 'Track Deck > Cue > Hotcue 1 Type',
        target: 'A',
        led: { min: 0, max: 6 },
      },
      {
        midi: { channel: 1, note: 21 },
        direction: 'in',
        command: 'Deck Common > Play/Pause',
        target: 'A',
        modifiers: [
          {
            condition: 'Deck Common > Deck Flavor Selector',
            target: 'A',
            value: 4,
          },
        ],
      },
    ])
    const warned = r.warnings.map((x) => x.path)
    expect(warned).toContain('mappings[0].led.max')
    expect(warned).not.toContain('mappings[0].led.min')
    expect(warned).toContain('mappings[1].modifiers[0].value')
  })

  it('cc14 が [MSB, LSB] の順に見えるときは注意を出す', () => {
    const reversed = parse([
      {
        midi: { channel: 1, cc14: [0, 32] },
        direction: 'in',
        command: 'Deck Common > Tempo Adjust',
        target: 'A',
      },
    ])
    expect(reversed.ok).toBe(true)
    expect(reversed.warnings.map((x) => x.message).join()).toContain('[32, 0]')
    const ok = parse([
      {
        midi: { channel: 1, cc14: [32, 0] },
        direction: 'in',
        command: 'Deck Common > Tempo Adjust',
        target: 'A',
      },
    ])
    expect(ok.warnings.filter((x) => x.path.includes('cc14'))).toEqual([])
  })
})
