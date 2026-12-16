/**
 * ステップ 3: プロンプトをコピーして AI を開く。
 *
 * プロンプトは画面の入力(機材・やりたいこと・MIDI Learn・既存マッピング)から毎回組み立てる。
 * コマンド一覧が入るので 2 万字を超える。長さを見せ、短くしたいときのオプションを置く。
 */

import { Sparkles } from 'lucide-react'
import { cardClass, sectionTitleClass } from '../-lib/styles'
import type { PromptOptions } from '../-lib/types'
import { AiServiceLinks, PromptCopyBlock } from './AiParts'

interface PromptPanelProps {
  prompt: string
  options: PromptOptions
  hasLearned: boolean
  hasBase: boolean
  onOptionsChange: (patch: Partial<PromptOptions>) => void
}

export function PromptPanel({
  prompt,
  options,
  hasLearned,
  hasBase,
  onOptionsChange,
}: PromptPanelProps) {
  return (
    <section className={cardClass} aria-labelledby="prompt-title">
      <h2 id="prompt-title" className={sectionTitleClass}>
        <Sparkles
          size={18}
          aria-hidden="true"
          className="text-cyan-600 dark:text-cyan-400"
        />
        3. プロンプトをコピーして AI に送る
      </h2>
      <p className="mt-1 text-sm text-gray-600 dark:text-gray-300">
        コピーしたプロンプトを、下のいずれかで開いた
        <strong className="font-semibold text-gray-800 dark:text-gray-100">
          新しい会話
        </strong>
        に貼り付けて送ってください。
        {hasLearned || hasBase ? (
          <>
            {hasLearned ? 'MIDI Learn の一覧' : '既存のマッピング'}
            はプロンプトに入っています。マニュアルの MIDI Implementation Chart
            があれば、一緒に添付するとより正確になります。
          </>
        ) : (
          <strong className="font-semibold text-gray-800 dark:text-gray-100">
            機材のマニュアルの MIDI Implementation
            Chart(PDF・スクリーンショット)を一緒に添付してください。
          </strong>
        )}
        このアプリ自体は外部の API を呼びません。
      </p>

      <div className="mt-3 space-y-3">
        <PromptCopyBlock prompt={prompt} copyLabel="プロンプトをコピー" />
        <AiServiceLinks />

        <details className="text-sm text-gray-600 dark:text-gray-300">
          <summary className="cursor-pointer select-none">
            プロンプトの中身とオプション({prompt.length.toLocaleString()} 文字)
          </summary>
          <div className="mt-2 space-y-2">
            <label className="flex items-start gap-2">
              <input
                type="checkbox"
                className="mt-1"
                checked={options.includeOutCatalog}
                onChange={(e) =>
                  onOptionsChange({ includeOutCatalog: e.target.checked })
                }
              />
              <span>
                出力(LED)専用のコマンド一覧も入れる
                <span className="block text-xs text-gray-500 dark:text-gray-400">
                  外すと短くなります。メーターやデッキの状態で LED
                  を光らせないなら不要です。
                </span>
              </span>
            </label>
            <label className="flex items-start gap-2">
              <input
                type="checkbox"
                className="mt-1"
                checked={options.includeUncertain}
                onChange={(e) =>
                  onOptionsChange({ includeUncertain: e.target.checked })
                }
              />
              <span>
                名前が未確認のコマンドも入れる
                <span className="block text-xs text-gray-500 dark:text-gray-400">
                  Traktor
                  の表記と違う可能性があるコマンドです。普段は外したままで構いません(Effect
                  Selector
                  など実データでよく使われているものは、外していても印付きで入ります)。
                </span>
              </span>
            </label>
            <PromptCopyBlock
              prompt={prompt}
              alwaysShowPrompt
              rows={12}
              copyLabel="プロンプトをコピー"
            />
          </div>
        </details>
      </div>
    </section>
  )
}
