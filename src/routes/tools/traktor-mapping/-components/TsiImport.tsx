/**
 * 既存の .tsi を読み込んで「これを改造して」の土台にする部品。
 *
 * - .tsi の中身(Traktor Settings.tsi なら 12MB 程度)はこの部品の state にだけ持ち、
 *   保存しない。保存するのは選んだ 1 台ぶんの JSON(BaseMapping)だけ。
 * - JSON にできない NI 製コントローラーは一覧に出すが選べなくする。
 *   「入っているのに出てこない」と迷わせないため。
 */

import { useState } from 'react'
import { FileUp, X } from 'lucide-react'
import { DEFAULT_PORT } from '../../../../lib/traktor-mapping'
import type { Issue, TsiDeviceSummary } from '../../../../lib/traktor-mapping'
import { buildBaseMapping, listDevices } from '../-lib/baseMapping'
import { iconButtonClass, subtleButtonClass } from '../-lib/styles'
import type { BaseMapping } from '../-lib/types'

interface LoadedFile {
  fileName: string
  xml: string
  devices: Array<TsiDeviceSummary>
}

interface TsiImportProps {
  base: BaseMapping | null
  onBaseChange: (base: BaseMapping | null) => void
  /** 読み込んだデバイスの名前・ポートで、空の入力欄を埋める */
  onDeviceFill: (fill: {
    name: string
    inPort: string
    outPort: string
  }) => void
}

const portOrEmpty = (p: string) => (p === DEFAULT_PORT ? '' : p)

export function TsiImport({
  base,
  onBaseChange,
  onDeviceFill,
}: TsiImportProps) {
  const [loaded, setLoaded] = useState<LoadedFile | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [issues, setIssues] = useState<{
    errors: Array<Issue>
    warnings: Array<Issue>
  } | null>(null)

  async function handleFile(file: File): Promise<void> {
    setBusy(true)
    setError(null)
    setIssues(null)
    try {
      const xml = await file.text()
      const r = listDevices(xml)
      if (!r.ok) {
        setLoaded(null)
        setError(r.message)
        return
      }
      setLoaded({ fileName: file.name, xml, devices: r.devices })
      // JSON にできるのが 1 台だけなら、選ばせるまでもない
      const convertible = r.devices.filter((d) => d.convertible)
      if (convertible.length === 1 && r.devices.length === 1) {
        select({ fileName: file.name, xml, devices: r.devices }, convertible[0])
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  function select(file: LoadedFile, device: TsiDeviceSummary): void {
    const r = buildBaseMapping(file.xml, file.fileName, device)
    setIssues({ errors: r.errors, warnings: r.warnings })
    if (!r.base || !r.doc) {
      setError(r.errors[0]?.message ?? 'このデバイスは読み込めませんでした')
      return
    }
    setError(null)
    onBaseChange(r.base)
    onDeviceFill({
      name: r.doc.device.comment,
      inPort: portOrEmpty(r.doc.device.inPort ?? ''),
      outPort: portOrEmpty(r.doc.device.outPort ?? ''),
    })
    // 12MB の文字列を抱えたままにしない
    setLoaded(null)
  }

  const issueCount =
    (issues?.errors.length ?? 0) + (issues?.warnings.length ?? 0)

  return (
    <div className="mt-4 space-y-2">
      <p className="text-sm font-medium text-gray-700 dark:text-gray-300">
        既存のマッピングを改造する(任意)
      </p>

      {base ? (
        <div className="flex items-start justify-between gap-2 rounded-xl border border-cyan-300 bg-cyan-50 px-3 py-2 text-sm text-cyan-900 dark:border-cyan-800 dark:bg-cyan-950/40 dark:text-cyan-100">
          <span>
            <strong className="font-semibold">
              {base.deviceComment || '(名前なし)'}
            </strong>
            ({base.mappingCount} 件、{base.fileName})を土台にします。
            プロンプトにこのマッピングの JSON が入ります。
          </span>
          <button
            type="button"
            className={iconButtonClass}
            aria-label="既存のマッピングを外す"
            title="外す"
            onClick={() => {
              onBaseChange(null)
              setIssues(null)
            }}
          >
            <X size={14} aria-hidden="true" />
          </button>
        </div>
      ) : (
        <label className={`${subtleButtonClass} cursor-pointer`}>
          <FileUp size={14} aria-hidden="true" />
          {busy ? '読み込み中…' : '.tsi を読み込む'}
          <input
            type="file"
            accept=".tsi"
            className="sr-only"
            disabled={busy}
            onChange={(e) => {
              const file = e.target.files?.[0]
              e.target.value = ''
              if (file) void handleFile(file)
            }}
          />
        </label>
      )}
      <p className="text-xs text-gray-500 dark:text-gray-400">
        Controller Manager で Export した .tsi のほか、Traktor Settings.tsi
        のように複数のデバイスが入ったファイルも読めます。ファイルはブラウザの中だけで読み、どこにも送りません。
      </p>

      {loaded && (
        <div className="rounded-xl border border-gray-200 p-3 dark:border-gray-700">
          <p className="text-sm text-gray-700 dark:text-gray-300">
            {loaded.fileName} に {loaded.devices.length}{' '}
            台のデバイスがあります。改造するものを選んでください。
          </p>
          <ul className="mt-2 space-y-1">
            {loaded.devices.map((d) => (
              <li key={d.index}>
                <button
                  type="button"
                  disabled={!d.convertible}
                  onClick={() => select(loaded, d)}
                  className="flex w-full flex-wrap items-baseline justify-between gap-x-3 rounded-lg border border-gray-200 px-3 py-2 text-left text-sm transition hover:border-cyan-400 hover:bg-cyan-50 disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:border-gray-200 disabled:hover:bg-transparent dark:border-gray-700 dark:hover:bg-cyan-950/40"
                >
                  <span className="font-medium text-gray-800 dark:text-gray-100">
                    {d.comment || '(名前なし)'}
                    <span className="ml-2 text-xs font-normal text-gray-500 dark:text-gray-400">
                      {d.name}
                    </span>
                  </span>
                  <span className="text-xs text-gray-500 dark:text-gray-400">
                    {d.convertible
                      ? `${d.mappingCount} 件`
                      : 'Generic MIDI ではないので読めません'}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {error && (
        <p
          role="alert"
          className="rounded-xl border border-rose-300 bg-rose-50 px-3 py-2 text-sm text-rose-800 dark:border-rose-800 dark:bg-rose-950/40 dark:text-rose-200"
        >
          {error}
        </p>
      )}

      {issues && issueCount > 0 && base && (
        <details className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
          <summary className="cursor-pointer font-medium">
            読み込み時の注意({issueCount} 件)
          </summary>
          <ul className="mt-2 space-y-1 text-xs">
            {[...issues.errors, ...issues.warnings].map((i, n) => (
              <li key={n}>
                {i.path && <code className="mr-1">{i.path}</code>}
                {i.message}
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  )
}
