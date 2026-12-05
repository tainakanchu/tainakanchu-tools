/**
 * 貼り戻した AI の返答を検証し、プレビューの表と書き出しに使う形にする層。
 *
 * 設計判断:
 * - 検証は validateMappingJson に任せる。この層は「人が表で確かめるときに
 *   気づくべき点」を足すだけ(ライブラリの検証はエラーにならないが、たいてい意図と違うもの)。
 *   - 同じ MIDI に複数の in(modifier 条件まで同じもの)。条件が違えば Shift 違いの
 *     正当な割り当てなので数えない。同じコマンドをターゲットだけ変えて同時に動かすもの
 *     (1 つのボタンで両デッキのフィルターをまとめてオン/オフ)も意図した重複なので数えない。
 *   - modifier 条件に使っているのに、その Modifier を設定する割り当てが無い。
 *     条件が永遠に成り立たず(または常に 0 のまま)、割り当てが効かない。
 *   - カタログに無いコマンド(#ID)・名前が不確かなコマンド。
 *   - ミキシングを External(機材本体のミキサーで混ぜる)にしているのに、Traktor の
 *     ミキサー(Volume・EQ・Filter・Crossfader・Cue・Gain など)を割り当てている。
 *     本体と Traktor で二重にかかるか、効かない。
 * - 機材名・ポート・Device Target は画面の入力欄を正とし、空でなければ JSON の
 *   device を上書きする。AI がポート名を書き換えたり省いたりしても、利用者が入れた値で
 *   書き出されるように。
 */

import {
  extractJsonValue,
  validateMappingJson,
} from '../../../../lib/traktor-mapping'
import type {
  Issue,
  MappingJsonEntry,
  MappingJsonV1,
  ResolvedMapping,
} from '../../../../lib/traktor-mapping'
import type { DeviceInput } from './types'

export type RowFlagKind =
  'duplicate' | 'modifierUnset' | 'unknownCommand' | 'externalMixer'

/**
 * External Mixing のときに割り当てないもの(Traktor の内部ミキサーのコマンド)。
 * FX Unit のオン/オフ(デッキへのアサイン)やメーターは本体のミキサーと関係しないので含めない。
 */
const INTERNAL_MIXER_COMMAND_IDS: ReadonlySet<number> = new Set([
  5, // XFader > Position
  6, // Master Volume Adjust
  8, // Monitor Volume Adjust
  17, // Monitor Mix Adjust
  102, // Volume Adjust
  117, // Gain Adjust
  119, // Monitor Cue On
  301, // EQ > Low Adjust
  302, // EQ > Mid Adjust
  303, // EQ > High Adjust
  304, // EQ > Low Kill
  305, // EQ > Mid Kill
  306, // EQ > High Kill
  307, // EQ > Mid Low Kill
  316, // EQ > Mid Low Adjust
  319, // Mixer FX On(フィルターのオン/オフ)
  320, // Mixer FX Adjust(フィルター)
  349, // Mixer FX Selector
])

export interface RowFlag {
  kind: RowFlagKind
  message: string
}

export interface PreviewRow {
  /** doc.mappings の位置(表の行番号) */
  index: number
  /** 貼り戻した JSON の mappings の位置(エラーのパスと対応) */
  sourceIndex: number
  /** "ch1 CC 16" / "ch1 Note 36" / "ch1 PitchBend" / "ch1 CC 34+2" */
  midiLabel: string
  /** Traktor の表記 "Ch01.Note.C2"(Controller Manager で見比べる用) */
  midiName: string
  direction: 'in' | 'out'
  command: string
  target: string
  control: string
  interaction: string
  value?: number
  conditions: string
  note: string
  flags: Array<RowFlag>
}

export interface PreviewResult {
  ok: boolean
  /** device を画面の入力で上書きした中間 JSON(書き出しに使う)。読めなければ null */
  doc: MappingJsonV1 | null
  rows: Array<PreviewRow>
  errors: Array<Issue>
  warnings: Array<Issue>
  /** 気づくべき点のある行の数 */
  flaggedCount: number
}

export const MODIFIER_FIRST_COMMAND_ID = 2548
export const MODIFIER_LAST_COMMAND_ID = 2555

function midiLabel(m: ResolvedMapping): string {
  const a = m.midi
  if ('pitchBend' in a) return `ch${a.channel} PitchBend`
  if ('cc14' in a) return `ch${a.channel} CC ${a.cc14[0]}+${a.cc14[1]}`
  if ('cc' in a) return `ch${a.channel} CC ${a.cc}`
  return `ch${a.channel} Note ${a.note}`
}

function conditionsText(entry: MappingJsonEntry): string {
  if (!entry.modifiers) return ''
  return entry.modifiers
    .map((c) => {
      if (c === null) return null
      if ('modifier' in c) return `M${c.modifier}=${c.value}`
      const target = c.target !== undefined ? `(${c.target})` : ''
      return `${c.condition}${target}=${c.value}`
    })
    .filter((x): x is string => x !== null)
    .join(', ')
}

function conditionKey(m: ResolvedMapping): string {
  return m.conditions.map((c) => `${c.id}:${c.target}:${c.valueBits}`).join('|')
}

/**
 * 同じコマンドをターゲットだけ変えた割り当てか。1 つのボタンで A と B を同時に切り替える
 * 意図した重複なので、重複として印さない。
 */
function isTargetVariant(a: ResolvedMapping, b: ResolvedMapping): boolean {
  return a.commandId === b.commandId && a.target !== b.target
}

/** 画面の入力(空でないものだけ)で device を上書きする */
export function applyDeviceInput(
  doc: MappingJsonV1,
  input: DeviceInput,
): MappingJsonV1 {
  const device = { ...doc.device }
  if (input.name.trim()) device.comment = input.name.trim()
  if (input.inPort.trim()) device.inPort = input.inPort.trim()
  if (input.outPort.trim()) device.outPort = input.outPort.trim()
  device.target = input.target
  return { ...doc, device }
}

const EMPTY: PreviewResult = {
  ok: false,
  doc: null,
  rows: [],
  errors: [],
  warnings: [],
  flaggedCount: 0,
}

/** AI の返答テキストを検証してプレビューを作る。空なら何も出さない */
export function buildPreview(text: string, input: DeviceInput): PreviewResult {
  if (text.trim() === '') return EMPTY
  const value = extractJsonValue(text)
  if (value === undefined) {
    return {
      ...EMPTY,
      errors: [
        {
          path: '',
          message:
            'JSON が見つかりませんでした。{ "version": 1, "device": {...}, "mappings": [...] } の形の JSON だけを出力してください',
        },
      ],
    }
  }
  const v = validateMappingJson(value)
  if (!v.doc || !v.resolved) {
    return { ...EMPTY, errors: v.errors, warnings: v.warnings }
  }
  const resolved = v.resolved.mappings
  const entries = v.doc.mappings

  // 同じ MIDI + 同じ条件の in をまとめる
  const inGroups = new Map<string, Array<ResolvedMapping>>()
  for (const m of resolved) {
    if (m.direction !== 'in') continue
    const key = `${m.midiName}#${conditionKey(m)}`
    const group = inGroups.get(key)
    if (group) group.push(m)
    else inGroups.set(key, [m])
  }
  // 設定される Modifier(in で Modifier #n に割り当てられているもの)
  const modifierSet = new Set<number>()
  for (const m of resolved) {
    if (
      m.direction === 'in' &&
      m.commandId >= MODIFIER_FIRST_COMMAND_ID &&
      m.commandId <= MODIFIER_LAST_COMMAND_ID
    ) {
      modifierSet.add(m.commandId - MODIFIER_FIRST_COMMAND_ID + 1)
    }
  }

  const rows: Array<PreviewRow> = resolved.map((m, i) => {
    const entry = entries[i]
    const flags: Array<RowFlag> = []
    if (m.direction === 'in') {
      const group = inGroups.get(`${m.midiName}#${conditionKey(m)}`) ?? []
      if (group.some((other) => other !== m && !isTargetVariant(m, other))) {
        flags.push({
          kind: 'duplicate',
          message: `同じ MIDI に入力の割り当てが ${group.length} 件あります(modifier 条件も同じ)。1 回の操作で全部が動きます`,
        })
      }
    }
    for (const c of entry.modifiers ?? []) {
      if (c && 'modifier' in c && !modifierSet.has(c.modifier)) {
        flags.push({
          kind: 'modifierUnset',
          message: `Modifier #${c.modifier} を設定する割り当て(Modifier > Modifier #${c.modifier} の in)がありません`,
        })
      }
    }
    if (
      input.mixing === 'external' &&
      INTERNAL_MIXER_COMMAND_IDS.has(m.commandId)
    ) {
      flags.push({
        kind: 'externalMixer',
        message:
          'ミキシングを External にしているのに Traktor のミキサーを割り当てています。本体のミキサーと二重にかかるか効かないので、外すのが基本です',
      })
    }
    if (!m.command) {
      flags.push({
        kind: 'unknownCommand',
        message: `カタログに無いコマンド(${entry.command})です。既存のマッピング由来ならそのまま書き出せます`,
      })
    } else if (m.command.uncertain) {
      flags.push({
        kind: 'unknownCommand',
        message:
          'このコマンドの名前は参考実装からの推定で、Traktor の表記と違う可能性があります',
      })
    }
    return {
      index: i,
      sourceIndex: m.sourceIndex,
      midiLabel: midiLabel(m),
      midiName: m.midiName,
      direction: m.direction,
      command: entry.command,
      target:
        entry.target !== undefined
          ? String(entry.target)
          : m.command?.targetKind === 'global'
            ? '—'
            : 'Device',
      control: m.direction === 'out' ? 'LED' : m.control,
      interaction: m.direction === 'out' ? 'output' : m.interaction,
      value: m.value,
      conditions: conditionsText(entry),
      note: m.comment,
      flags,
    }
  })

  return {
    ok: v.ok,
    doc: applyDeviceInput(v.doc, input),
    rows,
    errors: v.errors,
    warnings: v.warnings,
    flaggedCount: rows.filter((r) => r.flags.length > 0).length,
  }
}
