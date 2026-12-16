import { describe, expect, it } from 'vitest'
import { ByteWriter, base64Decode, base64Encode, bytesEqual } from './binary'
import { decodeControllerConfig, encodeControllerConfig } from './codec'
import { buildControllerConfig, jsonToTsi } from './convert'
import {
  extractControllerBlob,
  parseTsiEntries,
  replaceControllerEntry,
} from './xml'

function sampleBlob(): Uint8Array {
  const r = jsonToTsi({
    version: 1,
    device: { comment: 'Codec' },
    mappings: [
      {
        midi: { channel: 1, note: 11 },
        direction: 'in',
        command: 'Deck Common > Play/Pause',
        target: 'A',
      },
      {
        midi: { channel: 1, note: 11 },
        direction: 'out',
        command: 'Deck Common > Play/Pause',
        target: 'A',
      },
    ],
  })
  return extractControllerBlob(r.tsi ?? '')
}

describe('フレームの読み書き', () => {
  it('読んで書き直すとバイト列が一致する', () => {
    const blob = sampleBlob()
    expect(
      bytesEqual(encodeControllerConfig(decodeControllerConfig(blob)), blob),
    ).toBe(true)
  })

  it('知らないフレームは中身をそのまま残す', () => {
    const cfg = decodeControllerConfig(sampleBlob())
    const dev = cfg.devices[0]
    dev.order.push('XTRA')
    dev.raw.set('XTRA', new Uint8Array([9, 8, 7]))
    cfg.order.push('ZZZZ')
    cfg.raw.set('ZZZZ', new Uint8Array([1, 2, 3, 4, 5]))
    const bytes = encodeControllerConfig(cfg)
    const again = decodeControllerConfig(bytes)
    expect(again.order).toEqual(['DIOI', 'DEVS', 'ZZZZ'])
    expect(again.devices[0].raw.get('XTRA')).toEqual(new Uint8Array([9, 8, 7]))
    expect(bytesEqual(encodeControllerConfig(again), bytes)).toBe(true)
  })

  it('CMAD の未知の末尾データも保つ', () => {
    const cfg = decodeControllerConfig(sampleBlob())
    const m = cfg.devices[0].commands?.mappings[0]
    if (!m) throw new Error('unreachable')
    m.extra = new Uint8Array([0, 0, 0, 42])
    const bytes = encodeControllerConfig(cfg)
    expect(
      decodeControllerConfig(bytes).devices[0].commands?.mappings[0].extra,
    ).toEqual(new Uint8Array([0, 0, 0, 42]))
  })

  it('壊れたデータは例外', () => {
    expect(() =>
      decodeControllerConfig(
        new Uint8Array([0x41, 0x42, 0x43, 0x44, 0, 0, 0, 0]),
      ),
    ).toThrow()
    const w = new ByteWriter(16)
    w.frame('DIOM', (b) => b.frame('DEVS', (x) => x.u32(3)))
    expect(() => decodeControllerConfig(w.toBytes())).toThrow()
  })

  it('空のデバイス一覧も書ける', () => {
    const bytes = encodeControllerConfig(buildControllerConfig([]))
    expect(decodeControllerConfig(bytes).devices).toEqual([])
  })
})

describe('XML', () => {
  it('Base64 の往復', () => {
    const bytes = new Uint8Array(
      Array.from({ length: 300 }, (_, i) => (i * 37) & 255),
    )
    expect(base64Decode(base64Encode(bytes))).toEqual(bytes)
    expect(
      base64Decode(
        `${base64Encode(bytes).slice(0, 10)}\n  ${base64Encode(bytes).slice(10)}`,
      ),
    ).toEqual(bytes)
  })

  it('属性が複数行に分かれた設定ファイルも読め、差し替えではほかのエントリを残す', () => {
    const blob = sampleBlob()
    const xml = `<?xml version="1.0" encoding="UTF-8" standalone="no" ?>
<NIXML><TraktorSettings>
<Entry Name="Browser.Dir.Root" Type="3" Value="C:\\Music&amp;Stuff"></Entry>
<Entry
  Type="3"
  Name="DeviceIO.Config.Controller"
  Value="${base64Encode(new Uint8Array([1, 2, 3]))}"></Entry>
</TraktorSettings></NIXML>`
    expect(parseTsiEntries(xml)[0]).toEqual({
      name: 'Browser.Dir.Root',
      type: '3',
      value: 'C:\\Music&Stuff',
    })
    const replaced = replaceControllerEntry(xml, blob)
    expect(extractControllerBlob(replaced)).toEqual(blob)
    expect(replaced).toContain('Value="C:\\Music&amp;Stuff"')
  })
})
