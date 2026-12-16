/**
 * AI が出力した中間 JSON の取り出しと検証。
 *
 * 設計判断:
 * - **AI の出力は間違っている前提で読む。** ```json フェンス、前後の説明文、末尾カンマ、
 *   スマートクォートは黙って取り除く(src/lib/trip-notes/aiImport.ts と同じ考え方。
 *   処理もそこから写して簡略化した)。
 * - エラーは「パス + 日本語の説明 + 直し方」にする。利用者はこれを AI にそのまま
 *   貼り戻して直させる(formatIssuesForAi)。そのため、メッセージだけ読んで
 *   何をどう直せばよいかわかる文にし、候補があれば必ず添える。
 * - 部分成功を許す。100 件中 3 件が壊れていても、残り 97 件は正規化した doc に入れて
 *   返す(ok は false)。どこまで変換するかは UI が決める。
 * - 「黙って直す」のは表記揺れまで(大文字小文字、"Deck A" と "A"、16 進の番号など)。
 *   意味が変わりうるもの(音名でのノート指定、channel 0、存在しないコマンド)は
 *   エラーにして AI に直させる。
 */

import { findCommand } from './catalog'
import type { ControlType, Interaction, TraktorCommand } from './catalog'
import type { Condition } from './codec'
import { formatMidiAddress, parseMidiAddress } from './midi'
import type { MidiAddress } from './midi'
import type {
  ConditionJson,
  LedJson,
  MappingJsonDevice,
  MappingJsonEntry,
  MappingJsonV1,
  MidiJson,
} from './schema'
import {
  DEVICE_TARGETS,
  EMPTY_CONDITION,
  ENCODER_MODE_CODES,
  INTERACTIONS_BY_CONTROL,
  MODIFIER_FIRST_ID,
  MODIFIER_LAST_ID,
  encodeValue,
  parseTarget,
  targetToName,
} from './settings'
import type { EncoderModeName } from './settings'

export interface Issue {
  /** 例 "mappings[3].command"。全体に関わるものは "" */
  path: string
  message: string
}

export interface ResolvedMapping {
  /** Traktor のコントロール名("Ch01.CC.016") */
  midiName: string
  midi: MidiAddress
  direction: 'in' | 'out'
  commandId: number
  command: TraktorCommand | undefined
  /** 出力は常に led */
  control: ControlType
  /** 出力は常に output */
  interaction: Interaction
  target: number
  value?: number
  invert?: boolean
  softTakeover?: boolean
  autoRepeat?: boolean
  rotarySensitivity?: number
  rotaryAcceleration?: number
  resolution?: number
  /** DCDT に書くエンコーダーモード(1 = 7Fh/01h, 0 = 3Fh/41h)。未指定なら undefined */
  encoderMode?: number
  conditions: [Condition, Condition]
  led?: LedJson
  comment: string
  /** 入力 JSON の mappings の何番目か(エラー表示用) */
  sourceIndex: number
}

export interface ResolvedDocument {
  deviceComment: string
  inPort: string
  outPort: string
  /** DDIF。0 = Focus, 1..4 = A..D */
  deviceTarget: number
  mappings: Array<ResolvedMapping>
}

export interface MappingParseResult {
  ok: boolean
  /** 正規化した中間 JSON。壊れていたマッピングは除いてある。全体が読めなければ null */
  doc: MappingJsonV1 | null
  errors: Array<Issue>
  warnings: Array<Issue>
}

export interface MappingValidation extends MappingParseResult {
  resolved: ResolvedDocument | null
}

// ---------------------------------------------------------------------------
// テキスト → JSON(寛容に)
// ---------------------------------------------------------------------------

const FENCE_RE = /```[a-zA-Z0-9_-]*[ \t]*\r?\n?([\s\S]*?)```/g
const FENCE_MARKER_RE = /```[a-zA-Z0-9_-]*[ \t]*\r?\n?/g

/** 末尾カンマを取る。文字列リテラルの中は触らない */
function stripTrailingCommas(text: string): string {
  let out = ''
  let inString = false
  let escaped = false
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (inString) {
      out += ch
      if (escaped) escaped = false
      else if (ch === '\\') escaped = true
      else if (ch === '"') inString = false
      continue
    }
    if (ch === '"') {
      inString = true
      out += ch
      continue
    }
    if (ch === ',') {
      let j = i + 1
      while (j < text.length && /\s/.test(text[j])) j++
      if (text[j] === '}' || text[j] === ']') continue
    }
    out += ch
  }
  return out
}

// 行コメントとブロックコメントを取る(AI が JSON に注釈を書いてくることがある)
function stripComments(text: string): string {
  let out = ''
  let inString = false
  let escaped = false
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (inString) {
      out += ch
      if (escaped) escaped = false
      else if (ch === '\\') escaped = true
      else if (ch === '"') inString = false
      continue
    }
    if (ch === '"') {
      inString = true
      out += ch
      continue
    }
    if (ch === '/' && text[i + 1] === '/') {
      while (i < text.length && text[i] !== '\n') i++
      out += '\n'
      continue
    }
    if (ch === '/' && text[i + 1] === '*') {
      const end = text.indexOf('*/', i + 2)
      i = end < 0 ? text.length : end + 1
      continue
    }
    out += ch
  }
  return out
}

function normalizeExoticChars(text: string): string {
  return text.replace(/[　   ]/g, ' ').replace(/[“”„‟«»]/g, '"')
}

function tryParseJson(text: string): unknown {
  const attempts = [
    text,
    stripTrailingCommas(text),
    stripTrailingCommas(stripComments(text)),
    normalizeExoticChars(stripTrailingCommas(stripComments(text))),
  ]
  for (const a of attempts) {
    try {
      return JSON.parse(a) as unknown
    } catch {
      // 次の段階へ
    }
  }
  return undefined
}

function balancedSpan(text: string): string | null {
  const start = text.indexOf('{')
  if (start < 0) return null
  let depth = 0
  let inString = false
  let escaped = false
  for (let i = start; i < text.length; i++) {
    const ch = text[i]
    if (inString) {
      if (escaped) escaped = false
      else if (ch === '\\') escaped = true
      else if (ch === '"') inString = false
      continue
    }
    if (ch === '"') inString = true
    else if (ch === '{') depth++
    else if (ch === '}') {
      depth--
      if (depth === 0) return text.slice(start, i + 1)
    }
  }
  return null
}

function collectCandidates(text: string): Array<string> {
  const sources: Array<string> = []
  for (const m of text.matchAll(FENCE_RE)) sources.push(m[1])
  sources.push(text.replace(FENCE_MARKER_RE, ''))
  sources.push(text)
  const out: Array<string> = []
  for (const src of sources) {
    const t = src.trim()
    if (!t) continue
    const start = t.indexOf('{')
    const end = t.lastIndexOf('}')
    for (const span of [
      t,
      balancedSpan(t),
      start >= 0 && end > start ? t.slice(start, end + 1) : null,
    ]) {
      if (span && !out.includes(span)) out.push(span)
    }
  }
  return out
}

/** AI の出力(前後の文章やフェンス付き)から JSON の値を取り出す */
export function extractJsonValue(text: string): unknown {
  for (const c of collectCandidates(text)) {
    const v = tryParseJson(c)
    if (v !== undefined && typeof v === 'object' && v !== null) return v
  }
  return undefined
}

// ---------------------------------------------------------------------------
// 検証
// ---------------------------------------------------------------------------

/**
 * セット値(value)が意味を持つ組み合わせ。Controller Manager で「Set to value」の欄が
 * 出るのはボタンの Direct と Hold。Reset は既定値に戻す操作だが、実データで値が
 * 入っていることがあるので残す。
 */
export function interactionUsesValue(
  control: ControlType,
  interaction: Interaction,
): boolean {
  return (
    (control === 'button' &&
      (interaction === 'direct' || interaction === 'hold')) ||
    interaction === 'reset'
  )
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

function show(v: unknown): string {
  try {
    const s = JSON.stringify(v)
    return s.length > 80 ? `${s.slice(0, 80)}…` : s
  } catch {
    return String(v)
  }
}

/**
 * enum の値が、意味の確かな範囲(カタログの valueRange)から外れていたら注意を出す。
 * 範囲の確かでないコマンドは何もしない。
 */
function warnOutOfRange(
  value: number,
  command: TraktorCommand | undefined,
  path: string,
  c: Collector,
): void {
  const range = command?.valueRange
  if (!range || (value >= range.min && value <= range.max)) return
  c.warn(
    path,
    `"${command.label}" の値は ${range.min}〜${range.max} です(${value} は範囲外)${command.valueHint ? `。${command.valueHint}` : ''}`,
  )
}

class Collector {
  errors: Array<Issue> = []
  warnings: Array<Issue> = []
  error(path: string, message: string): void {
    this.errors.push({ path, message })
  }
  warn(path: string, message: string): void {
    this.warnings.push({ path, message })
  }
}

/** 整数として読む。"0x3B" / "3Bh" / "59" も受け付ける */
function readInt(
  v: unknown,
  path: string,
  min: number,
  max: number,
  c: Collector,
  hint = '',
): number | null {
  let n: number | null = null
  if (typeof v === 'number') n = v
  else if (typeof v === 'string') {
    const s = v.trim()
    const hex = /^(?:0x([0-9a-f]+)|([0-9a-f]+)h)$/i.exec(s)
    if (hex) {
      const g: ReadonlyArray<string | undefined> = hex
      n = parseInt(g[1] ?? g[2] ?? '', 16)
    } else if (/^-?\d+$/.test(s)) n = Number(s)
  }
  if (n === null || !Number.isInteger(n)) {
    c.error(path, `整数で書いてください(${show(v)} は読めません)${hint}`)
    return null
  }
  if (n < min || n > max) {
    c.error(
      path,
      `${min}〜${max} の範囲で書いてください(${n} は範囲外です)${hint}`,
    )
    return null
  }
  return n
}

function readNumber(v: unknown, path: string, c: Collector): number | null {
  if (typeof v === 'number' && Number.isFinite(v)) return v
  if (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v)))
    return Number(v)
  c.error(path, `数値で書いてください(${show(v)} は読めません)`)
  return null
}

function readBool(v: unknown, path: string, c: Collector): boolean | null {
  if (typeof v === 'boolean') return v
  if (v === 'true' || v === 1) return true
  if (v === 'false' || v === 0) return false
  c.error(path, `true か false で書いてください(${show(v)} は読めません)`)
  return null
}

function checkKeys(
  obj: Record<string, unknown>,
  allowed: ReadonlyArray<string>,
  path: string,
  c: Collector,
): void {
  for (const k of Object.keys(obj)) {
    if (!allowed.includes(k)) {
      c.warn(
        `${path}.${k}`,
        `知らないキー "${k}" は無視しました(使えるキー: ${allowed.join(', ')})`,
      )
    }
  }
}

const CHANNEL_HINT =
  '。MIDI チャンネルは 1〜16 で数えます(0 始まりではありません)'

function readMidi(v: unknown, path: string, c: Collector): MidiAddress | null {
  if (typeof v === 'string') {
    const a = parseMidiAddress(v.trim())
    if (a) return a
    c.error(
      path,
      `MIDI の指定 ${show(v)} が読めません。{ "channel": 1, "cc": 16 } のようなオブジェクトか、"Ch01.CC.016" / "Ch01.Note.C3" / "Ch01.PitchBend" の形で書いてください`,
    )
    return null
  }
  if (!isRecord(v)) {
    c.error(
      path,
      'midi は { "channel": 1, "cc": 16 } や { "channel": 1, "note": 60 } のように書いてください',
    )
    return null
  }
  checkKeys(v, ['channel', 'cc', 'note', 'pitchBend', 'cc14'], path, c)
  const kinds = ['cc', 'note', 'pitchBend', 'cc14'].filter(
    (k) => v[k] !== undefined && v[k] !== false,
  )
  if (kinds.length !== 1) {
    c.error(
      path,
      kinds.length === 0
        ? 'midi に cc / note / pitchBend / cc14 のどれか 1 つを書いてください'
        : `midi には cc / note / pitchBend / cc14 のどれか 1 つだけを書いてください(${kinds.join(' と ')} が両方あります)`,
    )
    return null
  }
  const channel = readInt(v.channel, `${path}.channel`, 1, 16, c, CHANNEL_HINT)
  const kind = kinds[0]
  if (kind === 'cc') {
    const cc = readInt(v.cc, `${path}.cc`, 0, 127, c)
    return channel === null || cc === null ? null : { channel, cc }
  }
  if (kind === 'note') {
    if (typeof v.note === 'string' && /^[A-Ga-g]/.test(v.note.trim())) {
      c.error(
        `${path}.note`,
        `ノートは音名ではなく番号(0〜127)で書いてください(${show(v.note)})。音名のオクターブの数え方はメーカーで違うため受け付けません。Traktor では 60 = C4 です`,
      )
      return null
    }
    const note = readInt(v.note, `${path}.note`, 0, 127, c)
    return channel === null || note === null ? null : { channel, note }
  }
  if (kind === 'pitchBend') {
    if (v.pitchBend !== true) {
      c.error(`${path}.pitchBend`, 'pitchBend は true と書いてください')
      return null
    }
    return channel === null ? null : { channel, pitchBend: true }
  }
  const pair = v.cc14
  if (!Array.isArray(pair) || pair.length !== 2) {
    c.error(
      `${path}.cc14`,
      'cc14 は [LSB の CC 番号, MSB の CC 番号] のように 2 個の配列で書いてください(例: MSB が CC 0、LSB が CC 32 なら [32, 0])',
    )
    return null
  }
  const a = readInt(pair[0], `${path}.cc14[0]`, 0, 127, c)
  const b = readInt(pair[1], `${path}.cc14[1]`, 0, 127, c)
  if (channel === null || a === null || b === null) return null
  if (a === b) {
    c.error(`${path}.cc14`, 'cc14 の 2 つの CC 番号は別の番号にしてください')
    return null
  }
  // Traktor の実ファイルの 14 bit CC はすべて「LSB+MSB」の順(Pioneer の
  // テンポなら "Ch01.CC.032+Ch01.CC.000")。MIDI の規格では CC 0〜31 が MSB、
  // 32〜63 がその LSB なので、[n, n + 32] は逆順の書き間違いの可能性が高い。
  if (a < 32 && b === a + 32) {
    c.warn(
      `${path}.cc14`,
      `cc14 は [LSB, MSB] の順です。[${a}, ${b}] は MSB が先になっているようです。CC ${a} が MSB、CC ${b} が LSB なら [${b}, ${a}] に直してください`,
    )
  }
  return { channel, cc14: [a, b] }
}

function toMidiJson(a: MidiAddress): MidiJson {
  if ('cc' in a) return { channel: a.channel, cc: a.cc }
  if ('note' in a) return { channel: a.channel, note: a.note }
  if ('pitchBend' in a) return { channel: a.channel, pitchBend: true }
  return { channel: a.channel, cc14: [a.cc14[0], a.cc14[1]] }
}

const DIRECTION_ALIASES: Record<string, 'in' | 'out'> = {
  in: 'in',
  input: 'in',
  out: 'out',
  output: 'out',
  led: 'out',
}

const CONTROL_ALIASES: Record<string, ControlType> = {
  button: 'button',
  pad: 'button',
  key: 'button',
  switch: 'button',
  fader: 'fader',
  knob: 'fader',
  faderknob: 'fader',
  slider: 'fader',
  pot: 'fader',
  potentiometer: 'fader',
  encoder: 'encoder',
  rotary: 'encoder',
  rotaryencoder: 'encoder',
  jog: 'encoder',
  jogwheel: 'encoder',
  led: 'led',
  light: 'led',
  output: 'led',
}

const INTERACTION_ALIASES: Record<string, Interaction> = {
  trigger: 'trigger',
  toggle: 'toggle',
  hold: 'hold',
  momentary: 'hold',
  gate: 'hold',
  direct: 'direct',
  absolute: 'direct',
  set: 'direct',
  setvalue: 'direct',
  relative: 'relative',
  inc: 'inc',
  increment: 'inc',
  dec: 'dec',
  decrement: 'dec',
  reset: 'reset',
  output: 'output',
}

function alias<T>(table: Record<string, T>, v: unknown): T | undefined {
  if (typeof v !== 'string') return undefined
  return table[
    v
      .normalize('NFKC')
      .toLowerCase()
      .replace(/[\s_/-]+/g, '')
  ]
}

function describeCandidates(cands: Array<TraktorCommand>): string {
  if (cands.length === 0) return ''
  return `。候補: ${cands.map((x) => `"${x.label}"`).join(', ')}`
}

function readCommand(
  v: unknown,
  path: string,
  c: Collector,
): { id: number; command: TraktorCommand | undefined } | null {
  if (typeof v !== 'string' && typeof v !== 'number') {
    c.error(
      path,
      'command はカタログの "カテゴリ > 名前" の文字列で書いてください(例 "Deck Common > Play/Pause")',
    )
    return null
  }
  const r = findCommand(v)
  if (r.ok) {
    if (r.note) c.warn(path, r.note)
    if (!r.command && typeof v === 'number') {
      c.warn(
        path,
        `コマンド ID ${v} はカタログにありません。そのまま書き出します`,
      )
    }
    return { id: r.id, command: r.command }
  }
  if (r.reason === 'ambiguous') {
    c.error(
      path,
      `"${v}" という名前のコマンドが複数あります。カテゴリを付けてどれか 1 つを書いてください${describeCandidates(r.candidates)}`,
    )
  } else {
    c.error(
      path,
      `コマンド "${v}" がカタログにありません。カタログの表記どおりに書いてください${describeCandidates(r.candidates)}`,
    )
  }
  return null
}

function readTarget(
  v: unknown,
  path: string,
  cmd: TraktorCommand | undefined,
  c: Collector,
  quietDefault = false,
): number | null {
  const kind = cmd?.targetKind ?? null
  if (v === undefined || v === null || v === '') {
    if (kind === null) return 0
    if (kind === 'global') return 0
    if (!quietDefault) {
      c.warn(
        path,
        `target が省略されたので "Device"(device.target に従う)にしました。特定のデッキを操作するなら ${kind === 'fx' ? '"FX1"〜"FX4"' : kind === 'slot' ? '"A1"〜"D4"' : '"A"〜"D"'} を書いてください`,
      )
    }
    return -1
  }
  if (typeof v === 'number') {
    if (!Number.isInteger(v)) {
      c.error(path, `target ${v} は読めません`)
      return null
    }
    if (kind !== null) {
      c.warn(
        path,
        `数値の target ${v} を生の値として書き出します(${show(targetToName(v, kind))} に当たります)`,
      )
    }
    return v
  }
  if (typeof v !== 'string') {
    c.error(path, 'target は "A" や "FX1" のような文字列で書いてください')
    return null
  }
  if (kind === null) {
    if (/^-?\d+$/.test(v.trim())) return Number(v.trim())
    c.error(
      path,
      'カタログに無いコマンドの target は数値(生の値)で書いてください',
    )
    return null
  }
  const p = parseTarget(v, kind)
  if (p.ok) return p.raw
  c.error(path, p.message)
  return null
}

function readCondition(
  v: unknown,
  path: string,
  c: Collector,
): { condition: Condition; json: ConditionJson | null } | null {
  if (v === null) return { condition: EMPTY_CONDITION, json: null }
  if (!isRecord(v)) {
    c.error(
      path,
      'modifiers の要素は { "modifier": 1, "value": 1 } のように書いてください',
    )
    return null
  }
  if (v.modifier !== undefined) {
    checkKeys(v, ['modifier', 'value'], path, c)
    let m: unknown = v.modifier
    if (typeof m === 'string') {
      const mm = /^(?:m|modifier\s*#?)\s*([1-8])$/i.exec(m.trim())
      m = mm ? Number(mm[1]) : m
    }
    const modifier = readInt(
      m,
      `${path}.modifier`,
      1,
      8,
      c,
      '。Modifier は #1〜#8 です',
    )
    const value = readInt(
      v.value,
      `${path}.value`,
      0,
      7,
      c,
      '。Modifier の値は 0〜7 です',
    )
    if (modifier === null || value === null) return null
    return {
      condition: {
        id: MODIFIER_FIRST_ID + modifier - 1,
        target: 0,
        valueBits: value >>> 0,
      },
      json: { modifier, value },
    }
  }
  if (v.condition !== undefined) {
    checkKeys(v, ['condition', 'target', 'value'], path, c)
    const cmd = readCommand(v.condition, `${path}.condition`, c)
    if (!cmd) return null
    if (cmd.id >= MODIFIER_FIRST_ID && cmd.id <= MODIFIER_LAST_ID) {
      const value = readInt(v.value, `${path}.value`, 0, 7, c)
      if (value === null) return null
      return {
        condition: { id: cmd.id, target: 0, valueBits: value >>> 0 },
        json: { modifier: cmd.id - MODIFIER_FIRST_ID + 1, value },
      }
    }
    const target = readTarget(v.target, `${path}.target`, cmd.command, c, true)
    const value = readInt(v.value, `${path}.value`, -2147483648, 2147483647, c)
    if (target === null || value === null) return null
    warnOutOfRange(value, cmd.command, `${path}.value`, c)
    const json: ConditionJson = {
      condition: cmd.command?.label ?? `#${cmd.id}`,
      value,
    }
    if (cmd.command?.targetKind !== 'global') {
      json.target = targetToName(target, cmd.command?.targetKind ?? null)
    }
    return { condition: { id: cmd.id, target, valueBits: value >>> 0 }, json }
  }
  c.error(
    path,
    'modifiers の要素には "modifier"(1〜8)か "condition"(コマンド名)が必要です',
  )
  return null
}

const ENTRY_KEYS = [
  'midi',
  'direction',
  'command',
  'target',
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
  'led',
  'note',
] as const

const IN_ONLY_KEYS = [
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
] as const

function readEntry(
  raw: unknown,
  path: string,
  c: Collector,
): { resolved: ResolvedMapping; json: MappingJsonEntry } | null {
  if (!isRecord(raw)) {
    c.error(path, 'mappings の要素はオブジェクトで書いてください')
    return null
  }
  const v: Record<string, unknown> = { ...raw }
  if (v.modifiers === undefined && v.conditions !== undefined) {
    c.warn(`${path}.conditions`, '"conditions" は "modifiers" として読みました')
    v.modifiers = v.conditions
    delete v.conditions
  }
  if (v.note === undefined && v.comment !== undefined) {
    c.warn(`${path}.comment`, '"comment" は "note" として読みました')
    v.note = v.comment
    delete v.comment
  }
  checkKeys(v, ENTRY_KEYS, path, c)
  const before = c.errors.length

  const midi = readMidi(v.midi, `${path}.midi`, c)

  const direction = alias(DIRECTION_ALIASES, v.direction)
  if (!direction) {
    c.error(
      `${path}.direction`,
      `direction は "in"(機材→Traktor)か "out"(Traktor→機材の LED)で書いてください(${show(v.direction)})`,
    )
  }
  const cmd = readCommand(v.command, `${path}.command`, c)
  if (!direction || !cmd) return null
  const command = cmd.command

  if (
    command &&
    command.direction !== 'both' &&
    command.direction !== direction
  ) {
    c.warn(
      `${path}.direction`,
      `"${command.label}" は ${command.direction === 'in' ? '入力(in)' : '出力(out)'}専用のコマンドとして知られています。"${direction}" で動くかは未確認です`,
    )
  }

  const target = readTarget(v.target, `${path}.target`, command, c)

  const json: MappingJsonEntry = {
    // midi が読めなかったときはエラーで null を返すので、この値は外に出ない
    midi: midi ? toMidiJson(midi) : '',
    direction,
    command: command?.label ?? `#${cmd.id}`,
  }
  if (
    target !== null &&
    (command === undefined || command.targetKind !== 'global')
  ) {
    json.target = targetToName(target, command?.targetKind ?? null)
  }

  const resolved: Partial<ResolvedMapping> = {
    direction,
    commandId: cmd.id,
    command,
    target: target ?? 0,
    comment: '',
    sourceIndex: -1,
  }

  if (direction === 'out') {
    for (const k of IN_ONLY_KEYS) {
      if (v[k] === undefined) continue
      if (k === 'control' && alias(CONTROL_ALIASES, v[k]) === 'led') continue
      if (k === 'interaction' && alias(INTERACTION_ALIASES, v[k]) === 'output')
        continue
      c.warn(
        `${path}.${k}`,
        `"${k}" は入力(in)のマッピングでしか使いません。無視しました`,
      )
    }
    resolved.control = 'led'
    resolved.interaction = 'output'
    if (midi && 'cc14' in midi) {
      c.error(
        `${path}.midi.cc14`,
        '14 bit の組み合わせ CC は入力(in)でしか使えません',
      )
    }
  } else {
    if (v.led !== undefined) {
      c.warn(
        `${path}.led`,
        '"led" は出力(out)のマッピングでしか使いません。無視しました',
      )
    }
    // control
    let control: ControlType | undefined
    if (v.control !== undefined) {
      control = alias(CONTROL_ALIASES, v.control)
      if (!control || control === 'led') {
        c.error(
          `${path}.control`,
          `control は "button" / "fader" / "encoder" のどれかで書いてください(${show(v.control)})`,
        )
        control = undefined
      }
    }
    let interaction: Interaction | undefined
    if (v.interaction !== undefined) {
      interaction = alias(INTERACTION_ALIASES, v.interaction)
      if (!interaction || interaction === 'output') {
        c.error(
          `${path}.interaction`,
          `interaction は trigger / toggle / hold / direct / relative / inc / dec / reset のどれかで書いてください(${show(v.interaction)})`,
        )
        interaction = undefined
      }
    }
    if (!control) {
      if (interaction === 'relative')
        control = command?.defaultControl === 'fader' ? 'fader' : 'encoder'
      else if (interaction && interaction !== 'direct') control = 'button'
      else
        control =
          command?.defaultControl ??
          (interaction === 'direct' ? 'fader' : 'button')
      if (control === 'led') control = 'button'
    }
    if (!interaction) {
      if (command?.defaultControl === control && command.defaultInteraction) {
        interaction = command.defaultInteraction
      } else {
        interaction =
          control === 'fader'
            ? 'direct'
            : control === 'encoder'
              ? 'relative'
              : command?.valueKind === 'trigger'
                ? 'trigger'
                : command?.valueKind === 'bool'
                  ? 'toggle'
                  : 'direct'
      }
    }
    if (!INTERACTIONS_BY_CONTROL[control].includes(interaction)) {
      c.error(
        `${path}.interaction`,
        `${control} では interaction "${interaction}" は使えません(使えるのは ${INTERACTIONS_BY_CONTROL[control].join(' / ')})`,
      )
    }
    if (command && !command.controls.includes(control)) {
      c.warn(
        `${path}.control`,
        `"${command.label}" を ${control} で操作するのは一般的ではありません(推奨: ${command.controls.filter((x) => x !== 'led').join(' / ')})`,
      )
    }
    if (control !== 'led') json.control = control
    if (interaction !== 'output') json.interaction = interaction
    resolved.control = control
    resolved.interaction = interaction

    // value
    const usesValue = interactionUsesValue(control, interaction)
    if (v.value !== undefined) {
      const num = readNumber(v.value, `${path}.value`, c)
      if (num !== null) {
        const kind = command?.valueKind
        const hint =
          command?.valueHint === undefined ? '' : `。${command.valueHint}`
        if (kind && kind !== 'float' && !Number.isInteger(num)) {
          c.error(
            `${path}.value`,
            `このコマンドの value は整数です(${num})${hint}`,
          )
        } else if (kind === 'bool' && num !== 0 && num !== 1) {
          c.error(
            `${path}.value`,
            `オン/オフのコマンドなので value は 0 か 1 にしてください(${num})`,
          )
        } else {
          if (!usesValue && num !== 0) {
            c.warn(
              `${path}.value`,
              `${control} の ${interaction} では value は使われません`,
            )
          } else if (usesValue) {
            warnOutOfRange(num, command, `${path}.value`, c)
          }
          resolved.value = num
          json.value = num
        }
      }
    } else if (control === 'button' && interaction === 'direct') {
      c.warn(
        `${path}.value`,
        `button の direct は押したときに value を設定する動作です。value が無いので 0 にしました${command?.valueHint ? `(${command.valueHint})` : command?.valueKind === 'bool' ? '(オンにするなら 1)' : ''}`,
      )
    }

    for (const k of ['invert', 'softTakeover', 'autoRepeat'] as const) {
      if (v[k] === undefined) continue
      const b = readBool(v[k], `${path}.${k}`, c)
      if (b !== null) {
        resolved[k] = b
        json[k] = b
      }
    }
    if (v.encoderMode !== undefined) {
      const s =
        typeof v.encoderMode === 'string'
          ? v.encoderMode.toUpperCase().replace(/\s/g, '')
          : ''
      const name: EncoderModeName | undefined = /3F.*41/.test(s)
        ? '3Fh/41h'
        : /7F.*01/.test(s)
          ? '7Fh/01h'
          : undefined
      if (!name) {
        c.error(
          `${path}.encoderMode`,
          `encoderMode は "7Fh/01h" か "3Fh/41h" で書いてください(${show(v.encoderMode)})`,
        )
      } else {
        // encoder 以外に付いていても害は無い(DDDC はコントロール単位で、既存ファイルでも
        // ボタンのノートに 3Fh/41h が残っていることが多い)ので注意は出さない
        resolved.encoderMode = ENCODER_MODE_CODES[name]
        json.encoderMode = name
      }
    }
    for (const k of [
      'rotarySensitivity',
      'rotaryAcceleration',
      'resolution',
    ] as const) {
      if (v[k] === undefined) continue
      const n = readNumber(v[k], `${path}.${k}`, c)
      if (n !== null) {
        resolved[k] = Math.fround(n)
        json[k] = n
      }
    }
  }

  // modifiers
  const conditions: [Condition, Condition] = [EMPTY_CONDITION, EMPTY_CONDITION]
  if (v.modifiers !== undefined) {
    if (!Array.isArray(v.modifiers)) {
      c.error(
        `${path}.modifiers`,
        'modifiers は配列で書いてください(例 [{ "modifier": 1, "value": 1 }])',
      )
    } else if (v.modifiers.length > 2) {
      c.error(
        `${path}.modifiers`,
        `条件は 2 個までです(${v.modifiers.length} 個あります)。Traktor のマッピングには条件の枠が 2 つしかありません`,
      )
    } else {
      const list: Array<ConditionJson | null> = []
      v.modifiers.forEach((m, i) => {
        const r = readCondition(m, `${path}.modifiers[${i}]`, c)
        if (r) {
          conditions[i] = r.condition
          list.push(r.json)
        }
      })
      // 末尾の空き枠は書かない
      while (list.length > 0 && list[list.length - 1] === null) list.pop()
      if (list.length > 0) json.modifiers = list
    }
  }
  resolved.conditions = conditions

  // led
  if (direction === 'out' && v.led !== undefined) {
    if (!isRecord(v.led)) {
      c.error(
        `${path}.led`,
        'led は { "min": 0, "max": 1 } のようなオブジェクトで書いてください',
      )
    } else {
      checkKeys(
        v.led,
        ['min', 'max', 'midiMin', 'midiMax', 'invert', 'blend'],
        `${path}.led`,
        c,
      )
      const led: LedJson = {}
      const floatCmd = command?.valueKind === 'float'
      for (const k of ['min', 'max'] as const) {
        if (v.led[k] === undefined) continue
        const n =
          floatCmd || !command
            ? readNumber(v.led[k], `${path}.led.${k}`, c)
            : readInt(v.led[k], `${path}.led.${k}`, -2147483648, 2147483647, c)
        if (n !== null) {
          led[k] = n
          warnOutOfRange(n, command, `${path}.led.${k}`, c)
        }
      }
      for (const k of ['midiMin', 'midiMax'] as const) {
        if (v.led[k] === undefined) continue
        const n = readInt(v.led[k], `${path}.led.${k}`, 0, 127, c)
        if (n !== null) led[k] = n
      }
      for (const k of ['invert', 'blend'] as const) {
        if (v.led[k] === undefined) continue
        const b = readBool(v.led[k], `${path}.led.${k}`, c)
        if (b !== null) led[k] = b
      }
      resolved.led = led
      if (Object.keys(led).length > 0) json.led = led
    }
  }

  if (v.note !== undefined) {
    if (typeof v.note !== 'string') {
      c.error(`${path}.note`, 'note は文字列で書いてください')
    } else if (v.note !== '') {
      // 前後の空白も Traktor の Comment 欄の一部なので削らない
      resolved.comment = v.note
      json.note = v.note
    }
  }

  if (!midi || c.errors.length > before) return null
  const full: ResolvedMapping = {
    ...resolved,
    midi,
    midiName: formatMidiAddress(midi),
    direction,
    commandId: cmd.id,
    command,
    target: target ?? 0,
    control: resolved.control ?? 'led',
    interaction: resolved.interaction ?? 'output',
    conditions,
    comment: resolved.comment ?? '',
    sourceIndex: -1,
  }
  return { resolved: full, json }
}

function readDevice(
  v: unknown,
  c: Collector,
): { device: MappingJsonDevice; deviceTarget: number } {
  const device: MappingJsonDevice = { comment: '' }
  if (v === undefined) {
    c.warn('device', 'device がありません。名前(comment)を空にして続けます')
    return { device, deviceTarget: 0 }
  }
  if (!isRecord(v)) {
    c.error(
      'device',
      'device は { "comment": "機材の名前" } のようなオブジェクトで書いてください',
    )
    return { device, deviceTarget: 0 }
  }
  checkKeys(v, ['comment', 'inPort', 'outPort', 'target'], 'device', c)
  if (v.comment !== undefined) {
    if (typeof v.comment === 'string') device.comment = v.comment.trim()
    else c.error('device.comment', 'device.comment は文字列で書いてください')
  } else {
    c.warn(
      'device.comment',
      'device.comment(Controller Manager に出る名前)がありません。空にしました',
    )
  }
  for (const k of ['inPort', 'outPort'] as const) {
    if (v[k] === undefined) continue
    const text = v[k]
    if (typeof text === 'string') device[k] = text.trim()
    else c.error(`device.${k}`, `device.${k} は文字列で書いてください`)
  }
  let deviceTarget = 0
  if (v.target !== undefined) {
    const t =
      typeof v.target === 'string'
        ? v.target.trim().replace(/^deck\s*/i, '')
        : ''
    const idx = DEVICE_TARGETS.findIndex(
      (x) => x.toLowerCase() === t.toLowerCase(),
    )
    if (idx < 0) {
      c.error(
        'device.target',
        `device.target は "Focus" / "A" / "B" / "C" / "D" のどれかで書いてください(${show(v.target)})`,
      )
    } else {
      deviceTarget = idx
      device.target = DEVICE_TARGETS[idx]
    }
  }
  return { device, deviceTarget }
}

/** パース済みの値を検証する。UI でオブジェクトを直接渡すとき用 */
export function validateMappingJson(value: unknown): MappingValidation {
  const c = new Collector()
  const fail = (): MappingValidation => ({
    ok: false,
    doc: null,
    errors: c.errors,
    warnings: c.warnings,
    resolved: null,
  })
  let root = value
  if (Array.isArray(root)) {
    c.warn(
      '',
      'JSON が配列だったので mappings として読みました。{ "version": 1, "device": {...}, "mappings": [...] } の形にしてください',
    )
    root = { version: 1, mappings: root }
  }
  if (!isRecord(root)) {
    c.error(
      '',
      '{ "version": 1, "device": {...}, "mappings": [...] } の形の JSON オブジェクトを出力してください',
    )
    return fail()
  }
  checkKeys(root, ['version', 'device', 'mappings'], '', c)
  if (root.version === undefined) {
    c.warn('version', 'version がありません。1 として読みました')
  } else if (root.version !== 1 && root.version !== '1') {
    c.error(
      'version',
      `version は 1 にしてください(${show(root.version)} には対応していません)`,
    )
    return fail()
  }
  const { device, deviceTarget } = readDevice(root.device, c)
  if (!Array.isArray(root.mappings)) {
    c.error('mappings', 'mappings はマッピングの配列で書いてください')
    return fail()
  }
  if (root.mappings.length === 0) {
    c.error('mappings', 'mappings が空です。少なくとも 1 件書いてください')
  }
  const resolved: Array<ResolvedMapping> = []
  const entries: Array<MappingJsonEntry> = []
  root.mappings.forEach((m, i) => {
    const r = readEntry(m, `mappings[${i}]`, c)
    if (r) {
      r.resolved.sourceIndex = i
      resolved.push(r.resolved)
      entries.push(r.json)
    }
  })

  // 同じコントロールにエンコーダーモードが食い違っていないか(MIDI 定義はコントロール単位)
  const modes = new Map<string, { mode: number; index: number }>()
  resolved.forEach((m) => {
    if (m.encoderMode === undefined) return
    const key = `${m.direction}:${m.midiName}`
    const prev = modes.get(key)
    if (prev && prev.mode !== m.encoderMode) {
      c.error(
        `mappings[${m.sourceIndex}].encoderMode`,
        `${m.midiName} の encoderMode が別のマッピング(mappings[${prev.index}])と食い違っています。エンコーダーモードはコントロールごとの設定なので揃えてください`,
      )
    } else if (!prev) {
      modes.set(key, { mode: m.encoderMode, index: m.sourceIndex })
    }
  })

  const doc: MappingJsonV1 = { version: 1, device, mappings: entries }
  return {
    ok: c.errors.length === 0,
    doc,
    errors: c.errors,
    warnings: c.warnings,
    resolved: {
      deviceComment: device.comment,
      inPort: device.inPort ?? 'All Ports',
      outPort: device.outPort ?? 'All Ports',
      deviceTarget,
      mappings: resolved,
    },
  }
}

/**
 * AI の出力テキスト(前後の文章・フェンス付きでもよい)を読んで検証する。
 * 返り値の doc は正規化済み(コマンドはカタログの表記、target は正式な表記)。
 */
export function parseMappingJson(text: string): MappingParseResult {
  const value = extractJsonValue(text)
  if (value === undefined) {
    return {
      ok: false,
      doc: null,
      errors: [
        {
          path: '',
          message:
            'JSON が見つかりませんでした。{ "version": 1, "device": {...}, "mappings": [...] } の形の JSON だけを出力してください',
        },
      ],
      warnings: [],
    }
  }
  const { ok, doc, errors, warnings } = validateMappingJson(value)
  return { ok, doc, errors, warnings }
}

function issueLine(i: Issue): string {
  return `- ${i.path ? `${i.path}: ` : ''}${i.message}`
}

/** エラーと注意を、AI に貼り戻して直させるための文章にする */
export function formatIssuesForAi(
  errors: ReadonlyArray<Issue>,
  warnings: ReadonlyArray<Issue> = [],
): string {
  const parts: Array<string> = []
  if (errors.length > 0) {
    parts.push(
      '次のエラーを直して、JSON 全体をもう一度出力してください。',
      ...errors.map(issueLine),
    )
  }
  if (warnings.length > 0) {
    if (parts.length > 0) parts.push('')
    parts.push(
      errors.length > 0
        ? '(参考)次の点は自動で補いました。意図と違えば直してください。'
        : '次の点は自動で補いました。意図と違えば直した JSON を出力してください。',
      ...warnings.map(issueLine),
    )
  }
  return parts.join('\n')
}

/** value の 4 バイト表現(テスト・デバッグ用) */
export function valueBitsOf(m: ResolvedMapping, valueType: number): number {
  return encodeValue(m.value ?? 0, valueType)
}
