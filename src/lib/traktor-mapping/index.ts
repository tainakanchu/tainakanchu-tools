/**
 * Traktor のコントローラーマッピング(.tsi)を読み書きするライブラリの公開 API。
 *
 * 設計判断:
 * - UI が使うのはここから export するものだけにする。下の層(codec / midi など)は
 *   検証スクリプトやテストからは直接触れるが、UI からは触らない前提。
 * - 流れは 2 本:
 *   - AI の出力 → `parseMappingJson`(検証)→ `jsonToTsi`(.tsi の文字列)
 *   - .tsi → `listTsiDevices`(デバイス選択)→ `tsiToJson`(中間 JSON)
 * - AI に渡すプロンプトの材料は `formatCatalogForPrompt`(コマンド一覧)と
 *   `MAPPING_JSON_TYPESCRIPT`(JSON の型定義)。
 *
 * 参考にした実装(いずれも MIT): strubix/tsi-forge、SuperXtremeMapper/super-xtreme-mapper、
 * ivanz/TraktorMappingFileFormat。詳細はリポジトリ直下の NOTICE。
 */

export {
  parseMappingJson,
  validateMappingJson,
  formatIssuesForAi,
  extractJsonValue,
} from './json'
export type {
  Issue,
  MappingParseResult,
  MappingValidation,
  ResolvedDocument,
  ResolvedMapping,
} from './json'

export {
  jsonToTsi,
  tsiToJson,
  listTsiDevices,
  buildGenericMidiDevice,
  buildControllerConfig,
  NEW_DEVICE_VERSION,
  DEFAULT_PORT,
} from './convert'
export type {
  JsonToTsiResult,
  TsiToJsonResult,
  TsiDeviceSummary,
} from './convert'

export {
  COMMANDS,
  getCommand,
  commandLabel,
  findCommand,
  suggestCommands,
  formatCatalogForPrompt,
  COMMAND_ALIASES,
} from './catalog'
export type {
  TraktorCommand,
  CommandDirection,
  ValueKind,
  TargetKind,
  ControlType,
  Interaction,
  CatalogTextOptions,
  CommandLookup,
} from './catalog'

export { MAPPING_JSON_TYPESCRIPT } from './schema'
export type {
  MappingJsonV1,
  MappingJsonDevice,
  MappingJsonEntry,
  MidiJson,
  ConditionJson,
  LedJson,
  ControlJson,
  InteractionJson,
} from './schema'

export { formatMidiAddress, parseMidiAddress, noteName } from './midi'
export type { MidiAddress } from './midi'

export { decodeControllerConfig, encodeControllerConfig } from './codec'
export type {
  ControllerConfig,
  TsiDevice,
  TsiMapping,
  MappingSettings,
} from './codec'

export {
  extractControllerBlob,
  buildMappingTsi,
  replaceControllerEntry,
} from './xml'
export { TsiFormatError } from './binary'
