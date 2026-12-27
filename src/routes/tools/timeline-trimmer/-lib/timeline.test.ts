import { describe, expect, it } from 'vitest'
import {
  UnknownFormatError,
  dailyCounts,
  filterTimeline,
  parseTimeline,
  yearMonthCounts,
} from './timeline'

// 実行環境の TZ に左右されないように、フォールバックは必ず注入する
const parse = (data: unknown, offset = 0) =>
  parseTimeline(data, { fallbackOffsetMinutes: () => offset })

const trim = (data: unknown, from: string, to = from, includeRaw = false) =>
  filterTimeline(parse(data), { from, to, includeRaw })

const visit = (
  startTime: string,
  endTime: string,
  semanticType = 'UNKNOWN',
  offset?: number,
) => ({
  startTime,
  endTime,
  ...(offset === undefined
    ? {}
    : {
        startTimeTimezoneUtcOffsetMinutes: offset,
        endTimeTimezoneUtcOffsetMinutes: offset,
      }),
  visit: { topCandidate: { semanticType } },
})

const point = (time: string) => ({ point: '50.05°, 14.34°', time })

describe('形式の判定', () => {
  const segment = visit('2024-04-03T08:00:00Z', '2024-04-03T09:00:00Z')

  it('device', () => {
    const data = { semanticSegments: [segment], extra: 1 }
    expect(parse(data).format).toBe('device')
    expect(trim(data, '2024-04-03').output).toEqual({
      semanticSegments: [segment],
    })
    expect(trim(data, '2024-04-04').output).toEqual({ semanticSegments: [] })
  })

  it('device-array', () => {
    expect(parse([segment]).format).toBe('device-array')
    expect(trim([segment], '2024-04-03').output).toEqual([segment])
  })

  it('takeout-semantic（ISO と旧 epoch ms）', () => {
    const data = {
      timelineObjects: [
        {
          activitySegment: {
            duration: {
              startTimestamp: '2024-04-03T08:00:00Z',
              endTimestamp: '2024-04-03T09:00:00Z',
            },
          },
        },
        {
          placeVisit: {
            duration: {
              startTimestampMs: String(Date.UTC(2024, 4, 1, 8)),
              endTimestampMs: String(Date.UTC(2024, 4, 1, 9)),
            },
            location: { semanticType: 'TYPE_HOME' },
          },
        },
      ],
    }
    expect(parse(data).format).toBe('takeout-semantic')
    const { output, stats } = trim(data, '2024-05-01')
    expect(output).toEqual({ timelineObjects: [data.timelineObjects[1]] })
    expect(stats.homeOrWork).toBe(1)
  })

  it('takeout-records は生データのキーを除き、元は変えない', () => {
    const location = {
      timestampMs: String(Date.UTC(2024, 3, 3)),
      latitudeE7: 1,
      activeWifiScan: {},
      locationMetadata: [],
      deviceTag: 1,
    }
    const data = {
      locations: [
        location,
        { timestamp: '2024-04-05T00:00:00Z', latitudeE7: 2 },
      ],
    }
    const original = structuredClone(data)
    expect(parse(data).format).toBe('takeout-records')
    expect(trim(data, '2024-04-03').output).toEqual({
      locations: [{ timestampMs: location.timestampMs, latitudeE7: 1 }],
    })
    expect(trim(data, '2024-04-03', '2024-04-03', true).output).toEqual({
      locations: [location],
    })
    expect(data).toEqual(original)
  })

  it('未知の形式はエラー', () => {
    for (const data of [null, 1, 'x', {}, [], [{ a: 1 }], { locations: 1 }]) {
      expect(() => parse(data)).toThrow(UnknownFormatError)
    }
  })

  it('時刻が読めないレコードは数えて落とす', () => {
    const parsed = parse({
      semanticSegments: [
        segment,
        null,
        visit('いつか', '2024-04-03T09:00:00Z'),
        visit('2024-04-03T08:00:00', '2024-04-03T09:00:00'),
        {
          startTime: segment.startTime,
          endTime: segment.endTime,
          timelinePath: [null],
        },
      ],
    })
    expect(parsed.records).toHaveLength(1)
    expect(parsed.skipped).toBe(4)
  })
})

describe('現地日', () => {
  it('明示オフセットを文字列のオフセットより優先する', () => {
    // 現地（+02:00）では 4/2 の 23 時台、日本時間の文字列では 4/3
    const data = [
      visit(
        '2024-04-03T06:00:00+09:00',
        '2024-04-03T06:30:00+09:00',
        'UNKNOWN',
        120,
      ),
    ]
    expect(trim(data, '2024-04-02').stats.total).toBe(1)
    expect(trim(data, '2024-04-03').stats.total).toBe(0)
    expect(parse(data).dayBasis).toBe('recorded')
  })

  it('オフセットの無い経路は近くの滞在のオフセットを使う', () => {
    const data = [
      visit(
        '2024-04-03T01:00:00+09:00',
        '2024-04-03T05:00:00+09:00',
        'UNKNOWN',
        120,
      ),
      // 遠くにある別のオフセットは使わない
      visit(
        '2024-05-01T12:00:00+09:00',
        '2024-05-01T13:00:00+09:00',
        'UNKNOWN',
        540,
      ),
      {
        startTime: '2024-04-03T06:00:00+09:00',
        endTime: '2024-04-03T08:00:00+09:00',
        timelinePath: [point('2024-04-03T06:30:00+09:00')],
      },
    ]
    expect(trim(data, '2024-04-02').stats.byKind.path).toBe(1)
    expect(trim(data, '2024-04-03').stats.byKind.path).toBe(0)
  })

  it('旅のまとめのオフセットは旅行先の記録に使わない', () => {
    const data = [
      {
        ...visit(
          '2024-04-01T00:00:00+09:00',
          '2024-04-10T00:00:00+09:00',
          'UNKNOWN',
          540,
        ),
        visit: undefined,
        timelineMemory: { trip: {} },
      },
      visit(
        '2024-04-03T01:00:00+09:00',
        '2024-04-03T05:00:00+09:00',
        'UNKNOWN',
        120,
      ),
      {
        startTime: '2024-04-03T06:00:00+09:00',
        endTime: '2024-04-03T08:00:00+09:00',
        timelinePath: [point('2024-04-03T06:30:00+09:00')],
      },
    ]
    expect(trim(data, '2024-04-02').stats.byKind.path).toBe(1)
  })

  it('長いレコードに含まれる時刻はそのオフセットを使う', () => {
    const data = [
      visit('2024-04-01T00:00:00Z', '2024-04-10T00:00:00Z', 'UNKNOWN', 120),
      visit('2024-04-02T00:00:00Z', '2024-04-02T01:00:00Z'),
      visit('2024-04-08T22:30:00Z', '2024-04-08T22:40:00Z'),
      // 時刻としてはこちらが近くても、含んでいる長いレコードを優先する
      visit('2024-04-08T00:00:00Z', '2024-04-08T01:00:00Z', 'UNKNOWN', -600),
    ]
    expect(parse(data).records[2].startDay).toBe(
      parse(data).records[1].startDay + 7,
    )
  })

  it('文字列のオフセット、無ければフォールバック', () => {
    const local = [
      visit('2024-04-03T00:30:00+09:00', '2024-04-03T01:00:00+09:00'),
    ]
    expect(trim(local, '2024-04-03').stats.total).toBe(1)
    expect(parse(local).dayBasis).toBe('recorded')

    const utc = [visit('2024-04-02T20:00:00Z', '2024-04-02T21:00:00Z')]
    const parsed = parse(utc, 540)
    expect(parsed.dayBasis).toBe('browser')
    expect(dailyCounts(parsed).firstDay).toBe('2024-04-03')
  })
})

describe('期間の絞り込み', () => {
  it('日またぎの滞在は両方の日に含み、0:00 ちょうどの終了は翌日に含めない', () => {
    const overnight = [
      visit('2024-04-03T22:00:00+02:00', '2024-04-04T08:00:00+02:00'),
    ]
    expect(trim(overnight, '2024-04-03').stats.crossing).toBe(1)
    expect(trim(overnight, '2024-04-04').stats.total).toBe(1)

    const untilMidnight = [
      visit('2024-04-03T22:00:00+02:00', '2024-04-04T00:00:00+02:00'),
    ]
    expect(trim(untilMidnight, '2024-04-04').stats.total).toBe(0)

    const instant = [
      visit('2024-04-04T00:00:00+02:00', '2024-04-04T00:00:00+02:00'),
    ]
    expect(trim(instant, '2024-04-04').stats.total).toBe(1)
  })

  it('経路は点単位で削る（time）', () => {
    const data = [
      {
        startTime: '2024-04-03T23:00:00+02:00',
        endTime: '2024-04-04T01:00:00+02:00',
        timelinePath: [
          point('2024-04-03T23:30:00+02:00'),
          point('2024-04-04T00:30:00+02:00'),
        ],
      },
    ]
    expect(trim(data, '2024-04-04').output).toEqual([
      { ...data[0], timelinePath: [data[0].timelinePath[1]] },
    ])
    expect(trim(data, '2024-04-05').output).toEqual([])
    expect(data[0].timelinePath).toHaveLength(2)
  })

  it('経路は点単位で削る（開始からの相対分）', () => {
    const data = [
      {
        startTime: '2024-04-03T23:00:00.000+02:00',
        endTime: '2024-04-04T01:00:00.000+02:00',
        timelinePath: [
          { point: 'a', durationMinutesOffsetFromStartTime: '30' },
          { point: 'b', durationMinutesOffsetFromStartTime: 90 },
        ],
      },
    ]
    expect(trim(data, '2024-04-04').output).toEqual([
      { ...data[0], timelinePath: [data[0].timelinePath[1]] },
    ])
  })

  it('旅のまとめは期間に収まるときだけ残す', () => {
    const memory = {
      startTime: '2024-04-03T08:00:00Z',
      endTime: '2024-04-06T08:00:00Z',
      timelineMemory: { trip: { destinations: [{}] } },
    }
    const whole = trim([memory], '2024-04-03', '2024-04-06')
    expect(whole.output).toEqual([memory])
    expect(whole.stats.droppedMemories).toBe(0)

    const partial = trim([memory], '2024-04-04', '2024-04-06')
    expect(partial.output).toEqual([])
    expect(partial.stats).toMatchObject({ total: 0, droppedMemories: 1 })
  })

  it('userLocationProfile と rawSignals は既定で出力しない', () => {
    const signals = [
      { position: { timestamp: '2024-04-03T08:00:00Z' } },
      { wifiScan: { deliveryTime: '2024-04-04T08:00:00Z' } },
      { activityRecord: { timestamp: '2024-04-03T09:00:00Z' } },
    ]
    const data = {
      semanticSegments: [],
      rawSignals: signals,
      userLocationProfile: { frequentPlaces: [] },
    }
    expect(trim(data, '2024-04-03').output).toEqual({ semanticSegments: [] })
    const included = trim(data, '2024-04-03', '2024-04-03', true)
    expect(included.output).toEqual({
      semanticSegments: [],
      rawSignals: [signals[0], signals[2]],
    })
    expect(included.stats.rawSignals).toBe(2)
  })

  it('自宅・職場は全体一致で判定する', () => {
    const types = [
      'HOME',
      'INFERRED_HOME',
      'Inferred Home',
      'Home',
      'WORK',
      'INFERRED_WORK',
      'Work',
      'HOMEWARE',
      'UNKNOWN',
    ]
    const data = types.map((type) =>
      visit('2024-04-03T08:00:00Z', '2024-04-03T09:00:00Z', type),
    )
    expect(trim(data, '2024-04-03').stats.homeOrWork).toBe(7)
  })
})

describe('件数', () => {
  it('年・月は重なるレコード数を重複なく数える', () => {
    const daily = dailyCounts(
      parse([
        visit('2023-12-30T10:00:00Z', '2024-01-02T10:00:00Z'),
        visit('2024-01-01T10:00:00Z', '2024-01-01T11:00:00Z'),
        visit('2024-03-05T10:00:00Z', '2024-03-05T11:00:00Z'),
      ]),
    )
    expect(daily.firstDay).toBe('2023-12-30')
    expect(daily.lastDay).toBe('2024-03-05')
    expect(daily.days.find((d) => d.day === '2024-01-01')?.count).toBe(2)

    const [y2023, y2024] = yearMonthCounts(daily)
    expect(y2023.count).toBe(1)
    expect(y2023.months[11]).toBe(1)
    expect(y2024.count).toBe(3)
    expect(y2024.months.slice(0, 3)).toEqual([2, 0, 1])
  })

  it('rawSignals は数えない', () => {
    const parsed = parse({
      semanticSegments: [],
      rawSignals: [{ position: { timestamp: '2024-04-03T08:00:00Z' } }],
    })
    expect(dailyCounts(parsed)).toEqual({
      firstDay: null,
      lastDay: null,
      days: [],
    })
  })
})
