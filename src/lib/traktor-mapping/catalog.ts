/**
 * コマンドカタログの検索と、AI 向けプロンプトに埋め込むテキストの生成。
 *
 * 設計判断:
 * - 中間 JSON ではコマンドを ID ではなく `"Deck Common > Play/Pause"` のような
 *   「カテゴリ > 名前」で書かせる。AI は数値 ID をそれらしく捏造するが、名前なら
 *   間違えても候補を出して直させられる。名前だけ(`"Play/Pause"`)でも、
 *   一意に決まるなら受け付ける。カタログに無い ID は `"#113"` で書ける
 *   (既存のマッピングを読み込んだときに未知のコマンドを落とさないため)。
 * - 照合は大小文字・空白・区切りの揺れを吸収する。`"FX Unit > Knob 1"` も
 *   `"FXUnit > Knob 1"` に当たる。見つからないときは似た名前を最大 5 件返す。
 * - データ本体は catalog-data.ts に分けた(生成物なので)。
 * - 別名(COMMAND_ALIASES): Traktor 3 以降、デッキのフィルターノブはコマンド一覧で
 *   "Mixer > Mixer FX Adjust"(オン/オフは "Mixer > Mixer FX On")になった。利用者も
 *   AI も「Filter」と呼ぶので、"Filter Adjust" などを別名として受け付ける。
 *   別名はカタログの名前と衝突しないものだけを置く(衝突すると曖昧さの判定が壊れる)。
 */

import { COMMAND_ROWS } from './catalog-data'

export type CommandDirection = 'in' | 'out' | 'both'
export type ValueKind = 'bool' | 'enum' | 'float' | 'trigger'
export type TargetKind = 'deck' | 'fx' | 'slot' | 'global'
export type ControlType = 'button' | 'fader' | 'encoder' | 'led'
export type Interaction =
  | 'trigger'
  | 'toggle'
  | 'hold'
  | 'direct'
  | 'relative'
  | 'inc'
  | 'dec'
  | 'reset'
  | 'output'

export type CommandRow = readonly [
  id: number,
  category: string,
  name: string,
  direction: CommandDirection,
  valueKind: ValueKind,
  targetKind: TargetKind,
  defaultControl: ControlType | null,
  defaultInteraction: Interaction | null,
  uncertain: 0 | 1,
]

export interface TraktorCommand {
  id: number
  category: string
  name: string
  /** "Deck Common > Play/Pause"。中間 JSON の command に書く文字列 */
  label: string
  direction: CommandDirection
  valueKind: ValueKind
  targetKind: TargetKind
  /** 入力に使えるコントロールの種類(出力は常に led)。先頭が推奨 */
  controls: Array<ControlType>
  /** 入力で control を省略したときの値 */
  defaultControl: ControlType | null
  defaultInteraction: Interaction | null
  /** 名前が参考実装の推定で、Traktor の表記と違う可能性がある */
  uncertain: boolean
  /** 一覧で既定で見せるか(名前が確かか、名前未確認でも実データで広く使われている) */
  listedByDefault: boolean
  /** value に入れる数値の意味(わかっているものだけ) */
  valueHint?: string
  /** value・LED レンジ・条件の値として意味のある範囲(確かなものだけ) */
  valueRange?: { min: number; max: number }
  /** 入力で rotarySensitivity を省略したときの値(省略時は全体の既定 5) */
  defaultRotarySensitivity?: number
  /** 出力(LED)の既定のレンジ。省略時は bool/enum が 0〜1(int)、float が 0〜1(float) */
  ledRange?: { min: number; max: number }
}

// ---------------------------------------------------------------------------
// 値の意味(valueHint)・値の範囲(valueRange)
//
// AI が enum の値を推測で入れないよう、一覧に「値の意味」を添える。
// 間違ったヒントはヒントが無いより悪いので、根拠のあるものだけを置く。根拠の優先順位:
//   ① 参考実装(MIT)に明記されている値
//      - SuperXtremeMapper `TraktorLoopValueMetadata.swift`(Loop Size Selector)、
//        `TraktorConditionMetadata.swift`(Deck Flavor・Hotcue の状態)、
//        `TraktorOutputMetadata.swift`(Hotcue n Type の -1〜5)
//      - strubix/tsi-forge `catalogs/traktor-actions.ts`(Hotcue n Type の LED レンジ)
//   ② 手元の実データ(Traktor 1.2〜4.0 の書き出し約 6 万件)で、どの値がどんな注記
//      (Comment 欄)のボタンに使われていたか。例: Loop Size Selector の 3 に
//      "Loop Roll 1/4"、Size Selector の 12 に "LOOPS - AUTO"。
// 確実でない部分は「(推定)」と書き、根拠の無いもの(Beatjump の番号と拍数の対応、
// Effect Selector の番号とエフェクトの対応など)は書かない。
//
// valueRange は「範囲が確かなもの」だけ。parseMappingJson が範囲外の value / led.min・max /
// 条件の値に警告を出す。
// ---------------------------------------------------------------------------

const LOOP_SIZES =
  '0=1/32, 1=1/16, 2=1/8, 3=1/4, 4=1/2, 5=1, 6=2, 7=4, 8=8, 9=16, 10=32 拍'

const VALUE_HINTS: Record<number, string> = {
  // ① SuperXtremeMapper TraktorLoopValueMetadata + ② 実データ("Loop Roll 1/4" = 3 など、LED 0〜10)
  2196: LOOP_SIZES,
  // ② 実データ(Loop Size Selector と同じ並び。"AUTO LOOP" に 7 = 4 拍)
  2317: `押した長さでループを張る。${LOOP_SIZES}`,
  2318: `押した長さで後ろ向きにループを張る。${LOOP_SIZES}`,
  // ② 実データ(LED 0〜12、"LOOPS - AUTO" に 12、"JOG ADJUST" に 0)。間の並びは Move パネルの表示順
  2372: '0=Fine, 12=Loop(ループの長さ)。1〜11 = 1/32, 1/16, 1/8, 1/4, 1/2, 1, 2, 4, 8, 16, 32 拍(推定)',
  // ② 実データ("LOOPS - AUTO" に 0、ループの前後移動に 1)
  2391: '0=Beatjump, 1=Loop(ループごと移動)。2=Loop In, 3=Loop Out(2 と 3 の順は推定)',
  // ② 実データ(button の direct で ±1。Size Selector・Mode Selector と同じボタンに並べて使われる)
  2351: 'button の direct で -1=後ろへ, 1=前へ。動く量は Move > Size Selector、動き方は Move > Mode Selector で決まる',
  // ② 実データ(入力 180 件すべて button の hold。value は ±6〜±13 が 132 件、±1 が 48 件)。
  // 番号と拍数の対応は根拠が無い(Comment 欄も "ROLL 4" のようなパッドのモード名や "RBJA1" のような
  // 記号で、拍数は読み取れない)ので書かない
  2380: '正=前へ、負=後ろへ。button の hold で value に ±6〜±13 を入れる形が実データの多数派。絶対値と拍数の対応は未確認なので、note に「拍数は要確認」と書く',
  // ② 実データ(0〜13、"RESET 6%" に 2。Pioneer 機の切り替えに 2/4/7/13)
  19: '0〜13。番号が大きいほど広い。2=±6%(実データの注記)。ほかの番号と % の対応は未確認',
  // ② 実データ("FILTER SELECT 5" が 0、"SELECT 1〜4" が 1〜4)
  349: '0=Filter, 1〜4=Preferences の Mixer FX で選んだ 1〜4 番目(推定)',
  // ② 実データ("EMERGENCY STOP ALL FX" が 0)
  362: '0=エフェクトなし。1 以上はエフェクトの内部番号(対応表は未確認なので推測で入れない。inc/dec で順送りにはできる)',
  // ② 実データ("CHANGE Single" が 1、パッドの Group 用が 0)
  2301: '0=Group, 1=Single',
  335: '0=Group, 1=Single',
  // ① SuperXtremeMapper TraktorConditionMetadata(Deck Flavor)+ ② 実データ(LED 0〜3)
  2302: '0=Track Deck, 1=Remix Deck, 2=Stem Deck, 3=Live Input',
  // ② 実データ(±1 だけ)
  2306: '-1=前へ, 1=次へ(向きは推定)',
  // ② 実データ(全件 2、注記 "Ordner öffnen / schließen" = フォルダの開閉)
  3329: '2=開く/閉じるの切り替え(0 と 1 の意味は未確認)',
  // ② 実データ(encoder の relative か、button の inc/dec だけ)
  3200: 'encoder の relative か、button の inc/dec で使う(button の direct は使わない)',
  3328: 'encoder の relative か、button の inc/dec で使う(button の direct は使わない)',
  // ② 実データ(button の trigger だけ)
  2309: 'button の trigger で使う(value は不要)',
  // 実データに例が無い
  2308: 'button の trigger で使う(推定。value は不要)',
  // ② 実データ("Hotcue 1" に 0)。tsi-forge も setValue = 「Hotcue 番号 - 1」。
  // インタラクションは実データの入力で Select/Set+Store Hotcue が 456 件すべて hold、
  // Delete Hotcue が direct 368 件 / hold 54 件
  2328: 'button の hold で使う。0=Hotcue 1 … 7=Hotcue 8',
  2331: 'button の direct で使う。0=Hotcue 1 … 7=Hotcue 8',
  // ① SuperXtremeMapper TraktorOutputMetadata / tsi-forge
  2333: '-1=なし, 0=Cue, 1=Fade-In, 2=Fade-Out, 3=Load, 4=Grid, 5=Loop(LED は既定で min -1, max 5)',
  // ② 実データ("Deck A Master State Feedback" が min = max = 0)
  69: '0〜3=Deck A〜D がテンポマスター(LED で「このデッキがマスター」を出すなら led.min と led.max を同じ番号に)',
  // ② 実データ(出力は "STATE MASTER" の LED に 0〜1)
  2293: 'LED(out)では 1=このデッキがテンポマスター',
}
for (const id of [363, 364]) VALUE_HINTS[id] = VALUE_HINTS[362]
for (let id = 2548; id <= 2555; id++) VALUE_HINTS[id] = '0〜7'
for (let id = 2334; id <= 2340; id++) VALUE_HINTS[id] = VALUE_HINTS[2333]

/** value(と LED・条件の値)の範囲。確かなものだけ */
const VALUE_RANGES: Record<number, { min: number; max: number }> = {
  2196: { min: 0, max: 10 },
  2317: { min: 0, max: 10 },
  2318: { min: 0, max: 10 },
  2372: { min: 0, max: 12 },
  2391: { min: 0, max: 3 },
  19: { min: 0, max: 13 },
  2302: { min: 0, max: 3 },
  // 実データで -1(ボタンを無効にする)が使われている
  2328: { min: -1, max: 7 },
  2331: { min: 0, max: 7 },
}
for (let id = 2333; id <= 2340; id++) VALUE_RANGES[id] = { min: -1, max: 5 }
for (let id = 2548; id <= 2555; id++) VALUE_RANGES[id] = { min: 0, max: 7 }

const LED_RANGES: Record<number, { min: number; max: number }> = {}
for (let id = 2333; id <= 2340; id++) LED_RANGES[id] = { min: -1, max: 5 }
LED_RANGES[2328] = { min: -1, max: 7 }

/**
 * 名前が未確認(uncertain)でも、実データで広く使われているので一覧に既定で載せるもの。
 * 基準: 実データの 3 ファイル以上で使われている(重複を除いた件数)。
 * - 121 Scratch: 14 件 / 4 ファイル
 * - 362〜364 Effect 1〜3 Selector: 約 6,000 件 / 9〜10 ファイル
 * - 728 Slot 4 Cell 16 State: 36 件 / 3 ファイル(Slot 4 Cell 1〜15 State の連番の続き)
 * 335(FX Unit Mode Selector の別 ID)は 1 ファイルだけなので載せない。
 */
const WIDELY_USED_UNCERTAIN = new Set([121, 362, 363, 364, 728])

/**
 * Rotary Sensitivity の既定をコマンドごとに変えるもの。全体の既定 5.0 はジョグには過敏。
 * 実データのジョグ(Jog Turn / Scratch の encoder)を機材ごとに見ると
 * 0.25〜3.0 に分布し、中央値は 1.0(機材 13 台。Pioneer の高分解能ジョグは 0.25〜0.5、
 * 5.0 のままのものは 1 台だけ)。
 */
const DEFAULT_ROTARY_SENSITIVITY_BY_ID: Record<number, number> = {
  120: 1,
  121: 1,
}

function controlsFor(
  direction: CommandDirection,
  kind: ValueKind,
): Array<ControlType> {
  if (direction === 'out') return ['led']
  const input: Array<ControlType> =
    kind === 'float'
      ? ['fader', 'encoder', 'button']
      : kind === 'enum'
        ? ['button', 'fader', 'encoder']
        : ['button']
  return direction === 'both' ? [...input, 'led'] : input
}

export const COMMANDS: ReadonlyArray<TraktorCommand> = COMMAND_ROWS.map(
  (row) => {
    const [
      id,
      category,
      name,
      direction,
      valueKind,
      targetKind,
      dc,
      di,
      uncertain,
    ] = row
    const cmd: TraktorCommand = {
      id,
      category,
      name,
      label: `${category} > ${name}`,
      direction,
      valueKind,
      targetKind,
      controls: controlsFor(direction, valueKind),
      defaultControl: dc,
      defaultInteraction: di,
      uncertain: uncertain === 1,
      listedByDefault: uncertain !== 1 || WIDELY_USED_UNCERTAIN.has(id),
    }
    if (id in VALUE_HINTS) cmd.valueHint = VALUE_HINTS[id]
    if (id in VALUE_RANGES) cmd.valueRange = VALUE_RANGES[id]
    if (id in LED_RANGES) cmd.ledRange = LED_RANGES[id]
    if (id in DEFAULT_ROTARY_SENSITIVITY_BY_ID)
      cmd.defaultRotarySensitivity = DEFAULT_ROTARY_SENSITIVITY_BY_ID[id]
    return cmd
  },
)

const BY_ID = new Map(COMMANDS.map((c) => [c.id, c]))

export function getCommand(id: number): TraktorCommand | undefined {
  return BY_ID.get(id)
}

/** JSON に書く表記。カタログに無い ID は "#113" */
export function commandLabel(id: number): string {
  return BY_ID.get(id)?.label ?? `#${id}`
}

// ---------------------------------------------------------------------------
// 検索
// ---------------------------------------------------------------------------

/** 照合用に正規化する。大小文字・空白・全角記号・区切りの揺れを吸収する */
export function normalizeCommandText(text: string): string {
  return text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[＞>→›»]|->|\/\/|::/g, '>')
    .replace(/\s+/g, '')
    .replace(/>+/g, '>')
    .replace(/^>|>$/g, '')
}

const BY_LABEL = new Map<string, TraktorCommand>()
const BY_NAME = new Map<string, Array<TraktorCommand>>()
for (const c of COMMANDS) {
  BY_LABEL.set(normalizeCommandText(c.label), c)
  const key = normalizeCommandText(c.name)
  BY_NAME.set(key, [...(BY_NAME.get(key) ?? []), c])
}

/**
 * カタログの表記と違うが、利用者や AI がそう呼ぶ名前 → コマンド ID。
 * 照合は normalizeCommandText を通すので、大小文字・空白の揺れは書かなくてよい。
 */
export const COMMAND_ALIASES: ReadonlyArray<
  readonly [alias: string, id: number]
> = [
  // デッキのフィルター(Traktor 3 以降は Mixer FX の 1 つ)
  ['Filter Adjust', 320],
  ['Mixer > Filter Adjust', 320],
  ['Deck Filter Adjust', 320],
  ['Filter', 320],
  ['Mixer > Filter', 320],
  ['Filter On', 319],
  ['Mixer > Filter On', 319],
  ['Deck Filter On', 319],
]

/** プロンプトの一覧で、コマンド名の後ろに添える補足(別名の案内) */
const CATALOG_NOTES: Record<number, string> = {
  319: '= デッキのフィルターのオン/オフ',
  320: '= デッキのフィルターノブ',
}

const BY_ALIAS = new Map<string, TraktorCommand>()
for (const [alias, id] of COMMAND_ALIASES) {
  const cmd = BY_ID.get(id)
  if (cmd) BY_ALIAS.set(normalizeCommandText(alias), cmd)
}

export type CommandLookup =
  | { ok: true; id: number; command: TraktorCommand | undefined; note?: string }
  | {
      ok: false
      reason: 'notFound' | 'ambiguous'
      candidates: Array<TraktorCommand>
    }

function bigrams(s: string): Set<string> {
  const out = new Set<string>()
  for (let i = 0; i < s.length - 1; i++) out.add(s.slice(i, i + 2))
  return out
}

function similarity(a: string, b: string): number {
  const A = bigrams(a)
  const B = bigrams(b)
  if (A.size === 0 || B.size === 0) return a === b ? 1 : 0
  let inter = 0
  for (const x of A) if (B.has(x)) inter++
  return (2 * inter) / (A.size + B.size)
}

/** 似ている順にコマンドを返す(見つからなかったときの候補提示用) */
export function suggestCommands(
  text: string,
  limit = 5,
): Array<TraktorCommand> {
  const q = normalizeCommandText(text)
  const lastPart = q.split('>').pop() ?? q
  return COMMANDS.map((c) => {
    const label = normalizeCommandText(c.label)
    const name = normalizeCommandText(c.name)
    const score = Math.max(
      similarity(q, label),
      similarity(lastPart, name) * 0.95,
      label.includes(q) || (lastPart.length >= 3 && name.includes(lastPart))
        ? 0.8
        : 0,
    )
    return { c, score }
  })
    .filter((x) => x.score > 0.3)
    .toSorted((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((x) => x.c)
}

/**
 * "Deck Common > Play/Pause" / "Play/Pause"(一意なら)/ "#100" / 100 を ID に解決する。
 */
export function findCommand(query: string | number): CommandLookup {
  if (typeof query === 'number' && Number.isInteger(query)) {
    return { ok: true, id: query, command: BY_ID.get(query) }
  }
  const text = String(query).trim()
  const idMatch = /^(?:#|id[:=\s]*)?(\d{1,5})$/i.exec(text)
  if (idMatch) {
    const id = Number(idMatch[1])
    return { ok: true, id, command: BY_ID.get(id) }
  }
  // "Deck Common > Play/Pause (#100)" のように ID を添えてきた場合は ID を優先しない。
  // 名前と ID が食い違っていたら AI の取り違えなので、名前で引いて ID は無視する。
  const stripped = text.replace(/\s*[([]#?\d{1,5}[)\]]\s*$/, '')
  const norm = normalizeCommandText(stripped)
  const byLabel = BY_LABEL.get(norm)
  if (byLabel) return { ok: true, id: byLabel.id, command: byLabel }
  const byAlias = BY_ALIAS.get(norm)
  if (byAlias) {
    return {
      ok: true,
      id: byAlias.id,
      command: byAlias,
      note: `"${text}" を "${byAlias.label}" とみなしました(Traktor 3 以降の名前)`,
    }
  }
  const byName = BY_NAME.get(norm)
  if (byName && byName.length === 1) {
    return {
      ok: true,
      id: byName[0].id,
      command: byName[0],
      note: `カテゴリが省略されていたので "${byName[0].label}" とみなしました`,
    }
  }
  if (byName && byName.length > 1) {
    return { ok: false, reason: 'ambiguous', candidates: byName }
  }
  // カテゴリの書き方だけ違う("Mixer > EQ > Low Adjust" を "EQ > Low Adjust" と書いた等)
  const lastPart = norm.split('>').pop() ?? norm
  const sameName = BY_NAME.get(lastPart)
  if (sameName && sameName.length === 1 && norm.includes('>')) {
    const firstPart = norm.split('>')[0]
    if (normalizeCommandText(sameName[0].category).includes(firstPart)) {
      return {
        ok: true,
        id: sameName[0].id,
        command: sameName[0],
        note: `"${text}" を "${sameName[0].label}" とみなしました`,
      }
    }
  }
  return {
    ok: false,
    reason: 'notFound',
    candidates: suggestCommands(stripped),
  }
}

// ---------------------------------------------------------------------------
// プロンプト用テキスト
// ---------------------------------------------------------------------------

export interface CatalogTextOptions {
  /** 出力専用・入力専用で絞る */
  direction?: 'in' | 'out'
  /** リミックスデッキのセル直接指定(Slot N Cell M)のように数の多い連番をまとめる。既定 true */
  collapseSeries?: boolean
  /**
   * 名前が不確かなコマンドもすべて含める。既定 false。
   * false でも、実データで広く使われているもの(Effect 1〜3 Selector など)は
   * 「(名前未確認)」の印を付けて載せる。
   */
  includeUncertain?: boolean
  /**
   * direction で絞るとき、入出力両用(both)のコマンドを除く。
   * 入力用の一覧と並べて「出力専用」の一覧を出すとき、両用のコマンドが
   * 二重に載らないようにする。既定 false
   */
  excludeBoth?: boolean
}

const KIND_MARK: Record<ValueKind, string> = {
  bool: 'on/off',
  enum: '選択',
  float: '連続値',
  trigger: '実行',
}
const TARGET_MARK: Record<TargetKind, string> = {
  deck: 'deck',
  fx: 'fx',
  slot: 'slot',
  global: 'global',
}
const DIR_MARK: Record<CommandDirection, string> = {
  in: 'in',
  out: 'out',
  both: 'in/out',
}

/** 一覧の行の後ろに付ける補足(名前未確認の印・別名の案内・値の意味) */
function hintText(c: TraktorCommand): string {
  return (
    (c.uncertain ? ' (名前未確認)' : '') +
    (CATALOG_NOTES[c.id] ? ` ${CATALOG_NOTES[c.id]}` : '') +
    (c.valueHint ? ` 値: ${c.valueHint}` : '')
  )
}

function seriesKey(name: string): string | null {
  const m = /^(.*?)(\d+)(\D*)$/.exec(name)
  if (!m) return null
  return `${m[1]}#${m[3]}`
}

/**
 * カタログをカテゴリ別のコンパクトなテキストにする。1 行 1 コマンドで
 * `名前 [in/out|種類|ターゲット] 補足 値: 値の意味`。連番(Hotcue 1〜8 など)は、
 * 補足まで同じなら 1 行にまとめる。名前未確認のものには "(名前未確認)" を付ける。
 */
export function formatCatalogForPrompt(
  options: CatalogTextOptions = {},
): string {
  const collapse = options.collapseSeries ?? true
  const list = COMMANDS.filter((c) => {
    if (!options.includeUncertain && !c.listedByDefault) return false
    if (options.excludeBoth && options.direction && c.direction === 'both')
      return false
    if (options.direction === 'in') return c.direction !== 'out'
    if (options.direction === 'out') return c.direction !== 'in'
    return true
  })
  const byCategory = new Map<string, Array<TraktorCommand>>()
  for (const c of list) {
    byCategory.set(c.category, [...(byCategory.get(c.category) ?? []), c])
  }
  const lines: Array<string> = []
  for (const [category, cmds] of [...byCategory].toSorted((a, b) =>
    a[0].localeCompare(b[0]),
  )) {
    lines.push(`## ${category}`)
    let i = 0
    while (i < cmds.length) {
      const c = cmds[i]
      const meta = `[${DIR_MARK[c.direction]}|${KIND_MARK[c.valueKind]}|${TARGET_MARK[c.targetKind]}]`
      const hint = hintText(c)
      const key = collapse ? seriesKey(c.name) : null
      let j = i + 1
      if (key) {
        while (
          j < cmds.length &&
          seriesKey(cmds[j].name) === key &&
          cmds[j].direction === c.direction &&
          cmds[j].valueKind === c.valueKind &&
          cmds[j].targetKind === c.targetKind &&
          hintText(cmds[j]) === hint
        ) {
          j++
        }
      }
      if (j - i >= 3) {
        lines.push(`- ${c.name} 〜 ${cmds[j - 1].name} ${meta}${hint}`)
      } else {
        j = i + 1
        lines.push(`- ${c.name} ${meta}${hint}`)
      }
      i = j
    }
  }
  return lines.join('\n')
}
