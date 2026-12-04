/**
 * MIDI コントロールの名前("Ch01.CC.000" など)と、DDDC(MIDI 定義の一覧)の生成。
 *
 * 実データ(Traktor 1.2〜4.0 が書き出した Generic MIDI 約 50 台分)で確定した規則:
 * - 名前は `Ch{2 桁のチャンネル}.CC.{3 桁の番号}`、`Ch{..}.Note.{音名}{オクターブ}`、
 *   `Ch{..}.PitchBend`。音名はシャープ表記で、ノート 0 = `C-1`、60 = `C4`、
 *   127 = `G9`(オクターブ = floor(n / 12) - 1)。フラットや `C-1` 以外の負号表記は無い。
 * - 14 bit の組み合わせ CC は `Ch01.CC.034+Ch01.CC.002` のように `+` でつなぐ。
 *   順序は Traktor 上での指定順で、両方の並びが実データに現れる。
 * - DDCI / DDCO はどちらも「チャンネル 1〜16 ごとに CC 0〜127 → Note 0〜127 →
 *   PitchBend」の 4112 件が必ず先頭にあり、14 bit の組み合わせを使ったぶんだけ
 *   入力側の末尾に足される。値は 種別(入力 7 / 出力 8)、最小 0.0、最大 127.0
 *   (PitchBend と 14 bit は 16383.0)、エンコーダーモード 1(7Fh/01h)、ID -1。
 *   エンコーダーモードだけがコントロールごとに 0(3Fh/41h)へ書き換わる。
 * - よって DDDC は「既定の一覧 + エンコーダーモードの上書き + 末尾の追加分」で
 *   再現できる(実データの全 Generic MIDI デバイスでバイト一致を確認済み)。
 */

import { floatToBits } from './binary'
import type { MidiDefinition, MidiDefinitionSet } from './codec'

export const NOTE_NAMES = [
  'C',
  'C#',
  'D',
  'D#',
  'E',
  'F',
  'F#',
  'G',
  'G#',
  'A',
  'A#',
  'B',
] as const

export type MidiAddress =
  | { channel: number; cc: number }
  | { channel: number; note: number }
  | { channel: number; pitchBend: true }
  | { channel: number; cc14: [number, number] }

export function noteName(note: number): string {
  return `${NOTE_NAMES[note % 12]}${Math.floor(note / 12) - 1}`
}

function ch(channel: number): string {
  return `Ch${String(channel).padStart(2, '0')}`
}

function ccName(channel: number, cc: number): string {
  return `${ch(channel)}.CC.${String(cc).padStart(3, '0')}`
}

export function formatMidiAddress(a: MidiAddress): string {
  if ('cc' in a) return ccName(a.channel, a.cc)
  if ('note' in a) return `${ch(a.channel)}.Note.${noteName(a.note)}`
  if ('pitchBend' in a) return `${ch(a.channel)}.PitchBend`
  return `${ccName(a.channel, a.cc14[0])}+${ccName(a.channel, a.cc14[1])}`
}

const SINGLE_RE =
  /^Ch(\d\d)\.(?:CC\.(\d{3})|Note\.([A-G]#?)(-1|\d)|(PitchBend))$/

function parseSingle(
  name: string,
): { channel: number; cc?: number; note?: number; pitchBend?: true } | null {
  const exec = SINGLE_RE.exec(name)
  if (!exec) return null
  const m: ReadonlyArray<string | undefined> = exec
  const channel = Number(m[1])
  if (channel < 1 || channel > 16) return null
  if (m[2] !== undefined) {
    const cc = Number(m[2])
    return cc <= 127 ? { channel, cc } : null
  }
  if (m[3] !== undefined) {
    const idx = (NOTE_NAMES as ReadonlyArray<string>).indexOf(m[3])
    const note = (Number(m[4]) + 1) * 12 + idx
    return idx >= 0 && note >= 0 && note <= 127 ? { channel, note } : null
  }
  return { channel, pitchBend: true }
}

/** Traktor のコントロール名を読む。読めない名前(NI 製デバイスの "Shift" など)は null */
export function parseMidiAddress(name: string): MidiAddress | null {
  const parts = name.split('+')
  if (parts.length === 1) {
    const s = parseSingle(name)
    if (!s) return null
    if (s.cc !== undefined) return { channel: s.channel, cc: s.cc }
    if (s.note !== undefined) return { channel: s.channel, note: s.note }
    return { channel: s.channel, pitchBend: true }
  }
  if (parts.length !== 2) return null
  const a = parseSingle(parts[0])
  const b = parseSingle(parts[1])
  if (
    !a ||
    !b ||
    a.cc === undefined ||
    b.cc === undefined ||
    a.channel !== b.channel
  ) {
    return null
  }
  const out: MidiAddress = { channel: a.channel, cc14: [a.cc, b.cc] }
  // 組み立て直して元の名前に戻ることを確かめる(表記揺れを黙って正規化しない)
  return formatMidiAddress(out) === name ? out : null
}

// ---------------------------------------------------------------------------
// DDDC
// ---------------------------------------------------------------------------

export const DEFINITION_TYPE_IN = 7
export const DEFINITION_TYPE_OUT = 8
/** DCDT のエンコーダーモード。1 が既定 */
export const ENCODER_MODE_7F01 = 1
export const ENCODER_MODE_3F41 = 0

const BITS_127 = floatToBits(127)
const BITS_16383 = floatToBits(16383)
const BITS_0 = floatToBits(0)

function def(name: string, type: number, maxBits: number): MidiDefinition {
  return {
    name,
    controlType: type,
    minBits: BITS_0,
    maxBits,
    encoderMode: ENCODER_MODE_7F01,
    controlId: -1,
  }
}

/** Traktor が必ず書く 4112 件の既定の MIDI 定義(入力なら 7、出力なら 8) */
export function standardDefinitions(
  direction: 'in' | 'out',
): Array<MidiDefinition> {
  const type = direction === 'in' ? DEFINITION_TYPE_IN : DEFINITION_TYPE_OUT
  const out: Array<MidiDefinition> = []
  for (let c = 1; c <= 16; c++) {
    for (let n = 0; n < 128; n++) out.push(def(ccName(c, n), type, BITS_127))
    for (let n = 0; n < 128; n++) {
      out.push(def(`${ch(c)}.Note.${noteName(n)}`, type, BITS_127))
    }
    out.push(def(`${ch(c)}.PitchBend`, type, BITS_16383))
  }
  return out
}

export const STANDARD_DEFINITION_COUNT = 16 * 257

/**
 * 既定の一覧からの差分。DDDC をこれだけで再現できる。
 * - encoderModes: 既定の位置に残っている定義のうち、エンコーダーモードが 1 以外のもの
 * - tail: 既定の並びの後ろに付いている定義。14 bit の組み合わせ CC のほか、
 *   既定の定義が元の位置から抜かれて末尾に付け直されていることもある
 *   (cmdr で編集された XDJ-XZ 用マッピングで、`Ch01.Note.B-1` などが末尾に移っていた)。
 *   再構成では、tail に名前がある既定の定義を元の位置から外す。
 */
export interface DefinitionListSpec {
  encoderModes: Map<string, number>
  tail: Array<MidiDefinition>
}

export interface DefinitionSpec {
  in: DefinitionListSpec
  out: DefinitionListSpec
}

function sameExceptEncoder(a: MidiDefinition, b: MidiDefinition): boolean {
  return (
    a.name === b.name &&
    a.controlType === b.controlType &&
    a.minBits === b.minBits &&
    a.maxBits === b.maxBits &&
    a.controlId === b.controlId &&
    !a.extra &&
    !b.extra
  )
}

function listSpec(
  defs: Array<MidiDefinition>,
  direction: 'in' | 'out',
): DefinitionListSpec | null {
  const std = standardDefinitions(direction)
  const stdIndex = new Map(std.map((d, i) => [d.name, i]))
  const encoderModes = new Map<string, number>()
  const skipped = new Set<string>()
  let i = 0
  let j = 0
  // 既定の並びに沿って進む。途中で既定の定義が抜けていたら「末尾へ移された」とみなす
  for (; i < defs.length && j < std.length; i++) {
    const at = stdIndex.get(defs[i].name)
    if (at === undefined || at < j) break
    for (; j < at; j++) skipped.add(std[j].name)
    if (!sameExceptEncoder(defs[i], std[j])) return null
    if (defs[i].encoderMode !== ENCODER_MODE_7F01) {
      encoderModes.set(defs[i].name, defs[i].encoderMode)
    }
    j++
  }
  for (; j < std.length; j++) skipped.add(std[j].name)
  const tail = defs.slice(i)
  const tailNames = new Set(tail.map((d) => d.name))
  if (tailNames.size !== tail.length) return null
  for (const name of skipped) if (!tailNames.has(name)) return null
  // tail にある既定の名前は、すべて「抜かれた」ものでなければならない
  for (const d of tail) {
    if (stdIndex.has(d.name) && !skipped.has(d.name)) return null
  }
  return { encoderModes, tail }
}

/**
 * 既存の DDDC を「既定 + 差分」に分解する。Generic MIDI 以外のデバイス
 * (NI 製コントローラー)は一覧の形が違うので null を返す。
 */
export function extractDefinitionSpec(
  set: MidiDefinitionSet,
): DefinitionSpec | null {
  const inSpec = listSpec(set.in, 'in')
  const outSpec = listSpec(set.out, 'out')
  if (!inSpec || !outSpec) return null
  return { in: inSpec, out: outSpec }
}

function buildList(
  direction: 'in' | 'out',
  spec: DefinitionListSpec,
): Array<MidiDefinition> {
  const moved = new Set(spec.tail.map((d) => d.name))
  const list = standardDefinitions(direction).filter((d) => !moved.has(d.name))
  for (const d of list) {
    const mode = spec.encoderModes.get(d.name)
    if (mode !== undefined) d.encoderMode = mode
  }
  return [...list, ...spec.tail.map((d) => ({ ...d }))]
}

export function buildDefinitions(spec: DefinitionSpec): MidiDefinitionSet {
  return { in: buildList('in', spec.in), out: buildList('out', spec.out) }
}

export function emptyDefinitionSpec(): DefinitionSpec {
  return {
    in: { encoderModes: new Map(), tail: [] },
    out: { encoderModes: new Map(), tail: [] },
  }
}

/** 14 bit の組み合わせ CC の定義(入力側の末尾に足すもの) */
export function comboDefinition(
  name: string,
  direction: 'in' | 'out',
): MidiDefinition {
  return def(
    name,
    direction === 'in' ? DEFINITION_TYPE_IN : DEFINITION_TYPE_OUT,
    BITS_16383,
  )
}
