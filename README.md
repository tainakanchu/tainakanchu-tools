<div align="center">

![tainakanchu avatar](./public/assets/tainakanchu-avatar.jpg)

# かんちゅツールズ

小さな日常ツールをまとめていく個人プロジェクト。

</div>

## ✨ 現在のアプリ

### 旅行

- **旅程パズル**  
  ヨーロッパ周遊の滞在日数・訪問順・移動手段を、泊数を配り切るパズルとして組み立てる新婚旅行プランナー。  
  URL: `/tools/trip-scheduler`
  - 航空券で確定した期間とIN/OUT都市を前提条件として固定
  - 「残り◯泊」の未割り当てゲージをゼロにするのがゴール
  - ±ボタンと▲▼だけで泊数と訪問順を微調整（ドラッグ不要）
  - 移動手段はdoor-to-door時間で比較し、夜行列車の損得も表示
  - 「必ず行く」「この日はこの都市」などの条件を追加して違反をリアルタイム表示
  - Undo/Redo・localStorage自動保存・JSONの書き出し / 読み込み

- **旅のしおり**  
  旅行の予約状況を進捗として管理し、旅行中は必要な予約情報だけをすぐ呼び出せる予約ダッシュボード。  
  URL: `/tools/trip-notes`
  - 「寝る場所がない夜」を1泊1セルの帯で可視化（色に依存せず模様とアイコンでも区別）
  - 予約状況と支払状況を独立した軸として管理し、予算は通貨別に集計
  - 無料キャンセル期限を相対表現＋絶対日時で併記してカウントダウン
  - 宿が変わるのに交通の予約がない「移動の穴」を自動検出
  - 予約確認メールをAIに読ませて一括取り込み（日時とタイムゾーンだけは確定前に必ず確認）
  - 旅行中の「今」画面は確認番号を画面幅いっぱいに表示、現地語の住所も併記
  - 共有URL / QRコードでの受け渡し、A4縦の印刷しおり（緊急連絡先つき）
  - Undo/Redo・localStorage自動保存・JSONの書き出し / 読み込み

- **台湾入国カードメーカー**  
  台湾オンライン入国カード（TWAC）の一括アップロード用 Excel を、AI による航空券読み取りつきで同行者のぶんまでまとめて作成できるフォーム。  
  URL: `/tools/taiwan-arrival-card`
  - 公式の一括アップロード用テンプレートをそのまま埋めるので TWAC サイトに直接取り込める
  - 旅程・宿泊先は同行者全員で共有し、個人情報だけ人別に入力（最大16名）
  - 航空券・ホテル予約を手持ちのAIに読ませてJSONで貼り戻す一括入力（アプリは外部APIを呼ばない）
  - 入力内容は端末のlocalStorageにのみ保存。パスポート情報は次回の旅行でも再利用できる
  - 過去の旅程をコピーして次の旅行の下書きにできる（日付だけは事故防止で空に）
  - TWAC公式サイトへの導線つき（有料代行をうたう偽サイトへの注意喚起も表示）
  - 入国日ベースで「今日申請できるか」を簡易表示。まだなら開始日をカレンダーに登録できる
  - テンプレートもオフラインキャッシュ済みなので、機内モードでも書き出せる

- **かんちゅの台湾マップ**  
  台湾で実際に行った場所を、かんちゅの主観コメントつきで記録した個人マップ。都市・エリア・やりたいことで絞り込んだ URL をそのまま共有できる。  
  URL: `/tools/taiwan-map`
  - コメントが主役・地図は従。星やランキングは付けず、♥ 特に好き / ○ 人に勧めたい / ◇ 面白かった のラベルだけ
  - 「行った」と「未訪問・気になる」を形と文言で区別（気になるだけの場所をおすすめに見せない）
  - `?city=taipei&area=dadaocheng` や `?category=food&status=visited`、`?spot=<id>` の共有 URL
  - 見る都市の JSON だけを読む（トップは目次だけ、地図ライブラリは地図を出したときだけ読む）
  - デスクトップは一覧＋地図の 2 カラム、スマホは一覧 / 地図の切り替え（既定は一覧）
  - 地図は MapLibre + OpenFreeMap（API キー不要）
  - データの正本は `src/data/taiwan/*.json`。`pnpm taiwan:validate` で検証、`pnpm taiwan:build-data` で `public/data/taiwan/` に配信用 JSON を生成（dev / build が自動実行）

### デスク

- **原寸レイアウトメーカー**  
  免許証やパスポートなどの書類画像を原寸大でA4用紙にレイアウトし、印刷やPDF出力ができるツール。  
  URL: `/tools/actual-size-layout`
  - 最大2枚の画像をアップロード
  - ID-1カード（85.6mm × 54mm）・パスポート見開き（176mm × 125mm）・パスポート単ページ（88mm × 125mm）・カスタムサイズのプリセット
  - 用紙余白・画像の間隔の調整
  - 配置した画像が印刷可能領域を超える場合は注意表示
  - 印刷時は倍率100%で実寸出力

- **リソ風分版メーカー**  
  画像を仮想特色インクの版に分解し、重ね刷りシミュレーション・網点・版ズレ表現つきでリソグラフ風の印刷データを作れる分版ツール。  
  URL: `/tools/risograph`
  - 仮想特色インク2〜4色への分版
  - 実測ベースの順モデルによる重ね刷りシミュレーション
  - AM網点 / blue-noiseスクリーニング
  - 版ズレシミュレーションと焼き込み
  - 版別グレースケールPNG書き出し

- **Web会議レコーダー**  
  イヤホン使用中でも、Web会議の相手の音声（タブ / システム音声）と自分のマイクを左右別チャンネルで録音。文字起こし向けに MP3 / Opus などで軽量に書き出せるブラウザ完結ツール。  
  URL: `/tools/meeting-recorder`
  - 画面共有の音声（Meet などはタブ音声、Windows は画面全体のシステム音声）とマイクを L=マイク / R=相手 で同時録音
  - 録音前にチャンネル別のレベルメーターで入力を確認。マイクの選択・エコー除去 / ノイズ抑制 / 自動音量調整の切り替え
  - 録音は生 PCM のままブラウザ内（OPFS）へ逐次保存。タブが落ちても途中までを「中断（復元可能）」として書き出せる
  - 書き出しは「ステレオ（L=マイク / R=相手）」が既定。「別ファイル」「モノラルミックス」も選べる
  - 形式は MP3 (.mp3、既定) / Opus (.ogg) / AAC-LC (.m4a、ブラウザが対応している場合のみ) / WAV。Worker で実時間よりずっと速く変換
  - MP3 が既定なのは NotebookLM が Ogg Opus を読み込めないため（確認済み）。MP3 はブラウザに符号化器が無いので、LAME の WASM 版（[`@mediabunny/mp3-encoder`](https://www.npmjs.com/package/@mediabunny/mp3-encoder)、LGPL）で符号化する
  - デスクトップ版 Chrome / Edge 専用（Firefox / Safari は画面共有の音声を取得できない）

- **画像拡大**（外部）  
  ドラッグ&ドロップで画像をピクセルパーフェクトに整数倍拡大し、指定サイズで印刷したときの DPI も確認できるツール。  
  別ホストで公開しているツールへのリンクです（このリポジトリには埋め込んでいません）。  
  URL: https://magnify-image.vercel.app/

### イベント

- **マイタイムテーブル**  
  フェスやイベントの公式タイムテーブルを AI で取り込み、見たい出演だけの自分用タイムテーブルを作れるツール。  
  URL: `/tools/timetable`
  - 公式タイムテーブルの画像・PDF・URL を自分の AI（ChatGPT / Claude / Gemini）に読ませ、返ってきた JSON を貼って取り込む（アプリは外部 API を呼ばない）
  - 取り込み時に全角数字・「14:00〜14:40」表記・会場名指定などの揺れを正規化し、エラーと警告を出演単位で一覧表示
  - 会場を列・時刻を縦軸にしたグリッド（会場名と時刻は sticky、現在時刻ライン）、会場別リスト、出演者検索
  - お気に入りだけのマイタイムテーブル（重なり・空き時間・会場移動と間に合うかの警告）と「いま・つぎ」カウントダウン
  - タイムテーブルを URL で共有（サーバ保存なし、お気に入り付きなら相手の画面に「友達の選択」として重ねられる）
  - お気に入りを .ics で書き出し、24 時以降の深夜表記（25:30 など）に対応

- **ドラムロール**  
  スペースキーを押している間ドラムロールが鳴り、放すとシンバル＋キックで「ジャーン」と締まる演出ツール。  
  URL: `/tools/drum-roll`
  - 押している間はスネア連打（音量・ピッチ・パン・間隔を毎打ランダマイズ）
  - 放すとシンバルクラッシュ＋キックの同時ワンショット

- **セトリ画像メーカー**  
  rekordbox・Traktor・Serato の再生履歴を読み込んで、SNS にそのまま載せられるセトリ画像を PNG で作れるブラウザ完結ツール。  
  URL: `/tools/setlist-card`
  - rekordbox XML（プレイリストを選択、HISTORY の最新を自動選択）/ rekordbox テキスト書き出し（UTF-16）/ Traktor History (.nml) / Serato History (.csv) / M3U・M3U8 プレイリスト（rekordbox などの書き出し）を中身から自動判定
  - イベント名・DJ名・日付・会場の入力、曲名の直接編集・ドラッグ並べ替え・追加・削除
  - テンプレートは「ミニマル」「フォト」「トラックリスト」「センター」「エディトリアル」「コピー」「Y2K」。配色（パレット）はテンプレートと別に選べ、写真から作ることもできる。段数は自動 / 1〜3 段、サイズは 4:5 / 9:16 / 1:1 / 16:9
  - 曲番号・BPM・Key・開始時刻（セット開始からの相対）の表示切り替え
  - 40〜80 曲の長いセット向けに、曲数に合わせて 2 行組み → 1 行 → 詰めた組みへ自動で切り替え（文字は幅 1080px で 20px 未満にしない）。幅が足りないときは補足列を省く
  - 複数枚に分ける（自動 / 枚数指定）: 番号は通し、2 枚目以降は小さな見出しと「2/3」表示。ZIP 保存・複数枚まとめての共有に対応
  - 長い曲名・アーティスト名は「省略」「縮める（横 75% まで）」「折り返し（2 行まで）」から選択。汎用のミックス表記（(Original Mix) など）や feat. を省くトグル
  - 写真は「全面背景」か「写真枠」で配置。位置・ズーム（ドラッグ可）、暗さ・ぼかし・モノクロ / ダブルトーン、画像からアクセント色を取る
  - Canvas で描いて保存。出力解像度は標準（1x）/ 高解像度（2x、既定）/ 最高（3x、長辺 4096px まで）。写真入りは自動で JPEG（PNG も選べる）、ファイルサイズを表示し 5MB を超えたら知らせる。対応端末では共有シートから直接投稿できる
  - ファイルも写真もブラウザ内だけで処理し、アップロードしない

- **Traktor マッピングメーカー**  
  汎用 MIDI 機材の Traktor 用マッピングを AI に作らせ、検証して .tsi で書き出せるツール。MIDI Learn と既存 .tsi の改造にも対応。  
  URL: `/tools/traktor-mapping`
  - 機材名・ポート・Device Target と「やりたいこと」を書いてプロンプトをコピーし、自分の AI（ChatGPT / Claude / Gemini）に貼って、返ってきた JSON を貼り戻す（アプリは外部 API を呼ばない）
  - MIDI の番号は、マニュアルの MIDI Implementation Chart を AI に添付するか、Web MIDI の MIDI Learn で調べる（ch / CC・Note・PitchBend / 番号 / 値の範囲を一覧にし、button / fader / encoder（3Fh/41h・7Fh/01h）を推定。名前を付けるとプロンプトに入る）
  - 既存の .tsi（Traktor Settings.tsi のような複数デバイス入りの大きなファイルも可）からデバイスを選び、「これを改造して」と頼める
  - 貼り戻した JSON はその場で検証し、エラーと注意をパス付きで表示。エラーを AI に伝える文をコピーできる
  - マッピングを表でプレビューし、同じ MIDI への入力の重複や、設定されていない Modifier を条件にした割り当てを色付きで示す
  - .tsi と JSON をダウンロード。読み書きは `src/lib/traktor-mapping/`（入力・MIDI Learn の結果は localStorage に保存）

- **ルーレット**（外部）  
  シンプルで使いやすいルーレットアプリ。選択肢を入力してスピンするだけで、ランダムな結果が得られます。  
  別ホストで公開しているツールへのリンクです（このリポジトリには埋め込んでいません）。  
  URL: https://online-roulette-mu.vercel.app/

## 🛠 技術スタック

- Vite + React 19
- TanStack Router / Devtools
- Tailwind CSS v4
- TypeScript 7
- pnpm

## 🚀 セットアップ

```bash
pnpm install
pnpm run dev
```

ローカル開発サーバーはデフォルトで `http://localhost:3000` で起動します。

## 📦 ビルド & チェック

```bash
pnpm run build      # Vite ビルド + tsc
pnpm run typecheck  # 型チェックのみ
pnpm run lint       # oxlint
pnpm run format     # Prettier (チェックのみ)
pnpm run check      # Prettier --write + oxlint --fix まとめ実行
```

## ☁️ デプロイ（Cloudflare Workers）

Cloudflare Workers（Static Assets）にホスティングしています。設定は `wrangler.jsonc` を参照してください。

```bash
pnpm run cf:dev   # ビルド後、wrangler dev でローカル動作確認
pnpm run deploy   # ビルド後、wrangler deploy で本番へ反映
```

初回デプロイ前に `wrangler login` で Cloudflare アカウントと連携してください。

## 🧪 テスト

Vitest を採用しています。

```bash
pnpm run test
```

## 📁 主なディレクトリ

```
src/
├─ components/        ヘッダーなどの共通コンポーネント
├─ lib/               画面から独立した純粋ロジック
│  ├─ trip-scheduler/ 旅程パズルのデータモデル・導出・制約チェック
│  ├─ trip-notes/     旅のしおりのデータモデル・日時処理・夜のカバレッジ計算・共有URL
│  ├─ timetable/      マイタイムテーブルのデータ形式・取り込みの正規化・共有URL・AI プロンプト
│  └─ traktor-mapping/ Traktor のマッピング(.tsi)の読み書き・中間 JSON の検証・コマンドカタログ
├─ routes/            TanStack Router のファイルベースルート
│  ├─ tools/actual-size-layout/  原寸レイアウトメーカーの実装
│  ├─ tools/trip-scheduler/  旅程パズルの実装（`-components` / `-lib` はルート対象外）
│  ├─ tools/trip-notes/      旅のしおりの実装（4タブ構成の予約ダッシュボード）
│  ├─ tools/taiwan-arrival-card/  台湾入国カードメーカーの実装（xlsx生成・選択肢マスタ・AI取り込み）
│  ├─ tools/timetable/       マイタイムテーブルの実装（グリッド・マイ・いま・つぎ・共有）
│  └─ tools/traktor-mapping/ Traktor マッピングメーカーの実装（AI プロンプト・MIDI Learn・プレビュー・書き出し）
├─ styles.css         Tailwind CSS ベースのグローバルスタイル
└─ routeTree.gen.ts   TanStack Router 自動生成ファイル
```

## 🖨 印刷時のポイント

1. ブラウザの印刷ダイアログで用紙を **A4 / 縦向き** に設定
2. **倍率（スケール）を 100%** に固定
3. 余白設定は「なし」またはユーザー指定で調整
4. プレビューでカードがはみ出していないか確認してから印刷 / PDF 保存

## 🔁 CI

`.github/workflows/ci.yml` で GitHub Actions を設定しています。
`main` / `master` への push と Pull Request で下記を実行:

1. pnpm install（`--frozen-lockfile`）
2. `pnpm run build`
3. `pnpm run typecheck`
4. `wrangler deploy --dry-run`（Cloudflare Workers 設定の検証。実デプロイは行いません）

## 🧭 ルーティング

- TanStack Router の `createFileRoute` を利用したファイルベース構成
- `src/routes/__root.tsx` でヘッダーなどの共通レイアウトを定義
- 新しいツールは `src/routes/tools/<app-name>/` に配置し、トップページとヘッダーのリンクリストを更新

## 📌 メモ

- Devtools は開発環境のみで読み込まれ、印刷時は自動的に非表示になります
- Tailwind の `@media print` 設定で、印刷出力時の余白やサイズを厳密に調整しています

---

今後も便利なツールを少しずつ追加予定です。アイデアがあれば issue や PR でどうぞ！ 👋
