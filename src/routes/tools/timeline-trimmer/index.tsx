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
import { formatBytes, formatCount } from './-lib/format'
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

const errorMessage = (error: unknown) =>
  error instanceof Error ? error.message : '処理に失敗しました'

function TimelineTrimmerPage() {
  const [client] = useState(() => new TrimmerClient())
  const inputRef = useRef<HTMLInputElement>(null)
  const seqRef = useRef(0)
  const [loadingName, setLoadingName] = useState<string | null>(null)
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [period, setPeriod] = useState<Period>({ from: '', to: '' })
  const [includeRaw, setIncludeRaw] = useState(false)
  const [pretty, setPretty] = useState(false)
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
      setLoadingName(file.name)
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
      setLoadingName(null)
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
  const { from, to } = period
  const valid = periodError(period) === null
  const requestKey =
    loaded && valid ? `${loaded.seq}|${from}|${to}|${raw}|${pretty}` : null
  // 条件が変わった瞬間に古い結果は使えなくなる
  const current = trimmed?.key === requestKey ? trimmed : null

  useEffect(() => {
    if (requestKey === null) return
    let cancelled = false
    const timer = setTimeout(() => {
      client.trim({ from, to, includeRaw: raw, pretty }).then(
        (result) => {
          if (cancelled) return
          setTrimmed({
            key: requestKey,
            result: { ...result, from, to, includeRaw: raw },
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
  }, [client, requestKey, from, to, raw, pretty])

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
        accept=".json,application/json"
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
          disabled={loadingName !== null}
          className={`rounded-2xl border-2 border-dashed px-5 py-10 text-center transition hover:border-cyan-500 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-500 ${dragging ? 'border-cyan-500 bg-cyan-50 dark:border-cyan-400 dark:bg-cyan-950/50' : 'border-gray-300 dark:border-gray-700'}`}
        >
          {loadingName === null ? (
            <>
              <span className="block font-bold">
                タイムラインの JSON を選ぶ
              </span>
              <span className={`mt-1 block ${muted}`}>
                ここにドロップしても読み込めます
              </span>
            </>
          ) : (
            <span role="status" className="block break-all">
              {loadingName} を読み込み中…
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
            {showRawOption ? (
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  className="accent-cyan-600"
                  checked={includeRaw}
                  onChange={(e) => setIncludeRaw(e.target.checked)}
                />
                Wi-Fi スキャンなどの生データも含める
              </label>
            ) : null}
            <label className="flex items-center gap-2">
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
