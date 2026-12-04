import { describe, expect, it } from 'vitest'
import { bitsToFloat } from './binary'
import { decodeControllerConfig, encodeControllerConfig } from './codec'
import type { TsiDevice } from './codec'
import {
  buildControllerConfig,
  jsonToTsi,
  listTsiDevices,
  tsiToJson,
} from './convert'
import { validateMappingJson } from './json'
import { STANDARD_DEFINITION_COUNT } from './midi'
import type { MappingJsonV1 } from './schema'
import { buildMappingTsi, extractControllerBlob } from './xml'

/** 小さなテスト用マッピング(実在の機材とは関係ない) */
const sample: MappingJsonV1 = {
  version: 1,
  device: { comment: 'Unit Test', inPort: 'Test In', target: 'B' },
  mappings: [
    {
      midi: { channel: 1, note: 11 },
      direction: 'in',
      command: 'Deck Common > Play/Pause',
      target: 'A',
      control: 'button',
      interaction: 'toggle',
    },
    {
      midi: { channel: 1, note: 11 },
      direction: 'out',
      command: 'Deck Common > Play/Pause',
      target: 'A',
    },
    {
      midi: { channel: 1, cc: 19 },
      direction: 'in',
      command: 'Mixer > Volume Adjust',
      target: 'Device',
      control: 'fader',
      interaction: 'direct',
      softTakeover: true,
    },
    {
      midi: { channel: 2, cc: 33 },
      direction: 'in',
      command: 'Deck Common > Jog Turn',
      target: 'B',
      control: 'encoder',
      interaction: 'relative',
      encoderMode: '3Fh/41h',
      rotarySensitivity: 0.3,
      modifiers: [null, { modifier: 1, value: 1 }],
    },
    {
      midi: { channel: 1, cc14: [34, 2] },
      direction: 'in',
      command: 'Deck Common > Tempo Adjust',
      target: 'A',
      control: 'fader',
      interaction: 'direct',
      invert: true,
    },
    {
      midi: { channel: 1, note: 60 },
      direction: 'in',
      command: 'Track Deck > Cue > Select/Set+Store Hotcue',
      target: 'A',
      control: 'button',
      interaction: 'hold',
      value: 2,
      note: 'Hotcue 3 ',
    },
    {
      midi: { channel: 1, note: 60 },
      direction: 'out',
      command: 'Track Deck > Cue > Hotcue 1 Type',
      target: 'A',
      led: { min: 0, max: 0, midiMax: 100 },
    },
    {
      midi: { channel: 3, pitchBend: true },
      direction: 'in',
      command: 'Master Clock > Auto Master Mode',
      control: 'button',
      interaction: 'direct',
      value: 1,
    },
  ],
}

describe('JSON → TSI', () => {
  const r = jsonToTsi(sample)

  it('エラー無く書き出せる', () => {
    expect(r.errors).toEqual([])
    expect(r.tsi).not.toBeNull()
  })

  it('Controller Manager の Export と同じ XML の形', () => {
    const tsi = r.tsi ?? ''
    expect(
      tsi.startsWith(
        '<?xml version="1.0" encoding="UTF-8" standalone="no" ?>\n<NIXML><TraktorSettings><Entry Name="DeviceIO.Config.Controller" Type="3" Value="',
      ),
    ).toBe(true)
    expect(
      tsi.endsWith(
        '<Entry Name="Flavour" Type="1" Value="-1"></Entry>\n<Entry Name="Version" Type="1" Value="0"></Entry>\n</TraktorSettings>\n</NIXML>\n',
      ),
    ).toBe(true)
  })

  it('デバイスの見出しと MIDI 定義', () => {
    const cfg = decodeControllerConfig(extractControllerBlob(r.tsi ?? ''))
    expect(cfg.order).toEqual(['DIOI', 'DEVS'])
    const dev = cfg.devices[0]
    expect(dev).toMatchObject({
      name: 'Generic MIDI',
      order: ['DDIF', 'DDIV', 'DDIC', 'DDPT', 'DDDC', 'DDCB', 'DVST'],
      deviceTarget: 2,
      comment: 'Unit Test',
      ports: { in: 'Test In', out: 'All Ports' },
    })
    expect(dev.version?.text).toBe('4.0.2 13')
    const defs = dev.definitions
    expect(defs?.in).toHaveLength(STANDARD_DEFINITION_COUNT + 1)
    expect(defs?.out).toHaveLength(STANDARD_DEFINITION_COUNT)
    expect(defs?.in.at(-1)?.name).toBe('Ch01.CC.034+Ch01.CC.002')
    expect(bitsToFloat(defs?.in.at(-1)?.maxBits ?? 0)).toBe(16383)
    expect(defs?.in.find((d) => d.name === 'Ch02.CC.033')?.encoderMode).toBe(0)
    expect(defs?.in.find((d) => d.name === 'Ch02.CC.032')?.encoderMode).toBe(1)
  })

  it('マッピングとバインディングの ID が対応する', () => {
    const dev = decodeControllerConfig(extractControllerBlob(r.tsi ?? ''))
      .devices[0]
    const cb = dev.commands
    expect(cb?.mappings).toHaveLength(sample.mappings.length)
    expect(cb?.bindings.map((b) => b.bindingId)).toEqual(
      cb?.mappings.map((m) => m.bindingId),
    )
    expect(cb?.bindings[0].name).toBe('Ch01.Note.B-1')
    const hotcue = cb?.mappings[5].settings
    expect(hotcue).toMatchObject({
      controlType: 0,
      interaction: 2,
      hasValueUI: true,
      setValueBits: 2,
      comment: 'Hotcue 3 ',
    })
    const fader = cb?.mappings[2].settings
    expect(fader).toMatchObject({
      controlType: 1,
      interaction: 3,
      target: -1,
      softTakeover: true,
      valueUIType: 2,
      ledBlend: true,
    })
  })

  it('TSI → JSON で同じ内容に戻る', () => {
    const back = tsiToJson(r.tsi ?? '')
    expect(back.errors).toEqual([])
    expect(back.warnings).toEqual([])
    expect(back.doc).toEqual(validateMappingJson(sample).doc)
  })

  it('もう一度 TSI にするとバイト列まで同じ', () => {
    const back = tsiToJson(r.tsi ?? '')
    expect(jsonToTsi(back.doc).tsi).toBe(r.tsi)
  })
})

describe('コマンド固有の既定値', () => {
  const doc: MappingJsonV1 = {
    version: 1,
    device: { comment: 'Jog' },
    mappings: [
      {
        midi: { channel: 1, cc: 34 },
        direction: 'in',
        command: 'Deck Common > Jog Turn',
        target: 'A',
        control: 'encoder',
        interaction: 'relative',
        encoderMode: '3Fh/41h',
      },
      {
        midi: { channel: 1, cc: 35 },
        direction: 'in',
        command: 'Deck Common > Jog Turn',
        target: 'A',
        control: 'encoder',
        interaction: 'relative',
        rotarySensitivity: 5,
      },
      {
        midi: { channel: 1, note: 0 },
        direction: 'out',
        command: 'Track Deck > Cue > Hotcue 1 Type',
        target: 'A',
      },
    ],
  }
  const r = jsonToTsi(doc)
  const settings = decodeControllerConfig(
    extractControllerBlob(r.tsi ?? ''),
  ).devices[0].commands?.mappings.map((m) => m.settings)

  it('Jog Turn の rotarySensitivity は省略時 1(全体の既定 5 ではない)', () => {
    expect(settings?.[0].rotarySensitivity).toBe(1)
    expect(settings?.[1].rotarySensitivity).toBe(5)
  })

  it('Hotcue n Type の出力は Traktor 4 と同じ欄の値で書く', () => {
    expect(settings?.[2]).toMatchObject({
      valueUIType: 1,
      valueUIType2: 2,
      resolutionBits: 0x3d800000,
      setValueBits: 0xffffffff,
      ledMinBits: 0xffffffff,
      ledMaxBits: 5,
    })
  })

  it('TSI → JSON → TSI で戻り、既定と違う感度だけが JSON に出る', () => {
    const back = tsiToJson(r.tsi ?? '')
    expect(back.warnings).toEqual([])
    expect(back.doc?.mappings[0].rotarySensitivity).toBeUndefined()
    expect(back.doc?.mappings[1].rotarySensitivity).toBe(5)
    expect(jsonToTsi(back.doc).tsi).toBe(r.tsi)
  })
})

describe('TSI → JSON', () => {
  it('デバイスの一覧と、NI 製デバイスの扱い', () => {
    const generic = decodeControllerConfig(
      extractControllerBlob(jsonToTsi(sample).tsi ?? ''),
    ).devices[0]
    const ni: TsiDevice = {
      name: 'Traktor.Kontrol Test',
      order: ['DDIC', 'ZZZZ'],
      comment: 'NI',
      raw: new Map([['ZZZZ', new Uint8Array([1, 2, 3, 4])]]),
    }
    const tsi = buildMappingTsi(
      encodeControllerConfig(buildControllerConfig([ni, generic])),
    )
    expect(
      listTsiDevices(tsi).map((d) => [d.name, d.convertible, d.mappingCount]),
    ).toEqual([
      ['Traktor.Kontrol Test', false, 0],
      ['Generic MIDI', true, sample.mappings.length],
    ])
    const auto = tsiToJson(tsi)
    expect(auto.deviceIndex).toBe(1)
    expect(auto.warnings[0].message).toContain('2 台')
    const bad = tsiToJson(tsi, 0)
    expect(bad.ok).toBe(false)
    expect(bad.errors[0].message).toContain('JSON にできません')
  })

  it('TSI でないものはエラー', () => {
    expect(tsiToJson('<foo/>').ok).toBe(false)
  })
})
