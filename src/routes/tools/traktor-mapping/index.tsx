/**
 * Traktor マッピングメーカー。
 *
 * Traktor の Controller Manager で汎用 MIDI 機材のマッピングを 1 件ずつ作るのはつらいので、
 * AI に中間 JSON を作らせ、このページで検証して .tsi に書き出す。
 *
 * 前提:
 * 1. AI はアプリに組み込まない。プロンプトをコピーして各自の AI に投げ、返ってきた JSON を
 *    貼り戻す(-lib/aiPrompt.ts の方針。台湾入国カードメーカー・旅のしおりと同じ)。
 * 2. .tsi の読み書きは src/lib/traktor-mapping に任せる。このディレクトリは画面と、
 *    プロンプト・MIDI Learn・プレビューの組み立てだけを持つ。
 * 3. 入力内容はこの端末の localStorage にだけ保存する(-lib/storage.ts)。
 */

import { createFileRoute } from '@tanstack/react-router'
import {
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useState,
} from 'react'
import { ShieldCheck, Trash2 } from 'lucide-react'
import { getToolMeta, toolPageTitle } from '../../../lib/site-meta'
import { DeviceForm } from './-components/DeviceForm'
import { ExportPanel } from './-components/ExportPanel'
import { MappingPreview } from './-components/MappingPreview'
import { MidiLearnPanel } from './-components/MidiLearnPanel'
import { PromptPanel } from './-components/PromptPanel'
import { ResponsePanel } from './-components/ResponsePanel'
import { buildMappingPrompt } from './-lib/aiPrompt'
import type { LearnedControl } from './-lib/midiLearn'
import { buildPreview } from './-lib/preview'
import {
  SAVE_DEBOUNCE_MS,
  clearState,
  createInitialState,
  loadState,
  saveState,
} from './-lib/storage'
import { dangerButtonClass } from './-lib/styles'
import type {
  BaseMapping,
  DeviceInput,
  PromptOptions,
  TraktorMappingState,
} from './-lib/types'

// head() と静的 OG HTML で同じ文言を使うため site-meta を単一ソースにする
const tool = getToolMeta('traktor-mapping')!

export const Route = createFileRoute('/tools/traktor-mapping/')({
  head: () => ({
    meta: [
      { title: toolPageTitle(tool.name) },
      { name: 'description', content: tool.description },
    ],
  }),
  component: TraktorMappingPage,
})

function TraktorMappingPage() {
  // 復元は effect で行う(useState の初期化で localStorage を読むと、
  // localStorage の無い環境で落ちる)
  const [state, setState] = useState<TraktorMappingState>(createInitialState)
  const [loaded, setLoaded] = useState(false)
  const [restored, setRestored] = useState(false)
  const [saveFailed, setSaveFailed] = useState(false)

  useEffect(() => {
    const saved = loadState()
    if (saved) {
      setState(saved)
      setRestored(true)
    }
    setLoaded(true)
  }, [])

  useEffect(() => {
    if (!loaded) return
    const timer = window.setTimeout(() => {
      setSaveFailed(!saveState(state))
    }, SAVE_DEBOUNCE_MS)
    return () => window.clearTimeout(timer)
  }, [state, loaded])

  const updateDevice = useCallback((patch: Partial<DeviceInput>) => {
    setState((prev) => ({ ...prev, device: { ...prev.device, ...patch } }))
  }, [])
  const updateLearned = useCallback(
    (update: (prev: Array<LearnedControl>) => Array<LearnedControl>) => {
      setState((prev) => ({ ...prev, learned: update(prev.learned) }))
    },
    [],
  )
  const updateOptions = useCallback((patch: Partial<PromptOptions>) => {
    setState((prev) => ({
      ...prev,
      promptOptions: { ...prev.promptOptions, ...patch },
    }))
  }, [])

  // MIDI Learn 中はメッセージのたびに learned が変わる。プロンプト(2 万字超)と
  // 検証は急がなくてよいので、入力の反応を優先して後回しにする
  const deferredState = useDeferredValue(state)
  const prompt = useMemo(
    () =>
      buildMappingPrompt({
        device: deferredState.device,
        wishes: deferredState.wishes,
        learned: deferredState.learned,
        base: deferredState.base,
        options: deferredState.promptOptions,
      }),
    [
      deferredState.device,
      deferredState.wishes,
      deferredState.learned,
      deferredState.base,
      deferredState.promptOptions,
    ],
  )
  const preview = useMemo(
    () => buildPreview(deferredState.response, deferredState.device),
    [deferredState.response, deferredState.device],
  )
  const previewStale = deferredState.response !== state.response

  function handleClear(): void {
    if (
      !window.confirm(
        '入力内容・MIDI Learn の一覧・貼り付けた返答をすべて消しますか?',
      )
    ) {
      return
    }
    clearState()
    setState(createInitialState())
    setRestored(false)
  }

  return (
    <main className="mx-auto w-full max-w-5xl px-4 py-8 text-gray-900 sm:px-6 dark:text-gray-100">
      <header className="space-y-2">
        <h1 className="text-2xl font-bold sm:text-3xl">{tool.name}</h1>
        <p className="text-sm text-gray-600 dark:text-gray-300">
          汎用 MIDI 機材の Traktor 用マッピングを AI に作ってもらい、.tsi
          として書き出します。Controller Manager で 1
          つずつ割り当てる代わりに、「やりたいこと」を書いてプロンプトをコピーし、AI
          の返答を貼り戻すだけです。
        </p>
        <p className="flex items-start gap-1.5 rounded-xl border border-gray-300 bg-gray-50 px-3 py-2 text-xs text-gray-600 dark:border-gray-600 dark:bg-gray-800/50 dark:text-gray-300">
          <ShieldCheck
            size={14}
            aria-hidden="true"
            className="mt-0.5 shrink-0 text-gray-500 dark:text-gray-400"
          />
          <span>
            入力内容はこの端末のブラウザ内にだけ保存され、どこにも送信されません。.tsi
            の読み込み・書き出しもブラウザの中だけで行います。
          </span>
        </p>
        {restored && (
          <p className="text-xs text-gray-500 dark:text-gray-400">
            前回の入力内容をこの端末から復元しました。
          </p>
        )}
        {saveFailed && (
          <p
            role="status"
            className="rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200"
          >
            入力内容をこの端末に保存できませんでした(保存領域の容量不足やプライベートブラウズのため)。ページを閉じると消えます。
          </p>
        )}
      </header>

      <div className="mt-6 space-y-6">
        <DeviceForm
          device={state.device}
          wishes={state.wishes}
          base={state.base}
          onDeviceChange={updateDevice}
          onWishesChange={(wishes) => setState((prev) => ({ ...prev, wishes }))}
          onBaseChange={(base: BaseMapping | null) =>
            setState((prev) => ({ ...prev, base }))
          }
        />
        <MidiLearnPanel learned={state.learned} onChange={updateLearned} />
        <PromptPanel
          prompt={prompt}
          options={state.promptOptions}
          hasLearned={state.learned.length > 0}
          hasBase={state.base !== null}
          onOptionsChange={updateOptions}
        />
        <ResponsePanel
          response={state.response}
          preview={preview}
          stale={previewStale}
          onResponseChange={(response) =>
            setState((prev) => ({ ...prev, response }))
          }
        />
        <MappingPreview preview={preview} />
        <ExportPanel preview={preview} />

        <div className="flex justify-end">
          <button
            type="button"
            className={dangerButtonClass}
            onClick={handleClear}
          >
            <Trash2 size={14} aria-hidden="true" />
            すべての入力内容を削除
          </button>
        </div>
      </div>
    </main>
  )
}
