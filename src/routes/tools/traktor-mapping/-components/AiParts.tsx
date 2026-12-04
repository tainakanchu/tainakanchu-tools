/**
 * AI とのやりとりの共通パーツ。
 * src/routes/tools/taiwan-arrival-card/-components/AiImportParts.tsx を写したもので、
 * 「プロンプトをコピー → 外部の AI に貼る → 返ってきた JSON を持ち帰る」という
 * 往復に必要な部品(コピーボタン・貼り付け先リンク)を集めてある。
 */

import { useEffect, useRef, useState } from 'react'
import { Check, Copy, ExternalLink } from 'lucide-react'
import { AI_SERVICE_LINKS } from '../-lib/aiPrompt'
import { copyText } from '../-lib/format'
import {
  fieldClass,
  primaryButtonClass,
  subtleButtonClass,
} from '../-lib/styles'

type CopyStatus = 'idle' | 'copied' | 'failed'

/** 「コピーしました」を出しておく時間 */
const COPY_RESET_MS = 2000

interface PromptCopyBlockProps {
  prompt: string
  /**
   * プロンプト本文を常に見せるか。
   * false でもコピーに失敗したときだけは出す。navigator.clipboard は
   * http のプレビューでは使えないので、手で選択してコピーする逃げ道を残す。
   */
  alwaysShowPrompt?: boolean
  /** プロンプト本文を出すときの行数 */
  rows?: number
  copyLabel?: string
}

/** プロンプトのコピーボタン(と、必要なときだけ出るプロンプト本文) */
export function PromptCopyBlock({
  prompt,
  alwaysShowPrompt = false,
  rows = 8,
  copyLabel = 'コピーする',
}: PromptCopyBlockProps) {
  const [status, setStatus] = useState<CopyStatus>('idle')
  const timeoutRef = useRef<number | null>(null)

  useEffect(
    () => () => {
      if (timeoutRef.current !== null) window.clearTimeout(timeoutRef.current)
    },
    [],
  )

  async function handleCopy(): Promise<void> {
    const ok = await copyText(prompt)
    setStatus(ok ? 'copied' : 'failed')
    if (timeoutRef.current !== null) window.clearTimeout(timeoutRef.current)
    timeoutRef.current = window.setTimeout(
      () => setStatus('idle'),
      COPY_RESET_MS,
    )
  }

  const showPrompt = alwaysShowPrompt || status === 'failed'

  return (
    <div className="space-y-2">
      {showPrompt && (
        <textarea
          readOnly
          value={prompt}
          rows={rows}
          className={`${fieldClass} resize-y font-mono text-xs leading-relaxed`}
          aria-label="AI に貼り付けるプロンプト"
          onFocus={(event) => event.currentTarget.select()}
        />
      )}
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => void handleCopy()}
          className={primaryButtonClass}
        >
          {status === 'copied' ? (
            <>
              <Check size={14} aria-hidden="true" />
              コピーしました
            </>
          ) : (
            <>
              <Copy size={14} aria-hidden="true" />
              {copyLabel}
            </>
          )}
        </button>
        {status === 'failed' && (
          <span
            role="alert"
            className="text-xs text-rose-600 dark:text-rose-400"
          >
            コピーに失敗しました。テキストを選択して手動でコピーしてください
          </span>
        )}
      </div>
    </div>
  )
}

/**
 * プロンプトを貼り付けに行く先のリンク。
 * compact では 1 行に並べ、添付対応などの補足は省く。
 */
export function AiServiceLinks({ compact = false }: { compact?: boolean }) {
  if (compact) {
    return (
      <div className="flex flex-wrap gap-2">
        {AI_SERVICE_LINKS.map((service) => (
          <a
            key={service.id}
            href={service.url}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 rounded-lg border border-gray-300 bg-white px-2 py-1 text-xs font-medium text-gray-700 transition hover:border-cyan-400 hover:bg-cyan-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-500 dark:border-gray-600 dark:bg-gray-900 dark:text-gray-200 dark:hover:bg-cyan-950/50 dark:focus-visible:outline-cyan-400"
          >
            <ExternalLink size={12} aria-hidden="true" />
            {service.label}
          </a>
        ))}
      </div>
    )
  }

  return (
    <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
      {AI_SERVICE_LINKS.map((service) => (
        <a
          key={service.id}
          href={service.url}
          target="_blank"
          rel="noopener noreferrer"
          className="flex flex-col gap-0.5 rounded-xl border border-gray-300 px-3 py-2 text-sm font-medium text-gray-700 transition hover:border-cyan-400 hover:bg-cyan-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-500 dark:border-gray-600 dark:text-gray-200 dark:hover:bg-cyan-950/50 dark:focus-visible:outline-cyan-400"
        >
          <span className="inline-flex items-center gap-1.5">
            <ExternalLink size={14} aria-hidden="true" />
            {service.label} を開く
          </span>
          <span className="text-xs font-normal text-gray-500 dark:text-gray-400">
            {service.hint}
          </span>
        </a>
      ))}
    </div>
  )
}

/**
 * 任意のテキストをコピーするボタン(「エラーを AI に伝える文をコピー」など)。
 * コピーに失敗したときは、手で選択できるようにテキストを出す。
 */
export function CopyTextButton({
  text,
  label,
  subtle = false,
}: {
  text: string
  label: string
  subtle?: boolean
}) {
  const [status, setStatus] = useState<CopyStatus>('idle')
  const timeoutRef = useRef<number | null>(null)

  useEffect(
    () => () => {
      if (timeoutRef.current !== null) window.clearTimeout(timeoutRef.current)
    },
    [],
  )

  async function handleCopy(): Promise<void> {
    const ok = await copyText(text)
    setStatus(ok ? 'copied' : 'failed')
    if (timeoutRef.current !== null) window.clearTimeout(timeoutRef.current)
    timeoutRef.current = window.setTimeout(
      () => setStatus('idle'),
      COPY_RESET_MS,
    )
  }

  return (
    <div className="space-y-2">
      <button
        type="button"
        onClick={() => void handleCopy()}
        className={subtle ? subtleButtonClass : primaryButtonClass}
      >
        {status === 'copied' ? (
          <Check size={14} aria-hidden="true" />
        ) : (
          <Copy size={14} aria-hidden="true" />
        )}
        {status === 'copied' ? 'コピーしました' : label}
      </button>
      {status === 'failed' && (
        <textarea
          readOnly
          value={text}
          rows={6}
          className={`${fieldClass} resize-y font-mono text-xs`}
          aria-label="コピーするテキスト"
          onFocus={(event) => event.currentTarget.select()}
        />
      )}
    </div>
  )
}
