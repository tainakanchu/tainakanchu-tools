/**
 * ステップ 1: 機材と、やりたいことの入力。
 *
 * MIDI の情報は「マニュアルの MIDI Implementation Chart を AI に添付する」か
 * 「下の MIDI Learn で調べる」のどちらでもよい。ここではその 2 つの道を案内するだけで、
 * どちらかを強制しない(マニュアルの無い機材も、Web MIDI の使えないブラウザもあるため)。
 */

import { useId } from 'react'
import { Cable } from 'lucide-react'
import {
  cardClass,
  fieldClass,
  labelClass,
  sectionTitleClass,
} from '../-lib/styles'
import {
  DEVICE_TARGET_OPTIONS,
  MIXING_MODE_OPTIONS,
  parseDeviceTarget,
  parseMixingMode,
} from '../-lib/types'
import type {
  BaseMapping,
  DeviceInput,
  DeviceTarget,
  MixingMode,
} from '../-lib/types'
import { TsiImport } from './TsiImport'

const TARGET_LABELS: Record<DeviceTarget, string> = {
  Focus: 'Focus(フォーカス中のデッキ)',
  A: 'Deck A',
  B: 'Deck B',
  C: 'Deck C',
  D: 'Deck D',
}

const MIXING_LABELS: Record<MixingMode, string> = {
  internal: 'Internal(Traktor のミキサーを操作する)',
  external: 'External(機材本体のミキサーで混ぜる)',
}

const WISHES_PLACEHOLDER = `例:
- 左半分をデッキ A、右半分をデッキ B
- フェーダーはボリューム、上のノブはフィルター
- 左下のボタンを SHIFT にして、SHIFT + PLAY で SYNC
- PLAY と CUE のボタンは LED も光らせたい`

interface DeviceFormProps {
  device: DeviceInput
  wishes: string
  base: BaseMapping | null
  onDeviceChange: (patch: Partial<DeviceInput>) => void
  onWishesChange: (wishes: string) => void
  onBaseChange: (base: BaseMapping | null) => void
}

export function DeviceForm({
  device,
  wishes,
  base,
  onDeviceChange,
  onWishesChange,
  onBaseChange,
}: DeviceFormProps) {
  const id = useId()
  return (
    <section className={cardClass} aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`} className={sectionTitleClass}>
        <Cable
          size={18}
          aria-hidden="true"
          className="text-cyan-600 dark:text-cyan-400"
        />
        1. 機材と、やりたいこと
      </h2>

      <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
        <label className="space-y-1 sm:col-span-2">
          <span className={labelClass}>機材名</span>
          <input
            type="text"
            value={device.name}
            onChange={(e) => onDeviceChange({ name: e.target.value })}
            placeholder="例: Roland DJ-202"
            className={fieldClass}
          />
          <span className="block text-xs text-gray-500 dark:text-gray-400">
            Controller Manager に出る名前と、書き出すファイル名になります。
          </span>
        </label>
        <label className="space-y-1">
          <span className={labelClass}>In ポート(任意)</span>
          <input
            type="text"
            value={device.inPort}
            onChange={(e) => onDeviceChange({ inPort: e.target.value })}
            placeholder="空なら All Ports"
            className={fieldClass}
          />
        </label>
        <label className="space-y-1">
          <span className={labelClass}>Out ポート(任意)</span>
          <input
            type="text"
            value={device.outPort}
            onChange={(e) => onDeviceChange({ outPort: e.target.value })}
            placeholder="空なら All Ports"
            className={fieldClass}
          />
        </label>
        <label className="space-y-1 sm:col-span-2">
          <span className={labelClass}>Device Target</span>
          <select
            value={device.target}
            onChange={(e) => {
              const target = parseDeviceTarget(e.target.value)
              if (target) onDeviceChange({ target })
            }}
            className={fieldClass}
          >
            {DEVICE_TARGET_OPTIONS.map((t) => (
              <option key={t} value={t}>
                {TARGET_LABELS[t]}
              </option>
            ))}
          </select>
          <span className="block text-xs text-gray-500 dark:text-gray-400">
            割り当てのターゲットを「Device」にしたコマンドが、どのデッキを操作するか。
          </span>
        </label>
        <label className="space-y-1 sm:col-span-2">
          <span className={labelClass}>ミキシング</span>
          <select
            value={device.mixing}
            onChange={(e) => {
              const mixing = parseMixingMode(e.target.value)
              if (mixing) onDeviceChange({ mixing })
            }}
            className={fieldClass}
          >
            {MIXING_MODE_OPTIONS.map((m) => (
              <option key={m} value={m}>
                {MIXING_LABELS[m]}
              </option>
            ))}
          </select>
          <span className="block text-xs text-gray-500 dark:text-gray-400">
            ミキサー付きの機材で、Traktor の Mixing Mode を External
            にして本体で混ぜるなら
            External。ボリューム・EQ・フィルターなどを割り当てなくなります。
          </span>
        </label>
        <label className="space-y-1 sm:col-span-2">
          <span className={labelClass}>やりたいこと</span>
          <textarea
            value={wishes}
            onChange={(e) => onWishesChange(e.target.value)}
            rows={6}
            placeholder={WISHES_PLACEHOLDER}
            className={`${fieldClass} resize-y`}
          />
        </label>
      </div>

      <div className="mt-4 rounded-xl border border-gray-200 bg-gray-50 p-3 text-sm text-gray-700 dark:border-gray-700 dark:bg-gray-800/50 dark:text-gray-300">
        <p className="font-semibold text-gray-800 dark:text-gray-100">
          MIDI の番号は、次のどちらかで AI に伝えます
        </p>
        <ul className="mt-1 list-disc space-y-1 pl-5">
          <li>
            機材のマニュアルにある
            <strong className="font-semibold">MIDI Implementation Chart</strong>
            (PDF・スクリーンショット)を、プロンプトと一緒に AI に添付する
          </li>
          <li>
            下の「MIDI
            Learn」で機材を触って調べる(調べた一覧はプロンプトに自動で入ります)
          </li>
        </ul>
      </div>

      <TsiImport
        base={base}
        onBaseChange={onBaseChange}
        onDeviceFill={(fill) => {
          // 空の欄だけ埋める。利用者が入れた値は上書きしない
          const patch: Partial<DeviceInput> = {}
          if (!device.name.trim() && fill.name) patch.name = fill.name
          if (!device.inPort.trim() && fill.inPort) patch.inPort = fill.inPort
          if (!device.outPort.trim() && fill.outPort)
            patch.outPort = fill.outPort
          if (Object.keys(patch).length > 0) onDeviceChange(patch)
        }}
      />
    </section>
  )
}
