/**
 * ステップ 6: .tsi / JSON の書き出しと、Traktor での取り込み手順。
 *
 * エラーのあったマッピングは除いて書き出せる(ライブラリが部分成功を許すため)。
 * そのときは何件落ちるかを必ず書く。黙って落とすと、Traktor で動かない理由がわからなくなる。
 */

import { useMemo, useState } from 'react'
import { Download, FileJson } from 'lucide-react'
import { jsonToTsi } from '../../../../lib/traktor-mapping'
import { downloadText, fileBaseName } from '../-lib/format'
import type { PreviewResult } from '../-lib/preview'
import {
  cardClass,
  primaryButtonClass,
  sectionTitleClass,
  subtleButtonClass,
} from '../-lib/styles'

export function ExportPanel({ preview }: { preview: PreviewResult }) {
  const { doc, errors } = preview
  const [message, setMessage] = useState<string | null>(null)
  const tsi = useMemo(() => (doc ? jsonToTsi(doc).tsi : null), [doc])

  const baseName = fileBaseName(doc?.device.comment ?? '')
  const disabled = !doc || !tsi

  return (
    <section className={cardClass} aria-labelledby="export-title">
      <h2 id="export-title" className={sectionTitleClass}>
        <Download
          size={18}
          aria-hidden="true"
          className="text-cyan-600 dark:text-cyan-400"
        />
        6. 書き出す
      </h2>

      {disabled ? (
        <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">
          AI の返答を貼り付けると、ここから .tsi を書き出せます。
        </p>
      ) : (
        <>
          {errors.length > 0 && (
            <p className="mt-2 rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
              エラーのある割り当ては除いて書き出します(エラー {errors.length}{' '}
              件)。先に AI に直してもらうのがおすすめです。
            </p>
          )}
          <div className="mt-3 flex flex-wrap gap-2">
            <button
              type="button"
              className={primaryButtonClass}
              onClick={() => {
                downloadText(tsi, `${baseName}.tsi`, 'application/xml')
                setMessage(`${baseName}.tsi を書き出しました`)
              }}
            >
              <Download size={14} aria-hidden="true" />
              .tsi をダウンロード
            </button>
            <button
              type="button"
              className={subtleButtonClass}
              onClick={() => {
                downloadText(
                  `${JSON.stringify(doc, null, 2)}\n`,
                  `${baseName}.json`,
                  'application/json',
                )
                setMessage(`${baseName}.json を書き出しました`)
              }}
            >
              <FileJson size={14} aria-hidden="true" />
              JSON をダウンロード
            </button>
          </div>
          {message && (
            <p
              role="status"
              className="mt-2 text-xs text-emerald-700 dark:text-emerald-300"
            >
              {message}
            </p>
          )}
        </>
      )}

      <div className="mt-4 rounded-xl border border-gray-200 bg-gray-50 p-3 text-sm text-gray-700 dark:border-gray-700 dark:bg-gray-800/50 dark:text-gray-300">
        <p className="font-semibold text-gray-800 dark:text-gray-100">
          Traktor での読み込み方
        </p>
        <ol className="mt-1 list-decimal space-y-1 pl-5">
          <li>Traktor の Preferences を開き、Controller Manager を選ぶ</li>
          <li>
            Device の下の「Add...」から「Import TSI」を選び、書き出した .tsi
            を開く
          </li>
          <li>
            In-Port / Out-Port
            が機材になっているか確かめる(違っていれば選び直す)
          </li>
        </ol>
        <p className="mt-2 text-xs text-gray-500 dark:text-gray-400">
          JSON は、あとで AI
          に「これを直して」と渡すときや、このページに貼り直すときに使えます。
        </p>
      </div>
    </section>
  )
}
