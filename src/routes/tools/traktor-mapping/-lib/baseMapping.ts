/**
 * 既存の .tsi を読み込んで「これを改造して」の土台にする層。
 *
 * 設計判断:
 * - .tsi には複数のデバイスが入っていることがある(Traktor Settings.tsi は全デバイス入りで
 *   12MB 程度)。listTsiDevices で一覧を出して利用者に 1 台選ばせ、tsiToJson でその 1 台だけ
 *   中間 JSON にする。JSON にできない NI 製コントローラーは選べないように見せる。
 * - AI に渡す JSON は「1 マッピング 1 行」にする。整形(インデント 2)だと数百件の
 *   マッピングで行数が膨れ、AI の読み落としと貼り付けの手間が増える。1 行ずつなら
 *   人が見ても、どの割り当てが変わったか追いやすい。
 */

import { listTsiDevices, tsiToJson } from '../../../../lib/traktor-mapping'
import type {
  Issue,
  MappingJsonV1,
  TsiDeviceSummary,
} from '../../../../lib/traktor-mapping'
import type { BaseMapping } from './types'

/** 中間 JSON を「device は整形、mappings は 1 件 1 行」の形にする */
export function formatMappingJsonCompact(doc: MappingJsonV1): string {
  const lines = doc.mappings.map((m) => `    ${JSON.stringify(m)}`)
  return [
    '{',
    `  "version": 1,`,
    `  "device": ${JSON.stringify(doc.device)},`,
    `  "mappings": [`,
    lines.join(',\n'),
    '  ]',
    '}',
  ]
    .filter((line) => line !== '')
    .join('\n')
}

export type ListDevicesResult =
  | { ok: true; devices: Array<TsiDeviceSummary> }
  | { ok: false; message: string }

/** .tsi のデバイス一覧。壊れたファイル・.tsi でないファイルはメッセージを返す */
export function listDevices(xml: string): ListDevicesResult {
  try {
    const devices = listTsiDevices(xml)
    if (devices.length === 0) {
      return { ok: false, message: 'このファイルにはデバイスが入っていません' }
    }
    return { ok: true, devices }
  } catch (e) {
    return {
      ok: false,
      message: `.tsi として読めませんでした(${e instanceof Error ? e.message : String(e)})`,
    }
  }
}

export interface BuildBaseResult {
  base: BaseMapping | null
  doc: MappingJsonV1 | null
  errors: Array<Issue>
  warnings: Array<Issue>
}

/** 選んだデバイスを中間 JSON にして、プロンプトに含める形で返す */
export function buildBaseMapping(
  xml: string,
  fileName: string,
  device: TsiDeviceSummary,
): BuildBaseResult {
  const r = tsiToJson(xml, device.index)
  if (!r.doc) {
    return { base: null, doc: null, errors: r.errors, warnings: r.warnings }
  }
  return {
    base: {
      fileName,
      deviceComment: r.doc.device.comment || device.comment,
      mappingCount: r.doc.mappings.length,
      json: formatMappingJsonCompact(r.doc),
    },
    doc: r.doc,
    errors: r.errors,
    warnings: r.warnings,
  }
}
