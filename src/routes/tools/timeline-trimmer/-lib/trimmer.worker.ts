/**
 * 切り出しワーカー。
 * 数百 MB の JSON を扱うので、読み込みから書き出し用の文字列化まで
 * すべてここでやる。パース結果はワーカー内に持ち、外へは件数だけ返す。
 */
import {
  UnknownFormatError,
  dailyCounts,
  filterTimeline,
  parseTimeline,
  yearMonthCounts,
} from './timeline'
import type {
  DayBasis,
  FilterOptions,
  FilterStats,
  ParsedTimeline,
  TimelineFormat,
  YearCount,
} from './timeline'

export type LoadSummary = {
  format: TimelineFormat
  total: number
  skipped: number
  firstDay: string | null
  lastDay: string | null
  years: Array<YearCount>
  dayBasis: DayBasis
  hasProfile: boolean
  rawSignals: number
  /** 自宅・職場の場所が分かり、その周辺を除けるか */
  canHideHome: boolean
}

export type TrimOptions = FilterOptions & { pretty: boolean }

export type TrimmerRequest =
  | { type: 'load'; id: number; file: File }
  | { type: 'trim'; id: number; options: TrimOptions }

export type TrimmerResponse =
  | { type: 'loaded'; id: number; summary: LoadSummary }
  | { type: 'trimmed'; id: number; blob: Blob; stats: FilterStats }
  | { type: 'error'; id: number; message: string }

// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- module worker のグローバルは lib.dom の Window として型が付くので、使う面だけを切り出す
const ctx = self as unknown as {
  postMessage: (
    message: TrimmerResponse,
    transfer?: Array<Transferable>,
  ) => void
  addEventListener: (
    type: 'message',
    listener: (event: MessageEvent<TrimmerRequest>) => void,
  ) => void
}

const TOO_LARGE =
  'ファイルが大きすぎて読み込めませんでした。他のタブを閉じるか、メモリに余裕のあるパソコンのブラウザで試してください。'

function post(message: TrimmerResponse): void {
  ctx.postMessage(message, [])
}

let parsed: ParsedTimeline | null = null

async function readJson(file: File): Promise<unknown> {
  let text: string
  try {
    text = await file.text()
  } catch (error) {
    throw new Error(TOO_LARGE, { cause: error })
  }
  // 文字列長の上限を超えると、例外ではなく空文字が返るブラウザがある
  if (text === '' && file.size > 0) throw new Error(TOO_LARGE)
  try {
    return JSON.parse(text)
  } catch (error) {
    throw new Error(
      error instanceof SyntaxError
        ? 'JSON として読み込めませんでした。ファイルが壊れているか、途中で切れている可能性があります。'
        : TOO_LARGE,
      { cause: error },
    )
  }
}

async function load(file: File): Promise<LoadSummary> {
  parsed = null
  const data = await readJson(file)
  try {
    parsed = parseTimeline(data)
  } catch (error) {
    if (error instanceof UnknownFormatError) throw error
    throw new Error(TOO_LARGE, { cause: error })
  }
  const daily = dailyCounts(parsed)
  return {
    format: parsed.format,
    total: parsed.records.length,
    skipped: parsed.skipped,
    firstDay: daily.firstDay,
    lastDay: daily.lastDay,
    years: yearMonthCounts(daily),
    dayBasis: parsed.dayBasis,
    hasProfile: parsed.hasProfile,
    rawSignals: parsed.rawSignals.length,
    canHideHome: parsed.homePlaces.points.length > 0,
  }
}

function trim(options: TrimOptions): { blob: Blob; stats: FilterStats } {
  if (!parsed) throw new Error('もう一度ファイルを選んでください。')
  try {
    const { output, stats } = filterTimeline(parsed, options)
    const json = JSON.stringify(output, null, options.pretty ? 2 : undefined)
    return { blob: new Blob([json], { type: 'application/json' }), stats }
  } catch (error) {
    throw new Error('書き出すデータが大きすぎます。期間を狭めてください。', {
      cause: error,
    })
  }
}

ctx.addEventListener('message', (event) => {
  const request = event.data
  const fail = (error: unknown) =>
    post({
      type: 'error',
      id: request.id,
      message: error instanceof Error ? error.message : '処理に失敗しました',
    })

  if (request.type === 'load') {
    load(request.file).then(
      (summary) => post({ type: 'loaded', id: request.id, summary }),
      fail,
    )
    return
  }
  try {
    post({
      type: 'trimmed',
      id: request.id,
      ...trim(request.options),
    })
  } catch (error) {
    fail(error)
  }
})
