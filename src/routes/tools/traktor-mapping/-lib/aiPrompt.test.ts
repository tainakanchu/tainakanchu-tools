import { describe, expect, it } from 'vitest'
import {
  formatCatalogForPrompt,
  parseMappingJson,
} from '../../../../lib/traktor-mapping'
import {
  CATALOG_SERIES_NOTE,
  EXAMPLE_MAPPING_JSON,
  buildMappingPrompt,
  formatLearnedForPrompt,
} from './aiPrompt'
import type { PromptInput } from './aiPrompt'
import type { LearnedControl } from './midiLearn'

const learned: Array<LearnedControl> = [
  {
    id: '1:note:11',
    channel: 1,
    kind: 'note',
    number: 11,
    min: 0,
    max: 127,
    values: [0, 127],
    count: 4,
    name: '左デッキ PLAY',
    lastAt: 0,
  },
  {
    id: '1:cc:20',
    channel: 1,
    kind: 'cc',
    number: 20,
    min: 0,
    max: 127,
    values: [0, 10, 20, 64, 100, 127],
    count: 6,
    name: '',
    lastAt: 0,
  },
]

const base: PromptInput = {
  device: {
    name: 'My DJ',
    inPort: 'MY DJ IN',
    outPort: '',
    target: 'Focus',
    mixing: 'internal',
  },
  wishes: '左半分をデッキ A、上のノブはフィルター',
  learned: [],
  base: null,
  options: { includeOutCatalog: true, includeUncertain: false },
}

describe('buildMappingPrompt', () => {
  it('役割・出力形式・型・コマンド一覧・機材・やりたいことを含む', () => {
    const p = buildMappingPrompt(base)
    expect(p).toContain('Traktor Pro のコントローラーマッピング')
    expect(p).toContain('```json のコードブロックを **1 つだけ**')
    expect(p).toContain('type Mapping = {')
    expect(p).toContain('### 入力(in)に使えるコマンド')
    expect(p).toContain('### 出力(out)専用のコマンド')
    expect(p).toContain('- Play/Pause')
    expect(p).toContain('- 機材名: My DJ')
    expect(p).toContain('入力ポート(device.inPort): MY DJ IN')
    expect(p).toContain('出力ポート(device.outPort): 指定なし')
    expect(p).toContain('左半分をデッキ A、上のノブはフィルター')
  })

  it('大事なルールを書く(音名禁止・推測禁止・LED・modifier・確認事項・フィルター)', () => {
    const p = buildMappingPrompt(base)
    expect(p).toContain('ノートは番号(0〜127)だけ')
    expect(p).toContain('MIDI の番号を推測で作らないでください')
    expect(p).toContain('MIDI Implementation Chart')
    expect(p).toContain('direction: "out" のマッピングも足して')
    expect(p).toContain('"Modifier > Modifier #1"')
    expect(p).toContain('確認事項')
    expect(p).toContain('フィルター = "Mixer > Mixer FX Adjust"')
    expect(p).toMatch(/- Mixer FX Adjust .*デッキのフィルターノブ/)
  })

  it('enum の値・ジョグ・Shift の 2 方式・LED・14 bit CC のガイドを書く', () => {
    const p = buildMappingPrompt(base)
    expect(p).toContain('「値:」の説明に従ってください')
    expect(p).toMatch(/- Loop Size Selector .*値: 0=1\/32/)
    expect(p).toContain('"Deck Common > Jog Touch On"')
    expect(p).toContain('"Deck Common > Jog Turn"')
    expect(p).toContain('rotarySensitivity の目安')
    expect(p).toContain('Shift の作り方は機材で 2 通り')
    expect(p).toContain('Modifier は使えません')
    expect(p).toContain('LED(out)は led を省略して既定に任せてください')
    expect(p).toContain('min と max を同じ値にした out')
    // 「範囲内なら点灯」は Hotcue n Type の既定 -1〜5(-1 = なし)と食い違うので書かない
    expect(p).not.toContain('範囲内なら midiMax')
    expect(p).toContain('[LSB の CC, MSB の CC] の順')
    expect(p).toContain('(名前未確認)')
  })

  it('Hotcue・Beat Jump・Shift 版・パッドのモード・LED の値域・細かい設定のガイドを書く', () => {
    const p = buildMappingPrompt(base)
    expect(p).toMatch(
      /"Track Deck > Cue > Select\/Set\+Store Hotcue" を control: "button", interaction: "hold",\s+value 0〜7/,
    )
    expect(p).toMatch(
      /"Deck Common > Move > Beatjump" を control: "button", interaction: "hold"/,
    )
    expect(p).toContain('±6〜±13')
    expect(p).toContain('「拍数は要確認」')
    expect(p).toContain(
      'Shift 版の番号に割り当てる機能が無ければ、通常と同じ機能を割り当てて',
    )
    expect(p).toContain('使うモードの番号すべてに割り当てて')
    expect(p).toContain('既定の midiMax 127 が')
    expect(p).toContain('softTakeover: テンポ')
    expect(p).toContain('invert: true')
    expect(p).toContain('rotarySensitivity を省略(既定 5)')
    expect(p).toContain('Long-Press')
    expect(p).toContain('CH SELECT')
    expect(p).toContain('機材側で必要な設定')
  })

  it('FLX4 で見つかった点(Shift の両方型・意図した重複・7F/00 の位置スイッチ・マニュアルの食い違い)を書く', () => {
    const p = buildMappingPrompt(base)
    // Shift 自身も番号を出し、Shift 中は別番号になる機材は (b) を優先
    expect(p).toContain('(a) と (b) の両方に当てはまる機材')
    expect(p).toContain('**(b) を優先**')
    expect(p).toContain(
      'Shift ボタンを Modifier にする (a) の方法は、Shift 版の番号が無いコントロールで',
    )
    // 同じコマンドのターゲット違いは重複してよい。「必ず区別」とは書かない
    expect(p).toContain(
      '同じコマンドをターゲット違いで同時に動かす意図的な重複は構いません',
    )
    expect(p).toContain('それ以外の重複は modifiers の条件で区別してください')
    expect(p).not.toContain('modifiers の条件で必ず区別')
    // 7F/00 を送る位置スイッチのオン/オフは hold、enum は direct
    expect(p).toContain('7F(その位置になった)と 00(その位置を離れた)')
    expect(p).toContain(
      'オン/オフのコマンドは interaction: "hold" で割り当ててください',
    )
    expect(p).toContain('値を選ぶ enum のコマンドは direct のまま')
    // マニュアル内の食い違いはステータスバイトを優先
    expect(p).toMatch(/24\. \*\*マニュアル内の食い違い\*\*/)
    expect(p).toContain('B4 = ch5')
    expect(p).toContain('**ステータスバイトを優先**')
    expect(p).toContain('9n = Note、Bn = CC')
  })

  it('ルールの番号は 1 から連番のまま(本文中で番号を参照しているため)', () => {
    const p = buildMappingPrompt(base)
    const rules = p.slice(p.indexOf('## ルール'), p.indexOf('## 出力の型'))
    const numbers = [...rules.matchAll(/^(\d+)\. /gm)].map((m) => Number(m[1]))
    expect(numbers).toEqual(Array.from({ length: 24 }, (_, i) => i + 1))
    expect(rules).toMatch(/^7\. \*\*Shift の作り方/m)
    expect(rules).toMatch(/^15\. \*\*ミキシングの方式/m)
    expect(rules).toMatch(
      /^21\. \*\*位置ごとに別の番号が出るロータリースイッチ/m,
    )
  })

  it('連番の説明の例は一覧に実際にまとめて載っている名前を使う', () => {
    const p = buildMappingPrompt(base)
    expect(p).toContain(CATALOG_SERIES_NOTE)
    expect(p).not.toContain('"Hotcue 1 〜 Hotcue 8"')
    const examples = [
      ...CATALOG_SERIES_NOTE.matchAll(/"([^"]+ 〜 [^"]+)"/g),
    ].map((m) => m[1])
    expect(examples.length).toBeGreaterThan(0)
    const catalog = [
      formatCatalogForPrompt({ direction: 'in' }),
      formatCatalogForPrompt({ direction: 'out', excludeBoth: true }),
    ].join('\n')
    for (const ex of examples) expect(catalog).toContain(`- ${ex} [`)
  })

  it('ミキシングの方式を機材の欄に書き、External ならミキサーを割り当てさせない', () => {
    expect(buildMappingPrompt(base)).toContain('- ミキシング: Internal')
    const ext = buildMappingPrompt({
      ...base,
      device: { ...base.device, mixing: 'external' },
    })
    expect(ext).toContain('- ミキシング: External')
    expect(ext).toContain(
      'External のときは Volume・EQ・Filter(Mixer FX)・Crossfader・Cue(モニター)をマッピングしないでください',
    )
  })

  it('MIDI Learn が無ければマニュアルの添付を求め、あれば一覧を含める', () => {
    const without = buildMappingPrompt(base)
    expect(without).not.toContain('## MIDI Learn の一覧')
    expect(without).toContain('添付が無ければルール 1 のとおり')

    const withLearned = buildMappingPrompt({ ...base, learned })
    expect(withLearned).toContain('## MIDI Learn の一覧')
    expect(withLearned).toContain(
      '- { "channel": 1, "note": 11 } 名前: 「左デッキ PLAY」 / 推定: ボタン / 見えた値: 0 / 127',
    )
    expect(withLearned).toContain('{ "channel": 1, "cc": 20 } 名前: (未設定)')
  })

  it('既存のマッピングがあれば土台として含め、全体を出させる', () => {
    const p = buildMappingPrompt({
      ...base,
      base: {
        fileName: 'Traktor Settings.tsi',
        deviceComment: 'Old Device',
        mappingCount: 1,
        json: '{ "version": 1, "device": {"comment":"Old Device"}, "mappings": [] }',
      },
    })
    expect(p).toContain('## 既存のマッピング(これを土台に変更してください)')
    expect(p).toContain('Traktor Settings.tsi')
    expect(p).toContain('"comment":"Old Device"')
    expect(p).toContain('省略せずに')
    expect(
      p
        .trimEnd()
        .endsWith('既存のマッピングを変更した JSON 全体を出力してください。'),
    ).toBe(true)
  })

  it('オプションで出力専用の一覧を外せる', () => {
    const full = buildMappingPrompt(base)
    const short = buildMappingPrompt({
      ...base,
      options: { includeOutCatalog: false, includeUncertain: false },
    })
    expect(short).not.toContain('### 出力(out)専用のコマンド')
    expect(short.length).toBeLessThan(full.length)
  })

  it('やりたいことが空なら一般的な割り当てを頼む', () => {
    expect(buildMappingPrompt({ ...base, wishes: '  ' })).toContain(
      '特に指定なし',
    )
  })

  it('出力例はそのまま検証を通る', () => {
    const r = parseMappingJson(EXAMPLE_MAPPING_JSON)
    expect(r.errors).toEqual([])
    expect(r.ok).toBe(true)
  })

  it('MIDI Learn の行に音名は出さない', () => {
    expect(formatLearnedForPrompt(learned)).not.toMatch(/[A-G]#?-?\d/)
  })
})
