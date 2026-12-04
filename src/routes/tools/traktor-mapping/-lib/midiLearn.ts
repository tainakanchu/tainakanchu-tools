/**
 * MIDI Learn: 機材を触ったときに届いた MIDI メッセージを、コントロールごとの一覧にまとめる層。
 *
 * 設計判断:
 * - Web MIDI API には触らない純関数だけを置く。生のバイト列(MIDIMessageEvent.data)を
 *   受け取って一覧を更新する。画面側(MidiLearnPanel)は購読と表示だけを持つ。
 * - 1 行 = 「チャンネル + 種類(CC / Note / PitchBend)+ 番号」。Traktor の MIDI 定義も
 *   この単位なので、そのまま AI に渡せる。ノートは**番号だけ**で扱い、音名は出さない
 *   (メーカーによってオクターブの数え方が違い、AI が取り違えると全部ずれるため)。
 * - 値は「見えた値の集合」を持つ(最大 128 通りなので丸ごと持てる)。そこから
 *   button / fader / encoder を推定する。PitchBend だけは 14 bit なので最小・最大だけ持つ。
 * - 推定は外れうるので、あくまで AI への手掛かり。利用者が名前を付けるときに
 *   見比べられるよう、推定の根拠になった値の範囲も一緒に見せる。
 * - Note Off(0x80、または Note On のベロシティ 0)は同じノートの値 0 として数える。
 *   押して離したボタンは {0, 127} のような集合になり、button と推定できる。
 * - クロックやアクティブセンシングなどのシステムメッセージは捨てる。機材によっては
 *   常に流れてきて、一覧が埋まってしまう。
 */

export type LearnKind = 'cc' | 'note' | 'pitchBend'

export type GuessedControl =
  'button' | 'fader' | 'encoder-7f01' | 'encoder-3f41' | 'unknown'

export interface LearnedControl {
  /** `${channel}:${kind}:${number}`。一覧の中で一意 */
  id: string
  /** 1〜16 */
  channel: number
  kind: LearnKind
  /** CC / ノートの番号(0〜127)。PitchBend は null */
  number: number | null
  /** 見えた値の最小・最大(PitchBend は 0〜16383) */
  min: number
  max: number
  /** 見えた値(重複なし・昇順)。PitchBend では空 */
  values: Array<number>
  /** 届いたメッセージの数 */
  count: number
  /** 利用者が付けた名前(「左デッキ PLAY」など) */
  name: string
  /** 最後に届いた時刻(ミリ秒)。画面で「いま動いた行」を目立たせるのに使う */
  lastAt: number
}

export interface ParsedMidiMessage {
  channel: number
  kind: LearnKind
  number: number | null
  value: number
}

/** 一覧の上限。暴走する機材(全 CC を流し続けるなど)で画面と保存領域が埋まらないように */
export const MAX_LEARNED_CONTROLS = 512

/**
 * 生の MIDI メッセージを読む。対象外(システムメッセージ、プログラムチェンジなど、
 * 長さが足りないもの)は null。
 */
export function parseMidiMessage(
  data: ArrayLike<number>,
): ParsedMidiMessage | null {
  if (data.length < 3) return null
  const status = data[0]
  if (status < 0x80 || status >= 0xf0) return null
  const type = status & 0xf0
  const channel = (status & 0x0f) + 1
  const d1 = data[1] & 0x7f
  const d2 = data[2] & 0x7f
  switch (type) {
    case 0xb0:
      return { channel, kind: 'cc', number: d1, value: d2 }
    case 0x90:
      return { channel, kind: 'note', number: d1, value: d2 }
    case 0x80:
      return { channel, kind: 'note', number: d1, value: 0 }
    case 0xe0:
      return { channel, kind: 'pitchBend', number: null, value: d1 | (d2 << 7) }
    default:
      return null
  }
}

export function learnedId(
  channel: number,
  kind: LearnKind,
  number: number | null,
): string {
  return `${channel}:${kind}:${number ?? '-'}`
}

/**
 * 一覧にメッセージを 1 つ足した新しい一覧を返す(元の配列は変えない)。
 * 新しいコントロールは末尾に足す。触った順に並ぶほうが、利用者が名前を付けやすい。
 */
export function applyMidiMessage(
  list: ReadonlyArray<LearnedControl>,
  msg: ParsedMidiMessage,
  now: number,
): Array<LearnedControl> {
  const id = learnedId(msg.channel, msg.kind, msg.number)
  const index = list.findIndex((c) => c.id === id)
  if (index < 0) {
    if (list.length >= MAX_LEARNED_CONTROLS) return [...list]
    return [
      ...list,
      {
        id,
        channel: msg.channel,
        kind: msg.kind,
        number: msg.number,
        min: msg.value,
        max: msg.value,
        values: msg.kind === 'pitchBend' ? [] : [msg.value],
        count: 1,
        name: '',
        lastAt: now,
      },
    ]
  }
  const prev = list[index]
  const values =
    msg.kind === 'pitchBend' || prev.values.includes(msg.value)
      ? prev.values
      : [...prev.values, msg.value].toSorted((a, b) => a - b)
  const next: LearnedControl = {
    ...prev,
    min: Math.min(prev.min, msg.value),
    max: Math.max(prev.max, msg.value),
    values,
    count: prev.count + 1,
    lastAt: now,
  }
  return list.map((c, i) => (i === index ? next : c))
}

const inRange = (v: number, lo: number, hi: number) => v >= lo && v <= hi

/**
 * 見えた値からコントロールの種類を推定する。
 *
 * - Note: ボタン(パッドのベロシティも含めて button として扱う)。
 * - PitchBend: フェーダー(タッチストリップやピッチフェーダー)。
 * - CC:
 *   - 0 と 127(またはどちらか片方と 0)だけ → button。127 だけしか来ない
 *     (離したときに何も送らない)ボタンも button とする。
 *   - 値が 01h〜0Fh / 71h〜7Fh だけで、同じ値が繰り返し届く → 相対値のエンコーダー(7Fh/01h)。
 *     ジョグや無限ノブは 1 クリックごとに同じ値を送る。フェーダーをゆっくり動かすと
 *     毎回違う値になるので、「繰り返し」で見分ける。
 *   - 値が 31h〜3Fh / 41h〜4Fh だけで、繰り返しがある → 相対値のエンコーダー(3Fh/41h)。
 *     40h(64)を通らないことも条件にする(中央付近で動かしたフェーダーと区別するため)。
 *   - それ以外で 5 通り以上の値が見えた → fader(ノブも含む)。
 *   - 値が少なすぎて決められなければ unknown。
 */
export function guessControl(c: LearnedControl): GuessedControl {
  if (c.kind === 'note') return 'button'
  if (c.kind === 'pitchBend') return 'fader'
  const vs = c.values
  if (vs.length === 0) return 'unknown'
  if (vs.every((v) => v === 0 || v === 127)) return 'button'
  const repeated = c.count >= 3 && c.count >= vs.length * 2
  if (
    repeated &&
    vs.every((v) => inRange(v, 1, 15) || inRange(v, 113, 127)) &&
    !vs.includes(0)
  ) {
    return 'encoder-7f01'
  }
  if (
    repeated &&
    vs.every((v) => inRange(v, 49, 63) || inRange(v, 65, 79)) &&
    vs.length <= 8
  ) {
    return 'encoder-3f41'
  }
  if (vs.length === 2 && vs.includes(0)) return 'button'
  if (vs.length >= 5) return 'fader'
  return 'unknown'
}

export const GUESS_LABELS: Record<GuessedControl, string> = {
  button: 'ボタン',
  fader: 'フェーダー / ノブ',
  'encoder-7f01': 'エンコーダー(7Fh/01h)',
  'encoder-3f41': 'エンコーダー(3Fh/41h)',
  unknown: 'まだ不明',
}

/** 画面と AI 向けの短い表記。「ch1 CC 16」「ch10 Note 36」「ch1 PitchBend」 */
export function formatLearnedAddress(c: LearnedControl): string {
  if (c.kind === 'pitchBend') return `ch${c.channel} PitchBend`
  return `ch${c.channel} ${c.kind === 'cc' ? 'CC' : 'Note'} ${c.number}`
}

/** 中間 JSON の midi と同じ形(AI がそのまま書き写せるように) */
export function learnedMidiJson(c: LearnedControl): string {
  if (c.kind === 'pitchBend') {
    return `{ "channel": ${c.channel}, "pitchBend": true }`
  }
  return `{ "channel": ${c.channel}, "${c.kind}": ${c.number} }`
}

/** 見えた値の範囲の表記。「0〜127(12 通り)」「0 / 127」 */
export function formatValueRange(c: LearnedControl): string {
  if (c.kind === 'pitchBend' || c.values.length === 0) {
    return c.min === c.max ? `${c.min}` : `${c.min}〜${c.max}`
  }
  if (c.values.length <= 4) return c.values.join(' / ')
  return `${c.min}〜${c.max}(${c.values.length} 通り)`
}
