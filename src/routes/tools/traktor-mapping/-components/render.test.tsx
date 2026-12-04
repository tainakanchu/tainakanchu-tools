/**
 * 画面の煙感知器。src/routes/tools/taiwan-arrival-card/-components/render.test.tsx と同じ狙いで、
 * 端の入力(空・エラーあり・重複あり・Web MIDI 非対応)で描画そのものが死なないことと、
 * 主な流れ(入力 → プロンプト、貼り付け → 検証 → プレビュー → 書き出しボタン)を確かめる。
 */
// @vitest-environment jsdom
import { Suspense } from 'react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { Route } from '../index'
import { buildPreview } from '../-lib/preview'
import type { LearnedControl } from '../-lib/midiLearn'
import type { DeviceInput } from '../-lib/types'
import { ExportPanel } from './ExportPanel'
import { MappingPreview } from './MappingPreview'
import { MidiLearnPanel } from './MidiLearnPanel'
import { ResponsePanel } from './ResponsePanel'

afterEach(() => {
  cleanup()
  localStorage.clear()
  Reflect.deleteProperty(navigator, 'requestMIDIAccess')
})

const device: DeviceInput = {
  name: 'My DJ',
  inPort: '',
  outPort: '',
  target: 'Focus',
  mixing: 'internal',
}

const goodResponse = `確認事項:
- 特になし

\`\`\`json
{
  "version": 1,
  "device": { "comment": "AI DJ" },
  "mappings": [
    { "midi": { "channel": 1, "note": 11 }, "direction": "in", "command": "Deck Common > Play/Pause", "target": "A", "note": "左 PLAY" },
    { "midi": { "channel": 1, "note": 11 }, "direction": "in", "command": "Deck Common > Cue", "target": "A" },
    { "midi": { "channel": 1, "note": 11 }, "direction": "out", "command": "Deck Common > Play/Pause", "target": "A" },
    { "midi": { "channel": 1, "cc": 20 }, "direction": "in", "command": "Filter Adjust", "target": "A" }
  ]
}
\`\`\``

const learned: Array<LearnedControl> = [
  {
    id: '1:note:11',
    channel: 1,
    kind: 'note',
    number: 11,
    min: 0,
    max: 127,
    values: [0, 127],
    count: 2,
    name: '左 PLAY',
    lastAt: 1,
  },
]

/**
 * ルートの component はコード分割で遅延読み込みになる(初回は suspend する)ので、
 * Suspense で包み、各テストは最初の要素を findBy で待つ。
 */
function Page() {
  const Component = Route.options.component
  if (!Component) throw new Error('component がありません')
  return (
    <Suspense fallback={null}>
      <Component />
    </Suspense>
  )
}

async function renderPage() {
  render(<Page />)
  await screen.findByRole(
    'heading',
    { level: 1, name: 'Traktor マッピングメーカー' },
    { timeout: 5000 },
  )
}

describe('ページ全体', () => {
  // 遅延読み込みのチャンク(コマンドカタログを含む)を先に読んでおく。初回の変換に数秒かかる
  beforeAll(async () => {
    await Route.options.component?.preload?.()
  }, 30_000)

  it('初期状態で描画でき、プロンプトに機材名が入る', async () => {
    await renderPage()
    fireEvent.change(screen.getByPlaceholderText('例: Roland DJ-202'), {
      target: { value: 'Test Controller' },
    })
    const prompt =
      screen.getByLabelText<HTMLTextAreaElement>('AI に貼り付けるプロンプト')
    expect(prompt.value).toContain('- 機材名: Test Controller')
    expect(prompt.value).toContain('フィルター = "Mixer > Mixer FX Adjust"')
    // jsdom に Web MIDI は無い
    expect(screen.getByText(/Web MIDI API に対応していない/)).toBeTruthy()
  })

  it('返答を貼ると検証・プレビュー・書き出しが出る', async () => {
    await renderPage()
    fireEvent.change(screen.getByLabelText('AI の返答'), {
      target: { value: goodResponse },
    })
    expect(
      await screen.findByText(/4 件のマッピングを読み込みました/),
    ).toBeTruthy()
    expect(screen.getByRole('heading', { name: '5. プレビュー' })).toBeTruthy()
    expect(screen.getByText('Mixer > Mixer FX Adjust')).toBeTruthy()
    expect(screen.getByText(/確かめたほうがよい行が 2 件/)).toBeTruthy()
    expect(
      screen.getByRole('button', { name: /\.tsi をダウンロード/ }),
    ).toBeTruthy()
  })

  it('保存した内容を復元する', async () => {
    localStorage.setItem(
      'traktor-mapping:v1',
      JSON.stringify({ device: { name: 'Saved DJ' }, wishes: '保存済み' }),
    )
    await renderPage()
    expect(await screen.findByDisplayValue('Saved DJ')).toBeTruthy()
    expect(
      screen.getByText('前回の入力内容をこの端末から復元しました。'),
    ).toBeTruthy()
  })
})

describe('MIDI Learn', () => {
  it('Web MIDI 対応なら接続ボタンを出し、一覧の名前を編集・削除できる', () => {
    Object.defineProperty(navigator, 'requestMIDIAccess', {
      value: () => Promise.reject(new Error('no')),
      configurable: true,
    })
    const onChange =
      vi.fn<
        (update: (prev: Array<LearnedControl>) => Array<LearnedControl>) => void
      >()
    render(<MidiLearnPanel learned={learned} onChange={onChange} />)
    expect(
      screen.getByRole('button', { name: 'MIDI 機器に接続する' }),
    ).toBeTruthy()
    fireEvent.change(screen.getByLabelText('ch1 Note 11 の名前'), {
      target: { value: '左デッキ PLAY' },
    })
    const rename = onChange.mock.calls[0][0]
    expect(rename(learned)[0].name).toBe('左デッキ PLAY')
    fireEvent.click(screen.getByRole('button', { name: 'ch1 Note 11 を消す' }))
    const remove = onChange.mock.calls[1][0]
    expect(remove(learned)).toEqual([])
  })
})

describe('各パネルの端の入力', () => {
  it('エラーのある返答: エラーを AI に伝えるボタンが出る', () => {
    const text =
      '{"version":1,"device":{"comment":"x"},"mappings":[{"midi":{"channel":1,"note":"C3"},"direction":"in","command":"Deck Common > Play/Pause"}]}'
    const preview = buildPreview(text, device)
    render(
      <ResponsePanel
        response={text}
        preview={preview}
        stale={false}
        onResponseChange={() => undefined}
      />,
    )
    expect(screen.getByText(/エラー 1 件/)).toBeTruthy()
    expect(screen.getByText('mappings[0].midi.note')).toBeTruthy()
    expect(
      screen.getByRole('button', { name: /エラーを AI に伝える文をコピー/ }),
    ).toBeTruthy()
  })

  it('空のプレビューと書き出し', () => {
    const preview = buildPreview('', device)
    const { container } = render(<MappingPreview preview={preview} />)
    expect(container.innerHTML).toBe('')
    render(<ExportPanel preview={preview} />)
    expect(
      screen.getByText(/貼り付けると、ここから .tsi を書き出せます/),
    ).toBeTruthy()
  })
})
