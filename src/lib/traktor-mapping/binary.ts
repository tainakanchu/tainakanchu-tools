/**
 * TSI バイナリの読み書きに使う最小限のプリミティブ。
 *
 * 設計判断:
 * - DOM にも Node の Buffer にも依存しない。Uint8Array と DataView だけで書く。
 *   後工程の UI はブラウザで動き、テストは Node で動くので、どちらにも無い前提に立つ。
 * - 形式はすべてビッグエンディアン。フレームは「4 バイトの ASCII タグ + u32 の本体長 +
 *   本体」で、本体長はヘッダの 8 バイトを含まない。文字列は「u32 の文字数(UTF-16 の
 *   コード単位数) + UTF-16BE」で、終端の NUL は無い。
 *   (strubix/tsi-forge の .agent/format-spec.md と実ファイルで確認した)
 * - float は値ではなくビット列(u32)のまま運べるようにしておく。CMAD には
 *   「コマンドによって int だったり float だったりする 4 バイト」があり、
 *   float として読み書きすると NaN のペイロードなどで元のバイト列に戻らない。
 * - Base64 も自前で持つ。atob/btoa は 12MB 級の設定ファイルでは文字列連結が重く、
 *   Node と ブラウザで挙動を揃える手間も要らなくなる。
 */

const textDecoder = new TextDecoder('utf-8')

export class TsiFormatError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'TsiFormatError'
  }
}

export class ByteReader {
  readonly bytes: Uint8Array
  readonly view: DataView
  pos: number
  readonly end: number

  constructor(bytes: Uint8Array, start = 0, end = bytes.length) {
    this.bytes = bytes
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    this.pos = start
    this.end = end
  }

  get remaining(): number {
    return this.end - this.pos
  }

  private need(n: number): void {
    if (this.pos + n > this.end) {
      throw new TsiFormatError(
        `データが途中で終わっています(位置 ${this.pos} で ${n} バイト必要、残り ${this.end - this.pos} バイト)`,
      )
    }
  }

  u32(): number {
    this.need(4)
    const v = this.view.getUint32(this.pos)
    this.pos += 4
    return v
  }

  i32(): number {
    this.need(4)
    const v = this.view.getInt32(this.pos)
    this.pos += 4
    return v
  }

  tag(): string {
    this.need(4)
    const b = this.bytes
    const p = this.pos
    this.pos += 4
    return String.fromCharCode(b[p], b[p + 1], b[p + 2], b[p + 3])
  }

  take(n: number): Uint8Array {
    this.need(n)
    const out = this.bytes.subarray(this.pos, this.pos + n)
    this.pos += n
    return out
  }

  rest(): Uint8Array {
    return this.take(this.end - this.pos)
  }

  wstr(): string {
    const n = this.u32()
    this.need(n * 2)
    let s = ''
    // 長い文字列(コメントに JSON を詰めたツールもある)でも引数上限に当たらないよう分割する
    for (let i = 0; i < n; i += 4096) {
      const len = Math.min(4096, n - i)
      const codes: Array<number> = Array.from({ length: len }, () => 0)
      for (let j = 0; j < len; j++) {
        codes[j] = this.view.getUint16(this.pos + (i + j) * 2)
      }
      s += String.fromCharCode(...codes)
    }
    this.pos += n * 2
    return s
  }
}

export class ByteWriter {
  private buf: Uint8Array
  private view: DataView
  private len = 0

  constructor(initial = 256) {
    this.buf = new Uint8Array(initial)
    this.view = new DataView(this.buf.buffer)
  }

  private grow(n: number): void {
    if (this.len + n <= this.buf.length) return
    let size = this.buf.length * 2
    while (size < this.len + n) size *= 2
    const next = new Uint8Array(size)
    next.set(this.buf.subarray(0, this.len))
    this.buf = next
    this.view = new DataView(next.buffer)
  }

  get length(): number {
    return this.len
  }

  u32(v: number): this {
    this.grow(4)
    this.view.setUint32(this.len, v >>> 0)
    this.len += 4
    return this
  }

  i32(v: number): this {
    this.grow(4)
    this.view.setInt32(this.len, v | 0)
    this.len += 4
    return this
  }

  tag(t: string): this {
    if (t.length !== 4) throw new TsiFormatError(`タグは 4 文字です: "${t}"`)
    this.grow(4)
    for (let i = 0; i < 4; i++) this.buf[this.len + i] = t.charCodeAt(i) & 0xff
    this.len += 4
    return this
  }

  bytes(b: Uint8Array): this {
    this.grow(b.length)
    this.buf.set(b, this.len)
    this.len += b.length
    return this
  }

  wstr(s: string): this {
    this.u32(s.length)
    this.grow(s.length * 2)
    for (let i = 0; i < s.length; i++) {
      this.view.setUint16(this.len + i * 2, s.charCodeAt(i))
    }
    this.len += s.length * 2
    return this
  }

  /** フレーム 1 個を書く。本体は fill の中で書く(長さは後から埋める) */
  frame(tag: string, fill: (w: this) => void): this {
    this.tag(tag)
    const sizeAt = this.len
    this.u32(0)
    const start = this.len
    fill(this)
    this.view.setUint32(sizeAt, this.len - start)
    return this
  }

  toBytes(): Uint8Array {
    return this.buf.slice(0, this.len)
  }
}

/** フレームを 1 個読む。タグと本体の範囲を返し、reader は次のフレームへ進む */
export function readFrameHeader(r: ByteReader): {
  tag: string
  start: number
  end: number
} {
  const tag = r.tag()
  const size = r.u32()
  const start = r.pos
  const end = start + size
  if (end > r.end) {
    throw new TsiFormatError(
      `フレーム ${tag} の長さ(${size})がデータの残りを超えています`,
    )
  }
  return { tag, start, end }
}

export function floatToBits(v: number): number {
  const dv = new DataView(new ArrayBuffer(4))
  dv.setFloat32(0, v)
  return dv.getUint32(0)
}

export function bitsToFloat(bits: number): number {
  const dv = new DataView(new ArrayBuffer(4))
  dv.setUint32(0, bits >>> 0)
  return dv.getFloat32(0)
}

/** u32 のビット列を符号付き int32 として読む */
export function bitsToInt(bits: number): number {
  return bits | 0
}

export function intToBits(v: number): number {
  return v >>> 0
}

/** float32 で表せる最も近い値に丸める(JSON に出す値を 0.1 のように読みやすくする) */
export function roundFloat32(v: number): number {
  const f = Math.fround(v)
  for (let digits = 1; digits <= 9; digits++) {
    const candidate = Number(f.toPrecision(digits))
    if (Math.fround(candidate) === f) return candidate
  }
  return f
}

export function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false
  return true
}

// ---------------------------------------------------------------------------
// Base64
// ---------------------------------------------------------------------------

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
const B64_LOOKUP = (() => {
  const t = new Int16Array(128).fill(-1)
  for (let i = 0; i < B64.length; i++) t[B64.charCodeAt(i)] = i
  return t
})()

export function base64Encode(bytes: Uint8Array): string {
  const parts: Array<string> = []
  const CHUNK = 3 * 8192
  for (let off = 0; off < bytes.length; off += CHUNK) {
    const end = Math.min(off + CHUNK, bytes.length)
    let s = ''
    let i = off
    for (; i + 2 < end; i += 3) {
      const n = (bytes[i] << 16) | (bytes[i + 1] << 8) | bytes[i + 2]
      s +=
        B64[(n >> 18) & 63] +
        B64[(n >> 12) & 63] +
        B64[(n >> 6) & 63] +
        B64[n & 63]
    }
    if (i < end) {
      const rem = end - i
      const n = (bytes[i] << 16) | (rem === 2 ? bytes[i + 1] << 8 : 0)
      s += B64[(n >> 18) & 63] + B64[(n >> 12) & 63]
      s += rem === 2 ? B64[(n >> 6) & 63] + '=' : '=='
    }
    parts.push(s)
  }
  return parts.join('')
}

export function base64Decode(text: string): Uint8Array {
  // 整形された XML では値の途中に改行や空白が入ることがある
  const clean = text.replace(/[\s]/g, '')
  const padding = clean.endsWith('==') ? 2 : clean.endsWith('=') ? 1 : 0
  const outLen = Math.floor((clean.length * 3) / 4) - padding
  const out = new Uint8Array(Math.max(0, outLen))
  let o = 0
  for (let i = 0; i < clean.length; i += 4) {
    let n = 0
    for (let j = 0; j < 4; j++) {
      const c = clean.charCodeAt(i + j)
      const v = c === 61 /* = */ || Number.isNaN(c) ? 0 : B64_LOOKUP[c]
      if (v < 0)
        throw new TsiFormatError('Base64 として読めない文字が含まれています')
      n = (n << 6) | v
    }
    if (o < outLen) out[o++] = (n >> 16) & 255
    if (o < outLen) out[o++] = (n >> 8) & 255
    if (o < outLen) out[o++] = n & 255
  }
  return out
}

export function utf8Decode(bytes: Uint8Array): string {
  return textDecoder.decode(bytes)
}
