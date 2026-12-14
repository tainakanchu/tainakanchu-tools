/**
 * 書き出し設定の localStorage 読み書き。
 * プライベートモードや容量超過などで localStorage が例外を投げても動作は続ける。
 */
import {
  parseExportPrefs,
  serializeExportPrefs,
} from '../../../../lib/meeting-recorder/export-options'
import type { ExportPrefs } from '../../../../lib/meeting-recorder/export-options'

export const EXPORT_PREFS_KEY = 'meeting-recorder:export-prefs'

export function loadExportPrefs(): ExportPrefs {
  try {
    return parseExportPrefs(localStorage.getItem(EXPORT_PREFS_KEY))
  } catch {
    return parseExportPrefs(null)
  }
}

export function saveExportPrefs(prefs: ExportPrefs): void {
  try {
    localStorage.setItem(EXPORT_PREFS_KEY, serializeExportPrefs(prefs))
  } catch {
    // 保存できなくても書き出しには影響しない
  }
}
