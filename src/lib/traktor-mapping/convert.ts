/**
 * 中間 JSON ⇄ TSI の変換。
 *
 * 設計判断:
 * - JSON → TSI は「Controller Manager で Generic MIDI を Add して、マッピングを
 *   Add In していった直後」のファイルを目指す。ヘッダーは Traktor 4 の実ファイル
 *   (DDIV "4.0.2 13")に合わせ、DDDC は既定の 4112 件 + エンコーダーモードの上書き +
 *   14 bit CC の追加分をコードで組み立てる(midi.ts)。
 * - binding ID は 0 から順に振る。実データの ID は飛び飛びだが、Traktor は読み込み時に
 *   CMAI と DCBM の ID の対応しか見ていない(どの実ファイルも 1 マッピング 1 バインディング)。
 * - TSI → JSON は「AI に読ませて直させる」用途なので、既定値と同じ項目は書かない。
 *   ただし入力の control / interaction / target は既定の推定に頼らず必ず書く
 *   (書かないと再変換したときに推定が変わりうるため)。
 * - JSON で表せない設定(古い形式の CMAD、条件のターゲットの異常値、LED の型の食い違い、
 *   既定の位置から動かされた MIDI 定義など)は warnings に出す。件数が多くなりがちなので
 *   同じ種類はまとめて「他 N 件」とする。
 * - NI 製コントローラー(Traktor.Kontrol 系など)はコントロール名が MIDI ではないので
 *   JSON にできない。listTsiDevices で種類を返し、tsiToJson ではエラーにする。
 */

import { roundFloat32 } from './binary'
import { commandLabel, getCommand } from './catalog'
import type { TraktorCommand } from './catalog'
import { decodeControllerConfig, encodeControllerConfig } from './codec'
import type {
  ControllerConfig,
  MappingSettings,
  MidiDefinition,
  TsiDevice,
  TsiMapping,
} from './codec'
import {
  extractJsonValue,
  interactionUsesValue,
  validateMappingJson,
} from './json'
import type { Issue, MappingParseResult, ResolvedDocument } from './json'
import {
  DEFINITION_TYPE_IN,
  ENCODER_MODE_7F01,
  buildDefinitions,
  comboDefinition,
  emptyDefinitionSpec,
  extractDefinitionSpec,
  parseMidiAddress,
  standardDefinitions,
} from './midi'
import type { MidiAddress } from './midi'
import type {
  ConditionJson,
  LedJson,
  MappingJsonEntry,
  MappingJsonV1,
} from './schema'
import {
  DEFAULT_ROTARY_ACCELERATION,
  DEVICE_TYPE_GENERIC_MIDI,
  MODIFIER_FIRST_ID,
  MODIFIER_LAST_ID,
  VALUE_TYPE_FLOAT,
  buildMappingSettings,
  controlTypeName,
  decodeResolution,
  decodeValue,
  defaultLedRange,
  defaultResolutionBits,
  defaultRotarySensitivityFor,
  deviceTargetName,
  encodeResolution,
  encoderModeName,
  expectedValueUIType2,
  inferHasValueUI,
  interactionName,
  targetToName,
  valueTypeOf,
} from './settings'
import { buildMappingTsi, extractControllerBlob } from './xml'

/** 新規作成するデバイスの DDIV。Traktor 4.0.2 が書き出した実ファイルと同じ文字列 */
export const NEW_DEVICE_VERSION = '4.0.2 13'
/** DDIV の文字列のあとの u32。実ファイルではデバイスごとにばらばら(意味は未確定) */
export const NEW_DEVICE_REVISION = 1
export const DEFAULT_PORT = 'All Ports'
export const GENERIC_MIDI_DEVICE = 'Generic MIDI'

/** DVST(デバイスの状態)。Generic MIDI では常にこの 20 バイト */
const DVST_GENERIC = Uint8Array.from({ length: 20 }, (_, i) =>
  i === 3 ? 1 : 0,
)
/** DIOI。実データでは常に 1 */
const DIOI_BODY = new Uint8Array([0, 0, 0, 1])

// ---------------------------------------------------------------------------
// JSON → TSI
// ---------------------------------------------------------------------------

/** 検証済みの JSON からデバイス 1 台を組み立てる */
export function buildGenericMidiDevice(doc: ResolvedDocument): TsiDevice {
  const spec = emptyDefinitionSpec()
  const combos: Array<MidiDefinition> = []
  const comboNames = new Set<string>()
  const mappings: Array<TsiMapping> = []
  const bindings: Array<{ bindingId: number; name: string }> = []

  doc.mappings.forEach((m, i) => {
    if (
      m.direction === 'in' &&
      'cc14' in m.midi &&
      !comboNames.has(m.midiName)
    ) {
      comboNames.add(m.midiName)
      combos.push(comboDefinition(m.midiName, 'in'))
    }
    if (m.direction === 'in' && m.encoderMode !== undefined) {
      const combo = combos.find((d) => d.name === m.midiName)
      if (combo) combo.encoderMode = m.encoderMode
      else if (m.encoderMode !== ENCODER_MODE_7F01)
        spec.in.encoderModes.set(m.midiName, m.encoderMode)
    }
    const vt = valueTypeOf(m.command)
    const settings = buildMappingSettings({
      commandId: m.commandId,
      direction: m.direction,
      valueType: vt,
      control: m.control,
      interaction: m.interaction,
      target: m.target,
      value: m.value,
      invert: m.invert,
      softTakeover: m.softTakeover,
      autoRepeat: m.autoRepeat,
      rotarySensitivity:
        m.rotarySensitivity ??
        (m.direction === 'in'
          ? defaultRotarySensitivityFor(m.command, m.control)
          : undefined),
      rotaryAcceleration: m.rotaryAcceleration,
      resolution: m.resolution,
      hasValueUI: inferHasValueUI(
        m.direction,
        m.control,
        m.interaction,
        m.command,
      ),
      conditions: m.conditions,
      led: m.led,
      ledDefault: defaultLedRange(m.command),
      comment: m.comment,
    })
    mappings.push({
      bindingId: i,
      direction: m.direction === 'in' ? 0 : 1,
      commandId: m.commandId,
      settings,
    })
    bindings.push({ bindingId: i, name: m.midiName })
  })
  spec.in.tail = combos

  return {
    name: GENERIC_MIDI_DEVICE,
    order: ['DDIF', 'DDIV', 'DDIC', 'DDPT', 'DDDC', 'DDCB', 'DVST'],
    deviceTarget: doc.deviceTarget,
    version: {
      text: NEW_DEVICE_VERSION,
      revision: NEW_DEVICE_REVISION,
      extra: new Uint8Array(0),
    },
    comment: doc.deviceComment,
    ports: { in: doc.inPort, out: doc.outPort },
    definitions: buildDefinitions(spec),
    commands: { mappings, bindings },
    raw: new Map([['DVST', DVST_GENERIC]]),
  }
}

/** デバイス(複数可)を DIOM にまとめる */
export function buildControllerConfig(
  devices: Array<TsiDevice>,
): ControllerConfig {
  return {
    order: ['DIOI', 'DEVS'],
    raw: new Map([['DIOI', DIOI_BODY]]),
    devices,
  }
}

export interface JsonToTsiResult extends MappingParseResult {
  /** .tsi の中身。読めたマッピングが 1 件も無ければ null */
  tsi: string | null
}

/**
 * 中間 JSON(AI の出力テキストでも、パース済みの値でもよい)を .tsi にする。
 * エラーのあったマッピングを除いて書き出せるときは tsi を返す(ok は false のまま)。
 */
export function jsonToTsi(input: unknown): JsonToTsiResult {
  const value = typeof input === 'string' ? extractJsonValue(input) : input
  if (value === undefined) {
    return {
      ok: false,
      doc: null,
      tsi: null,
      errors: [
        {
          path: '',
          message:
            'JSON が見つかりませんでした。{ "version": 1, "device": {...}, "mappings": [...] } の形の JSON だけを出力してください',
        },
      ],
      warnings: [],
    }
  }
  const v = validateMappingJson(value)
  let tsi: string | null = null
  if (v.resolved && v.resolved.mappings.length > 0) {
    const cfg = buildControllerConfig([buildGenericMidiDevice(v.resolved)])
    tsi = buildMappingTsi(encodeControllerConfig(cfg))
  }
  return { ok: v.ok, doc: v.doc, errors: v.errors, warnings: v.warnings, tsi }
}

// ---------------------------------------------------------------------------
// TSI → JSON
// ---------------------------------------------------------------------------

export interface TsiDeviceSummary {
  index: number
  /** "Generic MIDI" / "Traktor.Kontrol S2 MK3" など */
  name: string
  /** Controller Manager に表示される名前(DDIC) */
  comment: string
  /** JSON にできるか(Generic MIDI で、マッピングを持っている) */
  convertible: boolean
  mappingCount: number
  inPort: string
  outPort: string
  version: string
}

function readConfig(xml: string): ControllerConfig {
  return decodeControllerConfig(extractControllerBlob(xml))
}

function isGenericMidi(dev: TsiDevice): boolean {
  return dev.name === GENERIC_MIDI_DEVICE
}

/** TSI に入っているデバイスの一覧(どれを JSON にするか選ばせる用) */
export function listTsiDevices(xml: string): Array<TsiDeviceSummary> {
  return readConfig(xml).devices.map((d, index) => ({
    index,
    name: d.name,
    comment: d.comment ?? '',
    convertible: isGenericMidi(d) && d.commands !== undefined,
    mappingCount: d.commands?.mappings.length ?? 0,
    inPort: d.ports?.in ?? '',
    outPort: d.ports?.out ?? '',
    version: d.version?.text ?? '',
  }))
}

function listNames(names: Array<string>): string {
  return names.length <= 5
    ? names.join(', ')
    : `${names.slice(0, 5).join(', ')} ほか`
}

/** 同じ種類の注意をまとめる */
class WarningGroups {
  private groups = new Map<string, Array<string>>()
  add(message: string, path: string): void {
    const list = this.groups.get(message)
    if (list) list.push(path)
    else this.groups.set(message, [path])
  }
  toIssues(): Array<Issue> {
    return [...this.groups].map(([message, paths]) => ({
      path: paths[0],
      message:
        paths.length > 1 ? `${message}(他 ${paths.length - 1} 件)` : message,
    }))
  }
}

function toMidiJson(a: MidiAddress): MappingJsonEntry['midi'] {
  if ('cc' in a) return { channel: a.channel, cc: a.cc }
  if ('note' in a) return { channel: a.channel, note: a.note }
  if ('pitchBend' in a) return { channel: a.channel, pitchBend: true }
  return { channel: a.channel, cc14: [a.cc14[0], a.cc14[1]] }
}

function conditionsToJson(
  s: MappingSettings,
  path: string,
  w: WarningGroups,
): Array<ConditionJson | null> | undefined {
  const list: Array<ConditionJson | null> = s.conditions.map((c, i) => {
    if (c.id === 0) {
      if (c.target !== 0 || c.valueBits !== 0) {
        w.add(
          '空の条件枠に値が入っていました。書き出し時には 0 になります',
          `${path}.modifiers[${i}]`,
        )
      }
      return null
    }
    const value = c.valueBits | 0
    if (c.id >= MODIFIER_FIRST_ID && c.id <= MODIFIER_LAST_ID) {
      if (c.target !== 0) {
        w.add(
          'Modifier 条件のターゲットが 0 以外でした。書き出し時には 0 になります',
          `${path}.modifiers[${i}]`,
        )
      }
      return { modifier: c.id - MODIFIER_FIRST_ID + 1, value }
    }
    const cmd = getCommand(c.id)
    const out: ConditionJson = { condition: commandLabel(c.id), value }
    if (cmd?.targetKind === 'global') {
      if (c.target !== 0) {
        w.add(
          '対象を持たないコマンドの条件にターゲットが入っていました。書き出し時には 0 になります',
          `${path}.modifiers[${i}]`,
        )
      }
    } else {
      out.target = targetToName(c.target, cmd?.targetKind ?? null)
    }
    return out
  })
  while (list.length > 0 && list[list.length - 1] === null) list.pop()
  return list.length > 0 ? list : undefined
}

function ledToJson(
  s: MappingSettings,
  cmd: TraktorCommand | undefined,
  path: string,
  w: WarningGroups,
): LedJson | undefined {
  const vt = valueTypeOf(cmd)
  if (s.ledMinType !== vt || s.ledMaxType !== vt) {
    w.add(
      'LED レンジの数値の型がカタログと違います(int と float の食い違い)。値は変換しますが元のビット列とは一致しません',
      `${path}.led`,
    )
  }
  const min = roundFloat32(decodeValue(s.ledMinBits, s.ledMinType))
  const max = roundFloat32(decodeValue(s.ledMaxBits, s.ledMaxType))
  const def = defaultLedRange(cmd)
  const led: LedJson = {}
  if (min !== def.min) led.min = min
  if (max !== def.max) led.max = max
  if (s.ledMidiMin !== 0) led.midiMin = s.ledMidiMin
  if (s.ledMidiMax !== 127) led.midiMax = s.ledMidiMax
  if (s.ledInvert) led.invert = true
  if (s.ledBlend !== (vt === VALUE_TYPE_FLOAT)) led.blend = s.ledBlend
  return Object.keys(led).length > 0 ? led : undefined
}

function mappingToJson(
  m: TsiMapping,
  name: string,
  midi: MidiAddress,
  encoderModes: Map<string, number>,
  path: string,
  w: WarningGroups,
): MappingJsonEntry | null {
  const s = m.settings
  const cmd = getCommand(m.commandId)
  if (!cmd)
    w.add(
      'カタログに無いコマンドです。"#ID" の形で書き出しました',
      `${path}.command`,
    )
  const vt = valueTypeOf(cmd)
  const direction = m.direction === 0 ? 'in' : m.direction === 1 ? 'out' : null
  if (!direction) {
    w.add('入出力の向きが読めないマッピングを飛ばしました', path)
    return null
  }
  if (s.deviceType !== DEVICE_TYPE_GENERIC_MIDI) {
    w.add(
      `デバイス種別 ${s.deviceType} のマッピングです。Generic MIDI として書き出します`,
      path,
    )
  }
  if (s.wordCount !== 17 || s.trailing.length > 0 || m.extra) {
    w.add(
      '古い形式(または未知の追加データ付き)のマッピングです。書き出し時には今の形式になります',
      path,
    )
  }
  if (s.rawFlags) {
    w.add(
      '真偽値の欄に 0/1 以外の値が入っていました。書き出し時には 0/1 になります',
      path,
    )
  }
  if (
    s.valueUIType2 !== s.valueUIType &&
    s.valueUIType2 !==
      expectedValueUIType2(m.commandId, direction, s.valueUIType)
  ) {
    w.add(
      '値の型を表す 2 つの欄が食い違っていました。書き出し時には揃えます',
      path,
    )
  }

  const entry: MappingJsonEntry = {
    midi: toMidiJson(midi),
    direction,
    command: commandLabel(m.commandId),
  }
  if (cmd?.targetKind === 'global') {
    if (s.target !== 0) {
      w.add(
        '対象を持たないコマンドにターゲットが入っていました。書き出し時には 0 になります',
        `${path}.target`,
      )
    }
  } else {
    entry.target = targetToName(s.target, cmd?.targetKind ?? null)
  }

  if (direction === 'in') {
    const control = controlTypeName(s.controlType)
    const interaction = interactionName(s.interaction)
    if (
      !control ||
      control === 'led' ||
      !interaction ||
      interaction === 'output'
    ) {
      w.add(
        '入力マッピングのコントロール種別か操作方法が読めないので飛ばしました',
        path,
      )
      return null
    }
    entry.control = control
    entry.interaction = interaction
    if (s.valueUIType !== vt) {
      w.add(
        'セット値の型がカタログと違います(int と float の食い違い)。値は変換しますが元のビット列とは一致しません',
        `${path}.value`,
      )
    }
    // value は使う操作のときだけ書く(fader の direct などに残っている値は Traktor 上でも
    // 見えず効かない)。ボタンの direct は 0 でも書く(省略すると検証で注意が出るため)
    if (interactionUsesValue(control, interaction)) {
      const value = roundFloat32(decodeValue(s.setValueBits, s.valueUIType))
      if (value !== 0 || (control === 'button' && interaction === 'direct'))
        entry.value = value
    }
    if (s.invert) entry.invert = true
    if (s.softTakeover) entry.softTakeover = true
    if (s.autoRepeat) entry.autoRepeat = true
    const mode = encoderModes.get(name)
    if (mode !== undefined && mode !== ENCODER_MODE_7F01) {
      const modeName = encoderModeName(mode)
      if (modeName) entry.encoderMode = modeName
      else
        w.add(
          `未知のエンコーダーモード ${mode} です。書き出し時には 7Fh/01h になります`,
          `${path}.encoderMode`,
        )
    }
    if (
      s.rotarySensitivity !==
      Math.fround(defaultRotarySensitivityFor(cmd, control))
    ) {
      entry.rotarySensitivity = roundFloat32(s.rotarySensitivity)
    }
    if (s.rotaryAcceleration !== Math.fround(DEFAULT_ROTARY_ACCELERATION)) {
      entry.rotaryAcceleration = roundFloat32(s.rotaryAcceleration)
    }
    if (s.resolutionBits !== defaultResolutionBits(vt)) {
      const res = roundFloat32(decodeResolution(s.resolutionBits))
      entry.resolution = res
      if (encodeResolution(res, vt) !== s.resolutionBits) {
        w.add(
          '刻み幅(resolution)の表現がカタログの型と合いません。書き出し時に表現が変わります',
          `${path}.resolution`,
        )
      }
    }
  }

  const modifiers = conditionsToJson(s, path, w)
  if (modifiers) entry.modifiers = modifiers
  if (direction === 'out') {
    const led = ledToJson(s, cmd, path, w)
    if (led) entry.led = led
  }
  if (s.comment) entry.note = s.comment
  return entry
}

export interface TsiToJsonResult extends MappingParseResult {
  /** 変換したデバイスの位置 */
  deviceIndex: number | null
}

/**
 * TSI の中のデバイス 1 台を中間 JSON にする。
 * deviceIndex を省略すると、JSON にできる最初のデバイスを選ぶ(他にもあれば warnings で知らせる)。
 */
export function tsiToJson(xml: string, deviceIndex?: number): TsiToJsonResult {
  const errors: Array<Issue> = []
  const warnings: Array<Issue> = []
  const fail = (message: string): TsiToJsonResult => ({
    ok: false,
    doc: null,
    deviceIndex: null,
    errors: [...errors, { path: '', message }],
    warnings,
  })
  let cfg: ControllerConfig
  try {
    cfg = readConfig(xml)
  } catch (e) {
    return fail(e instanceof Error ? e.message : String(e))
  }
  if (cfg.devices.length === 0) return fail('デバイスが 1 台も入っていません')

  let index = deviceIndex
  if (index === undefined) {
    index = cfg.devices.findIndex(
      (d) => isGenericMidi(d) && d.commands !== undefined,
    )
    if (index < 0)
      return fail('JSON にできる Generic MIDI のデバイスがありません')
    if (cfg.devices.length > 1) {
      warnings.push({
        path: '',
        message: `${cfg.devices.length} 台のデバイスのうち ${index + 1} 台目(${cfg.devices[index].comment ?? ''})を変換しました`,
      })
    }
  }
  const dev = cfg.devices[index] as TsiDevice | undefined
  if (!dev)
    return fail(`デバイス ${index} はありません(0〜${cfg.devices.length - 1})`)
  if (!isGenericMidi(dev)) {
    return fail(
      `"${dev.name}" は NI 製コントローラーなどの専用デバイスで、コントロール名が MIDI ではないため JSON にできません`,
    )
  }
  if (!dev.commands) return fail('このデバイスにはマッピングがありません')

  const w = new WarningGroups()
  const device: MappingJsonV1['device'] = { comment: dev.comment ?? '' }
  if (dev.ports) {
    if (dev.ports.in !== 'All Ports') device.inPort = dev.ports.in
    if (dev.ports.out !== 'All Ports') device.outPort = dev.ports.out
  }
  if (dev.deviceTarget !== undefined && dev.deviceTarget !== 0) {
    const t = deviceTargetName(dev.deviceTarget)
    if (t) device.target = t
    else
      w.add(
        `Device Target の値 ${dev.deviceTarget} が読めません。Focus として書き出します`,
        'device.target',
      )
  }

  // DDDC のうち JSON で表せる情報(入力のエンコーダーモード)を拾う
  const encoderModes = new Map<string, number>()
  const comboTail = new Set<string>()
  if (dev.definitions) {
    const spec = extractDefinitionSpec(dev.definitions)
    if (!spec) {
      w.add(
        'MIDI 定義の一覧が既定の形と違います。書き出し時には既定の一覧で作り直します',
        'device',
      )
    } else {
      for (const [k, v] of spec.in.encoderModes) encoderModes.set(k, v)
      const std = new Set(standardDefinitions('in').map((d) => d.name))
      for (const d of spec.in.tail) {
        if (d.encoderMode !== ENCODER_MODE_7F01)
          encoderModes.set(d.name, d.encoderMode)
        if (std.has(d.name)) continue
        comboTail.add(d.name)
        if (d.controlType !== DEFINITION_TYPE_IN) {
          w.add('入力の MIDI 定義に入力以外の種別が混ざっていました', 'device')
        }
      }
      if (
        spec.in.tail.some((d) => std.has(d.name)) ||
        spec.out.tail.length > 0
      ) {
        w.add(
          'MIDI 定義の並びが既定から動かされています(cmdr などの編集ツールによるもの)。書き出し時には既定の並びに戻します(動作は同じはず)',
          'device',
        )
      }
      if (spec.out.encoderModes.size > 0) {
        w.add(
          '出力の MIDI 定義にエンコーダーモードの設定が残っていました。出力では使われない値なので、書き出し時には既定に戻します',
          'device',
        )
      }
    }
  }

  const bindings = new Map(
    dev.commands.bindings.map((b) => [b.bindingId, b.name]),
  )
  const mappings: Array<MappingJsonEntry> = []
  const usedEncoder = new Set<string>()
  const usedCombos = new Set<string>()
  dev.commands.mappings.forEach((m, i) => {
    const path = `mappings[${i}]`
    const name = bindings.get(m.bindingId)
    if (name === undefined) {
      w.add(
        'MIDI の割り当てが無いマッピング(Traktor 上でも無効)を飛ばしました',
        path,
      )
      return
    }
    const midi = parseMidiAddress(name)
    if (!midi) {
      w.add(
        `MIDI として読めないコントロール名 "${name}" のマッピングを飛ばしました`,
        path,
      )
      return
    }
    if ('cc14' in midi && m.direction !== 0) {
      w.add(
        '14 bit の組み合わせ CC への出力マッピングは JSON で表せないので飛ばしました',
        path,
      )
      return
    }
    const entry = mappingToJson(
      m,
      name,
      midi,
      encoderModes,
      `mappings[${mappings.length}]`,
      w,
    )
    if (!entry) return
    if (entry.direction === 'in') usedEncoder.add(name)
    if ('cc14' in midi) usedCombos.add(name)
    mappings.push(entry)
  })
  const orphanModes = [...encoderModes.keys()].filter(
    (n) => !usedEncoder.has(n),
  )
  if (orphanModes.length > 0) {
    w.add(
      `入力マッピングの無いコントロール ${orphanModes.length} 個(${listNames(orphanModes)})にエンコーダーモードの設定が残っていました。消したマッピングの名残で動作には影響しないため、書き出し時には既定に戻します`,
      'device',
    )
  }
  const orphanCombos = [...comboTail].filter((n) => !usedCombos.has(n))
  if (orphanCombos.length > 0) {
    w.add(
      `使われていない 14 bit CC の定義 ${orphanCombos.length} 個(${listNames(orphanCombos)})がありました。書き出し時には消えます`,
      'device',
    )
  }

  const doc: MappingJsonV1 = { version: 1, device, mappings }
  return {
    ok: true,
    doc,
    deviceIndex: index,
    errors,
    warnings: [...warnings, ...w.toIssues()],
  }
}
