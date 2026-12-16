import { describe, expect, it } from 'vitest'
import { createInitialState, parseState, serializeState } from './storage'
import type { TraktorMappingState } from './types'

const state: TraktorMappingState = {
  device: {
    name: 'My DJ',
    inPort: 'IN',
    outPort: 'OUT',
    target: 'B',
    mixing: 'external',
  },
  wishes: '左半分をデッキ A',
  learned: [
    {
      id: '1:cc:16',
      channel: 1,
      kind: 'cc',
      number: 16,
      min: 0,
      max: 127,
      values: [0, 64, 127],
      count: 10,
      name: '左ボリューム',
      lastAt: 12345,
    },
    {
      id: '1:pitchBend:-',
      channel: 1,
      kind: 'pitchBend',
      number: null,
      min: 0,
      max: 16383,
      values: [],
      count: 3,
      name: '',
      lastAt: 1,
    },
  ],
  base: {
    fileName: 'old.tsi',
    deviceComment: 'Old',
    mappingCount: 2,
    json: '{}',
  },
  response: '```json\n{}\n```',
  promptOptions: { includeOutCatalog: false, includeUncertain: true },
}

describe('保存と復元', () => {
  it('書いて読むと元に戻る(lastAt は 0 に戻る)', () => {
    const restored = parseState(serializeState(state))
    expect(restored).toEqual({
      ...state,
      learned: state.learned.map((c) => ({ ...c, lastAt: 0 })),
    })
  })

  it('壊れた JSON や想定外の形は初期状態', () => {
    expect(parseState('{')).toEqual(createInitialState())
    expect(parseState('[1,2]')).toEqual(createInitialState())
    expect(parseState(null)).toEqual(createInitialState())
  })

  it('壊れた項目だけ落とし、読めるものは残す', () => {
    const raw = JSON.stringify({
      device: { name: 'X', target: 'Z' },
      wishes: 3,
      learned: [
        { channel: 0, kind: 'cc', number: 1 },
        { channel: 1, kind: 'cc', number: 200 },
        { channel: 1, kind: 'sysex', number: 1 },
        { channel: 2, kind: 'note', number: 36, values: [0, 127, 'x', 300] },
        { channel: 2, kind: 'note', number: 36 },
      ],
      base: { json: '' },
      promptOptions: { includeOutCatalog: 'yes' },
    })
    const s = parseState(raw)
    expect(s.device).toEqual({
      name: 'X',
      inPort: '',
      outPort: '',
      target: 'Focus',
      mixing: 'internal',
    })
    expect(s.wishes).toBe('')
    expect(s.learned).toHaveLength(1)
    expect(s.learned[0]).toMatchObject({
      id: '2:note:36',
      values: [0, 127],
      min: 0,
      max: 127,
    })
    expect(s.base).toBeNull()
    expect(s.promptOptions.includeOutCatalog).toBe(true)
  })

  it('ミキシングの項目が無い古い保存データは Internal として読む', () => {
    const raw = JSON.stringify({
      ...state,
      device: { name: 'Old', inPort: '', outPort: '', target: 'A' },
    })
    expect(parseState(raw).device.mixing).toBe('internal')
    const bad = JSON.stringify({
      ...state,
      device: { ...state.device, mixing: 'both' },
    })
    expect(parseState(bad).device.mixing).toBe('internal')
  })
})
