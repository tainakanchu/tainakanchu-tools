/**
 * `DeviceIO.Config.Controller` のバイナリ(DIOM ツリー)のコーデック。
 *
 * 形式(実ファイルで確認したもの。出典は NOTICE の strubix/tsi-forge
 * .agent/format-spec.md と ivanz/TraktorMappingFileFormat):
 *
 * ```
 * DIOM { DIOI(u32=1), DEVS(u32 デバイス数, DEVI*) }
 * DEVI: wstring デバイス名("Generic MIDI" など) + DDAT
 * DDAT { DDIF(u32 デバイスの対象デッキ) DDIV(wstring バージョン + u32 リビジョン)
 *        DDIC(wstring コメント) DDPT(wstring 入力ポート, wstring 出力ポート)
 *        DDDC { DDCI(u32 個数, DCDT*), DDCO(u32 個数, DCDT*) }
 *        DDCB { CMAS(u32 個数, CMAI*), DCBM(u32 個数, DCBM*) }
 *        DVST(20 バイト。古い Traktor 1.x の書き出しには無い) }
 * DCDT: wstring "Ch01.CC.000" + i32 種別(7=入力/8=出力) + f32 最小 + f32 最大
 *       + i32 エンコーダーモード(1=7Fh/01h, 0=3Fh/41h) + i32 コントロール ID(-1)
 * CMAI: i32 バインディング ID + i32 方向(0=In/1=Out) + i32 コマンド ID + CMAD
 * DCBM(子): i32 バインディング ID + wstring "Ch01.CC.016"
 * ```
 *
 * 設計判断:
 * - **decode → encode でバイト単位に戻ることを最優先にする。** 既存の設定ファイルを
 *   読んで一部だけ書き換える用途(後工程)で、触っていないデバイスが 1 バイトでも
 *   変わると Traktor が設定ごと読めなくなる危険がある。そのため
 *   - 知らないタグのフレームは本体をバイト列のまま持ち、元の順序で書き戻す。
 *   - 知っているタグでも、想定と違う形(余りバイトがある、子の並びが違う)なら
 *     解釈を諦めて丸ごとバイト列で持つ(`raw`)。
 *   - CMAD のコメント以降は「あるだけの u32 語」として読み、規定より短い古い形式や
 *     長い未知の形式でも語数と余りバイトを保持する。
 * - 値の解釈(ボタンかフェーダーか、ターゲットが何か)はここではしない。
 *   settings.ts と convert 系に任せる。ここは「形」だけを扱う。
 */

import {
  ByteReader,
  ByteWriter,
  TsiFormatError,
  bitsToFloat,
  floatToBits,
  readFrameHeader,
} from './binary'

/** 解釈しなかったフレーム。本体のバイト列をそのまま持つ */
export interface RawFrame {
  tag: string
  body: Uint8Array
}

export interface MidiDefinition {
  /** "Ch01.CC.000" / "Ch01.Note.C#3" / "Ch01.PitchBend" / "Ch01.CC.034+Ch01.CC.002" */
  name: string
  /** 7 = 入力、8 = 出力(Generic MIDI の場合) */
  controlType: number
  /** f32 のビット列 */
  minBits: number
  /** f32 のビット列(127.0 / 16383.0) */
  maxBits: number
  /** 1 = 7Fh/01h, 0 = 3Fh/41h */
  encoderMode: number
  /** NI 製デバイス以外は -1 */
  controlId: number
  /** 規定の 5 語のあとに余りがあった場合のバイト列(実データでは常に空) */
  extra?: Uint8Array
}

export interface MidiBinding {
  bindingId: number
  name: string
  extra?: Uint8Array
}

export interface Condition {
  /** 0 = 条件なし。2548..2555 = Modifier #1..#8。それ以外は出力系コマンドの ID */
  id: number
  target: number
  /** 4 バイトの値(多くは int32) */
  valueBits: number
}

/**
 * CMAD(マッピング 1 件の設定)。フィールドの並びはファイル上の順序と同じ。
 * 末尾側のフィールドは古い形式では欠けることがあるので、`wordCount` で
 * 実際にあった語数を覚えておく(17 = Generic MIDI の完全な形、16 = NI 製デバイス)。
 */
export interface MappingSettings {
  deviceType: number
  controlType: number
  interaction: number
  target: number
  autoRepeat: boolean
  invert: boolean
  softTakeover: boolean
  rotarySensitivity: number
  rotaryAcceleration: number
  hasValueUI: boolean
  valueUIType: number
  setValueBits: number
  comment: string
  conditions: [Condition, Condition]
  ledMinType: number
  ledMinBits: number
  ledMaxType: number
  ledMaxBits: number
  ledMidiMin: number
  ledMidiMax: number
  ledInvert: boolean
  ledBlend: boolean
  /** 値の型をもう一度持つ語(意味は未確定)。実データでは valueUIType とほぼ一致する */
  valueUIType2: number
  /** f32 のビット列。int 型のコマンドでは生の 1 が入っていることが多い */
  resolutionBits: number
  useFactoryMap: boolean
  /** コメントのあとに実際にあった u32 語の数(最大 17) */
  wordCount: number
  /** 17 語より後ろにあったバイト列 */
  trailing: Uint8Array
  /** 先頭 12 語の真偽値フィールドに 0/1 以外の値があったときの生値 */
  rawFlags?: Partial<Record<FlagField, number>>
}

type FlagField =
  | 'autoRepeat'
  | 'invert'
  | 'softTakeover'
  | 'hasValueUI'
  | 'ledInvert'
  | 'ledBlend'
  | 'useFactoryMap'

export interface TsiMapping {
  bindingId: number
  /** 0 = In, 1 = Out */
  direction: number
  commandId: number
  settings: MappingSettings
  /** CMAD フレームの後ろに余りがあった場合 */
  extra?: Uint8Array
}

export interface DeviceVersion {
  text: string
  /** DDIV の文字列のあとの u32。書き出すたびに増えるリビジョン番号らしい */
  revision: number | null
  extra: Uint8Array
}

export interface MidiDefinitionSet {
  in: Array<MidiDefinition>
  out: Array<MidiDefinition>
}

export interface CommandBindings {
  mappings: Array<TsiMapping>
  bindings: Array<MidiBinding>
}

/**
 * DDAT の中身。知っているフレームは型付きのフィールドに、知らないフレームは raw に入る。
 * `order` に元の並び(タグ)を持ち、書き出しはこの順で行う。
 */
export interface TsiDevice {
  /** "Generic MIDI" や "Traktor.Kontrol S2 MK3" */
  name: string
  order: Array<string>
  /** DDIF。0 = Focus, 1..4 = Deck A..D(推定。実データの命名と整合する) */
  deviceTarget?: number
  version?: DeviceVersion
  comment?: string
  ports?: { in: string; out: string }
  definitions?: MidiDefinitionSet
  commands?: CommandBindings
  /** 解釈しなかった(できなかった)フレームの本体。タグ → 本体 */
  raw: Map<string, Uint8Array>
  /** DEVI の中で DDAT のあとに続いていたフレーム(実データでは無い) */
  trailingFrames?: Array<RawFrame>
}

export interface ControllerConfig {
  /** DIOM 直下のフレームの並び。DEVS の位置は 'DEVS' で表す */
  order: Array<string>
  raw: Map<string, Uint8Array>
  devices: Array<TsiDevice>
}

// ---------------------------------------------------------------------------
// decode
// ---------------------------------------------------------------------------

function readChildren(
  r: ByteReader,
  start: number,
  end: number,
): Array<{ tag: string; start: number; end: number }> {
  const out: Array<{ tag: string; start: number; end: number }> = []
  r.pos = start
  while (r.pos < end) {
    const f = readFrameHeader(r)
    if (f.end > end)
      throw new TsiFormatError(`フレーム ${f.tag} が親の範囲を超えています`)
    out.push(f)
    r.pos = f.end
  }
  return out
}

function readFlag(
  v: number,
  field: FlagField,
  rawFlags: Partial<Record<FlagField, number>>,
): boolean {
  if (v !== 0 && v !== 1) rawFlags[field] = v
  return v !== 0
}

export function decodeMappingSettings(
  bytes: Uint8Array,
  start: number,
  end: number,
): MappingSettings {
  const r = new ByteReader(bytes, start, end)
  const rawFlags: Partial<Record<FlagField, number>> = {}
  const deviceType = r.i32()
  const controlType = r.i32()
  const interaction = r.i32()
  const target = r.i32()
  const autoRepeat = readFlag(r.u32(), 'autoRepeat', rawFlags)
  const invert = readFlag(r.u32(), 'invert', rawFlags)
  const softTakeover = readFlag(r.u32(), 'softTakeover', rawFlags)
  const rotarySensitivity = bitsToFloat(r.u32())
  const rotaryAcceleration = bitsToFloat(r.u32())
  const hasValueUI = readFlag(r.u32(), 'hasValueUI', rawFlags)
  const valueUIType = r.i32()
  const setValueBits = r.u32()
  const comment = r.wstr()

  const words: Array<number> = []
  while (r.remaining >= 4 && words.length < 17) words.push(r.u32())
  const trailing = r.rest().slice()
  const w = (i: number): number => words[i] ?? 0

  const s: MappingSettings = {
    deviceType,
    controlType,
    interaction,
    target,
    autoRepeat,
    invert,
    softTakeover,
    rotarySensitivity,
    rotaryAcceleration,
    hasValueUI,
    valueUIType,
    setValueBits,
    comment,
    conditions: [
      { id: w(0) | 0, target: w(1) | 0, valueBits: w(2) },
      { id: w(3) | 0, target: w(4) | 0, valueBits: w(5) },
    ],
    ledMinType: w(6) | 0,
    ledMinBits: w(7),
    ledMaxType: w(8) | 0,
    ledMaxBits: w(9),
    ledMidiMin: w(10) | 0,
    ledMidiMax: w(11) | 0,
    ledInvert: readFlag(w(12), 'ledInvert', rawFlags),
    ledBlend: readFlag(w(13), 'ledBlend', rawFlags),
    valueUIType2: w(14) | 0,
    resolutionBits: w(15),
    useFactoryMap: readFlag(w(16), 'useFactoryMap', rawFlags),
    wordCount: words.length,
    trailing,
  }
  if (Object.keys(rawFlags).length > 0) s.rawFlags = rawFlags
  return s
}

function flag(s: MappingSettings, field: FlagField): number {
  const raw = s.rawFlags?.[field]
  if (raw !== undefined && s[field] === (raw !== 0)) return raw
  return s[field] ? 1 : 0
}

export function encodeMappingSettings(w: ByteWriter, s: MappingSettings): void {
  w.frame('CMAD', (b) => {
    b.i32(s.deviceType)
    b.i32(s.controlType)
    b.i32(s.interaction)
    b.i32(s.target)
    b.u32(flag(s, 'autoRepeat'))
    b.u32(flag(s, 'invert'))
    b.u32(flag(s, 'softTakeover'))
    b.u32(floatToBits(s.rotarySensitivity))
    b.u32(floatToBits(s.rotaryAcceleration))
    b.u32(flag(s, 'hasValueUI'))
    b.i32(s.valueUIType)
    b.u32(s.setValueBits)
    b.wstr(s.comment)
    const words = [
      s.conditions[0].id,
      s.conditions[0].target,
      s.conditions[0].valueBits,
      s.conditions[1].id,
      s.conditions[1].target,
      s.conditions[1].valueBits,
      s.ledMinType,
      s.ledMinBits,
      s.ledMaxType,
      s.ledMaxBits,
      s.ledMidiMin,
      s.ledMidiMax,
      flag(s, 'ledInvert'),
      flag(s, 'ledBlend'),
      s.valueUIType2,
      s.resolutionBits,
      flag(s, 'useFactoryMap'),
    ]
    for (let i = 0; i < s.wordCount; i++) b.u32(words[i])
    b.bytes(s.trailing)
  })
}

function decodeDefinitionList(
  r: ByteReader,
  start: number,
  end: number,
): Array<MidiDefinition> | null {
  r.pos = start
  const count = r.u32()
  const kids = readChildren(r, start + 4, end)
  if (kids.length !== count || kids.some((k) => k.tag !== 'DCDT')) return null
  const defs: Array<MidiDefinition> = []
  for (let i = 0; i < kids.length; i++) {
    const k = kids[i]
    const dr = new ByteReader(r.bytes, k.start, k.end)
    const d: MidiDefinition = {
      name: dr.wstr(),
      controlType: dr.i32(),
      minBits: dr.u32(),
      maxBits: dr.u32(),
      encoderMode: dr.i32(),
      controlId: dr.i32(),
    }
    if (dr.remaining > 0) d.extra = dr.rest().slice()
    defs[i] = d
  }
  return defs
}

function decodeDefinitions(
  bytes: Uint8Array,
  start: number,
  end: number,
): MidiDefinitionSet | null {
  const r = new ByteReader(bytes)
  const kids = readChildren(r, start, end)
  if (kids.length !== 2 || kids[0].tag !== 'DDCI' || kids[1].tag !== 'DDCO') {
    return null
  }
  const inDefs = decodeDefinitionList(r, kids[0].start, kids[0].end)
  const outDefs = decodeDefinitionList(r, kids[1].start, kids[1].end)
  if (!inDefs || !outDefs) return null
  return { in: inDefs, out: outDefs }
}

function decodeCommandBindings(
  bytes: Uint8Array,
  start: number,
  end: number,
): CommandBindings | null {
  const r = new ByteReader(bytes)
  const kids = readChildren(r, start, end)
  if (kids.length !== 2 || kids[0].tag !== 'CMAS' || kids[1].tag !== 'DCBM') {
    return null
  }
  const [cmas, dcbm] = kids

  r.pos = cmas.start
  const mapCount = r.u32()
  const cmai = readChildren(r, cmas.start + 4, cmas.end)
  if (cmai.length !== mapCount || cmai.some((k) => k.tag !== 'CMAI'))
    return null
  const mappings: Array<TsiMapping> = []
  for (const k of cmai) {
    const mr = new ByteReader(bytes, k.start, k.end)
    const bindingId = mr.i32()
    const direction = mr.i32()
    const commandId = mr.i32()
    const cmad = readFrameHeader(mr)
    if (cmad.tag !== 'CMAD') return null
    const settings = decodeMappingSettings(bytes, cmad.start, cmad.end)
    mr.pos = cmad.end
    const m: TsiMapping = { bindingId, direction, commandId, settings }
    if (mr.remaining > 0) m.extra = mr.rest().slice()
    mappings.push(m)
  }

  r.pos = dcbm.start
  const bindCount = r.u32()
  const items = readChildren(r, dcbm.start + 4, dcbm.end)
  if (items.length !== bindCount || items.some((k) => k.tag !== 'DCBM'))
    return null
  const bindings: Array<MidiBinding> = []
  for (const k of items) {
    const br = new ByteReader(bytes, k.start, k.end)
    const b: MidiBinding = { bindingId: br.i32(), name: br.wstr() }
    if (br.remaining > 0) b.extra = br.rest().slice()
    bindings.push(b)
  }
  return { mappings, bindings }
}

function decodeDevice(
  bytes: Uint8Array,
  start: number,
  end: number,
): TsiDevice {
  const r = new ByteReader(bytes, start, end)
  const name = r.wstr()
  const devKids = readChildren(r, r.pos, end)
  if (devKids.length === 0 || devKids[0].tag !== 'DDAT') {
    throw new TsiFormatError(`デバイス "${name}" に DDAT がありません`)
  }
  const ddat = devKids[0]
  const dev: TsiDevice = { name, order: [], raw: new Map() }
  if (devKids.length > 1) {
    dev.trailingFrames = devKids
      .slice(1)
      .map((k) => ({ tag: k.tag, body: bytes.slice(k.start, k.end) }))
  }

  for (const k of readChildren(r, ddat.start, ddat.end)) {
    if (dev.order.includes(k.tag)) {
      throw new TsiFormatError(`デバイス "${name}" に ${k.tag} が 2 つあります`)
    }
    dev.order.push(k.tag)
    let parsed = false
    const fr = new ByteReader(bytes, k.start, k.end)
    switch (k.tag) {
      case 'DDIF':
        if (k.end - k.start === 4) {
          dev.deviceTarget = fr.i32()
          parsed = true
        }
        break
      case 'DDIV': {
        const text = fr.wstr()
        const revision = fr.remaining >= 4 ? fr.u32() : null
        dev.version = { text, revision, extra: fr.rest().slice() }
        parsed = true
        break
      }
      case 'DDIC': {
        const comment = fr.wstr()
        if (fr.remaining === 0) {
          dev.comment = comment
          parsed = true
        }
        break
      }
      case 'DDPT': {
        const inPort = fr.wstr()
        const outPort = fr.wstr()
        if (fr.remaining === 0) {
          dev.ports = { in: inPort, out: outPort }
          parsed = true
        }
        break
      }
      case 'DDDC': {
        const defs = decodeDefinitions(bytes, k.start, k.end)
        if (defs) {
          dev.definitions = defs
          parsed = true
        }
        break
      }
      case 'DDCB': {
        const cb = decodeCommandBindings(bytes, k.start, k.end)
        if (cb) {
          dev.commands = cb
          parsed = true
        }
        break
      }
      default:
        break
    }
    if (!parsed) dev.raw.set(k.tag, bytes.slice(k.start, k.end))
  }
  return dev
}

/** Base64 を解いたあとのバイト列(DIOM から始まる)を読む */
export function decodeControllerConfig(bytes: Uint8Array): ControllerConfig {
  const r = new ByteReader(bytes)
  const root = readFrameHeader(r)
  if (root.tag !== 'DIOM') {
    throw new TsiFormatError(`先頭が DIOM ではありません(${root.tag})`)
  }
  if (root.end !== bytes.length) {
    throw new TsiFormatError('DIOM のあとに余計なデータがあります')
  }
  const cfg: ControllerConfig = { order: [], raw: new Map(), devices: [] }
  for (const k of readChildren(r, root.start, root.end)) {
    cfg.order.push(k.tag)
    if (k.tag === 'DEVS') {
      r.pos = k.start
      const count = r.u32()
      const devs = readChildren(r, k.start + 4, k.end)
      if (devs.length !== count || devs.some((d) => d.tag !== 'DEVI')) {
        throw new TsiFormatError('DEVS のデバイス数と中身が一致しません')
      }
      cfg.devices = devs.map((d) => decodeDevice(bytes, d.start, d.end))
    } else {
      cfg.raw.set(k.tag, bytes.slice(k.start, k.end))
    }
  }
  return cfg
}

// ---------------------------------------------------------------------------
// encode
// ---------------------------------------------------------------------------

function encodeDefinitionList(
  w: ByteWriter,
  tag: string,
  defs: Array<MidiDefinition>,
): void {
  w.frame(tag, (b) => {
    b.u32(defs.length)
    for (const d of defs) {
      b.frame('DCDT', (x) => {
        x.wstr(d.name)
        x.i32(d.controlType)
        x.u32(d.minBits)
        x.u32(d.maxBits)
        x.i32(d.encoderMode)
        x.i32(d.controlId)
        if (d.extra) x.bytes(d.extra)
      })
    }
  })
}

export function encodeDefinitions(
  w: ByteWriter,
  defs: MidiDefinitionSet,
): void {
  w.frame('DDDC', (b) => {
    encodeDefinitionList(b, 'DDCI', defs.in)
    encodeDefinitionList(b, 'DDCO', defs.out)
  })
}

function encodeCommandBindings(w: ByteWriter, cb: CommandBindings): void {
  w.frame('DDCB', (b) => {
    b.frame('CMAS', (x) => {
      x.u32(cb.mappings.length)
      for (const m of cb.mappings) {
        x.frame('CMAI', (y) => {
          y.i32(m.bindingId)
          y.i32(m.direction)
          y.i32(m.commandId)
          encodeMappingSettings(y, m.settings)
          if (m.extra) y.bytes(m.extra)
        })
      }
    })
    b.frame('DCBM', (x) => {
      x.u32(cb.bindings.length)
      for (const bd of cb.bindings) {
        x.frame('DCBM', (y) => {
          y.i32(bd.bindingId)
          y.wstr(bd.name)
          if (bd.extra) y.bytes(bd.extra)
        })
      }
    })
  })
}

function encodeDevice(w: ByteWriter, dev: TsiDevice): void {
  w.frame('DEVI', (b) => {
    b.wstr(dev.name)
    b.frame('DDAT', (d) => {
      for (const tag of dev.order) {
        const raw = dev.raw.get(tag)
        if (raw) {
          d.frame(tag, (x) => x.bytes(raw))
          continue
        }
        switch (tag) {
          case 'DDIF':
            if (dev.deviceTarget === undefined) break
            d.frame(tag, (x) => x.i32(dev.deviceTarget ?? 0))
            break
          case 'DDIV': {
            const v = dev.version
            if (!v) break
            d.frame(tag, (x) => {
              x.wstr(v.text)
              if (v.revision !== null) x.u32(v.revision)
              x.bytes(v.extra)
            })
            break
          }
          case 'DDIC':
            if (dev.comment === undefined) break
            d.frame(tag, (x) => x.wstr(dev.comment ?? ''))
            break
          case 'DDPT': {
            const p = dev.ports
            if (!p) break
            d.frame(tag, (x) => x.wstr(p.in).wstr(p.out))
            break
          }
          case 'DDDC':
            if (dev.definitions) encodeDefinitions(d, dev.definitions)
            break
          case 'DDCB':
            if (dev.commands) encodeCommandBindings(d, dev.commands)
            break
          default:
            throw new TsiFormatError(
              `デバイス "${dev.name}" の ${tag} の中身がありません`,
            )
        }
      }
    })
    for (const f of dev.trailingFrames ?? [])
      b.frame(f.tag, (x) => x.bytes(f.body))
  })
}

export function encodeControllerConfig(cfg: ControllerConfig): Uint8Array {
  const w = new ByteWriter(1 << 16)
  w.frame('DIOM', (b) => {
    for (const tag of cfg.order) {
      if (tag === 'DEVS') {
        b.frame('DEVS', (x) => {
          x.u32(cfg.devices.length)
          for (const dev of cfg.devices) encodeDevice(x, dev)
        })
        continue
      }
      const raw = cfg.raw.get(tag)
      if (!raw) throw new TsiFormatError(`DIOM の ${tag} の中身がありません`)
      b.frame(tag, (x) => x.bytes(raw))
    }
  })
  return w.toBytes()
}

/** デバイス 1 台だけをバイト列にする(バイト一致の検証用) */
export function encodeDevice1(dev: TsiDevice): Uint8Array {
  const w = new ByteWriter(1 << 16)
  encodeDevice(w, dev)
  return w.toBytes()
}
