import { describe, expect, it } from 'vitest'
import { MAPPING_JSON_TYPESCRIPT } from './schema'

describe('AI に渡す型定義', () => {
  it('中間 JSON の主要なキーがすべて書かれている', () => {
    for (const key of [
      'version: 1',
      'device',
      'comment',
      'inPort',
      'outPort',
      'target',
      'mappings',
      'midi',
      'channel',
      'cc14',
      'pitchBend',
      'direction',
      'command',
      'control',
      'interaction',
      'value',
      'invert',
      'softTakeover',
      'autoRepeat',
      'encoderMode',
      'rotarySensitivity',
      'rotaryAcceleration',
      'resolution',
      'modifiers',
      'condition',
      'led',
      'midiMin',
      'blend',
      'note',
    ]) {
      expect(MAPPING_JSON_TYPESCRIPT).toContain(key)
    }
  })
})
