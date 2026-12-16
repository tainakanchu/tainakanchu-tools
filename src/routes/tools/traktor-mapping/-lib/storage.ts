/**
 * 入力・貼り戻した JSON・MIDI Learn の結果を localStorage に置いておく層。
 *
 * 設計判断:
 * - サーバーには送らない。保存先はこの端末の localStorage だけ。
 * - 読み込んだ .tsi そのもの(Traktor Settings.tsi は 12MB 程度になる)は保存しない。
 *   localStorage の容量(多くのブラウザで 5MB 前後)を超えるうえ、AI に渡すのは選んだ
 *   1 台ぶんの JSON だけなので、それを保存すれば足りる。
 * - 壊れたデータで画面が真っ白になるくらいなら、読める項目だけ拾って開く。
 *   項目ごとに型を確かめ、合わなければ既定値に落とす。
 * - 例外は握る。プライベートブラウジングや容量超過で setItem が投げても、
 *   保存できないだけで作業は続けられる。保存できたかどうかは返り値で知らせる。
 */

import { MAX_LEARNED_CONTROLS, learnedId } from './midiLearn'
import type { LearnKind, LearnedControl } from './midiLearn'
import { parseDeviceTarget, parseMixingMode } from './types'
import type {
  BaseMapping,
  DeviceInput,
  PromptOptions,
  TraktorMappingState,
} from './types'

export const STORAGE_KEY = 'traktor-mapping:v1'

/** 保存のデバウンス。1 文字打つたびに書き出す必要はない */
export const SAVE_DEBOUNCE_MS = 500

export function createInitialState(): TraktorMappingState {
  return {
    device: {
      name: '',
      inPort: '',
      outPort: '',
      target: 'Focus',
      mixing: 'internal',
    },
    wishes: '',
    learned: [],
    base: null,
    response: '',
    promptOptions: { includeOutCatalog: true, includeUncertain: false },
  }
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

const str = (v: unknown, fallback = ''): string =>
  typeof v === 'string' ? v : fallback

const bool = (v: unknown, fallback: boolean): boolean =>
  typeof v === 'boolean' ? v : fallback

function int(v: unknown, lo: number, hi: number): number | null {
  return typeof v === 'number' && Number.isInteger(v) && v >= lo && v <= hi
    ? v
    : null
}

function readDevice(v: unknown): DeviceInput {
  const d = createInitialState().device
  if (!isRecord(v)) return d
  const target = parseDeviceTarget(v.target) ?? d.target
  return {
    name: str(v.name),
    inPort: str(v.inPort),
    outPort: str(v.outPort),
    target,
    // 項目を足す前に保存されたデータには無いので、既定(internal)に落とす
    mixing: parseMixingMode(v.mixing) ?? d.mixing,
  }
}

const KINDS: ReadonlyArray<LearnKind> = ['cc', 'note', 'pitchBend']

function readLearned(v: unknown): Array<LearnedControl> {
  if (!Array.isArray(v)) return []
  const out: Array<LearnedControl> = []
  const seen = new Set<string>()
  for (const item of v) {
    if (out.length >= MAX_LEARNED_CONTROLS) break
    if (!isRecord(item)) continue
    const channel = int(item.channel, 1, 16)
    const kind = KINDS.find((k) => k === item.kind)
    if (channel === null || kind === undefined) continue
    const number = kind === 'pitchBend' ? null : int(item.number, 0, 127)
    if (kind !== 'pitchBend' && number === null) continue
    const id = learnedId(channel, kind, number)
    if (seen.has(id)) continue
    const maxValue = kind === 'pitchBend' ? 16383 : 127
    const values = Array.isArray(item.values)
      ? [
          ...new Set(
            item.values.filter((x): x is number => int(x, 0, 127) !== null),
          ),
        ].toSorted((a, b) => a - b)
      : []
    const min = int(item.min, 0, maxValue) ?? values.at(0) ?? 0
    const max = int(item.max, 0, maxValue) ?? values.at(-1) ?? 0
    seen.add(id)
    out.push({
      id,
      channel,
      kind,
      number,
      min: Math.min(min, max),
      max: Math.max(min, max),
      values: kind === 'pitchBend' ? [] : values,
      count: int(item.count, 0, Number.MAX_SAFE_INTEGER) ?? values.length,
      name: str(item.name),
      lastAt: 0,
    })
  }
  return out
}

function readBase(v: unknown): BaseMapping | null {
  if (!isRecord(v) || typeof v.json !== 'string' || v.json === '') return null
  return {
    fileName: str(v.fileName),
    deviceComment: str(v.deviceComment),
    mappingCount: int(v.mappingCount, 0, Number.MAX_SAFE_INTEGER) ?? 0,
    json: v.json,
  }
}

function readPromptOptions(v: unknown): PromptOptions {
  const d = createInitialState().promptOptions
  if (!isRecord(v)) return d
  return {
    includeOutCatalog: bool(v.includeOutCatalog, d.includeOutCatalog),
    includeUncertain: bool(v.includeUncertain, d.includeUncertain),
  }
}

/** 保存データ(JSON テキスト)から状態を読む。読めない項目は既定値 */
export function parseState(raw: string | null): TraktorMappingState {
  if (raw === null) return createInitialState()
  let v: unknown
  try {
    v = JSON.parse(raw)
  } catch {
    return createInitialState()
  }
  if (!isRecord(v)) return createInitialState()
  return {
    device: readDevice(v.device),
    wishes: str(v.wishes),
    learned: readLearned(v.learned),
    base: readBase(v.base),
    response: str(v.response),
    promptOptions: readPromptOptions(v.promptOptions),
  }
}

/** 保存する形。lastAt は画面の一時的な表示用なので落とす */
export function serializeState(state: TraktorMappingState): string {
  return JSON.stringify({
    ...state,
    learned: state.learned.map(({ lastAt: _lastAt, ...rest }) => rest),
  })
}

/** 保存済みの状態を読む。何も無ければ null */
export function loadState(): TraktorMappingState | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    return raw === null ? null : parseState(raw)
  } catch {
    return null
  }
}

/** 保存する。容量超過などで書けなければ false */
export function saveState(state: TraktorMappingState): boolean {
  try {
    localStorage.setItem(STORAGE_KEY, serializeState(state))
    return true
  } catch {
    return false
  }
}

export function clearState(): void {
  try {
    localStorage.removeItem(STORAGE_KEY)
  } catch {
    // 消せなくても画面側は初期状態に戻す
  }
}
