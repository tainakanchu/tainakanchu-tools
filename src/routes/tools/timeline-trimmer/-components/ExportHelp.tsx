import { muted } from './styles'

export function ExportHelp() {
  return (
    <details className={muted}>
      <summary className="cursor-pointer font-semibold text-gray-800 dark:text-gray-200">
        タイムラインの書き出し方
      </summary>
      <dl className="mt-2 flex flex-col gap-2">
        <div>
          <dt className="font-semibold">Android</dt>
          <dd>
            端末の設定 → 位置情報 → 位置情報サービス → タイムライン →
            タイムライン データをエクスポート
          </dd>
        </div>
        <div>
          <dt className="font-semibold">iPhone</dt>
          <dd>
            Google マップ → プロフィール → 設定 → 個人的なコンテンツ →
            タイムライン データをエクスポート
          </dd>
        </div>
      </dl>
      <p className="mt-2">
        スマホに保存したファイルは、このページでそのまま選べます。iPhone
        は「ファイル」アプリに保存してから選んでください。
      </p>
      <p className="mt-2 text-xs">
        メニュー名は OS やアプリの版で変わることがあります。
      </p>
    </details>
  )
}
