import { useEffect, useRef, useState } from 'react'
import { Download, Save, X } from 'lucide-react'
import {
  DEFAULT_EXPORT_FORMAT,
  EXPORT_FORMATS,
  EXPORT_MODES,
  bitrateOptions,
  defaultBitrate,
  estimateOutputBytes,
  exportTargets,
  normalizeBitrate,
  outputChannels,
} from '../../../../lib/meeting-recorder/export-options'
import {
  fileBaseName,
  formatBytes,
} from '../../../../lib/meeting-recorder/session'
import {
  chooseDestinations,
  downloadTempOutputs,
  probeCodecSupport,
  startExport,
} from '../-lib/export-client'
import { loadExportPrefs, saveExportPrefs } from '../-lib/export-prefs-storage'
import { clearExportTemp } from '../-lib/sessions'
import {
  errorClass,
  fieldClass,
  labelClass,
  primaryButtonClass,
  subtleButtonClass,
} from '../-lib/styles'
import type {
  ExportFormat,
  ExportMode,
} from '../../../../lib/meeting-recorder/export-options'
import type { SessionMeta } from '../../../../lib/meeting-recorder/session'
import type { ExportJob, ExportResult } from '../-lib/export-client'

type Props = {
  meta: SessionMeta
  durationSeconds: number
  /** タイトルを meta.json へ保存する（録音中のセッションには使わない） */
  onSaveTitle: (title: string) => Promise<void>
}

const radioClass = 'h-4 w-4 accent-cyan-600 dark:accent-cyan-400'

export function ExportPanel({ meta, durationSeconds, onSaveTitle }: Props) {
  // 保存済みの設定で始める（全セッションの書き出し欄で共通）
  const [prefs] = useState(loadExportPrefs)
  const [mode, setMode] = useState<ExportMode>(prefs.mode)
  // AAC が使えない環境では、保存値は残したまま画面上だけ既定の形式にする
  const [savedFormat, setSavedFormat] = useState<ExportFormat>(prefs.format)
  const [bitrateChoice, setBitrateChoice] = useState(prefs.bitrate)
  const [titleDraft, setTitleDraft] = useState(meta.title ?? '')
  const [titleSaving, setTitleSaving] = useState(false)
  const [titleError, setTitleError] = useState<string | null>(null)
  const [aacSupported, setAacSupported] = useState(false)
  const [progress, setProgress] = useState<number | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<ExportResult | null>(null)
  const jobRef = useRef<ExportJob | null>(null)

  // AAC は OS / ブラウザのエンコーダー次第。モノラル・ステレオの両方で確かめる
  useEffect(() => {
    let alive = true
    void Promise.all([
      probeCodecSupport('aac', meta.sampleRate, 1, defaultBitrate('aac', 1)),
      probeCodecSupport('aac', meta.sampleRate, 2, defaultBitrate('aac', 2)),
    ]).then(([mono, stereo]) => {
      if (alive) setAacSupported(mono && stereo)
    })
    return () => {
      alive = false
    }
  }, [meta.sampleRate])

  useEffect(() => () => jobRef.current?.cancel(), [])

  const formats = EXPORT_FORMATS.filter((f) => f.id !== 'aac' || aacSupported)
  const format: ExportFormat = formats.some((f) => f.id === savedFormat)
    ? savedFormat
    : DEFAULT_EXPORT_FORMAT
  const channels = outputChannels(mode)
  // モードや形式を変えると候補が変わるので、候補外なら既定値として扱う
  const bitrate = normalizeBitrate(format, channels, bitrateChoice)
  const running = progress !== null
  const targets = exportTargets(
    fileBaseName(new Date(meta.createdAt), titleDraft),
    mode,
    format,
  )
  const estimate = estimateOutputBytes({
    format,
    channels,
    bitrate,
    seconds: durationSeconds,
    sampleRate: meta.sampleRate,
  })

  const persist = (next: { mode: ExportMode; format: ExportFormat }) => {
    saveExportPrefs({
      ...next,
      bitrate: normalizeBitrate(
        next.format,
        outputChannels(next.mode),
        bitrateChoice,
      ),
    })
  }

  const titleDirty = titleDraft.trim() !== (meta.title ?? '')

  const saveTitle = async () => {
    setTitleError(null)
    setTitleSaving(true)
    try {
      await onSaveTitle(titleDraft)
    } catch (e) {
      setTitleError(e instanceof Error ? e.message : String(e))
    } finally {
      setTitleSaving(false)
    }
  }

  const run = async () => {
    setError(null)
    setResult(null)
    let outputs
    try {
      // ピッカーはクリック直後に開く必要があるので、他の await より先に呼ぶ
      outputs = await chooseDestinations(targets, format)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
      return
    }
    if (!outputs) return
    setProgress(0)
    try {
      if (outputs.some((o) => o.sink.kind === 'temp')) await clearExportTemp()
      const job = startExport(
        {
          sessionId: meta.id,
          sampleRate: meta.sampleRate,
          format,
          bitrate,
          outputs,
        },
        setProgress,
      )
      jobRef.current = job
      const done = await job.promise
      await downloadTempOutputs(done)
      setResult(done)
    } catch (e) {
      if (!(e instanceof DOMException && e.name === 'AbortError')) {
        setError(
          `書き出しに失敗しました: ${e instanceof Error ? e.message : String(e)}`,
        )
      }
    } finally {
      jobRef.current = null
      setProgress(null)
    }
  }

  return (
    <div className="space-y-4 rounded-xl border border-gray-200 bg-gray-50 p-4 dark:border-gray-700 dark:bg-gray-950">
      <div className="space-y-1">
        <label htmlFor={`title-${meta.id}`} className={labelClass}>
          タイトル（ファイル名に使います・任意）
        </label>
        <div className="flex flex-wrap gap-2">
          <input
            id={`title-${meta.id}`}
            type="text"
            className={`${fieldClass} min-w-0 flex-1`}
            value={titleDraft}
            maxLength={100}
            placeholder="例: 週次定例"
            disabled={running || titleSaving}
            onChange={(event) => setTitleDraft(event.target.value)}
          />
          <button
            type="button"
            className={subtleButtonClass}
            onClick={() => void saveTitle()}
            disabled={running || titleSaving || !titleDirty}
          >
            <Save size={14} aria-hidden />
            保存
          </button>
        </div>
        {titleError && (
          <p role="alert" className={errorClass}>
            {titleError}
          </p>
        )}
      </div>

      <fieldset className="space-y-2">
        <legend className={labelClass}>書き出し方</legend>
        {EXPORT_MODES.map((option) => (
          <label key={option.id} className="flex items-start gap-2 text-sm">
            <input
              type="radio"
              name={`mode-${meta.id}`}
              className={`${radioClass} mt-0.5`}
              checked={mode === option.id}
              disabled={running}
              onChange={() => {
                setMode(option.id)
                persist({ mode: option.id, format })
              }}
            />
            <span>
              <span className="font-medium text-gray-800 dark:text-gray-100">
                {option.label}
              </span>
              <span className="block text-xs text-gray-500 dark:text-gray-400">
                {option.note}
              </span>
            </span>
          </label>
        ))}
      </fieldset>

      <div className="grid gap-4 sm:grid-cols-2">
        <fieldset className="space-y-2">
          <legend className={labelClass}>形式</legend>
          {formats.map((option) => (
            <label key={option.id} className="flex items-start gap-2 text-sm">
              <input
                type="radio"
                name={`format-${meta.id}`}
                className={`${radioClass} mt-0.5`}
                checked={format === option.id}
                disabled={running}
                onChange={() => {
                  setSavedFormat(option.id)
                  persist({ mode, format: option.id })
                }}
              />
              <span>
                <span className="text-gray-800 dark:text-gray-100">
                  {option.label}
                </span>
                {option.note && (
                  <span className="block text-xs text-gray-500 dark:text-gray-400">
                    {option.note}
                  </span>
                )}
              </span>
            </label>
          ))}
        </fieldset>

        {format !== 'wav' && (
          <label className="block space-y-1">
            <span className={labelClass}>
              ビットレート（{channels === 2 ? 'ステレオ' : 'モノラル'}）
            </span>
            <select
              className={fieldClass}
              value={bitrate}
              disabled={running}
              onChange={(event) => {
                const value = Number(event.target.value)
                setBitrateChoice(value)
                saveExportPrefs({ mode, format, bitrate: value })
              }}
            >
              {bitrateOptions(format, channels).map((value) => (
                <option key={value} value={value}>
                  {value / 1000} kbps
                  {value === defaultBitrate(format, channels) ? '（既定）' : ''}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>

      {mode === 'stereo' && format !== 'wav' && (
        <p className="text-xs leading-relaxed text-gray-500 dark:text-gray-400">
          低いビットレートのステレオ圧縮では左右の音が少し混ざることがあります。
          話者を完全に分けて文字起こししたいときは「別ファイル」が確実です。
        </p>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          className={primaryButtonClass}
          onClick={() => void run()}
          disabled={running || durationSeconds <= 0}
        >
          <Download size={16} aria-hidden />
          書き出す
        </button>
        {running && (
          <button
            type="button"
            className={subtleButtonClass}
            onClick={() => jobRef.current?.cancel()}
          >
            <X size={16} aria-hidden />
            中止
          </button>
        )}
        <span className="text-xs text-gray-500 dark:text-gray-400">
          {targets.map((t) => t.fileName).join(' / ')}（約{' '}
          {formatBytes(estimate * targets.length)}）
        </span>
      </div>

      {progress !== null && (
        <div
          className="h-2 overflow-hidden rounded-full bg-gray-200 dark:bg-gray-700"
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(progress * 100)}
        >
          <div
            className="h-full bg-cyan-500 dark:bg-cyan-400 transition-[width]"
            style={{ width: `${(progress * 100).toFixed(1)}%` }}
          />
        </div>
      )}

      {error && (
        <p role="alert" className={errorClass}>
          {error}
        </p>
      )}

      {result && (
        <div
          role="status"
          className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-900 dark:border-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-200"
        >
          <p>
            書き出しました（{(result.elapsedMs / 1000).toFixed(1)}{' '}
            秒・実時間の約{' '}
            {Math.round(
              result.audioSeconds / Math.max(result.elapsedMs / 1000, 0.001),
            )}{' '}
            倍速）
          </p>
          <ul className="mt-1 text-xs">
            {result.outputs.map((output) => (
              <li key={output.fileName}>
                {output.fileName} — {formatBytes(output.bytes)}
              </li>
            ))}
          </ul>
          {result.encoderNote && (
            <p className="mt-1 text-xs text-emerald-800/70 dark:text-emerald-300/80">
              {result.encoderNote}
            </p>
          )}
        </div>
      )}
    </div>
  )
}
