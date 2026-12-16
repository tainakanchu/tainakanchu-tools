/**
 * 汎用 MIDI 機材の Traktor マッピングを AI に作らせるプロンプトを組み立てる層。
 *
 * 設計判断:
 * - アプリから外部 API を呼ばない。プロンプトをコピーして利用者の ChatGPT / Claude /
 *   Gemini に貼ってもらい、返ってきた JSON を貼り戻す(台湾入国カードメーカー・
 *   旅のしおりと同じ方式)。マニュアルの PDF やスクショは各社のアプリのほうが確実に読める。
 * - 出力は中間 JSON(src/lib/traktor-mapping/schema.ts の型)。コマンドは数値 ID ではなく
 *   カタログの「カテゴリ > 名前」で書かせる。AI は ID をそれらしく捏造するが、
 *   名前なら間違えてもアプリが候補を出して直させられる。
 * - 並びは「役割・出力形式・ルール → 型 → コマンド一覧 → 既存マッピング → 機材・MIDI Learn ・
 *   やりたいこと → 最後の指示」。長い資料を先に、個別の依頼を最後に置くほうが、
 *   AI が依頼を読み落としにくい。
 * - ルールで特に強く書くのは 2 つ。
 *   1. ノートは番号だけ。音名はメーカーによってオクターブの数え方(C3 = 60 か C4 = 60 か)が
 *      違い、取り違えると全ボタンが 1 オクターブずれる。
 *   2. MIDI の番号を推測で作らない。資料も MIDI Learn も無いのに番号を埋めたマッピングは、
 *      それらしく見えて 1 つも動かない。わからないなら JSON を出さずにそう言わせる。
 * - Traktor 3 以降、デッキのフィルターはコマンド一覧で "Mixer > Mixer FX Adjust" になった。
 *   利用者も AI も「Filter」と呼ぶので明記する(アプリ側の findCommand も別名を受け付ける)。
 * - 実戦テストで AI が間違えやすかった点をルールに足した(根拠は src/lib/traktor-mapping/
 *   catalog.ts・schema.ts・settings.ts の先頭コメント)。
 *   - enum の値は一覧の「値:」に従わせ、書かれていない番号を推測させない。
 *   - ジョグは Jog Touch On(hold)+ Jog Turn(encoder の relative)の組で、
 *     感度は実データのジョグの中央値(1.0)を目安にする。
 *   - Shift は「Shift 自体が MIDI を出す(Modifier で表す)」機材と、「Shift 中は別の番号が
 *     出る(Pioneer の多く。Modifier は使えない)」機材がある。どちらかはマニュアルで確かめさせる。
 *     両方に当てはまる機材(DDJ-FLX4)は後者を優先し、Modifier は Shift 版の番号が無いものだけに使う。
 *   - 同じ MIDI の in の重複は、同じコマンドをターゲット違いで同時に動かすもの(両デッキの
 *     フィルターをまとめてオン/オフ)だけ認め、ほかは modifier 条件で区別させる。
 *   - 位置ごとに 7F / 00 を送るスイッチは、direct だと 00 で何もしない(オフに戻らない)ので、
 *     オン/オフのコマンドは hold にさせる。
 *   - マニュアルの表でチャンネルや NOTE/CC の欄とステータスバイトが食い違う例があった(FLX4)。
 *     ステータスバイトを正とさせる。
 *   - LED は led を省略して既定に任せる。値で光り方を変えたいときだけ min = max の形を使う。
 *     「範囲内なら点灯」という説明は Hotcue n Type の既定 -1〜5(-1 = なし)と食い違うので書かない
 *     (実データの Hotcue n Type の LED は -1〜5 が多数派で、それで正しく光っている)。
 *   - Hotcue は Select/Set+Store Hotcue を button の hold で value 0〜7(実データはすべて hold)。
 *   - Beat Jump は Beatjump を button の hold で value ±6〜±13 が多数派。番号と拍数の対応は
 *     未確認なので note に「要確認」と書かせる。Move の 3 つ組(Mode / Size / Move)は Size の
 *     番号が推定で、同じボタンに並べたときの評価順もわからないので第一候補にしない。
 *   - 14 bit CC は [LSB, MSB] の順(実データはすべてこの順)。
 *   - オールインワン機の External Mixing では、本体のミキサーで混ぜるので
 *     Volume・EQ・Filter・Crossfader・Cue をマッピングしない(二重にかかるか効かない)。
 *     どちらの方式かは画面の入力(既定 Internal)で受け取る。
 */

import {
  MAPPING_JSON_TYPESCRIPT,
  formatCatalogForPrompt,
} from '../../../../lib/traktor-mapping'
import {
  GUESS_LABELS,
  formatValueRange,
  guessControl,
  learnedMidiJson,
} from './midiLearn'
import type { LearnedControl } from './midiLearn'
import type { BaseMapping, DeviceInput, PromptOptions } from './types'

export interface AiServiceLink {
  id: string
  label: string
  /** 新しい会話を開く URL */
  url: string
  /** 選ぶときの手掛かり */
  hint: string
}

/**
 * プロンプトを貼り付ける先の候補。
 * src/routes/tools/taiwan-arrival-card/-lib/aiPrompt.ts の AI_SERVICE_LINKS と同じ。
 */
export const AI_SERVICE_LINKS: Array<AiServiceLink> = [
  {
    id: 'chatgpt',
    label: 'ChatGPT',
    url: 'https://chatgpt.com/',
    hint: 'PDF・画像の添付に対応',
  },
  {
    id: 'claude',
    label: 'Claude',
    url: 'https://claude.ai/new',
    hint: 'PDF・画像の添付に対応',
  },
  {
    id: 'gemini',
    label: 'Gemini',
    url: 'https://gemini.google.com/app',
    hint: 'PDF・画像の添付に対応',
  },
]

export interface PromptInput {
  device: DeviceInput
  wishes: string
  learned: ReadonlyArray<LearnedControl>
  base: BaseMapping | null
  options: PromptOptions
}

/**
 * プロンプトに載せる出力例。番号は架空。
 * aiPrompt.test.ts で parseMappingJson を通ることを確かめている
 * (例そのものが壊れていると、AI はそれを手本に壊れた JSON を返す)。
 */
export const EXAMPLE_MAPPING_JSON = `{
  "version": 1,
  "device": { "comment": "My Controller", "target": "Focus" },
  "mappings": [
    { "midi": { "channel": 1, "note": 10 }, "direction": "in", "command": "Modifier > Modifier #1", "control": "button", "interaction": "hold", "value": 1, "note": "SHIFT" },
    { "midi": { "channel": 1, "note": 11 }, "direction": "in", "command": "Deck Common > Play/Pause", "target": "A", "control": "button", "interaction": "toggle", "modifiers": [{ "modifier": 1, "value": 0 }], "note": "左 PLAY" },
    { "midi": { "channel": 1, "note": 11 }, "direction": "out", "command": "Deck Common > Play/Pause", "target": "A", "note": "左 PLAY の LED" },
    { "midi": { "channel": 1, "note": 11 }, "direction": "in", "command": "Deck Common > Sync On", "target": "A", "control": "button", "interaction": "toggle", "modifiers": [{ "modifier": 1, "value": 1 }], "note": "SHIFT + 左 PLAY" },
    { "midi": { "channel": 1, "cc": 20 }, "direction": "in", "command": "Mixer > Mixer FX Adjust", "target": "A", "control": "fader", "interaction": "direct", "note": "左フィルター" },
    { "midi": { "channel": 1, "cc": 30 }, "direction": "in", "command": "Mixer > Volume Adjust", "target": "A", "control": "fader", "interaction": "direct", "note": "左ボリューム" }
  ]
}`

function deviceSection(device: DeviceInput): string {
  const lines = [
    `- 機材名: ${device.name.trim() || '(未入力。わかれば device.comment に機材名を入れてください)'}`,
    `- 入力ポート(device.inPort): ${device.inPort.trim() || '指定なし(省略してください)'}`,
    `- 出力ポート(device.outPort): ${device.outPort.trim() || '指定なし(省略してください)'}`,
    `- Device Target(device.target): ${device.target}`,
    `- ミキシング: ${device.mixing === 'external' ? 'External(機材本体のミキサーで混ぜる。ルール 15 のとおり、ミキサー系のコマンドはマッピングしない)' : 'Internal(Traktor の内部ミキサーを機材のフェーダー・ノブで操作する)'}`,
  ]
  return lines.join('\n')
}

/** MIDI Learn の一覧を AI 向けの行にする。名前の無い行も番号の手掛かりとして残す */
export function formatLearnedForPrompt(
  learned: ReadonlyArray<LearnedControl>,
): string {
  return learned
    .map((c) => {
      const name = c.name.trim()
      return `- ${learnedMidiJson(c)} 名前: ${name ? `「${name}」` : '(未設定)'} / 推定: ${GUESS_LABELS[guessControl(c)]} / 見えた値: ${formatValueRange(c)}`
    })
    .join('\n')
}

/**
 * 連番の説明。例は一覧に実際にまとめて載る連番にする(存在しない名前を例にすると、
 * AI がその名前をコマンドとして使う)。aiPrompt.test.ts で一覧に載っていることを確かめている。
 */
export const CATALOG_SERIES_NOTE =
  '"〜" でつないだ行は連番です(例: "Slice Trigger 1 〜 Slice Trigger 16" は Slice Trigger 1, Slice Trigger 2, … Slice Trigger 16 のそれぞれ。出力側の "Hotcue 1 Type 〜 Hotcue 8 Type" も同じ)。'

function catalogSection(options: PromptOptions): string {
  const parts = [
    '### 入力(in)に使えるコマンド',
    '各行は `名前 [in/out|値の種類|ターゲットの種類] 補足`。[in/out] のものは LED(out)にも使えます。',
    '「値:」は value(と LED の min / max)に入れる数値の意味です(ルール 11)。「(名前未確認)」は Traktor 上の表記と違う可能性がある名前ですが、そのまま使えます。',
    CATALOG_SERIES_NOTE,
    '',
    formatCatalogForPrompt({
      direction: 'in',
      includeUncertain: options.includeUncertain,
    }),
  ]
  if (options.includeOutCatalog) {
    parts.push(
      '',
      '### 出力(out)専用のコマンド',
      formatCatalogForPrompt({
        direction: 'out',
        excludeBoth: true,
        includeUncertain: options.includeUncertain,
      }),
    )
  }
  return parts.join('\n')
}

export function buildMappingPrompt(input: PromptInput): string {
  const { device, wishes, learned, base, options } = input
  const hasLearned = learned.length > 0
  const wishText = wishes.trim()

  const sections: Array<string> = []

  sections.push(`あなたは Native Instruments Traktor Pro のコントローラーマッピングを作る専門アシスタントです。
汎用 MIDI 機材(Generic MIDI)のマッピングを、下の型の JSON で作ってください。
この JSON はアプリで検証してから Traktor の .tsi ファイルに変換し、Controller Manager で読み込みます。

## 出力形式
- \`\`\`json のコードブロックを **1 つだけ** 出力してください。JSON は下の「出力の型」に従います。
- 曖昧な点・確認したい点があれば、JSON の **前に** 箇条書きで「確認事項」として書いてください。
  確認事項があっても、わかる範囲の JSON は出力してください(推測で決めた割り当てには note にその旨を書く)。
- JSON の後ろには何も書かないでください。`)

  sections.push(`## ルール
1. **MIDI の番号を推測で作らないでください。** 番号の根拠にしてよいのは、
   (a) このメッセージに添付・貼り付けされた機材のマニュアル(MIDI Implementation Chart など)、
   (b) 下の「MIDI Learn の一覧」、(c) 下の「既存のマッピング」だけです。
   どれにも無いコントロールは割り当てず、確認事項に「○○の MIDI 番号がわからない」と書いてください。
   根拠が 1 つも無い場合は JSON を出力せず、
   「MIDI Implementation Chart(マニュアルの PDF やスクリーンショット)を添付してください」とだけ返してください。
2. **ノートは番号(0〜127)だけで書いてください。** "C3" や "C#4" のような音名は使えません。
   マニュアルが音名で書いている場合は、そのマニュアルの規則(C3 = 60 か C4 = 60 か)を確かめて番号に直し、
   どちらの規則で直したかを確認事項に書いてください。
3. channel は 1〜16 で書きます(マニュアルが 0〜15 で書いていれば +1 する)。16 進の番号("0x3B")はそのまま書いて構いません。
4. command は下の「コマンド一覧」にある表記どおり、"カテゴリ > 名前" で書いてください(例 "Deck Common > Play/Pause")。
   一覧に無い名前を作らないでください。
5. **フィルター = "Mixer > Mixer FX Adjust"** です(オン/オフは "Mixer > Mixer FX On")。
   Traktor 3 以降、デッキのフィルターノブはこの名前になっています。
6. ボタンの LED を光らせたいときは、同じ midi で direction: "out" のマッピングも足してください
   (例: Play/Pause の in と out を同じノートに)。LED の無いコントロールに out は要りません。
7. **Shift の作り方は機材で 2 通りあります。マニュアルでどちらの方式かを確かめ、確認事項にどちらと判断したかを書いてください。**
   (a) Shift ボタン自身が MIDI を出す機材: Shift ボタンを "Modifier > Modifier #1" に
       control: "button", interaction: "hold", value: 1 で割り当て、ほかの割り当ての modifiers に
       { "modifier": 1, "value": 0 }(Shift を押していないとき)/ { "modifier": 1, "value": 1 }(押しているとき)を書きます。
   (b) Shift 自体は何も出さず、「Shift を押しながら操作すると別の番号が出る」機材(Pioneer の多くの機材):
       Modifier は使えません。Shift 中に出る別の番号に、Shift 時の機能をそのまま割り当てます(modifiers は不要)。
       Shift 版の番号に割り当てる機能が無ければ、通常と同じ機能を割り当ててください
       (Shift を押したままでもジョグなどの操作が止まらないように)。
   (a) と (b) の両方に当てはまる機材(Shift ボタン自身もノートを出し、かつ Shift 中は各ボタンが別の番号を出す。DDJ-FLX4 など)は、
   **(b) を優先**してください。Shift 版の番号があるコントロールは、その番号に Shift 時の機能を割り当てます(modifiers は付けない)。
   Shift ボタンを Modifier にする (a) の方法は、Shift 版の番号が無いコントロールで Shift 時の機能を分けたいときだけ使います。
   同じ MIDI に複数の in を割り当てるとき: **同じコマンドをターゲット違いで同時に動かす意図的な重複は構いません**
   (例: 1 つのボタンで "Mixer > Mixer FX On" をデッキ A と B まとめて切り替える)。それ以外の重複は modifiers の条件で区別してください。
8. target はデッキ系のコマンドなら "A"〜"D"、FX Unit 系なら "FX1"〜"FX4"。device.target に従わせたいときは "Device" です。
9. フェーダーとノブは control: "fader", interaction: "direct"。相対値を送る無限ノブは
   control: "encoder", interaction: "relative" で、encoderMode("7Fh/01h" か "3Fh/41h")をマニュアルか
   MIDI Learn の推定に合わせてください。
10. 各マッピングの note に、どの物理コントロールか(例 "左デッキ PLAY")を短く書いてください。
11. **選択(enum)のコマンドの value は、コマンド一覧の「値:」の説明に従ってください。**
    「値:」の無い enum や、「(推定)」「未確認」と書かれた部分の番号を推測で入れないでください。
    どうしても必要なら、推測で決めたことを note と確認事項に書いてください。
12. **ジョグ**は次の組み合わせが定番です。
    - タッチ: "Deck Common > Jog Touch On" を control: "button", interaction: "hold"
    - 回転(天面と側面。別の番号が出るなら両方): "Deck Common > Jog Turn" を control: "encoder", interaction: "relative"。
      encoderMode は機材の形式に合わせます(0x40 を中心に増減する機材は "3Fh/41h"。Pioneer の多くはこちら)。
    - Traktor はタッチ中の回転をスクラッチ、それ以外をベンド(一時的なテンポ変更)として扱います。
    - rotarySensitivity の目安は 0.25〜3(実データの中央値 1。省略時 1)。1 回転あたりの信号が多い
      高分解能のジョグ(Pioneer の DDJ / XDJ など)は 0.25〜0.5。rotaryAcceleration は 0 のままで構いません。
13. **LED(out)は led を省略して既定に任せてください。** 既定(on/off のコマンドは min 0, max 1、
    Hotcue n Type は min -1, max 5、midiMin 0, midiMax 127)は実データの多数派の設定で、そのままで光ります。
    - 値によって光り方を変えたいときだけ、min と max を同じ値にした out を値ごとに足します
      (例: "Deck Common > Loop > Loop Size Selector" の LED を min 4, max 4 にすると 1/2 拍のときの LED)。
    - midiMin / midiMax は機材に送る値です。機材によっては値で色が変わります(ルール 18 も参照)。
    - 連続値(float)のコマンドは Blend が既定でオンです。
14. 14 bit(MSB と LSB の 2 つの CC)で送るフェーダー・ノブは、MSB の cc だけでも動きます。
    cc14 で 1 件にまとめるときは **[LSB の CC, MSB の CC] の順** です(MSB = CC 0、LSB = CC 32 なら [32, 0])。
15. **ミキシングの方式**(下の「機材」に書いてあります): ミキサーとオーディオインターフェースを内蔵したオールインワン機には、
    Traktor の内部ミキサーを操作する Internal と、本体のミキサーで混ぜる External があります。
    **External のときは Volume・EQ・Filter(Mixer FX)・Crossfader・Cue(モニター)をマッピングしないでください**
    (本体と Traktor で二重にかかるか、効きません)。Gain・Master Volume など本体で効くつまみも同様です。
16. **Hotcue のパッド**: "Track Deck > Cue > Select/Set+Store Hotcue" を control: "button", interaction: "hold",
    value 0〜7(0=Hotcue 1 … 7=Hotcue 8)で割り当てます(実データはすべて hold)。LED は同じ番号に
    "Track Deck > Cue > Hotcue n Type"(n = 1〜8)の out を、led を省略して足します。
17. **Beat Jump**: "Deck Common > Move > Beatjump" を control: "button", interaction: "hold" で、value に
    ±6〜±13(正=前へ、負=後ろへ)を入れる形が実データの多数派です。番号と拍数の対応は未確認なので、
    note に「拍数は要確認」と書き、確認事項にも挙げてください。
    (Move > Mode Selector / Size Selector / Move を 1 つのボタンに並べる方法もありますが、Size Selector の番号は推定で、
    並べたときに Traktor がどの順で処理するかもわからないので使わないでください)
18. **LED の値域**: マニュアルに LED に送る値の指定(例: 「0x01〜0x7E は色番号」)があり、既定の midiMax 127 が
    その範囲外になるか、意味の違う値(別の色など)になるときは、確認事項に書いてください。
19. **パッドのモードで番号が変わる機材**: パッドのモード(HOT CUE / BEAT JUMP など)ごとに出る番号が違うなら、
    使うモードの番号すべてに割り当ててください。モードの切り替えは本体に任せます(Modifier でモードを作らない)。
20. **長押しで別のメッセージが出るボタン**(マニュアルの Long-Press の行): 長押しの番号は別のボタンとして扱い、
    割り当てる機能が無ければ割り当てなくて構いません。hold で使う機能(Hotcue・Beatjump・Jog Touch など)の
    ボタンに長押しの番号があるときは、長押し中の動きを確認事項に書いてください。
21. **位置ごとに別の番号が出るロータリースイッチ**(CH SELECT など): 各位置の番号に control: "button",
    interaction: "direct" で、その位置に当たる value を割り当てます。
    位置ごとの番号が 7F(その位置になった)と 00(その位置を離れた)の両方を送る機材では、direct は 00 を受けても何もせず、
    オフに戻りません。**オン/オフのコマンドは interaction: "hold" で割り当ててください**(7F でオン、00 でオフ)。
    値を選ぶ enum のコマンドは direct のままで構いません(次の位置の 7F で切り替わります)。
22. **細かい設定の目安**
    - softTakeover: テンポ("Deck Common > Tempo Adjust")は true を推奨。ミキサー(Volume・EQ・Filter など)は好みで、
      ライブ用に最初の操作ですぐ効かせたいなら false も選択肢です。
    - テンポフェーダーの向き: Traktor の Tempo Adjust は値 0 が遅い(−)側です。マニュアルに「−側が 0」とあればそのまま、
      「+側が 0」なら invert: true にします。向きの記載が無ければ確認事項に書いてください。
    - ブラウズ用のエンコーダー("Browser > List > Select Up/Down" など)は rotarySensitivity を省略(既定 5)で構いません
      (実データでは 74 件中 69 件が 5)。
23. **機材側で必要な設定**(PC コントロールモード / MIDI モードへの切り替え、MIXER MODE、ユーティリティの設定など)を
    マニュアルから拾い、確認事項に列挙してください。
24. **マニュアル内の食い違い**: MIDI 一覧の表で、チャンネルの欄とステータスバイト(例: B4 = ch5)が食い違うときは、
    **ステータスバイトを優先**し、確認事項に書いてください。種別の欄(NOTE / CC)とステータス(9n = Note、Bn = CC)が
    食い違うときも同じです。`)

  sections.push(`## 出力の型
\`\`\`ts
${MAPPING_JSON_TYPESCRIPT}
\`\`\`

## 出力の例(番号は架空です。実際の番号はルール 1 の根拠から取ってください)
\`\`\`json
${EXAMPLE_MAPPING_JSON}
\`\`\``)

  sections.push(`## コマンド一覧
${catalogSection(options)}`)

  if (base) {
    sections.push(`## 既存のマッピング(これを土台に変更してください)
読み込んだファイル: ${base.fileName || '(名前なし)'} / デバイス: ${base.deviceComment || '(名前なし)'} / ${base.mappingCount} 件
- 依頼された変更だけを加え、変更しない割り当ても **省略せずに** すべて出力してください(出力した JSON がそのまま新しいマッピングになります)。
- 既存の番号は根拠として使って構いません(ルール 1 の (c))。

\`\`\`json
${base.json}
\`\`\``)
  }

  const sourceLine = hasLearned
    ? '- MIDI の資料: 下の「MIDI Learn の一覧」(マニュアルが添付されていれば、それも使ってください)'
    : base
      ? '- MIDI の資料: 上の「既存のマッピング」と、このメッセージに添付されたマニュアル(あれば)'
      : '- MIDI の資料: このメッセージに添付されたマニュアル(MIDI Implementation Chart)。添付が無ければルール 1 のとおり、添付を求めてください'
  sections.push(`## 機材
${deviceSection(device)}
${sourceLine}`)

  if (hasLearned) {
    sections.push(`## MIDI Learn の一覧
利用者が機材を実際に触って記録した MIDI メッセージです。midi はそのまま JSON に書き写せる形です。
「推定」は届いた値から機械的に推定したもので、名前のほうが利用者の意図です。
名前が「(未設定)」の行は、どのコントロールかわからないので、マニュアルで特定できなければ使わないでください。

${formatLearnedForPrompt(learned)}`)
  }

  sections.push(`## やりたいこと
${wishText || '(特に指定なし。この機材で DJ をするときの一般的な割り当てを、2 デッキ(A / B)前提で提案してください)'}`)

  sections.push(
    base
      ? '以上をもとに、既存のマッピングを変更した JSON 全体を出力してください。'
      : '以上をもとに、マッピングの JSON を出力してください。',
  )

  return sections.join('\n\n') + '\n'
}
