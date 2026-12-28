/**
 * Google タイムラインの書き出し JSON を読んで、期間で絞り込む。
 * 入力は他人が作ったファイルもありうるので、型は信用せず 1 項目ずつ確かめて読む。
 * 元のレコードは参照で持つだけで書き換えない（絞り込みを何度でもやり直せるように）。
 */

export type TimelineFormat =
  'device' | 'device-array' | 'takeout-semantic' | 'takeout-records'

export type RecordKind =
  'visit' | 'activity' | 'path' | 'memory' | 'point' | 'other'

export type DayBasis = 'recorded' | 'browser'

type PathPoint = { raw: unknown; day: number }

export type IndexedRecord = {
  raw: Record<string, unknown>
  kind: RecordKind
  startMs: number
  endMs: number
  /** 現地日（1970-01-01 からの日数）。両端を含む */
  startDay: number
  endDay: number
  homeOrWork: boolean
  /** timelinePath を持つレコードだけ。時刻が読めた点 */
  points: Array<PathPoint> | null
}

export type ParsedTimeline = {
  format: TimelineFormat
  records: Array<IndexedRecord>
  rawSignals: Array<{ raw: unknown; day: number }>
  /** 時刻が読めず落としたレコード数 */
  skipped: number
  dayBasis: DayBasis
  /** よく行く場所（自宅・職場の座標）の一覧が入っていたか */
  hasProfile: boolean
  homePlaces: HomePlaces
}

type LatLng = { lat: number; lng: number }

/** ファイル全体から集めた自宅・職場。引っ越し前の自宅なども含む */
export type HomePlaces = {
  points: Array<LatLng>
  placeIds: ReadonlySet<string>
}

export type ParseOptions = {
  fallbackOffsetMinutes?: (epochMs: number) => number
}

export type FilterOptions = {
  /** 'YYYY-MM-DD'。両端を含む */
  from: string
  to: string
  includeRaw: boolean
  /** 自宅・職場からこの距離（m）以内を除く。null なら除かない */
  hideHomeRadius: number | null
}

export type FilterStats = {
  total: number
  byKind: Record<RecordKind, number>
  /** 期間の外にもはみ出しているが丸ごと残した件数 */
  crossing: number
  homeOrWork: number
  rawSignals: number
  /** 期間の外にはみ出すので落とした「旅のまとめ」の件数 */
  droppedMemories: number
  /** 自宅・職場の周辺なので、丸ごとまたは一部を除いたレコードの件数 */
  nearHome: number
}

export type DailyCounts = {
  firstDay: string | null
  lastDay: string | null
  /** 記録のある日だけを日付順に。starts はその日に始まるレコード数 */
  days: Array<{ day: string; count: number; starts: number }>
}

export type YearCount = {
  year: string
  count: number
  /** 1 月〜12 月の件数 */
  months: Array<number>
}

export class UnknownFormatError extends Error {
  constructor() {
    super(
      'Google タイムラインの JSON ではないようです。端末から書き出した Timeline.json / location-history.json か、Google データ エクスポートの Records.json・月別の JSON を選んでください。',
    )
    this.name = 'UnknownFormatError'
  }
}

const MINUTE_MS = 60_000
const DAY_MS = 86_400_000
// 壊れた値で日付の範囲が何万年にも広がらないように、ありえる範囲だけ通す
const MAX_EPOCH_MS = Date.UTC(2200, 0, 1)

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const field = (value: unknown, key: string): unknown =>
  isObject(value) ? value[key] : undefined

const validMs = (ms: number): number | null =>
  ms >= 0 && ms < MAX_EPOCH_MS ? ms : null

// タイムゾーンの無い文字列は Date.parse が実行環境の時刻と解釈するので受け付けない
const ISO_RE =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|([+-])(\d{2}):?(\d{2}))$/

type Time = {
  ms: number
  /** 文字列に書かれていたオフセット。Z や epoch ms は「情報なし」 */
  offset: number | null
}

function readIso(value: unknown): Time | null {
  if (typeof value !== 'string') return null
  const match = ISO_RE.exec(value)
  if (!match) return null
  const ms = validMs(Date.parse(value))
  if (ms === null) return null
  const [, sign, hours, minutes] = match
  const offset = sign
    ? (sign === '-' ? -1 : 1) * (Number(hours) * 60 + Number(minutes))
    : null
  return { ms, offset }
}

function readEpochMs(value: unknown): Time | null {
  if (typeof value !== 'string' || !/^\d+$/.test(value)) return null
  const ms = validMs(Number(value))
  return ms === null ? null : { ms, offset: null }
}

const readOffset = (value: unknown): number | null =>
  typeof value === 'number' && Math.abs(value) <= 18 * 60 ? value : null

const toDay = (ms: number, offsetMinutes: number): number =>
  Math.floor((ms + offsetMinutes * MINUTE_MS) / DAY_MS)

export const dayToString = (day: number): string =>
  new Date(day * DAY_MS).toISOString().slice(0, 10)

const stringToDay = (value: string): number =>
  Math.floor(Date.parse(`${value}T00:00:00Z`) / DAY_MS)

/* ---------- 現地日の判定 ---------- */

type Anchor = {
  start: number
  end: number
  startOffset: number
  endOffset: number
}

/** 区間内の時刻には、近いほうの端のオフセットを使う */
const offsetWithin = (a: Anchor, t: number): number =>
  t - a.start <= a.end - t ? a.startOffset : a.endOffset

/**
 * 明示オフセットを持つセグメントから、時刻 t に最も近いもののオフセットを引く。
 * 帰国後に書き出すと文字列のオフセットが日本時間になることがあるので、
 * 旅行先のオフセットは周りのレコードから借りる。
 */
function createAnchorLookup(anchors: Array<Anchor>) {
  anchors.sort((a, b) => a.start - b.start)
  // latest[i] = 0..i のうち一番遅くまで続くもの
  const latest: Array<Anchor> = []
  for (const anchor of anchors) {
    const prev = latest.at(-1)
    latest.push(prev && prev.end >= anchor.end ? prev : anchor)
  }

  return (t: number): number | null => {
    let lo = 0
    let hi = anchors.length
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (anchors[mid].start <= t) lo = mid + 1
      else hi = mid
    }
    const next = anchors.at(lo)
    if (lo === 0) return next?.startOffset ?? null
    const current = anchors[lo - 1]
    if (current.end >= t) return offsetWithin(current, t)
    const longest = latest[lo - 1]
    if (longest.end >= t) return offsetWithin(longest, t)
    if (next && next.start - t < t - longest.end) return next.startOffset
    return longest.endOffset
  }
}

type Resolver = {
  day: (time: Time, ownOffset: number | null) => number
  usedFallback: () => boolean
}

function createResolver(
  anchors: Array<Anchor>,
  fallback: (epochMs: number) => number,
): Resolver {
  const nearest = createAnchorLookup(anchors)
  let fellBack = false
  return {
    day: ({ ms, offset }, ownOffset) => {
      let resolved = ownOffset ?? nearest(ms) ?? offset
      if (resolved === null) {
        fellBack = true
        resolved = fallback(ms)
      }
      return toDay(ms, resolved)
    },
    usedFallback: () => fellBack,
  }
}

/* ---------- 索引 ---------- */

// "HOMEWARE" などを拾わないように全体一致で見る
const HOME_WORK_RE = /^(?:TYPE_)?(?:INFERRED_)?(?:HOME|WORK)$/

const isHomeOrWork = (semanticType: unknown): boolean =>
  typeof semanticType === 'string' &&
  HOME_WORK_RE.test(semanticType.toUpperCase().replaceAll(' ', '_'))

type Span = {
  start: Time
  end: Time
  startOffset: number | null
  endOffset: number | null
}

function makeRecord(
  raw: Record<string, unknown>,
  kind: RecordKind,
  span: Span,
  resolver: Resolver,
): IndexedRecord {
  const startMs = span.start.ms
  const endMs = Math.max(startMs, span.end.ms)
  const first = resolver.day(span.start, span.startOffset)
  // 終端は排他的。0:00 ちょうどに終わる滞在を翌日に含めない
  const last =
    endMs > startMs
      ? resolver.day({ ms: endMs - 1, offset: span.end.offset }, span.endOffset)
      : first
  return {
    raw,
    kind,
    startMs,
    endMs,
    // 日付変更線をまたぐ移動では終了の現地日が開始より前になることがある
    startDay: Math.min(first, last),
    endDay: Math.max(first, last),
    homeOrWork: false,
    points: null,
  }
}

function readSegmentSpan(segment: unknown): Span | null {
  const start = readIso(field(segment, 'startTime'))
  const end = readIso(field(segment, 'endTime'))
  if (!start || !end) return null
  return {
    start,
    end,
    startOffset: readOffset(
      field(segment, 'startTimeTimezoneUtcOffsetMinutes'),
    ),
    endOffset: readOffset(field(segment, 'endTimeTimezoneUtcOffsetMinutes')),
  }
}

function segmentKind(segment: Record<string, unknown>): RecordKind {
  if (isObject(segment.visit)) return 'visit'
  if (isObject(segment.activity)) return 'activity'
  if (Array.isArray(segment.timelinePath)) return 'path'
  if (isObject(segment.timelineMemory)) return 'memory'
  return 'other'
}

function readPoints(
  path: Array<unknown>,
  span: Span,
  resolver: Resolver,
): Array<PathPoint> {
  const points: Array<PathPoint> = []
  for (const raw of path) {
    let time = readIso(field(raw, 'time'))
    if (!time) {
      // iOS は startTime からの経過分で持つ
      const value = field(raw, 'durationMinutesOffsetFromStartTime')
      const minutes =
        typeof value === 'number' || (typeof value === 'string' && value !== '')
          ? Number(value)
          : Number.NaN
      const ms = validMs(span.start.ms + minutes * MINUTE_MS)
      if (ms !== null) time = { ms, offset: span.start.offset }
    }
    if (!time) continue
    points.push({
      raw,
      day: resolver.day(time, span.startOffset ?? span.endOffset),
    })
  }
  return points
}

function indexSegment(
  segment: unknown,
  resolver: Resolver,
): IndexedRecord | null {
  if (!isObject(segment)) return null
  const span = readSegmentSpan(segment)
  if (!span) return null
  const kind = segmentKind(segment)
  const path = segment.timelinePath
  const points = Array.isArray(path) ? readPoints(path, span, resolver) : null

  const record = makeRecord(segment, kind, span, resolver)
  record.points = points
  record.homeOrWork = isHomeOrWork(
    field(field(segment.visit, 'topCandidate'), 'semanticType'),
  )
  if (kind === 'path') {
    // 経路は点単位で絞るので、日付も点から決める
    if (!points || points.length === 0) return null
    let first = points[0].day
    let last = first
    for (const { day } of points) {
      if (day < first) first = day
      if (day > last) last = day
    }
    record.startDay = first
    record.endDay = last
  }
  return record
}

function indexTimelineObject(
  object: unknown,
  resolver: Resolver,
): IndexedRecord | null {
  if (!isObject(object)) return null
  const activity = object.activitySegment
  const visit = object.placeVisit
  const body = isObject(activity) ? activity : visit
  if (!isObject(body)) return null
  const duration = body.duration
  const start =
    readIso(field(duration, 'startTimestamp')) ??
    readEpochMs(field(duration, 'startTimestampMs'))
  const end =
    readIso(field(duration, 'endTimestamp')) ??
    readEpochMs(field(duration, 'endTimestampMs'))
  if (!start || !end) return null
  const record = makeRecord(
    object,
    body === activity ? 'activity' : 'visit',
    { start, end, startOffset: null, endOffset: null },
    resolver,
  )
  record.homeOrWork = isHomeOrWork(
    field(field(visit, 'location'), 'semanticType'),
  )
  return record
}

function indexLocation(
  location: unknown,
  resolver: Resolver,
): IndexedRecord | null {
  if (!isObject(location)) return null
  const time =
    readIso(location.timestamp) ?? readEpochMs(location.timestampMs ?? null)
  if (!time) return null
  return makeRecord(
    location,
    'point',
    { start: time, end: time, startOffset: null, endOffset: null },
    resolver,
  )
}

function rawSignalTime(signal: unknown): Time | null {
  return (
    readIso(field(field(signal, 'position'), 'timestamp')) ??
    readIso(field(field(signal, 'wifiScan'), 'deliveryTime')) ??
    readIso(field(field(signal, 'activityRecord'), 'timestamp'))
  )
}

const looksLikeSegment = (value: unknown): boolean =>
  isObject(value) &&
  typeof value.startTime === 'string' &&
  typeof value.endTime === 'string' &&
  segmentKind(value) !== 'other'

function detect(data: unknown): {
  format: TimelineFormat
  items: Array<unknown>
} {
  if (Array.isArray(data)) {
    if (data.some(looksLikeSegment)) {
      return { format: 'device-array', items: data }
    }
  } else if (isObject(data)) {
    const { semanticSegments, timelineObjects, locations } = data
    if (Array.isArray(semanticSegments)) {
      return { format: 'device', items: semanticSegments }
    }
    if (Array.isArray(timelineObjects)) {
      return { format: 'takeout-semantic', items: timelineObjects }
    }
    if (Array.isArray(locations)) {
      return { format: 'takeout-records', items: locations }
    }
  }
  throw new UnknownFormatError()
}

const ANCHOR_KINDS: ReadonlySet<RecordKind> = new Set(['visit', 'activity'])

const browserOffsetMinutes = (epochMs: number): number =>
  -new Date(epochMs).getTimezoneOffset()

export function parseTimeline(
  data: unknown,
  options: ParseOptions = {},
): ParsedTimeline {
  const { format, items } = detect(data)
  const isDevice = format === 'device' || format === 'device-array'

  const anchors: Array<Anchor> = []
  if (isDevice) {
    for (const item of items) {
      // 旅のまとめ（timelineMemory）は旅全体にまたがり、両端が出発地の時刻に
      // なりうる。基準にすると旅行先の記録まで出発地の日付になるので使わない
      if (!isObject(item) || !ANCHOR_KINDS.has(segmentKind(item))) continue
      const span = readSegmentSpan(item)
      const offset = span?.startOffset ?? span?.endOffset ?? null
      if (!span || offset === null) continue
      anchors.push({
        start: span.start.ms,
        end: Math.max(span.start.ms, span.end.ms),
        startOffset: span.startOffset ?? offset,
        endOffset: span.endOffset ?? offset,
      })
    }
  }
  const resolver = createResolver(
    anchors,
    options.fallbackOffsetMinutes ?? browserOffsetMinutes,
  )

  const index = isDevice
    ? indexSegment
    : format === 'takeout-semantic'
      ? indexTimelineObject
      : indexLocation

  const records: Array<IndexedRecord> = []
  let skipped = 0
  for (const item of items) {
    const record = index(item, resolver)
    if (record) records.push(record)
    else skipped++
  }
  // 生データは既定で書き出さないので、判定基準の表示には含めない
  const dayBasis: DayBasis = resolver.usedFallback() ? 'browser' : 'recorded'

  const rawSignals: ParsedTimeline['rawSignals'] = []
  const signals = field(data, 'rawSignals')
  if (format === 'device' && Array.isArray(signals)) {
    for (const raw of signals) {
      const time = rawSignalTime(raw)
      if (time) rawSignals.push({ raw, day: resolver.day(time, null) })
    }
  }

  return {
    format,
    records,
    rawSignals,
    skipped,
    dayBasis,
    hasProfile: isObject(field(data, 'userLocationProfile')),
    homePlaces: collectHomePlaces(data, records),
  }
}

/* ---------- 自宅・職場の周辺 ---------- */

// Android は "35.68°, 139.76°"、iOS は "geo:35.68,139.76"
const LAT_LNG_RE = /^(?:geo:)?(-?\d+(?:\.\d+)?)°?,\s*(-?\d+(?:\.\d+)?)°?$/

function readLatLng(value: unknown): LatLng | null {
  if (typeof value !== 'string') return null
  if (!value.includes('°') && !value.startsWith('geo:')) return null
  const match = LAT_LNG_RE.exec(value)
  return match ? { lat: Number(match[1]), lng: Number(match[2]) } : null
}

const E7_KEYS = [
  ['latitudeE7', 'longitudeE7'],
  ['latE7', 'lngE7'],
  ['centerLatE7', 'centerLngE7'],
] as const

// 旧 Takeout には 32bit で桁あふれした値が混ざることがある
const fromE7 = (value: number, max: number): number =>
  (value > max * 1e7 ? value - 2 ** 32 : value) / 1e7

function readE7(value: Record<string, unknown>): Array<LatLng> {
  const found: Array<LatLng> = []
  for (const [latKey, lngKey] of E7_KEYS) {
    const lat = value[latKey]
    const lng = value[lngKey]
    if (typeof lat === 'number' && typeof lng === 'number') {
      found.push({ lat: fromE7(lat, 90), lng: fromE7(lng, 180) })
    }
  }
  return found
}

function readPlaceId(value: unknown): string | null {
  const id = field(value, 'placeId') ?? field(value, 'placeID')
  return typeof id === 'string' && id !== '' ? id : null
}

function collectHomePlaces(
  data: unknown,
  records: Array<IndexedRecord>,
): HomePlaces {
  // 同じ場所が滞在のたびに出てくるので、約 10m 単位でまとめる
  const points = new Map<string, LatLng>()
  const placeIds = new Set<string>()
  const add = (place: unknown) => {
    const location = field(place, 'placeLocation')
    const single = readLatLng(location) ?? readLatLng(field(location, 'latLng'))
    const found = single ? [single] : isObject(place) ? readE7(place) : []
    for (const at of found) {
      points.set(`${at.lat.toFixed(4)},${at.lng.toFixed(4)}`, at)
    }
    const id = readPlaceId(place)
    if (id) placeIds.add(id)
  }

  const frequent = field(field(data, 'userLocationProfile'), 'frequentPlaces')
  if (Array.isArray(frequent)) {
    for (const place of frequent) {
      if (isHomeOrWork(field(place, 'label'))) add(place)
    }
  }
  for (const { raw, homeOrWork } of records) {
    if (!homeOrWork) continue
    add(field(raw.visit, 'topCandidate') ?? field(raw.placeVisit, 'location'))
  }
  return { points: [...points.values()], placeIds }
}

const METERS_PER_DEGREE = 111_195

/** 数 km までの比較なので、平面とみなして測る */
function isWithin(a: LatLng, b: LatLng, radius: number): boolean {
  const y = (a.lat - b.lat) * METERS_PER_DEGREE
  if (Math.abs(y) > radius) return false
  const degrees = Math.abs(a.lng - b.lng)
  const x =
    Math.min(degrees, 360 - degrees) *
    METERS_PER_DEGREE *
    Math.cos((b.lat * Math.PI) / 180)
  return Math.hypot(x, y) <= radius
}

const DROP = Symbol('drop')

/**
 * 自宅・職場の周辺を指すものを取り除く関数を作る。
 * 周辺の座標・自宅や職場の印・その場所の ID を持つオブジェクトは、いちばん内側の
 * 配列からその要素ごと外す（経路の点・滞在の他の候補など）。配列の中でなければ
 * レコードごと DROP を返す。移動の端点だけを消さないのは、残る距離や時刻が手がかりに
 * なるうえ、端点の無い移動を読めないツールがあるため。
 * 形式ごとに項目を挙げないのは、知らない項目に残った座標も漏らさないため
 */
function createHomeScrubber({ points, placeIds }: HomePlaces, radius: number) {
  const isNear = (at: LatLng) =>
    points.some((point) => isWithin(at, point, radius))

  const scrub = (value: unknown): unknown => {
    if (typeof value === 'string') {
      const at = readLatLng(value)
      return at && isNear(at) ? DROP : value
    }
    if (Array.isArray(value)) {
      const kept: Array<unknown> = []
      let changed = false
      for (const item of value) {
        const next = scrub(item)
        if (next !== item) changed = true
        if (next !== DROP) kept.push(next)
      }
      return changed ? kept : value
    }
    if (!isObject(value)) return value
    const id = readPlaceId(value)
    if (
      isHomeOrWork(value.semanticType) ||
      (id !== null && placeIds.has(id)) ||
      readE7(value).some(isNear)
    ) {
      return DROP
    }
    let result = value
    for (const [key, child] of Object.entries(value)) {
      const next = scrub(child)
      if (next === DROP) return DROP
      if (next !== child) {
        if (result === value) result = { ...value }
        result[key] = next
      }
    }
    return result
  }
  return scrub
}

/* ---------- 件数の集計 ---------- */

export function dailyCounts(parsed: ParsedTimeline): DailyCounts {
  const { records } = parsed
  if (records.length === 0) return { firstDay: null, lastDay: null, days: [] }

  let first = records[0].startDay
  let last = records[0].endDay
  for (const record of records) {
    if (record.startDay < first) first = record.startDay
    if (record.endDay > last) last = record.endDay
  }
  // 差分配列にして、長期間にまたがるレコードがあっても 1 件 O(1) で済ませる
  const delta = new Int32Array(last - first + 2)
  const starts = new Int32Array(last - first + 1)
  for (const record of records) {
    delta[record.startDay - first]++
    delta[record.endDay - first + 1]--
    starts[record.startDay - first]++
  }

  const days: DailyCounts['days'] = []
  let count = 0
  for (let i = 0; i < starts.length; i++) {
    count += delta[i]
    if (count > 0) {
      days.push({ day: dayToString(first + i), count, starts: starts[i] })
    }
  }
  return { firstDay: dayToString(first), lastDay: dayToString(last), days }
}

/**
 * 年・月ごとの「その期間に重なるレコード数」。
 * 日ごとの件数を足すと日またぎが重複するので、
 * 期間の最初の日は重なる件数、以降はその日に始まる件数だけを足す。
 */
export function yearMonthCounts({ days }: DailyCounts): Array<YearCount> {
  const years: Array<YearCount> = []
  for (const { day, count, starts } of days) {
    const year = day.slice(0, 4)
    const month = Number(day.slice(5, 7)) - 1
    let entry = years.at(-1)
    if (entry?.year !== year) {
      entry = { year, count, months: Array.from({ length: 12 }, () => 0) }
      years.push(entry)
    } else {
      entry.count += starts
    }
    entry.months[month] += entry.months[month] === 0 ? count : starts
  }
  return years
}

/* ---------- 絞り込み ---------- */

const RAW_LOCATION_KEYS = new Set([
  'activeWifiScan',
  'locationMetadata',
  'deviceTag',
])

const withoutRawKeys = (location: Record<string, unknown>) =>
  Object.fromEntries(
    Object.entries(location).filter(([key]) => !RAW_LOCATION_KEYS.has(key)),
  )

export function filterTimeline(
  parsed: ParsedTimeline,
  { from, to, includeRaw, hideHomeRadius }: FilterOptions,
): { output: unknown; stats: FilterStats } {
  const fromDay = stringToDay(from)
  const toDayValue = stringToDay(to)
  const inRange = (day: number) => day >= fromDay && day <= toDayValue
  const scrub =
    hideHomeRadius === null
      ? null
      : createHomeScrubber(parsed.homePlaces, hideHomeRadius)

  const stats: FilterStats = {
    total: 0,
    byKind: { visit: 0, activity: 0, path: 0, memory: 0, point: 0, other: 0 },
    crossing: 0,
    homeOrWork: 0,
    rawSignals: 0,
    droppedMemories: 0,
    nearHome: 0,
  }
  const items: Array<unknown> = []

  for (const record of parsed.records) {
    if (record.startDay > toDayValue || record.endDay < fromDay) continue
    const crossing = record.startDay < fromDay || record.endDay > toDayValue
    // 旅のまとめは旅全体の行き先の一覧で、行き先ごとの時刻を持たない。期間内の
    // ぶんだけを残せないので、はみ出すものは期間外の行き先ごと渡さないよう落とす
    if (record.kind === 'memory' && crossing) {
      stats.droppedMemories++
      continue
    }
    let item: Record<string, unknown> = record.raw
    const { points } = record
    if (points) {
      const kept: Array<unknown> = []
      for (const point of points) {
        if (inRange(point.day)) kept.push(point.raw)
      }
      if (record.kind === 'path' && kept.length === 0) continue
      const original = record.raw.timelinePath
      if (!Array.isArray(original) || kept.length !== original.length) {
        item = { ...item, timelinePath: kept }
      }
    }
    if (parsed.format === 'takeout-records' && !includeRaw) {
      item = withoutRawKeys(item)
    }
    if (scrub) {
      const scrubbed = scrub(item)
      if (scrubbed !== item) stats.nearHome++
      if (!isObject(scrubbed)) continue
      const path = scrubbed.timelinePath
      if (record.kind === 'path' && Array.isArray(path) && path.length === 0) {
        continue
      }
      item = scrubbed
    }
    items.push(item)

    stats.total++
    stats.byKind[record.kind]++
    if (record.homeOrWork) stats.homeOrWork++
    // 経路は点単位で削っているので、丸ごと残したものには数えない
    if (crossing && record.kind !== 'path') stats.crossing++
  }

  // 入力と同じ形で組み立て直す。挙げたキー以外（userLocationProfile など）は出ない
  let output: unknown = items
  if (parsed.format === 'takeout-semantic') {
    output = { timelineObjects: items }
  } else if (parsed.format === 'takeout-records') {
    output = { locations: items }
  } else if (parsed.format === 'device') {
    if (includeRaw) {
      const rawSignals: Array<unknown> = []
      for (const signal of parsed.rawSignals) {
        if (!inRange(signal.day)) continue
        // Wi-Fi スキャンは座標が無くても、機器の MAC アドレスから場所を引ける
        if (scrub && isObject(field(signal.raw, 'wifiScan'))) continue
        if (scrub && scrub(signal.raw) === DROP) continue
        rawSignals.push(signal.raw)
      }
      stats.rawSignals = rawSignals.length
      output = { semanticSegments: items, rawSignals }
    } else {
      output = { semanticSegments: items }
    }
  }
  return { output, stats }
}
