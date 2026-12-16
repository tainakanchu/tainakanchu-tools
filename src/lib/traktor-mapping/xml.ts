/**
 * .tsi の外側(NIXML)の読み書き。
 *
 * ```
 * <?xml version="1.0" encoding="UTF-8" standalone="no" ?>
 * <NIXML><TraktorSettings><Entry Name="DeviceIO.Config.Controller" Type="3" Value="(Base64)"></Entry>
 * <Entry Name="Flavour" Type="1" Value="-1"></Entry>
 * <Entry Name="Version" Type="1" Value="0"></Entry>
 * </TraktorSettings>
 * </NIXML>
 * ```
 *
 * 設計判断:
 * - XML パーサには頼らない(DOMParser はブラウザにしか無い)。読むのは
 *   `<Entry .../>` の属性だけなので、正規表現で属性を拾えば足りる。
 *   Traktor 本体の「Traktor Settings.tsi」は 1 行 1 エントリ、配布されている
 *   マッピングには整形されて属性の間に改行が入っているものもあるので、
 *   属性の順序と空白には依存しない。
 * - 書き出しは Traktor が「Export」したマッピングファイルと同じ形にそろえる
 *   (改行の位置まで同じ)。差分を取ったときに余計な違いが出ないようにするため。
 * - コントローラー設定以外のエントリ(ブラウザの列幅など)は読むだけで、
 *   書き換えのときは元の文字列をそのまま残す(`replaceControllerEntry`)。
 */

import { TsiFormatError, base64Decode, base64Encode } from './binary'

export interface TsiEntry {
  name: string
  type: string
  value: string
}

const ENTRY_RE = /<Entry\b([^>]*?)\/?>/g
const ATTR_RE = /([A-Za-z_:][-A-Za-z0-9_:.]*)\s*=\s*("([^"]*)"|'([^']*)')/g

function decodeEntities(s: string): string {
  return s.replace(
    /&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g,
    (_, e: string) => {
      if (e === 'amp') return '&'
      if (e === 'lt') return '<'
      if (e === 'gt') return '>'
      if (e === 'quot') return '"'
      if (e === 'apos') return "'"
      if (e.startsWith('#x'))
        return String.fromCodePoint(parseInt(e.slice(2), 16))
      return String.fromCodePoint(parseInt(e.slice(1), 10))
    },
  )
}

function encodeEntities(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

/** 属性を読む。値はシングル/ダブルクォートのどちらでもよい */
function readAttributes(text: string): Map<string, string> {
  const attrs = new Map<string, string>()
  for (const a of text.matchAll(ATTR_RE)) {
    const g: ReadonlyArray<string | undefined> = a
    attrs.set(a[1], decodeEntities(g[3] ?? g[4] ?? ''))
  }
  return attrs
}

export function parseTsiEntries(xml: string): Array<TsiEntry> {
  if (!/<NIXML[\s>]/.test(xml)) {
    throw new TsiFormatError(
      'TSI ファイルではありません(<NIXML> が見つかりません)',
    )
  }
  const entries: Array<TsiEntry> = []
  for (const m of xml.matchAll(ENTRY_RE)) {
    const attrs = readAttributes(m[1])
    const name = attrs.get('Name')
    if (name === undefined) continue
    entries.push({
      name,
      type: attrs.get('Type') ?? '',
      value: attrs.get('Value') ?? '',
    })
  }
  return entries
}

export const CONTROLLER_ENTRY = 'DeviceIO.Config.Controller'

/** TSI のテキストから `DeviceIO.Config.Controller` のバイナリを取り出す */
export function extractControllerBlob(xml: string): Uint8Array {
  const entry = parseTsiEntries(xml).find((e) => e.name === CONTROLLER_ENTRY)
  if (!entry) {
    throw new TsiFormatError(
      'コントローラーの設定(DeviceIO.Config.Controller)が入っていない TSI です',
    )
  }
  return base64Decode(entry.value)
}

/** マッピングファイル(Controller Manager の Export と同じ形)を組み立てる */
export function buildMappingTsi(controllerBlob: Uint8Array): string {
  return (
    '<?xml version="1.0" encoding="UTF-8" standalone="no" ?>\n' +
    '<NIXML><TraktorSettings>' +
    `<Entry Name="${CONTROLLER_ENTRY}" Type="3" Value="${base64Encode(controllerBlob)}"></Entry>\n` +
    '<Entry Name="Flavour" Type="1" Value="-1"></Entry>\n' +
    '<Entry Name="Version" Type="1" Value="0"></Entry>\n' +
    '</TraktorSettings>\n' +
    '</NIXML>\n'
  )
}

/**
 * 既存の TSI(設定ファイル全体でもよい)のコントローラー設定だけを差し替える。
 * ほかのエントリと書式は元のまま残す。
 */
export function replaceControllerEntry(
  xml: string,
  controllerBlob: Uint8Array,
): string {
  // コールバックの中で書き換えるので、型の絞り込みが効かないようオブジェクトに持つ
  const state = { replaced: false }
  const out = xml.replace(ENTRY_RE, (whole: string, attrText: string) => {
    if (
      readAttributes(attrText).get('Name') !== CONTROLLER_ENTRY ||
      state.replaced
    )
      return whole
    state.replaced = true
    return whole.replace(
      /(\bValue\s*=\s*)("[^"]*"|'[^']*')/,
      (_m, prefix: string) =>
        `${prefix}"${encodeEntities(base64Encode(controllerBlob))}"`,
    )
  })
  if (!state.replaced) {
    throw new TsiFormatError(
      '差し替え先の DeviceIO.Config.Controller が見つかりません',
    )
  }
  return out
}
