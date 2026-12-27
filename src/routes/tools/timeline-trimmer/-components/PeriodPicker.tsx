import { useState } from 'react'
import { formatCount } from '../-lib/format'
import type { LoadSummary } from '../-lib/trimmer.worker'
import { card, muted, pressedButton, secondaryButton } from './styles'

export type Period = { from: string; to: string }

export function monthPeriod(year: string, month: number): Period {
  const prefix = `${year}-${String(month).padStart(2, '0')}`
  // 翌月の 0 日目 = 当月の末日
  const lastDate = new Date(Date.UTC(Number(year), month, 0)).getUTCDate()
  return { from: `${prefix}-01`, to: `${prefix}-${lastDate}` }
}

const yearPeriod = (year: string): Period => ({
  from: `${year}-01-01`,
  to: `${year}-12-31`,
})

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/

/** 書き出せない期間なら理由を返す */
export function periodError({ from, to }: Period): string | null {
  if (!DATE_RE.test(from) || !DATE_RE.test(to)) {
    return '開始日と終了日を入力してください。'
  }
  return from > to ? '開始日が終了日より後になっています。' : null
}

const dateInput =
  'mt-1 block w-full min-w-0 rounded-lg border border-gray-300 bg-white px-3 py-2 text-base text-gray-900 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-100'

const chip = `${secondaryButton} ${pressedButton}`

type Props = {
  summary: LoadSummary
  period: Period
  onChange: (period: Period) => void
}

export function PeriodPicker({ summary, period, onChange }: Props) {
  const [year, setYear] = useState(() => period.from.slice(0, 4))
  const selected = summary.years.find((y) => y.year === year)
  const error = periodError(period)
  const matches = (other: Period) =>
    period.from === other.from && period.to === other.to

  // 日付欄で別の年に移ったら、月ボタンもその年に追随させる
  const changeDate = (next: Period, edited: string) => {
    const editedYear = edited.slice(0, 4)
    if (summary.years.some((y) => y.year === editedYear)) setYear(editedYear)
    onChange(next)
  }

  return (
    <section aria-labelledby="period-heading" className={card}>
      <h2 id="period-heading" className="font-bold">
        期間
      </h2>

      <div role="group" aria-label="年" className="mt-3 flex flex-wrap gap-2">
        {summary.years.map((y) => (
          <button
            key={y.year}
            type="button"
            aria-pressed={matches(yearPeriod(y.year))}
            className={`${chip} ${y.year === year ? 'border-cyan-600! dark:border-cyan-400!' : ''}`}
            onClick={() => {
              setYear(y.year)
              onChange(yearPeriod(y.year))
            }}
          >
            {y.year}年
            <span className="ml-1 text-xs font-normal text-gray-500 dark:text-gray-400">
              {formatCount(y.count)}件
            </span>
          </button>
        ))}
      </div>

      {selected ? (
        <div
          role="group"
          aria-label={`${selected.year}年の月`}
          className="mt-3 grid grid-cols-4 gap-2 sm:grid-cols-6"
        >
          {selected.months.map((count, i) => {
            const target = monthPeriod(selected.year, i + 1)
            return (
              <button
                key={target.from}
                type="button"
                disabled={count === 0}
                aria-pressed={matches(target)}
                className={chip}
                onClick={() => onChange(target)}
              >
                <span className="block">{i + 1}月</span>
                <span className="block text-xs font-normal text-gray-500 dark:text-gray-400">
                  {formatCount(count)}件
                </span>
              </button>
            )
          })}
        </div>
      ) : null}

      <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
        <label className="min-w-0 text-sm font-semibold">
          開始日
          <input
            type="date"
            className={dateInput}
            value={period.from}
            min={summary.firstDay ?? undefined}
            max={summary.lastDay ?? undefined}
            onChange={(e) =>
              changeDate({ ...period, from: e.target.value }, e.target.value)
            }
          />
        </label>
        <label className="min-w-0 text-sm font-semibold">
          終了日
          <input
            type="date"
            className={dateInput}
            value={period.to}
            min={summary.firstDay ?? undefined}
            max={summary.lastDay ?? undefined}
            onChange={(e) =>
              changeDate({ ...period, to: e.target.value }, e.target.value)
            }
          />
        </label>
      </div>
      {error ? (
        <p
          role="alert"
          className="mt-2 text-sm text-rose-700 dark:text-rose-400"
        >
          {error}
        </p>
      ) : null}
      <p className={`mt-2 ${muted}`}>
        {summary.dayBasis === 'recorded'
          ? '日付は記録に書かれた現地時刻で判定しています。'
          : `タイムゾーン情報のない記録があるため、その分はこのブラウザのタイムゾーン（${Intl.DateTimeFormat().resolvedOptions().timeZone}）の日付で判定しています。`}
      </p>
    </section>
  )
}
