/**
 * Traktor マッピングメーカー UI 固有の小さなヘルパー(コピー・ダウンロード・ファイル名)。
 */

/**
 * クリップボードへコピー。
 * src/routes/tools/taiwan-arrival-card/-lib/format.ts の copyText を写したもの。
 * navigator.clipboard は https か localhost でしか使えないので、失敗したら execCommand へ落とす。
 */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    try {
      const area = document.createElement('textarea')
      area.value = text
      area.setAttribute('readonly', '')
      area.style.position = 'fixed'
      area.style.opacity = '0'
      document.body.appendChild(area)
      area.select()
      const ok = document.execCommand('copy')
      document.body.removeChild(area)
      return ok
    } catch {
      return false
    }
  }
}

/**
 * ObjectURL を無効化するまでの待ち時間。
 * click の直後に revoke するとダウンロードが始まる前に URL が消えることがある。
 */
const REVOKE_DELAY_MS = 1000

/** テキストをファイルとしてダウンロードさせる */
export function downloadText(
  text: string,
  fileName: string,
  mimeType: string,
): void {
  const blob = new Blob([text], { type: mimeType })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = fileName
  document.body.appendChild(anchor)
  anchor.click()
  document.body.removeChild(anchor)
  window.setTimeout(() => URL.revokeObjectURL(url), REVOKE_DELAY_MS)
}

/** 機材名が空のときのファイル名 */
export const FALLBACK_FILE_BASE = 'traktor-mapping'

/**
 * 機材名からファイル名(拡張子なし)を作る。
 * Windows / macOS で使えない文字は _ にし、前後の空白とドットを落とす。
 * 日本語はそのまま残す(Traktor の Import ダイアログは日本語のファイル名も開ける)。
 */
export function fileBaseName(deviceName: string): string {
  const cleaned = deviceName
    .normalize('NFC')
    // oxlint-disable-next-line no-control-regex -- 制御文字はファイル名に使えないので落とす
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\.+|\.+$/g, '')
    .slice(0, 80)
    .trim()
  return cleaned.length > 0 ? cleaned : FALLBACK_FILE_BASE
}
