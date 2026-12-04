import { describe, expect, it } from 'vitest'
import { jsonToTsi, parseMappingJson } from '../../../../lib/traktor-mapping'
import {
  buildBaseMapping,
  formatMappingJsonCompact,
  listDevices,
} from './baseMapping'

function sampleTsi(): string {
  const r = jsonToTsi({
    version: 1,
    device: { comment: 'Base Device', inPort: 'Port A' },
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
        midi: { channel: 1, cc: 20 },
        direction: 'in',
        command: 'Mixer > Mixer FX Adjust',
        target: 'A',
        control: 'fader',
        interaction: 'direct',
      },
    ],
  })
  if (!r.tsi) throw new Error('sample tsi')
  return r.tsi
}

describe('既存の .tsi を土台にする', () => {
  it('デバイスを一覧し、選んだ 1 台を 1 行 1 件の JSON にする', () => {
    const xml = sampleTsi()
    const list = listDevices(xml)
    expect(list.ok).toBe(true)
    if (!list.ok) return
    expect(list.devices).toHaveLength(1)
    expect(list.devices[0]).toMatchObject({
      comment: 'Base Device',
      convertible: true,
      mappingCount: 2,
    })
    const r = buildBaseMapping(xml, 'base.tsi', list.devices[0])
    expect(r.base).toMatchObject({
      fileName: 'base.tsi',
      deviceComment: 'Base Device',
      mappingCount: 2,
    })
    const json = r.base?.json ?? ''
    // mappings は 1 件 1 行
    expect(json.split('\n').filter((l) => l.includes('"midi"'))).toHaveLength(2)
    // そのまま貼り戻しても読める
    const parsed = parseMappingJson(json)
    expect(parsed.ok).toBe(true)
    expect(parsed.doc?.mappings).toHaveLength(2)
  })

  it('.tsi でないファイルはメッセージを返す', () => {
    const r = listDevices('<html></html>')
    expect(r.ok).toBe(false)
  })

  it('マッピング 0 件でも JSON として読める形', () => {
    const text = formatMappingJsonCompact({
      version: 1,
      device: { comment: 'Empty' },
      mappings: [],
    })
    expect(JSON.parse(text)).toEqual({
      version: 1,
      device: { comment: 'Empty' },
      mappings: [],
    })
  })
})
