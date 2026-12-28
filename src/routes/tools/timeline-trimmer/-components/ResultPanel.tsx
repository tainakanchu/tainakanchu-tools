import { useMemo, useState } from 'react'
import { formatBytes, formatCount, formatMeters } from '../-lib/format'
import type { RecordKind } from '../-lib/timeline'
import type { TrimResult } from '../-lib/trimmerClient'
import type { LoadSummary, TrimOptions } from '../-lib/trimmer.worker'
import { card, muted, primaryButton, secondaryButton } from './styles'

const KIND_LABELS: ReadonlyArray<[RecordKind, string]> = [
  ['visit', '滞在'],
  ['activity', '移動'],
  ['path', '経路'],
  ['memory', '旅のまとめ'],
  ['point', '位置の記録'],
  ['other', 'その他'],
]

export type Trimmed = TrimResult & TrimOptions

type Props = {
  summary: LoadSummary
  fileSize: number
  /** 現在の条件で作り終えたもの。作り直し中は null */
  result: Trimmed | null
}

const fileName = ({ from, to }: Trimmed) => `timeline_${from}_${to}.json`

/**
 * スマホで、ファイルとして共有できそうなときだけ共有シートに渡す File を返す。
 * パソコンでは保存かコピーのほうが期待どおりなので出さない
 */
function shareFile(result: Trimmed): File | null {
  if (!window.matchMedia('(pointer: coarse)').matches) return null
  if (typeof navigator.canShare !== 'function') return null
  const file = new File([result.blob], fileName(result), {
    type: 'application/json',
  })
  return navigator.canShare({ files: [file] }) ? file : null
}

function download(result: Trimmed) {
  const { blob } = result
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = fileName(result)
  anchor.click()
  // すぐ解放すると保存が始まらないブラウザがある
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}

async function copy({ blob }: Trimmed) {
  // Safari はクリックの直後でないと書き込めないので、await を挟まずに呼ぶ
  const text = new Blob([blob], { type: 'text/plain' })
  await navigator.clipboard.write([new ClipboardItem({ 'text/plain': text })])
}

export function ResultPanel({ summary, fileSize, result }: Props) {
  // どの結果に対する知らせかを覚えて、条件を変えたら表示が消えるようにする
  const [notice, setNotice] = useState<{
    blob: Blob
    ok: boolean
    text: string
  } | null>(null)
  const empty =
    result !== null && result.stats.total === 0 && result.stats.rawSignals === 0
  const ready = result !== null && !empty
  const isRecords = summary.format === 'takeout-records'
  const sharable = useMemo(
    () => (result && ready ? shareFile(result) : null),
    [result, ready],
  )

  return (
    <section aria-labelledby="result-heading" className={card}>
      <h2 id="result-heading" className="font-bold">
        書き出し内容
      </h2>

      <div aria-live="polite" className="mt-3">
        {result === null ? (
          <p className={muted}>作成中…</p>
        ) : empty ? (
          <p className={muted}>
            {result.stats.nearHome > 0
              ? '自宅・職場の周辺を除くと、この期間の記録は残りません。'
              : 'この期間の記録はありません。'}
          </p>
        ) : (
          <>
            <ul className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
              {KIND_LABELS.filter(
                ([kind]) => result.stats.byKind[kind] > 0,
              ).map(([kind, label]) => (
                <li key={kind}>
                  {label} {formatCount(result.stats.byKind[kind])}件
                </li>
              ))}
              {result.stats.rawSignals > 0 ? (
                <li>生データ {formatCount(result.stats.rawSignals)}件</li>
              ) : null}
            </ul>
            <p className="mt-2 text-sm">
              {formatBytes(fileSize)} →{' '}
              <strong>{formatBytes(result.blob.size)}</strong>
            </p>
            {result.stats.crossing > 0 ? (
              <p className={`mt-1 ${muted}`}>
                期間の外にまたがる記録 {formatCount(result.stats.crossing)}
                件は、そのまま含まれます。
              </p>
            ) : null}
          </>
        )}
      </div>

      {ready ? (
        <>
          <ul className={`mt-3 list-disc pl-5 ${muted}`}>
            <li>期間外の記録は除いています。</li>
            {summary.hasProfile ? (
              <li>よく行く場所（自宅・職場の座標）の一覧は除いています。</li>
            ) : null}
            {result.hideHomeRadius !== null && result.stats.nearHome > 0 ? (
              <li>
                自宅・職場から {formatMeters(result.hideHomeRadius)}
                以内の滞在・経路と、そこを出入りする移動は除いています。
              </li>
            ) : null}
            {result.stats.droppedMemories > 0 ? (
              <li>期間の外にまたがる「旅のまとめ」は除いています。</li>
            ) : null}
            {result.includeRaw &&
            result.hideHomeRadius !== null &&
            summary.rawSignals > 0 ? (
              <li>
                Wi-Fi
                スキャンは自宅・職場の場所を特定できるため、生データから除いています。
              </li>
            ) : null}
            {!result.includeRaw && (summary.rawSignals > 0 || isRecords) ? (
              <li>Wi-Fi スキャンなどの生データは除いています。</li>
            ) : null}
          </ul>
          {result.stats.homeOrWork > 0 ? (
            <p className="mt-3 rounded-lg bg-amber-50 p-3 text-sm text-amber-800 dark:bg-amber-950/50 dark:text-amber-300">
              自宅・職場の滞在が {formatCount(result.stats.homeOrWork)}
              件含まれます。人に渡す前に確認してください。
            </p>
          ) : null}
        </>
      ) : null}

      <div className="mt-4 flex flex-wrap gap-2">
        <button
          type="button"
          disabled={!ready}
          className={primaryButton}
          onClick={() => result && download(result)}
        >
          JSON を保存
        </button>
        <button
          type="button"
          disabled={!ready}
          className={secondaryButton}
          onClick={() => {
            if (!result) return
            const { blob } = result
            copy(result).then(
              () => setNotice({ blob, ok: true, text: 'コピーしました。' }),
              () =>
                setNotice({
                  blob,
                  ok: false,
                  text: 'コピーできませんでした。「JSON を保存」を使ってください。',
                }),
            )
          }}
        >
          コピー
        </button>
        {sharable ? (
          <button
            type="button"
            className={secondaryButton}
            onClick={() => {
              if (!result) return
              const { blob } = result
              navigator.share({ files: [sharable] }).catch((e: unknown) => {
                // 共有シートを閉じただけ
                if (e instanceof DOMException && e.name === 'AbortError') return
                // canShare が通っても JSON の共有は断るブラウザがある
                download(result)
                setNotice({
                  blob,
                  ok: true,
                  text: '共有できなかったので、JSON を保存しました。',
                })
              })
            }}
          >
            共有
          </button>
        ) : null}
      </div>
      <p role="status" className="mt-2 text-sm">
        {result && notice?.blob === result.blob ? (
          <span
            className={
              notice.ok
                ? 'text-emerald-700 dark:text-emerald-400'
                : 'text-rose-700 dark:text-rose-400'
            }
          >
            {notice.text}
          </span>
        ) : null}
      </p>
    </section>
  )
}
