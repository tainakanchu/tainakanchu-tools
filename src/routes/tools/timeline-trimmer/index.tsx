import { createFileRoute } from '@tanstack/react-router'
import { useCallback, useEffect, useRef, useState } from 'react'
import { getToolMeta, toolPageTitle } from '../../../lib/site-meta'
import { ExportHelp } from './-components/ExportHelp'
import {
  PeriodPicker,
  monthPeriod,
  periodError,
} from './-components/PeriodPicker'
import type { Period } from './-components/PeriodPicker'
import { ResultPanel } from './-components/ResultPanel'
import type { Trimmed } from './-components/ResultPanel'
import { card, muted, secondaryButton } from './-components/styles'
import { formatBytes, formatCount, formatMeters } from './-lib/format'
import type { TimelineFormat } from './-lib/timeline'
import { SupersededError, TrimmerClient } from './-lib/trimmerClient'
import type { LoadSummary } from './-lib/trimmer.worker'

const tool = getToolMeta('timeline-trimmer')!

export const Route = createFileRoute('/tools/timeline-trimmer/')({
  head: () => ({
    meta: [
      { title: toolPageTitle(tool.name) },
      { name: 'description', content: tool.description },
    ],
  }),
  component: TimelineTrimmerPage,
})

const FORMAT_LABELS: Record<TimelineFormat, string> = {
  device: 'Android 端末の書き出し',
  'device-array': 'iPhone 端末の書き出し',
  'takeout-semantic': 'Takeout（月別の履歴）',
  'takeout-records': 'Takeout（Records.json）',
}

type Loaded = {
  /** 読み込みごとに変える。同じ期間でも別ファイルなら作り直すため */
  seq: number
  fileName: string
  fileSize: number
  summary: LoadSummary
}

/** 記録がある最後の月 */
function defaultPeriod({ lastDay }: LoadSummary): Period {
  if (!lastDay) return { from: '', to: '' }
  return monthPeriod(lastDay.slice(0, 4), Number(lastDay.slice(5, 7)))
}

const hasFiles = (event: DragEvent) =>
  event.dataTransfer?.types.includes('Files') ?? false

/**
 * スマホのファイル選択は拡張子でなく MIME で絞り込み、.json が text/plain や
 * application/octet-stream として届く保存先（Google ドライブなど）では灰色に
 * なって選べない。広めに受けて、違うファイルは読み込み時に弾く
 */
const ACCEPT =
  '.json,application/json,text/json,text/plain,application/octet-stream'

/** 使うメモリは実測でファイルの 3〜4 倍。これを超えるとスマホでは厳しい */
const LARGE_FILE_BYTES = 200 * 1024 * 1024

const HOME_RADII = [500, 1000, 3000]

const errorMessage = (error: unknown) =>
  error instanceof Error ? error.message : '処理に失敗しました'

function TimelineTrimmerPage() {
  const [client] = useState(() => new TrimmerClient())
  const inputRef = useRef<HTMLInputElement>(null)
  const seqRef = useRef(0)
  const [loading, setLoading] = useState<File | null>(null)
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [period, setPeriod] = useState<Period>({ from: '', to: '' })
  const [includeRaw, setIncludeRaw] = useState(false)
  const [pretty, setPretty] = useState(false)
  // 渡してしまった自宅の場所は取り消せないので、既定で除く
  const [hideHome, setHideHome] = useState(true)
  const [homeRadius, setHomeRadius] = useState(1000)
  const [dragging, setDragging] = useState(false)
  const [trimmed, setTrimmed] = useState<{
    key: string
    result: Trimmed | null
    error: string | null
  } | null>(null)

  useEffect(() => () => client.dispose(), [client])

  const openFile = useCallback(
    async (file: File) => {
      const seq = ++seqRef.current
      setError(null)
      setLoaded(null)
      setTrimmed(null)
      setLoading(file)
      try {
        const summary = await client.load(file)
        if (seq !== seqRef.current) return
        setPeriod(defaultPeriod(summary))
        setIncludeRaw(false)
        setLoaded({ seq, fileName: file.name, fileSize: file.size, summary })
      } catch (cause) {
        if (seq !== seqRef.current || cause instanceof SupersededError) return
        setError(errorMessage(cause))
      }
      setLoading(null)
    },
    [client],
  )

  // 枠の外に落としてもブラウザがファイルを開いてしまわないように、window で受ける
  useEffect(() => {
    const onDragOver = (event: DragEvent) => {
      if (!hasFiles(event)) return
      event.preventDefault()
      setDragging(true)
    }
    const onDragLeave = (event: DragEvent) => {
      // relatedTarget が無いのはウィンドウの外へ出たとき
      if (!event.relatedTarget) setDragging(false)
    }
    const onDrop = (event: DragEvent) => {
      if (!hasFiles(event)) return
      event.preventDefault()
      setDragging(false)
      const file = event.dataTransfer?.files[0]
      if (file) void openFile(file)
    }
    window.addEventListener('dragover', onDragOver)
    window.addEventListener('dragleave', onDragLeave)
    window.addEventListener('drop', onDrop)
    return () => {
      window.removeEventListener('dragover', onDragOver)
      window.removeEventListener('dragleave', onDragLeave)
      window.removeEventListener('drop', onDrop)
    }
  }, [openFile])

  const summary = loaded?.summary
  const showRawOption =
    summary !== undefined &&
    (summary.rawSignals > 0 || summary.format === 'takeout-records')
  const raw = showRawOption && includeRaw
  const hideHomeRadius = summary?.canHideHome && hideHome ? homeRadius : null
  const { from, to } = period
  const valid = periodError(period) === null
  const requestKey =
    loaded && valid
      ? `${loaded.seq}|${from}|${to}|${raw}|${pretty}|${hideHomeRadius}`
      : null
  // 条件が変わった瞬間に古い結果は使えなくなる
  const current = trimmed?.key === requestKey ? trimmed : null

  useEffect(() => {
    if (requestKey === null) return
    let cancelled = false
    const timer = setTimeout(() => {
      const options = { from, to, includeRaw: raw, hideHomeRadius, pretty }
      client.trim(options).then(
        (result) => {
          if (cancelled) return
          setTrimmed({
            key: requestKey,
            result: { ...result, ...options },
            error: null,
          })
        },
        (cause: unknown) => {
          if (cancelled || cause instanceof SupersededError) return
          setTrimmed({
            key: requestKey,
            result: null,
            error: errorMessage(cause),
          })
        },
      )
    }, 300)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [client, requestKey, from, to, raw, hideHomeRadius, pretty])

  const pickFile = () => inputRef.current?.click()

  return (
    <main className="mx-auto flex max-w-2xl flex-col gap-6 px-4 py-8 text-gray-900 dark:text-gray-100">
      <header>
        <h1 className="text-2xl font-bold">{tool.name}</h1>
        <p className={`mt-1 ${muted}`}>{tool.description}</p>
        <p className="mt-2 text-sm font-semibold">
          ファイルはブラウザの中だけで処理し、どこにも送信しません。
        </p>
      </header>

      <input
        ref={inputRef}
        type="file"
        accept={ACCEPT}
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0]
          // 同じファイルを選び直しても change が起きるようにする
          e.target.value = ''
          if (file) void openFile(file)
        }}
      />

      {loaded ? (
        <section
          aria-label="読み込んだファイル"
          className={`${card} ${dragging ? 'border-cyan-500! dark:border-cyan-400!' : ''}`}
        >
          <p className="font-bold break-all">{loaded.fileName}</p>
          <p className={`mt-1 ${muted}`}>
            {formatBytes(loaded.fileSize)}・
            {FORMAT_LABELS[loaded.summary.format]}
          </p>
          <p className={muted}>
            {loaded.summary.firstDay
              ? `${loaded.summary.firstDay} 〜 ${loaded.summary.lastDay}・${formatCount(loaded.summary.total)}件`
              : '読み取れる記録がありません。'}
          </p>
          {loaded.summary.skipped > 0 ? (
            <p className={muted}>
              時刻が読めない記録 {formatCount(loaded.summary.skipped)}
              件は除いています。
            </p>
          ) : null}
          <button
            type="button"
            className={`mt-3 ${secondaryButton}`}
            onClick={pickFile}
          >
            別のファイルを選ぶ
          </button>
        </section>
      ) : (
        <button
          type="button"
          onClick={pickFile}
          disabled={loading !== null}
          className={`rounded-2xl border-2 border-dashed px-5 py-10 text-center transition hover:border-cyan-500 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-500 ${dragging ? 'border-cyan-500 bg-cyan-50 dark:border-cyan-400 dark:bg-cyan-950/50' : 'border-gray-300 dark:border-gray-700'}`}
        >
          {loading === null ? (
            <>
              <span className="block font-bold">
                タイムラインの JSON を選ぶ
              </span>
              <span className={`mt-1 block pointer-coarse:hidden ${muted}`}>
                ここにドロップしても読み込めます
              </span>
              <span className={`mt-1 hidden pointer-coarse:block ${muted}`}>
                スマホに保存した書き出しファイルをそのまま選べます
              </span>
            </>
          ) : (
            <span role="status" className="block break-all">
              {loading.name}（{formatBytes(loading.size)}）を読み込み中…
              {loading.size > LARGE_FILE_BYTES ? (
                <span className={`mt-1 hidden pointer-coarse:block ${muted}`}>
                  サイズが大きいため、途中でページが再読み込みされることがあります。その場合はパソコンで開いてください。
                </span>
              ) : null}
            </span>
          )}
        </button>
      )}

      {error ? (
        <p role="alert" className="text-sm text-rose-700 dark:text-rose-400">
          {error}
        </p>
      ) : null}

      {loaded ? null : <ExportHelp />}

      {loaded?.summary.firstDay ? (
        <>
          <PeriodPicker
            key={loaded.seq}
            summary={loaded.summary}
            period={period}
            onChange={setPeriod}
          />

          <fieldset className="flex flex-col gap-2 text-sm">
            <legend className="sr-only">オプション</legend>
            {loaded.summary.canHideHome ? (
              <div>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <label className="flex items-center gap-2 pointer-coarse:py-2">
                    <input
                      type="checkbox"
                      className="accent-cyan-600"
                      checked={hideHome}
                      onChange={(e) => setHideHome(e.target.checked)}
                    />
                    自宅・職場の周辺を除く
                  </label>
                  <select
                    aria-label="除く範囲"
                    disabled={!hideHome}
                    value={homeRadius}
                    onChange={(e) => setHomeRadius(Number(e.target.value))}
                    className="rounded-lg border border-gray-300 bg-white px-2 py-1 text-gray-900 disabled:opacity-40 pointer-coarse:py-2 pointer-coarse:text-base dark:border-gray-600 dark:bg-gray-800 dark:text-gray-100"
                  >
                    {HOME_RADII.map((radius) => (
                      <option key={radius} value={radius}>
                        {formatMeters(radius)}以内
                      </option>
                    ))}
                  </select>
                </div>
                <p className="mt-1 pl-5 text-xs text-gray-600 dark:text-gray-400">
                  Google
                  が自宅・職場と判定した場所が対象です。経路の途切れ方から、おおよその地域は推測されることがあります。
                </p>
              </div>
            ) : (
              <p className={muted}>
                このファイルには自宅・職場の情報がないため、その周辺を自動では除けません。
              </p>
            )}
            {showRawOption ? (
              <label className="flex items-center gap-2 pointer-coarse:py-2">
                <input
                  type="checkbox"
                  className="accent-cyan-600"
                  checked={includeRaw}
                  onChange={(e) => setIncludeRaw(e.target.checked)}
                />
                Wi-Fi スキャンなどの生データも含める
              </label>
            ) : null}
            <label className="flex items-center gap-2 pointer-coarse:py-2">
              <input
                type="checkbox"
                className="accent-cyan-600"
                checked={pretty}
                onChange={(e) => setPretty(e.target.checked)}
              />
              読みやすく改行する（サイズは増えます）
            </label>
          </fieldset>

          {current?.error ? (
            <p
              role="alert"
              className="text-sm text-rose-700 dark:text-rose-400"
            >
              {current.error}
            </p>
          ) : valid ? (
            <ResultPanel
              summary={loaded.summary}
              fileSize={loaded.fileSize}
              result={current?.result ?? null}
            />
          ) : null}
        </>
      ) : null}
    </main>
  )
}
