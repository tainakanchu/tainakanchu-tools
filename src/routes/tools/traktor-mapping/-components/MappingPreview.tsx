/**
 * ステップ 5: マッピングを表で確かめる。
 *
 * AI の出力は、検証を通っても意図どおりとは限らない。Controller Manager の一覧と
 * 同じ並び(MIDI / In・Out / コマンド / ターゲット / コントロール / インタラクション /
 * 修飾キー条件 / メモ)で見せ、重複や効かない modifier 条件のような
 * 「気づくべき点」のある行は色を変えて理由を添える。
 */

import { Fragment, useState } from 'react'
import { TableProperties, TriangleAlert } from 'lucide-react'
import type { PreviewResult } from '../-lib/preview'
import { cardClass, sectionTitleClass } from '../-lib/styles'

export function MappingPreview({ preview }: { preview: PreviewResult }) {
  const [onlyFlagged, setOnlyFlagged] = useState(false)
  const { rows, doc, flaggedCount } = preview
  if (!doc || rows.length === 0) return null

  const inCount = rows.filter((r) => r.direction === 'in').length
  const shown = onlyFlagged ? rows.filter((r) => r.flags.length > 0) : rows

  return (
    <section className={cardClass} aria-labelledby="preview-title">
      <h2 id="preview-title" className={sectionTitleClass}>
        <TableProperties
          size={18}
          aria-hidden="true"
          className="text-cyan-600 dark:text-cyan-400"
        />
        5. プレビュー
      </h2>
      <p className="mt-1 text-sm text-gray-600 dark:text-gray-300">
        {doc.device.comment || '(名前なし)'} / In{' '}
        {doc.device.inPort ?? 'All Ports'} / Out{' '}
        {doc.device.outPort ?? 'All Ports'} / Device Target{' '}
        {doc.device.target ?? 'Focus'}。全 {rows.length} 件(in {inCount} / out{' '}
        {rows.length - inCount})。
      </p>

      {flaggedCount > 0 && (
        <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
          <span className="inline-flex items-center gap-1.5">
            <TriangleAlert size={14} aria-hidden="true" />
            確かめたほうがよい行が {flaggedCount} 件あります(色付きの行)。
          </span>
          <label className="inline-flex items-center gap-1.5 text-xs">
            <input
              type="checkbox"
              checked={onlyFlagged}
              onChange={(e) => setOnlyFlagged(e.target.checked)}
            />
            その行だけ表示
          </label>
        </div>
      )}

      <div className="mt-3 max-h-[36rem] overflow-auto rounded-xl border border-gray-200 dark:border-gray-700">
        <table className="w-full min-w-[56rem] text-left text-xs">
          <thead className="sticky top-0 bg-gray-50 text-gray-500 dark:bg-gray-800 dark:text-gray-400">
            <tr>
              <th className="px-2 py-1.5 font-medium">#</th>
              <th className="px-2 py-1.5 font-medium">MIDI</th>
              <th className="px-2 py-1.5 font-medium">In/Out</th>
              <th className="px-2 py-1.5 font-medium">コマンド</th>
              <th className="px-2 py-1.5 font-medium">ターゲット</th>
              <th className="px-2 py-1.5 font-medium">コントロール</th>
              <th className="px-2 py-1.5 font-medium">インタラクション</th>
              <th className="px-2 py-1.5 font-medium">修飾キー条件</th>
              <th className="px-2 py-1.5 font-medium">メモ</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((r) => {
              const flagged = r.flags.length > 0
              const rowTone = flagged ? 'bg-amber-50 dark:bg-amber-950/30' : ''
              return (
                <Fragment key={r.index}>
                  <tr
                    className={`border-t border-gray-200 align-top dark:border-gray-700 ${rowTone}`}
                  >
                    <td className="px-2 py-1 tabular-nums text-gray-400">
                      {r.sourceIndex + 1}
                    </td>
                    <td className="px-2 py-1 whitespace-nowrap">
                      <span className="font-medium tabular-nums text-gray-800 dark:text-gray-100">
                        {r.midiLabel}
                      </span>
                      <span className="block font-mono text-[10px] text-gray-400">
                        {r.midiName}
                      </span>
                    </td>
                    <td className="px-2 py-1">
                      <span
                        className={
                          r.direction === 'in'
                            ? 'rounded bg-gray-100 px-1.5 py-0.5 font-medium text-gray-700 dark:bg-gray-800 dark:text-gray-200'
                            : 'rounded bg-violet-100 px-1.5 py-0.5 font-medium text-violet-800 dark:bg-violet-950/60 dark:text-violet-200'
                        }
                      >
                        {r.direction === 'in' ? 'In' : 'Out'}
                      </span>
                    </td>
                    <td className="px-2 py-1 text-gray-800 dark:text-gray-100">
                      {r.command}
                    </td>
                    <td className="px-2 py-1">{r.target}</td>
                    <td className="px-2 py-1">{r.control}</td>
                    <td className="px-2 py-1">
                      {r.interaction}
                      {r.value !== undefined && (
                        <span className="text-gray-500 dark:text-gray-400">
                          {' '}
                          (値 {r.value})
                        </span>
                      )}
                    </td>
                    <td className="px-2 py-1 font-mono">
                      {r.conditions || '—'}
                    </td>
                    <td className="px-2 py-1 text-gray-600 dark:text-gray-300">
                      {r.note}
                    </td>
                  </tr>
                  {flagged && (
                    <tr className={rowTone}>
                      <td />
                      <td
                        colSpan={8}
                        className="px-2 pb-1.5 text-amber-800 dark:text-amber-300"
                      >
                        {r.flags.map((f, i) => (
                          <span key={i} className="block">
                            ⚠ {f.message}
                          </span>
                        ))}
                      </td>
                    </tr>
                  )}
                </Fragment>
              )
            })}
          </tbody>
        </table>
      </div>
      <p className="mt-2 text-xs text-gray-500 dark:text-gray-400">
        MIDI の下の小さな文字は Controller Manager での表記です。ノートの音名は
        Traktor の数え方(60 = C4)です。
      </p>
    </section>
  )
}
