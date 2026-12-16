import { useEffect, useRef, useState } from 'react'
import { Download, X } from 'lucide-react'
import {
  DEFAULT_EXPORT_FORMAT,
  defaultBitrate,
  exportTargets,
  normalizeBitrate,
  outputChannels,
} from '../../../../lib/meeting-recorder/export-options'
import { fileBaseName } from '../../../../lib/meeting-recorder/session'
import {
  chooseBatchDirectory,
  directoryOutputs,
  downloadTempOutputs,
  probeCodecSupport,
  startExport,
} from '../-lib/export-client'
import { loadExportPrefs } from '../-lib/export-prefs-storage'
import { clearExportTemp } from '../-lib/sessions'
import { errorClass, subtleButtonClass } from '../-lib/styles'
import type { ExportJob } from '../-lib/export-client'
import type { SessionSummary } from '../-lib/sessions'

type Props = {
  sessions: Array<SessionSummary>
}

type Progress = { index: number; total: number; fraction: number }
type Summary = { ok: number; failed: Array<string>; canceled: boolean }

const isAbort = (e: unknown) =>
  e instanceof DOMException && e.name === 'AbortError'

/** 録音中でなく、メタ情報があり、長さのあるセッション */
function exportable(session: SessionSummary) {
  return (
    session.meta !== null &&
    session.state !== 'active' &&
    session.durationSeconds > 0
  )
}

export function ExportAll({ sessions }: Props) {
  const targets = sessions.filter(exportable)
  const [progress, setProgress] = useState<Progress | null>(null)
  const [summary, setSummary] = useState<Summary | null>(null)
  const [error, setError] = useState<string | null>(null)
  const jobRef = useRef<ExportJob | null>(null)
  const canceledRef = useRef(false)

  useEffect(
    () => () => {
      canceledRef.current = true
      jobRef.current?.cancel()
    },
    [],
  )

  const run = async () => {
    setError(null)
    setSummary(null)
    canceledRef.current = false
    const batch = targets
    const isCanceled = () => canceledRef.current
    let dir
    try {
      // ピッカーはクリック直後に開く必要があるので、他の await より先に呼ぶ
      dir = await chooseBatchDirectory()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
      return
    }
    if (!dir) return

    const prefs = loadExportPrefs()
    const result: Summary = { ok: 0, failed: [], canceled: false }
    setProgress({ index: 0, total: batch.length, fraction: 0 })
    try {
      // 一時ファイルは最初に 1 回だけ片付ける（途中で消すと未ダウンロードの分が消える）
      if (dir === 'download') await clearExportTemp()
      for (const [index, session] of batch.entries()) {
        if (isCanceled()) {
          result.canceled = true
          break
        }
        const meta = session.meta
        if (!meta) continue
        const label = meta.title ?? session.id
        setProgress({ index, total: batch.length, fraction: 0 })
        try {
          // AAC が使えない録音では、ExportPanel と同じく既定の形式に寄せる
          const aacOk =
            prefs.format !== 'aac' ||
            (
              await Promise.all([
                probeCodecSupport(
                  'aac',
                  meta.sampleRate,
                  1,
                  defaultBitrate('aac', 1),
                ),
                probeCodecSupport(
                  'aac',
                  meta.sampleRate,
                  2,
                  defaultBitrate('aac', 2),
                ),
              ])
            ).every(Boolean)
          const format = aacOk ? prefs.format : DEFAULT_EXPORT_FORMAT
          const bitrate = normalizeBitrate(
            format,
            outputChannels(prefs.mode),
            prefs.bitrate,
          )
          const list = exportTargets(
            fileBaseName(new Date(meta.createdAt), meta.title),
            prefs.mode,
            format,
          )
          const outputs =
            dir === 'download'
              ? list.map((target, i) => ({
                  target,
                  sink: {
                    kind: 'temp' as const,
                    name: `${Date.now()}-${index}-${i}-${target.fileName}`,
                  },
                }))
              : await directoryOutputs(dir, list)
          const job = startExport(
            {
              sessionId: meta.id,
              sampleRate: meta.sampleRate,
              format,
              bitrate,
              outputs,
            },
            (fraction) => setProgress({ index, total: batch.length, fraction }),
          )
          jobRef.current = job
          const done = await job.promise
          await downloadTempOutputs(done)
          result.ok++
        } catch (e) {
          if (isAbort(e)) {
            result.canceled = true
            break
          }
          result.failed.push(
            `${label}: ${e instanceof Error ? e.message : String(e)}`,
          )
        } finally {
          jobRef.current = null
        }
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setProgress(null)
      setSummary(result)
    }
  }

  const cancel = () => {
    canceledRef.current = true
    jobRef.current?.cancel()
  }

  return (
    <div className="mt-4 space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        {progress ? (
          <button type="button" className={subtleButtonClass} onClick={cancel}>
            <X size={14} aria-hidden />
            中止
          </button>
        ) : (
          <button
            type="button"
            className={subtleButtonClass}
            onClick={() => void run()}
            disabled={targets.length === 0}
          >
            <Download size={14} aria-hidden />
            すべて書き出し
          </button>
        )}
        <span className="text-xs text-gray-500 dark:text-gray-400">
          {progress
            ? `${Math.min(progress.index + 1, progress.total)} / ${progress.total} 件目（${Math.round(progress.fraction * 100)}%）`
            : '保存済みの設定（書き出し方・形式・ビットレート）で、録音中以外をまとめて書き出します。'}
        </span>
      </div>
      {progress && (
        <div
          className="h-2 overflow-hidden rounded-full bg-gray-200 dark:bg-gray-700"
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(
            ((progress.index + progress.fraction) / progress.total) * 100,
          )}
        >
          <div
            className="h-full bg-cyan-500 transition-[width] dark:bg-cyan-400"
            style={{
              width: `${(((progress.index + progress.fraction) / progress.total) * 100).toFixed(1)}%`,
            }}
          />
        </div>
      )}
      {error && (
        <p role="alert" className={errorClass}>
          {error}
        </p>
      )}
      {summary && (
        <div
          role="status"
          className="rounded-xl border border-gray-200 bg-gray-50 px-3 py-2 text-sm dark:border-gray-700 dark:bg-gray-950"
        >
          <p>
            {summary.canceled ? '中止しました。' : '完了しました。'}成功{' '}
            {summary.ok} 件 / 失敗 {summary.failed.length} 件
            {summary.canceled &&
              '（中止した録音のファイルが途中のまま残っている場合があります）'}
          </p>
          {summary.failed.length > 0 && (
            <ul className="mt-1 list-disc pl-5 text-xs text-rose-700 dark:text-rose-300">
              {summary.failed.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  )
}
