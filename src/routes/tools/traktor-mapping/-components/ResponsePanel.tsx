/**
 * ステップ 4: AI の返答を貼り戻す。
 *
 * 貼った時点で検証し(index.tsx が buildPreview を回す)、エラーと注意をパス付きで出す。
 * 直すのは利用者ではなく AI なので、「エラーを AI に伝える文」をコピーして
 * 同じ会話に貼り返せるようにする。
 */

import { ClipboardPaste } from 'lucide-react'
import { formatIssuesForAi } from '../../../../lib/traktor-mapping'
import type { Issue } from '../../../../lib/traktor-mapping'
import type { PreviewResult } from '../-lib/preview'
import { cardClass, fieldClass, sectionTitleClass } from '../-lib/styles'
import { CopyTextButton } from './AiParts'

interface ResponsePanelProps {
  response: string
  preview: PreviewResult
  /** 検証が入力に追いついていない(useDeferredValue の途中) */
  stale: boolean
  onResponseChange: (text: string) => void
}

function IssueList({ issues }: { issues: Array<Issue> }) {
  return (
    <ul className="mt-1 max-h-72 space-y-1 overflow-y-auto">
      {issues.map((issue, i) => (
        <li key={i} className="text-xs leading-relaxed">
          {issue.path && (
            <code className="mr-1 rounded bg-black/5 px-1 font-mono dark:bg-white/10">
              {issue.path}
            </code>
          )}
          {issue.message}
        </li>
      ))}
    </ul>
  )
}

export function ResponsePanel({
  response,
  preview,
  stale,
  onResponseChange,
}: ResponsePanelProps) {
  const { errors, warnings, rows } = preview
  const hasText = response.trim() !== ''
  const fixText = formatIssuesForAi(errors, warnings)

  return (
    <section className={cardClass} aria-labelledby="response-title">
      <h2 id="response-title" className={sectionTitleClass}>
        <ClipboardPaste
          size={18}
          aria-hidden="true"
          className="text-cyan-600 dark:text-cyan-400"
        />
        4. AI の返答を貼り付ける
      </h2>
      <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">
        返答をそのまま貼り付けてください。前後の説明文や ```json
        のフェンスが付いたままで構いません。貼るとすぐに検証します。
      </p>
      <textarea
        value={response}
        onChange={(e) => onResponseChange(e.target.value)}
        rows={10}
        placeholder="AI の返答をそのまま貼り付け"
        aria-label="AI の返答"
        className={`${fieldClass} mt-3 resize-y font-mono text-xs leading-relaxed`}
      />

      {hasText && !stale && (
        <div className="mt-3 space-y-3" aria-live="polite">
          {errors.length === 0 ? (
            <p
              role="status"
              className="rounded-xl border border-emerald-300 bg-emerald-50 px-3 py-2 text-sm text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300"
            >
              {rows.length}{' '}
              件のマッピングを読み込みました。下のプレビューで確かめてください。
            </p>
          ) : (
            <div className="rounded-xl border border-rose-300 bg-rose-50 p-3 text-sm text-rose-900 dark:border-rose-800 dark:bg-rose-950/40 dark:text-rose-200">
              <p className="font-semibold">
                エラー {errors.length} 件
                {rows.length > 0 &&
                  `(読めた ${rows.length} 件はプレビューに出しています)`}
              </p>
              <IssueList issues={errors} />
            </div>
          )}

          {warnings.length > 0 && (
            <details className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
              <summary className="cursor-pointer font-medium">
                自動で補った点・注意 {warnings.length} 件
              </summary>
              <IssueList issues={warnings} />
            </details>
          )}

          {(errors.length > 0 || warnings.length > 0) && (
            <div className="space-y-1">
              <CopyTextButton
                text={fixText}
                label="エラーを AI に伝える文をコピー"
                subtle={errors.length === 0}
              />
              <p className="text-xs text-gray-500 dark:text-gray-400">
                同じ会話に貼って送ると、AI が直した JSON
                を返します。返ってきたら上の欄に貼り直してください。
              </p>
            </div>
          )}
        </div>
      )}
    </section>
  )
}
