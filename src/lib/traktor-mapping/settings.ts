/**
 * CMAD(マッピング 1 件の設定)の値の意味付け。
 *
 * codec.ts はファイル上の数値をそのまま持つだけなので、ここで
 * 「0 はボタン」「ターゲット 2 は Deck C」のような対応を与える。
 *
 * 根拠(参考実装と実データ約 6.9 万件の突き合わせ):
 * - コントロール種別: 0 = Button, 1 = Fader/Knob, 2 = Encoder, 65535 = LED(出力)。
 *   出力のマッピングは実データですべて 65535。
 * - インタラクション: 0 = Trigger, 1 = Toggle, 2 = Hold, 3 = Direct, 4 = Relative,
 *   5 = Inc, 6 = Dec, 7 = Reset, 8 = Output。
 *   (tsi-forge の enums.ts / SuperXtremeMapper の TSIInterpreter と一致。
 *   実データでも Button は 0〜3,5〜7、Fader は 3,4、Encoder は 4 だけが現れる)
 * - ターゲット: -1 = Device Target。デッキ系コマンドは 0〜3 = Deck A〜D、
 *   FX Unit 系は 0〜3 = FX Unit 1〜4、リミックススロット系は デッキ×4 + スロット
 *   (8 = Deck C Slot 1)、グローバルなコマンドは 0。どの読み方をするかは
 *   コマンドで決まる(catalog の targetKind)。
 * - ValueUIType: 1 = int、2 = float。セット値・LED レンジ・Resolution の 4 バイトを
 *   どちらで読むかがこれで決まる。実データでは「コマンドごとにほぼ固定」なので、
 *   新規作成ではカタログの値の種類(float か否か)から決める。
 * - 条件(モディファイア): ID 2548〜2555 = Modifier #1〜#8(ターゲット 0、値 0〜7)。
 *   それ以外の ID は出力系コマンドの状態を条件にするもの(Deck Flavor など)で、
 *   ターゲットはそのコマンドの読み方に従う。値はすべて int32 だった。
 * - DCDT のエンコーダーモード: 1 = 7Fh/01h(既定), 0 = 3Fh/41h。
 *   (SuperXtremeMapper の EncoderMode.swift の tsiDCDTValue と一致。Pioneer の
 *   ジョグ(3Fh/41h 系)のコントロールに 0 が付いていることでも確認)
 * - Resolution: float のコマンドでは f32(既定 0.0625 = 0x3D800000)、
 *   int のコマンドでは生の 1 が入っていることが多い。
 * - Hotcue n Type(2333〜2340)の出力だけは例外で、Traktor 2.6〜4.0 の書き出しは
 *   すべて「2 つ目の値の型 = 2(float)、Resolution = 0.0625、セット値 = -1」だった
 *   (実データ: Traktor 4.0.2 の DDJ-FLX2 の 16 件、3.4 / 3.5 の書き出しも同じ)。
 *   読み込みには影響しないはずの欄だが、新規作成でも Traktor 4 が書くものに揃える。
 * - Rotary Sensitivity の既定は 5.0、Rotary Acceleration は 0.0
 *   (エンコーダー以外のマッピングではほぼすべてこの値)。UI の表示との対応は未確認。
 *   ただしジョグ(Jog Turn / Scratch)を encoder で割り当てるときは、5.0 では過敏なので
 *   カタログのコマンド別の既定(defaultRotarySensitivity。実データの中央値 1.0)を使う。
 */

import { bitsToFloat, bitsToInt, floatToBits, intToBits } from './binary'
import type { Condition, MappingSettings } from './codec'
import type {
  ControlType,
  Interaction,
  TargetKind,
  TraktorCommand,
} from './catalog'

export const DEVICE_TYPE_GENERIC_MIDI = 4

export const CONTROL_CODES: Record<ControlType, number> = {
  button: 0,
  fader: 1,
  encoder: 2,
  led: 65535,
}

export const INTERACTION_CODES: Record<Interaction, number> = {
  trigger: 0,
  toggle: 1,
  hold: 2,
  direct: 3,
  relative: 4,
  inc: 5,
  dec: 6,
  reset: 7,
  output: 8,
}

const CONTROL_TYPE_LIST: ReadonlyArray<ControlType> = [
  'button',
  'fader',
  'encoder',
  'led',
]
const INTERACTION_LIST: ReadonlyArray<Interaction> = [
  'trigger',
  'toggle',
  'hold',
  'direct',
  'relative',
  'inc',
  'dec',
  'reset',
  'output',
]

export function controlTypeName(code: number): ControlType | null {
  return CONTROL_TYPE_LIST.find((k) => CONTROL_CODES[k] === code) ?? null
}

export function interactionName(code: number): Interaction | null {
  return INTERACTION_LIST.find((k) => INTERACTION_CODES[k] === code) ?? null
}

/** コントロール種別ごとに選べるインタラクション(Traktor の Controller Manager と同じ) */
export const INTERACTIONS_BY_CONTROL: Record<
  ControlType,
  ReadonlyArray<Interaction>
> = {
  button: ['trigger', 'toggle', 'hold', 'direct', 'inc', 'dec', 'reset'],
  fader: ['direct', 'relative'],
  encoder: ['relative', 'direct'],
  led: ['output'],
}

export const VALUE_TYPE_INT = 1
export const VALUE_TYPE_FLOAT = 2

export const DEFAULT_ROTARY_SENSITIVITY = 5
export const DEFAULT_ROTARY_ACCELERATION = 0
export const RESOLUTION_FLOAT_DEFAULT_BITS = 0x3d800000
export const RESOLUTION_INT_DEFAULT_BITS = 1

export const HOTCUE_TYPE_FIRST_ID = 2333
export const HOTCUE_TYPE_LAST_ID = 2340

/** Hotcue n Type の出力か(CMAD の一部の欄を Traktor が特別な値で書くもの) */
export function isHotcueTypeOutput(
  commandId: number,
  direction: 'in' | 'out',
): boolean {
  return (
    direction === 'out' &&
    commandId >= HOTCUE_TYPE_FIRST_ID &&
    commandId <= HOTCUE_TYPE_LAST_ID
  )
}

/** 2 つ目の値の型の欄(valueUIType2)に Traktor が書く値 */
export function expectedValueUIType2(
  commandId: number,
  direction: 'in' | 'out',
  valueType: number,
): number {
  return isHotcueTypeOutput(commandId, direction) ? VALUE_TYPE_FLOAT : valueType
}

export const MODIFIER_FIRST_ID = 2548
export const MODIFIER_LAST_ID = 2555

export type EncoderModeName = '7Fh/01h' | '3Fh/41h'
export const ENCODER_MODE_CODES: Record<EncoderModeName, number> = {
  '7Fh/01h': 1,
  '3Fh/41h': 0,
}

export function encoderModeName(code: number): EncoderModeName | null {
  if (code === 1) return '7Fh/01h'
  if (code === 0) return '3Fh/41h'
  return null
}

/** 入力で rotarySensitivity を省略したときの値。encoder のジョグだけコマンド別の既定を使う */
export function defaultRotarySensitivityFor(
  cmd: TraktorCommand | undefined,
  control: ControlType,
): number {
  return control === 'encoder' && cmd?.defaultRotarySensitivity !== undefined
    ? cmd.defaultRotarySensitivity
    : DEFAULT_ROTARY_SENSITIVITY
}

export function valueTypeOf(cmd: TraktorCommand | undefined): number {
  return cmd?.valueKind === 'float' ? VALUE_TYPE_FLOAT : VALUE_TYPE_INT
}

/** セット値・LED レンジの 4 バイトを数値にする */
export function decodeValue(bits: number, valueType: number): number {
  return valueType === VALUE_TYPE_FLOAT ? bitsToFloat(bits) : bitsToInt(bits)
}

export function encodeValue(value: number, valueType: number): number {
  return valueType === VALUE_TYPE_FLOAT
    ? floatToBits(value)
    : intToBits(Math.trunc(value))
}

export function decodeResolution(bits: number): number {
  return bits === RESOLUTION_INT_DEFAULT_BITS ? 1 : bitsToFloat(bits)
}

export function encodeResolution(value: number, valueType: number): number {
  if (value === 1 && valueType === VALUE_TYPE_INT)
    return RESOLUTION_INT_DEFAULT_BITS
  return floatToBits(value)
}

export function defaultResolutionBits(valueType: number): number {
  return valueType === VALUE_TYPE_FLOAT
    ? RESOLUTION_FLOAT_DEFAULT_BITS
    : RESOLUTION_INT_DEFAULT_BITS
}

// ---------------------------------------------------------------------------
// ターゲット
// ---------------------------------------------------------------------------

const DECKS = ['A', 'B', 'C', 'D'] as const

function deckIndex(letter: string): number {
  return 'abcd'.indexOf(letter.toLowerCase())
}

/** ファイル上のターゲット値を JSON の表記にする。表せない値は数値のまま返す */
export function targetToName(
  raw: number,
  kind: TargetKind | null,
): string | number {
  if (kind === null) return raw
  if (kind === 'global') return raw === 0 ? 'Global' : raw
  if (raw === -1) return 'Device'
  if (kind === 'deck') return raw >= 0 && raw <= 3 ? DECKS[raw] : raw
  if (kind === 'fx') return raw >= 0 && raw <= 3 ? `FX${raw + 1}` : raw
  if (raw >= 0 && raw <= 15) return `${DECKS[raw >> 2]}${(raw & 3) + 1}`
  return raw
}

export type TargetParse =
  { ok: true; raw: number } | { ok: false; message: string }

export function targetChoices(kind: TargetKind): Array<string> {
  switch (kind) {
    case 'deck':
      return ['A', 'B', 'C', 'D', 'Device']
    case 'fx':
      return ['FX1', 'FX2', 'FX3', 'FX4', 'Device']
    case 'slot':
      return ['A1', 'A2', 'A3', 'A4', 'B1', '…', 'D4', 'Device']
    case 'global':
      return ['Global']
  }
}

/**
 * JSON のターゲット表記を読む。表記揺れ("Deck A" / "deckA" / "FX Unit 1" /
 * "Deck C Slot 1" / "Device Target")は吸収する。
 */
export function parseTarget(input: string, kind: TargetKind): TargetParse {
  const t = input
    .normalize('NFKC')
    .trim()
    .toLowerCase()
    .replace(/[\s_.\-/]+/g, '')
  if (t === 'device' || t === 'devicetarget' || t === 'dev') {
    if (kind === 'global') {
      return {
        ok: false,
        message: 'このコマンドは対象を持たないので "Global" にしてください',
      }
    }
    return { ok: true, raw: -1 }
  }
  if (t === 'focus' || t === 'focusdeck') {
    return {
      ok: false,
      message:
        'マッピングごとの "Focus" はありません。フォーカス中のデッキを操作したいときは target を "Device" にし、device.target を "Focus" にしてください',
    }
  }
  if (t === 'global') {
    if (kind === 'global') return { ok: true, raw: 0 }
    return {
      ok: false,
      message: `このコマンドには対象が必要です(${targetChoices(kind).join(' / ')})`,
    }
  }
  if (kind === 'global') {
    return {
      ok: false,
      message: 'このコマンドは対象を持たないので "Global" にしてください',
    }
  }
  if (kind === 'deck') {
    const m = /^(?:deck)?([abcd])$/.exec(t)
    if (m) return { ok: true, raw: deckIndex(m[1]) }
  }
  if (kind === 'fx') {
    const m = /^(?:fx|fxunit|effect|effectunit)([1-4])$/.exec(t)
    if (m) return { ok: true, raw: Number(m[1]) - 1 }
  }
  if (kind === 'slot') {
    const m = /^(?:deck)?([abcd])(?:slot)?([1-4])$/.exec(t)
    if (m) {
      return {
        ok: true,
        raw: deckIndex(m[1]) * 4 + Number(m[2]) - 1,
      }
    }
  }
  return {
    ok: false,
    message: `"${input}" はこのコマンドのターゲットとして読めません(${targetChoices(kind).join(' / ')})`,
  }
}

/** DDIF(デバイス全体の対象デッキ) */
export const DEVICE_TARGETS = ['Focus', 'A', 'B', 'C', 'D'] as const
export type DeviceTargetName = (typeof DEVICE_TARGETS)[number]

export function deviceTargetName(raw: number): DeviceTargetName | null {
  return DEVICE_TARGETS[raw] ?? null
}

// ---------------------------------------------------------------------------
// 新規作成の既定値
// ---------------------------------------------------------------------------

export const EMPTY_CONDITION: Condition = { id: 0, target: 0, valueBits: 0 }

export interface SettingsInput {
  /** コマンド ID(コマンド固有の既定値を選ぶのに使う) */
  commandId?: number
  direction: 'in' | 'out'
  valueType: number
  control: ControlType
  interaction: Interaction
  target: number
  /** セット値(未指定なら 0) */
  value?: number
  invert?: boolean
  softTakeover?: boolean
  autoRepeat?: boolean
  rotarySensitivity?: number
  rotaryAcceleration?: number
  resolution?: number
  /** ボタンの Direct / 値付き Hold で「Set to value」の欄を出すか */
  hasValueUI: boolean
  conditions: [Condition, Condition]
  led?: {
    min?: number
    max?: number
    midiMin?: number
    midiMax?: number
    invert?: boolean
    blend?: boolean
  }
  /** LED レンジの既定(出力のみ。コマンドごとの既定) */
  ledDefault: { min: number; max: number }
  comment: string
}

/** Generic MIDI の CMAD を組み立てる。省略された項目は実データの多数派の値で埋める */
export function buildMappingSettings(input: SettingsInput): MappingSettings {
  const vt = input.valueType
  const isOut = input.direction === 'out'
  const led = input.led ?? {}
  const hotcueOut =
    input.commandId !== undefined &&
    isHotcueTypeOutput(input.commandId, input.direction)
  return {
    deviceType: DEVICE_TYPE_GENERIC_MIDI,
    controlType: CONTROL_CODES[isOut ? 'led' : input.control],
    interaction: INTERACTION_CODES[isOut ? 'output' : input.interaction],
    target: input.target,
    autoRepeat: input.autoRepeat ?? false,
    invert: input.invert ?? false,
    softTakeover: input.softTakeover ?? false,
    rotarySensitivity: Math.fround(
      input.rotarySensitivity ?? DEFAULT_ROTARY_SENSITIVITY,
    ),
    rotaryAcceleration: Math.fround(
      input.rotaryAcceleration ?? DEFAULT_ROTARY_ACCELERATION,
    ),
    hasValueUI: input.hasValueUI,
    valueUIType: vt,
    setValueBits: encodeValue(input.value ?? (hotcueOut ? -1 : 0), vt),
    comment: input.comment,
    conditions: input.conditions,
    ledMinType: vt,
    ledMinBits: encodeValue(isOut ? (led.min ?? input.ledDefault.min) : 0, vt),
    ledMaxType: vt,
    ledMaxBits: encodeValue(isOut ? (led.max ?? input.ledDefault.max) : 1, vt),
    ledMidiMin: isOut ? (led.midiMin ?? 0) : 0,
    ledMidiMax: isOut ? (led.midiMax ?? 127) : 127,
    ledInvert: isOut ? (led.invert ?? false) : false,
    // 実データでは float のコマンドだけ Blend が立っているのが多数派
    ledBlend: isOut
      ? (led.blend ?? vt === VALUE_TYPE_FLOAT)
      : vt === VALUE_TYPE_FLOAT,
    valueUIType2: hotcueOut ? VALUE_TYPE_FLOAT : vt,
    resolutionBits:
      input.resolution !== undefined
        ? encodeResolution(input.resolution, vt)
        : hotcueOut
          ? RESOLUTION_FLOAT_DEFAULT_BITS
          : defaultResolutionBits(vt),
    useFactoryMap: false,
    wordCount: 17,
    trailing: new Uint8Array(0),
  }
}

/**
 * ボタンの「Set to value」欄が出るかどうか。実データでは Direct は常に 1、
 * Hold は値を選ぶコマンド(Hotcue の選択、Modifier、Beatjump など)だけ 1 だった。
 */
export function inferHasValueUI(
  direction: 'in' | 'out',
  control: ControlType,
  interaction: Interaction,
  cmd: TraktorCommand | undefined,
): boolean {
  if (direction === 'out' || control !== 'button') return false
  if (interaction === 'direct') return true
  return interaction === 'hold' && cmd?.valueKind === 'enum'
}

/** LED レンジの既定(出力) */
export function defaultLedRange(cmd: TraktorCommand | undefined): {
  min: number
  max: number
} {
  return cmd?.ledRange ?? { min: 0, max: 1 }
}
