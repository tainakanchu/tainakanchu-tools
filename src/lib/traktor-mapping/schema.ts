/**
 * 中間 JSON(version 1)の型。AI に書かせ、アプリが検証して .tsi にする。
 *
 * 設計判断(依頼時の案からの変更点も含む):
 * - `midi` は `{ channel, cc }` / `{ channel, note }` / `{ channel, pitchBend: true }` に
 *   加えて `{ channel, cc14: [a, b] }`(14 bit の組み合わせ CC。既存マッピングに
 *   実在する)を足した。`[a, b]` は Traktor のコントロール名 "Ch01.CC.a+Ch01.CC.b" の順で、
 *   **a = LSB、b = MSB**。実データの 14 bit CC(Pioneer の XDJ-AERO / DDJ-RB / XDJ-XZ /
 *   DDJ-1000、Traktor 4 の DDJ-FLX2 など)はすべて "CC.032+CC.000"(テンポ)、
 *   "CC.039+CC.007"(EQ)のように「MIDI 規格の LSB(32〜63)+ MSB(0〜31)」の順だった。Traktor の表記 `"Ch01.CC.016"` をそのまま文字列で書いても
 *   受け付ける。ノートは**番号だけ**。音名はメーカーによってオクターブの
 *   数え方(C3 = 60 か C4 = 60 か)が違い、AI が取り違えると全ボタンが
 *   1 オクターブずれるので、受け付けずに番号で書き直させる。
 * - `target` は `"A"〜"D"` / `"Device"`(Device Target)/ `"FX1"〜"FX4"` /
 *   `"A1"〜"D4"`(リミックススロット)/ `"Global"`。どれが使えるかはコマンドで決まる。
 *   依頼時の案にあった `"Focus"` は、Traktor ではマッピング単位の選択肢ではなく
 *   デバイス全体の設定(Device Target のドロップダウン)なので `device.target` に移した。
 * - `modifiers` には Modifier #1〜#8 の条件のほか、Deck Flavor や Hotcue の状態のような
 *   「出力系コマンドの状態」を条件にする形(`{ condition, target, value }`)も書ける。
 *   既存マッピングで多用されている(実データの条件の約 3 割)ので、読み込んだときに
 *   落とさないため。Traktor は条件を 2 枠しか持たないので最大 2 個。
 *   1 枠目が空で 2 枠目だけ使っているファイルがあるので、空き枠は `null` で表す。
 * - 依頼時の案に無かった項目として `autoRepeat`、`rotarySensitivity`、
 *   `rotaryAcceleration`、`resolution`、`led` を足した。どれも省略可。
 * - 省略された項目は、実データでの多数派(≒ Controller Manager で Add In した直後の値)で
 *   埋める。どの値で埋めたかは変換時の warnings に出す。
 */

export type MidiJson =
  | { channel: number; cc: number }
  | { channel: number; note: number }
  | { channel: number; pitchBend: true }
  /** [LSB の CC, MSB の CC]。Traktor の "Ch01.CC.032+Ch01.CC.000" の順 */
  | { channel: number; cc14: [number, number] }

export type ConditionJson =
  | { modifier: number; value: number }
  | { condition: string; target?: string | number; value: number }

/**
 * LED(out)の設定。省略時は実データの多数派(on/off は 0〜1、Hotcue n Type は -1〜5、
 * midiMin 0 / midiMax 127)。「値が min〜max の範囲内なら点灯」とは言い切れない
 * (Hotcue n Type の既定 -1〜5 は -1 = なしを含むが、実データではそれで正しく光っている)
 * ので、AI には「省略して既定に任せ、値で変えたいときだけ min = max」とだけ伝える。
 */
export interface LedJson {
  min?: number
  max?: number
  midiMin?: number
  midiMax?: number
  invert?: boolean
  blend?: boolean
}

export type ControlJson = 'button' | 'fader' | 'encoder'
export type InteractionJson =
  | 'trigger'
  | 'toggle'
  | 'hold'
  | 'direct'
  | 'relative'
  | 'inc'
  | 'dec'
  | 'reset'

export interface MappingJsonEntry {
  midi: MidiJson | string
  direction: 'in' | 'out'
  command: string
  target?: string | number
  control?: ControlJson
  interaction?: InteractionJson
  value?: number
  invert?: boolean
  softTakeover?: boolean
  autoRepeat?: boolean
  encoderMode?: '7Fh/01h' | '3Fh/41h'
  rotarySensitivity?: number
  rotaryAcceleration?: number
  resolution?: number
  modifiers?: Array<ConditionJson | null>
  led?: LedJson
  note?: string
}

export interface MappingJsonDevice {
  comment: string
  inPort?: string
  outPort?: string
  target?: 'Focus' | 'A' | 'B' | 'C' | 'D'
}

export interface MappingJsonV1 {
  version: 1
  device: MappingJsonDevice
  mappings: Array<MappingJsonEntry>
}

/**
 * AI に渡す型定義。上の型と同じ内容を、コメント付きの TypeScript として文字列で持つ。
 * (型をいじったらここも直す。schema.test.ts で主要なキーが揃っていることを確かめている)
 */
export const MAPPING_JSON_TYPESCRIPT = `// Traktor マッピング中間 JSON (version 1)
type Mapping = {
  version: 1
  device: {
    comment: string          // Controller Manager に表示される名前
    inPort?: string          // 省略時 "All Ports"
    outPort?: string         // 省略時 "All Ports"
    target?: 'Focus' | 'A' | 'B' | 'C' | 'D'   // Device Target。省略時 "Focus"
  }
  mappings: Array<{
    // MIDI メッセージ。channel は 1〜16。cc / note は 0〜127 の番号(音名は不可。"0x3B" の 16 進は可)
    midi:
      | { channel: number; cc: number }
      | { channel: number; note: number }
      | { channel: number; pitchBend: true }
      | { channel: number; cc14: [number, number] }   // 14bit CC の組み。[LSB, MSB] の順(MSB = CC 0、LSB = CC 32 なら [32, 0])
    direction: 'in' | 'out'   // in = 機材→Traktor、out = Traktor→機材(LED)
    command: string           // カタログの "カテゴリ > 名前"。例 "Deck Common > Play/Pause"
    // 対象。コマンドの種類で使える値が違う:
    //   deck: 'A'|'B'|'C'|'D'|'Device'   fx: 'FX1'〜'FX4'|'Device'
    //   slot: 'A1'〜'D4'(デッキ+スロット)|'Device'   global: 'Global'(省略可)
    //   'Device' は device.target に従う。省略時は deck/fx/slot とも 'Device'
    target?: string
    // 以下 in のみ。省略時はコマンドごとの既定
    control?: 'button' | 'fader' | 'encoder'
    interaction?: 'trigger' | 'toggle' | 'hold' | 'direct' | 'relative' | 'inc' | 'dec' | 'reset'
    //   button: trigger/toggle/hold/direct/inc/dec/reset  fader: direct/relative  encoder: relative/direct
    value?: number            // button の direct(と値付き hold)で設定する値。on/off は 0/1
    invert?: boolean
    softTakeover?: boolean
    autoRepeat?: boolean
    encoderMode?: '7Fh/01h' | '3Fh/41h'   // encoder の相対値の形式。省略時 7Fh/01h
    rotarySensitivity?: number             // 省略時 5(encoder の Jog Turn / Scratch は 1)
    rotaryAcceleration?: number            // 省略時 0
    resolution?: number                    // inc/dec の刻み。省略時 0.0625
    // 条件(最大 2 個)。Modifier #n の値が value のときだけ有効
    modifiers?: Array<
      | { modifier: number; value: number }                               // modifier 1〜8, value 0〜7
      | { condition: string; target?: string; value: number }             // 出力系コマンドの状態を条件にする
      | null                                                              // 空き枠
    >
    // out のみ。LED の設定。ふつうは省略して既定に任せる(実データの多数派の設定で、そのままで光る)
    // 値によって光り方を変えたいときだけ min と max を同じ値にする(例: Loop Size Selector の LED を min 4, max 4)
    // midiMin / midiMax は機材に送る値。float のコマンドは blend が既定で true
    // 省略時 min 0, max 1(Hotcue n Type は -1〜5), midiMin 0, midiMax 127
    led?: { min?: number; max?: number; midiMin?: number; midiMax?: number; invert?: boolean; blend?: boolean }
    note?: string             // 人間用のメモ(Traktor の Comment 欄に入る)
  }>
}`
