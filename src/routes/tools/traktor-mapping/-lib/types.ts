/**
 * Traktor マッピングメーカーの画面の状態(localStorage に保存する単位)。
 */

import type { LearnedControl } from './midiLearn'

export const DEVICE_TARGET_OPTIONS = ['Focus', 'A', 'B', 'C', 'D'] as const
export type DeviceTarget = (typeof DEVICE_TARGET_OPTIONS)[number]

/** 保存データや select の値を DeviceTarget として読む。合わなければ null */
export function parseDeviceTarget(v: unknown): DeviceTarget | null {
  return DEVICE_TARGET_OPTIONS.find((t) => t === v) ?? null
}

/**
 * オールインワン機(本体にミキサーとオーディオインターフェースがある機材)の混ぜ方。
 * - internal: Traktor の内部ミキサーを機材のフェーダー・EQ で操作する(既定)
 * - external: 機材本体のミキサーで混ぜる(Traktor の Mixing Mode = External)。
 *   このとき Volume・EQ・Filter・Crossfader・Cue を Traktor にマッピングすると、
 *   二重にかかるか効かないので、マッピングしない。
 */
export const MIXING_MODE_OPTIONS = ['internal', 'external'] as const
export type MixingMode = (typeof MIXING_MODE_OPTIONS)[number]

export function parseMixingMode(v: unknown): MixingMode | null {
  return MIXING_MODE_OPTIONS.find((t) => t === v) ?? null
}

export interface DeviceInput {
  /** 機材名。Controller Manager に出る名前(device.comment)とファイル名に使う */
  name: string
  /** 空なら "All Ports" */
  inPort: string
  outPort: string
  target: DeviceTarget
  /** ミキシングの方式。既定 internal */
  mixing: MixingMode
}

/** 「これを改造して」のために読み込んだ既存マッピング(選んだ 1 台ぶん) */
export interface BaseMapping {
  /** 読み込んだファイル名(表示用) */
  fileName: string
  /** Controller Manager での名前 */
  deviceComment: string
  mappingCount: number
  /** tsiToJson の結果を AI 向けに整形した JSON テキスト */
  json: string
}

export interface PromptOptions {
  /** 出力(LED)専用のコマンド一覧も入れる */
  includeOutCatalog: boolean
  /** 名前が不確かなコマンドも一覧に入れる */
  includeUncertain: boolean
}

export interface TraktorMappingState {
  device: DeviceInput
  /** やりたいこと(自由記述) */
  wishes: string
  learned: Array<LearnedControl>
  base: BaseMapping | null
  /** 貼り戻した AI の返答(そのままのテキスト) */
  response: string
  promptOptions: PromptOptions
}
