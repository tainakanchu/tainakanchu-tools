/**
 * ステップ 2: MIDI Learn(任意)。
 *
 * Web MIDI API で入力ポートを 1 つ選び、届いたメッセージを -lib/midiLearn.ts で
 * 一覧にまとめる。利用者は行ごとに名前(「左デッキ PLAY」)を付け、要らない行は消す。
 *
 * - Web MIDI 非対応のブラウザ(Safari など)では、そのことだけ書いて機能を隠す。
 * - フェーダーを動かすと 1 秒に数十のメッセージが来る。1 通ごとに親の state を
 *   更新すると画面全体の描き直しと保存が追いつかないので、届いたものは溜めておき、
 *   次の描画フレームでまとめて反映する。
 * - いちばん最近動いた行を色で示す。どの行がどのコントロールか、触って確かめられるように。
 */

import { useEffect, useRef, useState } from 'react'
import { Radio, Trash2 } from 'lucide-react'
import {
  GUESS_LABELS,
  applyMidiMessage,
  formatLearnedAddress,
  formatValueRange,
  guessControl,
  parseMidiMessage,
} from '../-lib/midiLearn'
import type { LearnedControl, ParsedMidiMessage } from '../-lib/midiLearn'
import {
  cardClass,
  dangerButtonClass,
  fieldClass,
  iconButtonClass,
  labelClass,
  primaryButtonClass,
  sectionTitleClass,
} from '../-lib/styles'

type LearnedUpdate = (prev: Array<LearnedControl>) => Array<LearnedControl>

interface MidiLearnPanelProps {
  learned: Array<LearnedControl>
  onChange: (update: LearnedUpdate) => void
}

type Support = 'checking' | 'supported' | 'unsupported'

type AccessState =
  | { status: 'idle' }
  | { status: 'requesting' }
  | { status: 'ready'; access: MIDIAccess }
  | { status: 'error'; message: string }

interface PortOption {
  id: string
  name: string
}

function listInputs(access: MIDIAccess): Array<PortOption> {
  const out: Array<PortOption> = []
  access.inputs.forEach((input) => {
    out.push({
      id: input.id,
      name:
        [input.manufacturer, input.name].filter(Boolean).join(' ') || input.id,
    })
  })
  return out
}

export function MidiLearnPanel({ learned, onChange }: MidiLearnPanelProps) {
  const [support, setSupport] = useState<Support>('checking')
  const [access, setAccess] = useState<AccessState>({ status: 'idle' })
  const [inputs, setInputs] = useState<Array<PortOption>>([])
  const [selected, setSelected] = useState('')
  const [listening, setListening] = useState(true)

  // 届いたメッセージを次のフレームまで溜める
  const pendingRef = useRef<Array<ParsedMidiMessage>>([])
  const frameRef = useRef<number | null>(null)
  const onChangeRef = useRef(onChange)
  onChangeRef.current = onChange
  const listeningRef = useRef(listening)
  listeningRef.current = listening

  useEffect(() => {
    setSupport(
      typeof navigator !== 'undefined' && 'requestMIDIAccess' in navigator
        ? 'supported'
        : 'unsupported',
    )
  }, [])

  // ポートの抜き差しに追従する
  useEffect(() => {
    if (access.status !== 'ready') return
    const a = access.access
    const refresh = () => setInputs(listInputs(a))
    refresh()
    a.addEventListener('statechange', refresh)
    return () => a.removeEventListener('statechange', refresh)
  }, [access])

  // 選んだ入力ポートを購読する
  useEffect(() => {
    if (access.status !== 'ready' || selected === '') return
    const input = access.access.inputs.get(selected)
    if (!input) return
    const flush = () => {
      frameRef.current = null
      const batch = pendingRef.current
      pendingRef.current = []
      if (batch.length === 0) return
      const now = Date.now()
      onChangeRef.current((prev) =>
        batch.reduce((list, msg) => applyMidiMessage(list, msg, now), prev),
      )
    }
    const handle = (event: MIDIMessageEvent) => {
      if (!listeningRef.current || !event.data) return
      const msg = parseMidiMessage(event.data)
      if (!msg) return
      pendingRef.current.push(msg)
      if (frameRef.current === null) {
        frameRef.current = window.requestAnimationFrame(flush)
      }
    }
    input.addEventListener('midimessage', handle)
    return () => {
      input.removeEventListener('midimessage', handle)
      if (frameRef.current !== null) {
        window.cancelAnimationFrame(frameRef.current)
        frameRef.current = null
      }
      pendingRef.current = []
    }
  }, [access, selected])

  async function connect(): Promise<void> {
    setAccess({ status: 'requesting' })
    try {
      const a = await navigator.requestMIDIAccess({ sysex: false })
      const list = listInputs(a)
      setAccess({ status: 'ready', access: a })
      if (list.length > 0 && selected === '') setSelected(list[0].id)
    } catch (e) {
      setAccess({
        status: 'error',
        message:
          e instanceof Error && e.name === 'SecurityError'
            ? 'MIDI 機器へのアクセスが許可されませんでした。ブラウザのサイト設定で MIDI を許可してから、もう一度押してください'
            : `MIDI 機器に接続できませんでした(${e instanceof Error ? e.message : String(e)})`,
      })
    }
  }

  const latestId = learned.reduce<{ id: string; at: number } | null>(
    (acc, c) =>
      c.lastAt > 0 && (!acc || c.lastAt > acc.at)
        ? { id: c.id, at: c.lastAt }
        : acc,
    null,
  )?.id

  return (
    <section className={cardClass} aria-labelledby="midi-learn-title">
      <h2 id="midi-learn-title" className={sectionTitleClass}>
        <Radio
          size={18}
          aria-hidden="true"
          className="text-cyan-600 dark:text-cyan-400"
        />
        2. MIDI Learn(任意)
      </h2>

      {support === 'unsupported' ? (
        <p className="mt-2 text-sm text-gray-600 dark:text-gray-300">
          このブラウザは Web MIDI API に対応していないため、MIDI Learn
          は使えません(Chrome・Edge・Firefox などで使えます)。MIDI
          の番号は、マニュアルの MIDI Implementation Chart を AI
          に添付して伝えてください。
          {learned.length > 0 &&
            `以前に調べた ${learned.length} 件はプロンプトに入ります。`}
        </p>
      ) : (
        <>
          <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">
            機材をつないでポートを選び、ボタン・フェーダー・ノブを 1
            つずつ触ってください。届いた MIDI
            が下の一覧に並びます。行に名前を付けると AI が割り当てに使います。
          </p>

          <div className="mt-3 flex flex-wrap items-end gap-2">
            {access.status !== 'ready' ? (
              <button
                type="button"
                className={primaryButtonClass}
                disabled={
                  access.status === 'requesting' || support !== 'supported'
                }
                onClick={() => void connect()}
              >
                {access.status === 'requesting'
                  ? '接続中…'
                  : 'MIDI 機器に接続する'}
              </button>
            ) : (
              <>
                <label className="min-w-0 flex-1 space-y-1">
                  <span className={labelClass}>入力ポート</span>
                  <select
                    value={selected}
                    onChange={(e) => setSelected(e.target.value)}
                    className={fieldClass}
                  >
                    {inputs.length === 0 && (
                      <option value="">MIDI 入力が見つかりません</option>
                    )}
                    {inputs.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="flex items-center gap-1.5 pb-2 text-sm text-gray-700 dark:text-gray-300">
                  <input
                    type="checkbox"
                    checked={listening}
                    onChange={(e) => setListening(e.target.checked)}
                  />
                  記録する
                </label>
              </>
            )}
          </div>
          {access.status === 'error' && (
            <p
              role="alert"
              className="mt-2 rounded-xl border border-rose-300 bg-rose-50 px-3 py-2 text-sm text-rose-800 dark:border-rose-800 dark:bg-rose-950/40 dark:text-rose-200"
            >
              {access.message}
            </p>
          )}
        </>
      )}

      {learned.length > 0 && (
        <div className="mt-4 space-y-2">
          <div className="overflow-x-auto rounded-xl border border-gray-200 dark:border-gray-700">
            <table className="w-full min-w-[40rem] text-left text-sm">
              <thead className="bg-gray-50 text-xs text-gray-500 dark:bg-gray-800/60 dark:text-gray-400">
                <tr>
                  <th className="px-2 py-1.5 font-medium">ch</th>
                  <th className="px-2 py-1.5 font-medium">種類</th>
                  <th className="px-2 py-1.5 font-medium">番号</th>
                  <th className="px-2 py-1.5 font-medium">見えた値</th>
                  <th className="px-2 py-1.5 font-medium">推定</th>
                  <th className="px-2 py-1.5 font-medium">名前</th>
                  <th className="px-2 py-1.5 font-medium">
                    <span className="sr-only">削除</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {learned.map((c) => (
                  <tr
                    key={c.id}
                    className={`border-t border-gray-200 dark:border-gray-700 ${
                      c.id === latestId ? 'bg-cyan-50 dark:bg-cyan-950/40' : ''
                    }`}
                  >
                    <td className="px-2 py-1 tabular-nums">{c.channel}</td>
                    <td className="px-2 py-1">
                      {c.kind === 'cc'
                        ? 'CC'
                        : c.kind === 'note'
                          ? 'Note'
                          : 'PitchBend'}
                    </td>
                    <td className="px-2 py-1 tabular-nums">
                      {c.number ?? '—'}
                    </td>
                    <td className="px-2 py-1 tabular-nums text-gray-600 dark:text-gray-300">
                      {formatValueRange(c)}
                    </td>
                    <td className="px-2 py-1 text-gray-600 dark:text-gray-300">
                      {GUESS_LABELS[guessControl(c)]}
                    </td>
                    <td className="px-2 py-1">
                      <input
                        type="text"
                        value={c.name}
                        onChange={(e) => {
                          const name = e.target.value
                          onChange((prev) =>
                            prev.map((x) =>
                              x.id === c.id ? { ...x, name } : x,
                            ),
                          )
                        }}
                        placeholder="例: 左デッキ PLAY"
                        aria-label={`${formatLearnedAddress(c)} の名前`}
                        className={`${fieldClass} py-1`}
                      />
                    </td>
                    <td className="px-2 py-1">
                      <button
                        type="button"
                        className={iconButtonClass}
                        aria-label={`${formatLearnedAddress(c)} を消す`}
                        title="この行を消す"
                        onClick={() =>
                          onChange((prev) => prev.filter((x) => x.id !== c.id))
                        }
                      >
                        <Trash2 size={14} aria-hidden="true" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-gray-500 dark:text-gray-400">
              {learned.length}{' '}
              件。名前の無い行もプロンプトに入ります(番号の手掛かりとして)。
              ノートは番号だけで扱います。
            </p>
            <button
              type="button"
              className={dangerButtonClass}
              onClick={() => {
                if (window.confirm('MIDI Learn の一覧をすべて消しますか?')) {
                  onChange(() => [])
                }
              }}
            >
              <Trash2 size={14} aria-hidden="true" />
              一覧をすべて消す
            </button>
          </div>
        </div>
      )}
    </section>
  )
}
