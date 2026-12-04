import { describe, expect, it } from 'vitest'
import {
  MAX_LEARNED_CONTROLS,
  applyMidiMessage,
  formatLearnedAddress,
  formatValueRange,
  guessControl,
  learnedMidiJson,
  parseMidiMessage,
} from './midiLearn'
import type { LearnedControl } from './midiLearn'

/** 生のバイト列を順に流し込んだ一覧 */
function feed(messages: Array<Array<number>>): Array<LearnedControl> {
  let list: Array<LearnedControl> = []
  messages.forEach((data, i) => {
    const msg = parseMidiMessage(data)
    if (msg) list = applyMidiMessage(list, msg, i)
  })
  return list
}

describe('MIDI メッセージの読み取り', () => {
  it('CC・Note On/Off・PitchBend を読み、チャンネルは 1 始まり', () => {
    expect(parseMidiMessage([0xb0, 16, 64])).toEqual({
      channel: 1,
      kind: 'cc',
      number: 16,
      value: 64,
    })
    expect(parseMidiMessage([0x99, 36, 100])).toEqual({
      channel: 10,
      kind: 'note',
      number: 36,
      value: 100,
    })
    expect(parseMidiMessage([0x80, 36, 64])).toMatchObject({
      kind: 'note',
      value: 0,
    })
    expect(parseMidiMessage([0xef, 0x7f, 0x7f])).toEqual({
      channel: 16,
      kind: 'pitchBend',
      number: null,
      value: 16383,
    })
  })

  it('システムメッセージやプログラムチェンジは捨てる', () => {
    expect(parseMidiMessage([0xf8])).toBeNull()
    expect(parseMidiMessage([0xfe, 0, 0])).toBeNull()
    expect(parseMidiMessage([0xc0, 1])).toBeNull()
    expect(parseMidiMessage([0xd0, 1, 0])).toBeNull()
  })
})

describe('一覧へのまとめ', () => {
  it('同じコントロールは 1 行にまとめ、触った順に並ぶ', () => {
    const list = feed([
      [0x90, 11, 127],
      [0xb0, 16, 0],
      [0x90, 11, 0],
      [0xb0, 16, 5],
    ])
    expect(list.map(formatLearnedAddress)).toEqual(['ch1 Note 11', 'ch1 CC 16'])
    expect(list[0]).toMatchObject({ values: [0, 127], count: 2, min: 0 })
    expect(list[1]).toMatchObject({ values: [0, 5], max: 5 })
  })

  it('元の配列は変えない', () => {
    const list = feed([[0xb0, 1, 1]])
    const next = applyMidiMessage(
      list,
      { channel: 1, kind: 'cc', number: 1, value: 2 },
      9,
    )
    expect(list[0].values).toEqual([1])
    expect(next[0].values).toEqual([1, 2])
  })

  it('上限を超えた新しいコントロールは足さない', () => {
    const msgs: Array<Array<number>> = []
    for (let ch = 0; ch < 16; ch++)
      for (let n = 0; n < 40; n++) msgs.push([0xb0 + ch, n, 1])
    expect(feed(msgs)).toHaveLength(MAX_LEARNED_CONTROLS)
  })

  it('AI 向けの midi 表記は中間 JSON と同じ形', () => {
    const [cc, note, pb] = feed([
      [0xb1, 7, 1],
      [0x90, 60, 127],
      [0xe0, 0, 64],
    ])
    expect(learnedMidiJson(cc)).toBe('{ "channel": 2, "cc": 7 }')
    expect(learnedMidiJson(note)).toBe('{ "channel": 1, "note": 60 }')
    expect(learnedMidiJson(pb)).toBe('{ "channel": 1, "pitchBend": true }')
  })
})

describe('コントロールの種類の推定', () => {
  it('ノートはボタン、PitchBend はフェーダー', () => {
    expect(guessControl(feed([[0x90, 1, 127]])[0])).toBe('button')
    expect(guessControl(feed([[0xe0, 0, 64]])[0])).toBe('fader')
  })

  it('0 と 127 だけの CC はボタン(127 しか来ないものも)', () => {
    expect(
      guessControl(
        feed([
          [0xb0, 1, 127],
          [0xb0, 1, 0],
          [0xb0, 1, 127],
        ])[0],
      ),
    ).toBe('button')
    expect(guessControl(feed([[0xb0, 1, 127]])[0])).toBe('button')
  })

  it('いろいろな値が見えた CC はフェーダー', () => {
    const msgs = [0, 10, 20, 30, 40, 50, 60].map((v) => [0xb0, 7, v])
    const c = feed(msgs)[0]
    expect(guessControl(c)).toBe('fader')
    expect(formatValueRange(c)).toBe('0〜60(7 通り)')
  })

  it('01h / 7Fh を繰り返す CC はエンコーダー(7Fh/01h)', () => {
    const msgs = [1, 1, 1, 2, 1, 127, 127, 127, 126].map((v) => [0xb0, 9, v])
    expect(guessControl(feed(msgs)[0])).toBe('encoder-7f01')
  })

  it('41h / 3Fh を繰り返す CC はエンコーダー(3Fh/41h)', () => {
    const msgs = [65, 65, 65, 66, 63, 63, 63].map((v) => [0xb0, 9, v])
    expect(guessControl(feed(msgs)[0])).toBe('encoder-3f41')
  })

  it('中央付近をゆっくり動かしたフェーダーはエンコーダーと見なさない', () => {
    const msgs = [58, 59, 60, 61, 62, 63, 64, 65, 66].map((v) => [0xb0, 9, v])
    expect(guessControl(feed(msgs)[0])).toBe('fader')
  })

  it('値が少なすぎれば不明', () => {
    expect(
      guessControl(
        feed([
          [0xb0, 3, 30],
          [0xb0, 3, 31],
        ])[0],
      ),
    ).toBe('unknown')
  })
})
