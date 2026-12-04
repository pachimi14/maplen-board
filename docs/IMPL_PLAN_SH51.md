# IMPL_PLAN_SH51 — 新規装備(DISCOVERY)の期待値履歴チャートを出す

> 1計画書=1縦切りテーマ(PR-001)。全セクション必須(PR-002)。
> 承認者: ユーザー(2026-12-04「出して」) / 実装: implementer
> 決定: DECISION_LOG LULU-190(本計画で新規)。関連: LULU-153 / LULU-176 / LULU-178

## 0. 目的と背景

### 0.1 目的(一文)

**新規追加された装備でも、強化費の期待値とその推移が New Equipment ページ(`#/starforce/discovery`)で見られる。**

北極星への寄与: 間接。主目的はユーザー自身の観測需要(2026-12-04 の指示)。ただし新装備の価格形成は「今しか見られない・取り直せない」情報で、SF ページの既存チャートが構造的に扱えない唯一の空白地帯である(§0.2 の事実1)。寄与を過大に書かない。

### 0.2 実測した前提(統括が 2026-12-04 に公式API・本番VPSで確認。推測は含まない)

1. **公式 `enhance-price/history` は新規装備にほぼ何も返さない。** PC から 160日窓・帯 0/5/11/15/21 で実測: `1113306` は全帯 `points=0`、`1032330` は `itemUpgrade 15` のみ 108点(2026-11-29T16:00Z〜12-04T03:00Z)で他は 0点。対照の既存装備 `1003720` は正常。→ **既存4時間足(`sf_price_history_hourly`/`_4h`)の材料は無い。SH-32 §「DISCOVERY 中の装備を既存のチャート用装備リストに足さない」の判断は今も有効。**
2. **5分ポーリングの履歴は健全に溜まっている。** 本番 VPS の `sf_discovery_price_history`:

   | item_id | 装備 | 行数 | 構成 | 期間 | >6分の欠測 |
   |---|---|---|---|---|---|
   | 1032330 | Estella Earrings | 54,150 | 25帯 × 2,166時刻 | 2026-11-30T10:19Z 〜 現在 | **0件** |
   | 1113306 | Endless Terror | 54,150 | 25帯 × 2,166時刻 | 2026-11-30T10:19Z 〜 現在 | **0件** |
   | 1004811 | Arcane Umbra Thief Hat | 173,450 | 25帯 × 6,938時刻 | 2026-08-15 〜 08-27 | 3件(計約307分) |
   | 1053064 | Arcane Umbra Mage Suit | 131,550 | 25帯 × 5,262時刻 | 2026-08-15 〜 08-24 | 1件(184分) |
   | 1152199 | Arcane Umbra Thief Shoulder | 173,500 | 25帯 × 6,940時刻 | 2026-08-15 〜 08-27 | 3件(計約302分) |

   1日あたり **576時刻**ちょうど。1行は **1分の価格ウィンドウ**(`price_at` → `end_at` が 1分)で、5分ごとに `currentPrice` と `previousPrice` の2分ぶんが入るため、実効粒度は約2.5分。
3. **価格の床 `1e-06` は欠測マーカーではない。** 動的価格は「強化されると跳ね、使われないと床まで連続的に減衰する」。実データ(`1032330`・帯20):
   `1.6e-05 → 1.5e-05 → 1.4e-05 → 1.3e-05 → 1.0e-05 → 6e-06 → 3e-06 → …(床 1e-06)`、
   逆向き(帯0): `1e-06 → 18,336.6(01:14Z) → 17,437.9 → 16,583.3 → 15,770.5(01:29Z、15分で -14%) → 3,288.0(04:05Z)`。
   `price ≤ 1e-05` の行は `1032330` で 39,681行(大半がちょうど `1e-06`)。→ **床の値を null に潰すのは誤り。本物の価格として扱う。**
4. **既存 `/sf-history/discovery/prices` は最新1点しか返さない**(設計どおり)。履歴を読む口はどこにも無い。
5. **サーバーは既に VPS で動いている**(`app.py` / port 8785 / `api.lulumi-tools.com`)。履歴テーブルは同じ DB の中にある。→ **必要なのは読み出しルート1本だけで、PC へのデータ複製は不要。5分ポーリングがそのまま画面に反映される。**
6. 既存 `SfHistoryChart` は `average` / `filledBands` を省略しても動く(実コードで確認: `average != null` ガード、`filledBandRange` は非配列に `null` を返す)。→ **無改造で再利用できる。**

### 0.3 設計判断(architecture-review を通した結果)

- **正の所在**: 形成期価格の正は `sf_discovery_price_history`(唯一の書き手は `scripts/poll_discovery.py`)。本計画は**読むだけ**。期待値計算の正は `sfhistory/starforce.js`(移植物・golden付き)と `sfhistory/domain/series.js`。**正を1つも増やさない。**
- **計算かデータか**: 期待値は★範囲(ユーザー入力)に依存するので事前計算できない → **フロントで計算**。サーバーは「25帯の価格スナップショット列」を返すだけ。
- **同期面を増やさない**: 応答の形を既存 `/sf-history/prices` の `points[{date, prices[]}]` と**同型**にする。これにより `buildExpectedSeries` / `SfHistoryChart` を**無改造で再利用**でき、期待値計算の実装が2箇所に分かれない。
- **1点 = 実在する1つの `price_at` の25帯横断面**。帯ごとに違う時刻の値を混ぜない(混ぜると「存在しなかった瞬間」を発明することになる)。丸めた時刻も作らない。
- **作らないリスト(本計画では作らない)**:
  - 期間タブ(`PeriodTabs`) — 窓が数日しかなく 7D/14D 以外が無意味
  - 平均・高値・安値・パーセンタイル(`SummaryCards` の統計部) — 床への減衰で平均が床に寄り、「平均的な費用」としてミスリードになる
  - チャートの形成帯シェーディング(SH-38 相当)、週別ヒートマップ — まず数字と線が見えることが目的
  - 新テーブル・マイグレーション・上流への新規アクセス

## 1. スコープ

### 触るファイル

**server/sf-history/**
- `db.py` — 読み取りアクセサを**追加のみ**
- `app.py` — 新ルート1本を**追加のみ**
- `contract/response_fields.json` — 新エンドポイントの項目を追加(SH-20 の規律: ここに先に書く)
- `tests/test_db_discovery.py` / `tests/test_app_discovery.py` / `tests/test_response_contract.py` — テスト追加
- `README.md` — Endpoints の表に新ルートを1行

**exp_ranking/web/src/**
- `sfhistory/discovery/domain/discoverySeries.js`(**新規**)+ `discoverySeries.test.js`(**新規**)
- `sfhistory/discovery/integrations/discoverySource.js` — `loadPriceHistory` を追加
- `sfhistory/discovery/integrations/discoverySource.test.js` — テスト追加
- `sfhistory/discovery/DiscoveryRoot.jsx` — UI ブロック追加
- `sfhistory/integrations/contract.test.js` — 新エンドポイントの行を追加
- `i18n/locales/{ja,en,es,th,vi,zh-TW}.json` — **6言語同時**

### 触らないもの(1バイトも変えない)

- `server/sf-history/schema.sql`、`scripts/poll_discovery.py`、`scripts/scan_discovery.py`、`fetcher.py`、`fetch_latest.py`、`aggregate.py`
- 既存6ルートの応答: `/sf-history/prices` `/latest` `/cube-prices` `/discovery/equipment` `/discovery/prices` `/discovery/recent`
- `sfhistory/SfHistoryRoot.jsx`、`sfhistory/components/SummaryCards.jsx`、`sfhistory/components/StarRangeSelector.jsx`、`sfhistory/domain/series.js`、`sfhistory/starforce.js`(**すべて無改造で再利用**)
- `sfhistory/domain/format.js` の `bucketDisplayDate` / `formatBucketRange` の**シグネチャと既定挙動**(呼ぶ・呼ばないの切り替えはチャート側で行う)

### 1-1. 計画改訂(2026-12-04、統括裁定。実装担当の停止報告を受けて)

**`sfhistory/components/SfHistoryChart.jsx` と `sfhistory/domain/chartColumns.js` を「触らないもの」から除外する。** 後方互換のオプトイン1つ(既定は現状の挙動)の追加のみを許可する。

- 理由(実コードで確認済み): `bucketDisplayDate`(`domain/format.js:322`)は `asOf` の無い点に `date + 4h` を返し、`SfHistoryChart` のツールチップは `formatBucketRange(point.date)` で4時間幅を描く。本計画の点は「実在する1つの `price_at` の瞬間値」なので、無改造で渡すと**全点の時刻が +4h ずれ、存在しない4時間幅が表示される**。計画書 §0.2 事実6 の「省略しても動く」は「描画が落ちない」ことの確認で、時刻の意味までは検証していなかった(統括の不備)
- 却下案: ①4時間幅と +4h を注記付きで受け入れる → 画面の約束と計算の実体が食い違う(判断原則2)ので却下。②New Equipment 専用の薄いチャートを新規作成 → ツールチップ・軸・凡例ロジックの複製=**検証なき同期面**を1つ増やす(architecture-review Step 7)ので却下
- 許可の条件(すべて満たすこと):
  1. 既存呼び出し(`SfHistoryRoot.jsx` / `CubePricesRoot.jsx`)の引数を**1文字も変えない**
  2. 新 prop 省略時の挙動が現状と**バイト単位で同一**。既存 vitest を無修正で緑に保ち、さらに「prop 省略時は `displayDate` が `date + 4h` のまま」を固定するテストを追加する
  3. 分岐は **①表示時刻の決定 ②バケット幅注記の有無** の2点のみ。色・凡例・他のツールチップ要素・`extraSeries` は触らない
  4. `domain/format.js` は変更しない(`bucketDisplayDate` / `formatBucketRange` を呼ぶか呼ばないかをチャート側で切り替える)
- DB への書き込み(本計画のコードに書き込みは一切無い)
- 上流への HTTP(本ルートのリクエスト数は **0**)

## 2. 変わってよいもの・いけないもの

**変わってよい**
- New Equipment ページに UI ブロックが増える(★範囲セレクタ / 現在の期待値 / 期待値の履歴チャート / 形成中の帯の注記)
- `server/sf-history/README.md` の Endpoints 表
- 6ロケールにキーが増える(同じキーが6つ)

**変わってはいけない**
- 既存6ルートの応答キーと値(既存の `tests/test_app*.py` / `test_response_contract.py` を**無修正で緑**)
- SF ページ(`#/starforce`)と Cube ページの描画(既存 vitest を**無修正で緑**)
- DB の内容(読み取り専用)
- 6ロケールのキー対称性(`localeParity.test.js`)

## 3. 新しい契約(本計画が決める唯一の新 API)

```
GET /sf-history/discovery/price-history?itemId=<代表itemId>&granularityMinutes=15&days=14
```

- `itemId` **必須**・**代表のみ**(`/discovery/prices` と同じ規則。`sf_discovery_monitored_groups` に無ければ 404)
- `granularityMinutes` 省略時 **15**。許可値は **{5, 15, 60} の許可リスト方式**(それ以外は 400)。任意値を受けると計算量と応答サイズが読めなくなるため
- `days` 省略時 **14**、最大 **180**(範囲外は 400)
- `is_active = 0`(監視終了済み)の装備も、行が残っている限り返す

**応答**

```json
{
  "itemId": 1113306,
  "itemName": "Endless Terror",
  "upgradeCount": 25,
  "granularityMinutes": 15,
  "days": 14,
  "startDate": "2026-11-30T10:19:00Z",
  "endDate": "2026-12-04T04:35:00Z",
  "maxStar": 23,
  "points": [
    { "date": "2026-12-03T00:14:00Z", "prices": [/* 25要素 */], "steps": "DDDDDDDDDDDDDDDDDDDDDDD--" }
  ]
}
```

- `points[].date` は**実在する `price_at` そのもの**。バケットの代表として、そのバケット内で**最も新しい `price_at` を1つ**選ぶ(既存 `aggregate.py` の「バケット内で最新の行を採る」規律と同じ)。丸めた時刻を作らない
- `prices[i]` = その `price_at` の `item_upgrade = i` の `price`。行が無ければ `null`。**床の値(`1e-06`)はそのまま数値で返す**(§0.2 事実3)
- `steps[i]` = `'D'`(`STEP_TYPE_DISCOVERY`) / `'C'`(`STEP_TYPE_CHANGE`) / `'-'`(行が無い)。長さは常に `upgradeCount`
- `maxStar` = 「`price > 1e-06` を1度でも記録した最大の `item_upgrade`」+ 1。**データ由来・ハードコード禁止**(design §7.1)。該当が無ければ `null`
- 床の定数は `discovery.py` に 1箇所だけ定義する(例 `PRICE_FLOOR = 1e-06`)。`app.py` と `db.py` の両方に書かない

**フロント側の扱い**
- `points` をそのまま既存 `buildExpectedSeries(points, startStar, targetStar)` に渡す(`provisional`/`closed`/`asOf` は付かない → 既存の既定値で「確定・閉じた点」として扱われる。統計を出さないので `provisional` の意味は使わない)
- `maxStar` を既存 `defaultPresetForMaxStar` / `isPresetEnabled` / `StarRangeSelector` にそのまま渡す
- チャートは `<SfHistoryChart series={series} />`(`average` / `filledBands` は渡さない)
- 「現在の期待値」は `points` の**最後の点**から計算する(`/discovery/prices` を再取得しない。2つの口から別々の数字が出ると乖離する)
- 形成中の帯の注記は既存 `formatFormingBandRanges` を**最後の点の `steps`** から組み立てて再利用する(新しい文言規則を発明しない)

## 4. 受け入れ基準(数値で)

| # | 基準 | 目標値 | 測定方法 |
|---|------|--------|----------|
| 1 | server テスト | 全緑 | `cd server/sf-history && python -m pytest` |
| 2 | web テスト | 全緑 | `cd exp_ranking/web && npx vitest run` |
| 3 | web ビルド | 成功 | `cd exp_ranking/web && npm run build` |
| 4 | 既存6ルートの応答が不変 | 既存テストを**1行も修正せず**緑 | #1 の中で確認(修正したら基準違反) |
| 5 | 新ルートの点数(フィクスチャ) | 25帯 × 2,166時刻・4日ぶんの合成DBに対し `granularityMinutes=15` で **≥ 300点**、`=60` で **≥ 80点**、`=5` で **≥ 900点** | 単体テストで `len(points)` をアサート |
| 6 | 応答サイズ(フィクスチャ) | 上記 `=15` の**応答ボディの実バイト**が **≤ 200 KB**(204,800 B) | 単体テストで `len(response.body)` をアサート(`json.dumps` の文字数ではない。2026-12-04 訂正: 元の書き方は測り方が曖昧だった — 統括の不備) |
| 7 | 床の値を落とさない | `prices` に `1e-06` を含む点が **1点以上**存在し、`null` に変換されていない | 単体テスト(フィクスチャ) |
| 8 | 時刻を混ぜない | 各点の `prices` は**単一の `price_at`** に属する行だけから作られている(帯ごとに別時刻の値が入らない) | 単体テスト: 帯ごとに時刻をずらしたフィクスチャで、点の `date` と異なる時刻の値が混入しないことをアサート |
| 9 | `maxStar` のデータ由来 | 帯21まで床超えの価格を持つフィクスチャ → **22**、帯22まで持つフィクスチャ → **23**、全帯が床のみ → **null** | 単体テスト |
| 10 | 期待値が既存経路と一致 | 固定フィクスチャの最終点を `buildExpectedSeries` に通した値が、同じ25値を `expectedStarforceCostExact` に直接渡した値と**相対誤差 ≤ 1e-12** | vitest 単体テスト |
| 11 | 6ロケールのパリティ | 差分 0 | 既存 `localeParity.test.js`(#2 に含まれる) |
| 12 | DB 書き込み 0 | 新規差分に `INSERT` / `UPDATE` / `DELETE` / `CREATE` / `commit()` が **0件** | `git diff -w` に対する `grep -nE` |
| 13 | 上流アクセス 0 | 新規差分に `requests` / `fetcher` / `http` の呼び出しが **0件** | 同上 |

**本番実測は統括が行う**(実装担当のローカル DB は discovery 系が **0行**のため):

| # | 基準 | 目標値 | 測定方法(統括) |
|---|------|--------|----------------|
| 14 | 本番の点数 | `itemId=1113306&days=14&granularityMinutes=15` で **≥ 300点** | VPS 配置後に `curl` |
| 15 | 本番の応答サイズ | 同条件で**回線バイト(gzip 後)が ≤ 300 KB** | `curl -s -H "Accept-Encoding: gzip" -o /dev/null -w "%{size_download}" ...`。2026-12-04 訂正: 本番 Caddy は既に gzip 済みと実測(`/sf-history/prices?itemId=1382265` が identity 265,493 B → gzip 87,647 B = 3.03x)。ブラウザが払うのは gzip 後のバイトなので、本番基準はこちらで測る |
| 16 | 本番の `maxStar` | `1113306` → **23** / `1032330` → **22** | 同上 |
| 17 | 既存ルートの無害性 | `/sf-history/prices?itemId=1382265` と `/sf-history/discovery/prices?itemId=1032330` の応答キーが配置前後で同一 | 配置前後の `curl` 比較 |

## 5. 停止条件

以下に該当したら**実装を止めて、選択肢+推奨付きで統括に報告**する(停止報告は歓迎)。

1. §1「触らないもの」に挙げたファイルを**1行でも**変更する必要が生じた(特に `SfHistoryChart.jsx` / `SummaryCards.jsx` / `domain/series.js` / `starforce.js` / `schema.sql`)
2. フィクスチャで応答サイズが既定粒度(15分)で **200 KB を超える** → 既定粒度はユーザー裁定事項なので統括に戻す
3. 床の判定が実データと合わない兆候(床がちょうど `1e-06` でない、`price` が負、`step` が既知の2値以外)
4. `buildExpectedSeries` が本ルートの `points` をそのまま受け取れない(= §0.3 の「同型」前提が崩れた)
5. 計画と実コードの構造差(行番号ズレ以上)、受け入れ基準の未達が2回の試行で解消しない、スコープ外ファイルを触る必要
6. **DB への書き込みが必要になった**(本計画は読み取り専用。書き込みが必要という結論は設計の誤り)

## 6. コミット分割(各コミット単独 revert 可・挙動不変先行)

1. **server/db**: `db.py` に読み取りアクセサを追加(+ `tests/test_db_discovery.py`)。まだ誰も呼ばない = **挙動不変**
2. **server/api**: `app.py` に `/sf-history/discovery/price-history` を追加 + `contract/response_fields.json` + `tests/test_app_discovery.py` / `test_response_contract.py` + `README.md` 1行。既存ルートは無改造
3. **web/domain**: `discovery/domain/discoverySeries.js`(純粋関数)+ テスト + `discoverySource.js` の `loadPriceHistory` + `contract.test.js`。**画面はまだ変わらない**
4. **web/UI**: `DiscoveryRoot.jsx` に ★範囲セレクタ・現在の期待値・チャート・形成中注記を追加 + 6ロケールのキー追加 = **挙動変更の本体(最後)**

## 7. 検証コマンド(コミットごとに実行)

```
cd server/sf-history && python -m pytest          # コミット1,2
cd exp_ranking/web && npx vitest run              # コミット3,4
cd exp_ranking/web && npm run build               # コミット3,4
git diff -w -- <触ったファイルのみ>                # 改行ノイズ排除・実質差分確認
```

- `git add -A` は**禁止**。触ったファイルのみ個別 add(CLAUDE.md 運用規約)
- ローカル挙動確認は `run_local_dev.bat` または `cd exp_ranking/web && npm run dev`。**ただしローカル DB に discovery の行は無い**ので、画面確認は本番 API(`https://api.lulumi-tools.com`)を向けた状態か、フィクスチャ DB に対してローカル uvicorn を立てて行う
- 新ルートのローカル起動例:
  `cd server/sf-history && python -m uvicorn app:app --host 127.0.0.1 --port 8785 --workers 1`

## 8. ロールバック

- 各コミットは単独 revert 可。コミット2を revert すれば新ルートが消えるだけで、既存6ルートは無改造のまま(= 既存画面に影響しない)
- コミット4を revert すれば New Equipment ページは現状(価格表のみ)に戻る
- **DB は読み取りのみなのでデータ面のロールバックは不要**。マイグレーションも無い
- VPS 配置のロールバック: 配置前の `app.py` / `db.py` を同じ場所に `*.bak-<日付>-sh51` で退避してから置き換える(LULU-180 と同じ流儀)。戻すのはファイル復旧 + `systemctl restart sf-history.service` のみ

## 9. 統括・ユーザー側の作業(実装担当は実行しない)

- VPS への `app.py` / `db.py` / `contract/response_fields.json` 配置と `sf-history.service` 再起動 → **ユーザー専権**(指示があれば統括が実施)
- 基準14〜17 の本番実測 → 統括
- `git push` / PR / マージ → **ユーザー専権**

## 10. 完了報告テンプレ

- 実施コミット(ハッシュと1行要約):
- 受け入れ基準 #1〜#13 の実測値(表の全行。未達は未達と書く):
- 検証コマンド出力の要点(pytest / vitest の件数、build 成否):
- `git diff -w` で確認した実質差分のファイル一覧と行数:
- 計画との差異・判断した点(あれば選択肢付きで):
- 残課題・watch-item:

---

## 11. 追補(2026-12-04・ユーザー決定によるスコープ変更)

§1〜§10 は配置前に確定済み。本節はその**後**に出たユーザー決定を反映する追補であり、§1〜§10 の内容は**取り消さない**(すでにマージ済みのコミット `587be2f`〜`5d2aacf` はそのまま残す)。本節ぶんは**コミット6・7**として追加する。

### 11.1 ユーザー決定(2026-12-04、原文)

> 部位はえすてらいやりんぐとエンドおぶてらーのみ。公開範囲はurlをしってる人のみ。

これを統括が次の2つの要求に翻訳した。

1. **対象装備を絞る** — 期待値チャートの対象は Estella Earrings (1032330) と Endless Terror (1113306) のみ。2026-08 の Arcane Umbra 3件(1004811 / 1053064 / 1152199)は対象外。
2. **公開範囲を絞る** — 期待値チャートは **URL を知っている人だけ**が見られる状態にする。New Equipment ページを普通に開いた人には出さない。

### 11.2 統括の翻訳と、その根拠(実装担当はここを読んでから作業する)

**(a) 「この2件のみ」は itemId の固定リストではなく `is_active = 1`(= 現在ポーリング中)で表現する。**

VPS の `sf_discovery_monitored_groups` を実測したところ、行は全5件で `is_active = 1` は**ちょうどこの2件**だった(残り3件は 2026-08-27 に記録が止まった Arcane Umbra)。固定リストにすると、このページの存在理由である「**新規追加の装備**を追う」が成り立たなくなる(次の新装備が来るたびに定数の編集とデプロイが要る)。`is_active` はスキャンがその装備をポーリング対象から外したときに 0 になる値なので、「記録が止まって古くなったものを出さない」というユーザーの意図とちょうど一致する。

- **この選択の帰結(ユーザーに申告済み)**: この2件がポーリング対象から外れた時点で、その装備のチャートは消える。固定2件リストが本当に欲しい場合はサーバー側の条件1行の差し替えで済むが、**本計画では `is_active = 1` で実装する**。
- 副次効果として、サイズが最も大きい3件(identity 316,486〜468,837 B)が API から出なくなるため、残るのは実測で **identity 100,210 / 112,120 B、gzip 17,998 / 30,209 B** の2件だけになる(§11.5 参照)。

**(b) 「URL を知っている人のみ」はクエリパラメータではなく専用ルートで表現する。**

`board/useHashRoute.js` の `normalizeQuery` は `QUERY_DEFAULTS` のキーだけから戻り値を組み立てるため、**未知のクエリパラメータは捨てられる**。さらに `canonicalizeHash` が `replaceState` で URL を正規化するので、`?expected=1` のような付け足しは URL からも消える。通すには `QUERY_DEFAULTS` にキーを足すことになり、それは**全ページ共通のクエリ契約**を汚す。したがってクエリ方式は採らない。

代わりに、`starforceDiscovery` / `starforceCubePrices` が使っているのと**同じ追加パターン**で専用ルートを1本足す:

```
#/starforce/discovery/expected
```

どのナビゲーションからもリンクしない。手で URL を打った人だけが到達する。

**(c) これは秘匿ではない(統括がユーザーに申告済みの事実)。**

`/sf-history/discovery/price-history` は兄弟エンドポイント(`/discovery/equipment`・`/discovery/prices`、どちらも本番で認証なしの素の curl に 200)と同じく**認証もレート制限も無い**。本節がやるのは「普通にサイトを見た人の目に触れないようにする」ことであって、データへのアクセス制限ではない。ユーザーはこれを承知のうえで URL 方式を選択した。**実装担当は API に認証・トークン・難読化を足さないこと**(スコープ外。やるなら別テーマ)。

### 11.3 触ってよいもの / 触ってはいけないもの

**触ってよい:**

| ファイル | 変更内容 |
|---|---|
| `server/sf-history/app.py` | `/discovery/price-history` に「`is_active = 1` でなければ 404」を追加 |
| `server/sf-history/tests/test_app_discovery.py` | 上記の新しい分岐のテスト |
| `exp_ranking/web/src/board/useHashRoute.js` | ルート `"/starforce/discovery/expected"` の**追加分岐のみ**(`parseHash` と `buildHash`) |
| `exp_ranking/web/src/board/useHashRoute.test.js` | 新ルートのテスト(既存ケースは1行も変えない) |
| `exp_ranking/web/src/App.jsx` | 新ルート名に対する `<DiscoveryRoot showExpected />` の分岐追加 |
| `exp_ranking/web/src/sfhistory/discovery/DiscoveryRoot.jsx` | `showExpected`(既定 `false`)プロップの追加と、それによる**取得と描画の両方**のゲート |
| `exp_ranking/web/src/sfhistory/discovery/DiscoveryRoot.test.jsx`(あれば) | 上記のテスト |

**触ってはいけない(§1 の禁止リストに加えて):**

- `board/useHashRoute.js` の `QUERY_DEFAULTS` / `QUERY_PARAM_ORDER` / `normalizeQuery` / `serializeQuery` — **1文字も変えない**。全ページ共通のクエリ契約であり、本件はここを通さない設計にした
- 既存ルート(`/starforce`・`/starforce/discovery`・`/starforce/cube-prices`・その他)の分岐 — 新分岐は既存の判定の**前後に足すだけ**で、既存の条件式・戻り値を書き換えない
- `/sf-history/discovery/prices` と `/discovery/equipment` と `/discovery/recent` — **is_active による絞り込みを足さない**。これらは「全帯が形成済みになってから30日間は一覧に残る」という既存仕様を担っており、本件とは別の約束
- 6ロケールの文言 — **本節では新しい UI 文言を増やさない**(§11.4 #6 参照)
- §1 の保護ファイル(`starforce.js` / `main.py` / `mvp_export.py` / `poll_discovery.py`)

### 11.4 受け入れ基準(数値で)

実装担当が満たすもの:

1. `GET /sf-history/discovery/price-history?itemId=1032330` と `?itemId=1113306`(= `is_active = 1` の2件)が **200** を返す
2. `?itemId=1004811` / `?itemId=1053064` / `?itemId=1152199`(= `is_active = 0` の3件)が **404** を返す。本文のメッセージは既存の未知 itemId と区別がつくこと(例: `itemId <id> is not currently monitored`)
3. `GET /sf-history/discovery/prices?itemId=1004811` は **200 のまま**(既存仕様を壊していないことの確認)
4. `parseHash("#/starforce/discovery/expected")` が新しいルート名を返し、`parseHash("#/starforce/discovery")` の戻り値は**変更前と完全に一致**する。`buildHash` が新ルートを `#/starforce/discovery/expected` に戻す(往復一致)
5. `#/starforce/discovery` を開いたとき、期待値セクションの DOM が**存在しない**かつ `/discovery/price-history` への fetch が**0回**(= 描画だけ隠して取得はしている、という状態にしない)
6. 新しい i18n キーの追加が **0件**(`git diff --stat -- exp_ranking/web/src/i18n/locales/` が空)
7. `cd server/sf-history && python -m pytest -q` が、既知の `test_gen_item_list` 1件を除いて全緑
8. `cd exp_ranking/web && npx vitest run` が全緑
9. `cd exp_ranking/web && npm run build` が成功
10. §1 の保護ファイルへの差分が 0

統括が配置後に測るもの(実装担当は実行しない):

11. 本番で `#/starforce/discovery/expected` を開き、Estella Earrings と Endless Terror のチャートが描画されること
12. 本番で `#/starforce/discovery` を開き、期待値セクションが出ないこと
13. 本番レスポンスの gzip 実測が2件とも **≤ 100 KB**(ローカル実測 17,998 / 30,209 B に対する余裕を見た上限)

### 11.5 実測値(統括が VPS で読み取り専用に測定、2026-12-04)

`sf_discovery_monitored_groups` 全5行と、既定(15分×14日)での組み立て後サイズ:

| itemId | 名前 | is_active | データ範囲 | 点数 | identity | gzip |
|---|---|---|---|---|---|---|
| 1032330 | Estella Earrings | **1** | 11/30 10:19 → 12/04 05:15 | 365 | 100,210 B | 17,998 B |
| 1113306 | Endless Terror | **1** | 同上 | 365 | 112,120 B | 30,209 B |
| 1004811 | Arcane Umbra Thief Hat | 0 | 08/15 → 08/27 | 1,160 | 399,027 B | 91,403 B |
| 1053064 | Arcane Umbra Mage Suit | 0 | 08/15 → 08/24 | 879 | 316,486 B | 94,537 B |
| 1152199 | Arcane Umbra Thief Shoulder | 0 | 08/15 → 08/27 | 1,160 | 468,837 B | 123,069 B |

監視中の2件が小さいのは約4日ぶんしか溜まっていないため。14日溜まると下3件と同程度(identity 約400〜470 KB / gzip 約90〜125 KB)まで伸びる。**既定は 15分×14日 のまま**(§4 基準 #15 の gzip ≤300 KB に対して十分な余裕がある)。

### 11.6 停止条件(該当したら実装せず選択肢付きで報告)

1. `is_active` を `/discovery/price-history` のハンドラから読む手段が、既存の `db.get_discovery_monitored_group` の戻り値に**無い**場合(= db.py に新しいアクセサが要る場合)
2. `useHashRoute.js` に新ルートを足すと、既存ルートの分岐・`QUERY_DEFAULTS`・`normalizeQuery` のいずれかに手を入れざるを得ない場合
3. `#/starforce/discovery/expected` を既存の `canonicalizeHash` が `#/starforce/discovery` などに書き換えてしまう場合
4. 取得を止めずに描画だけ隠す形にしかできない場合(基準 #5 が満たせない)
5. 既存テストを1件でも書き換えないと緑にできない場合
6. 新しい UI 文言が必要になった場合(= 6ロケール追加が発生し、基準 #6 を満たせない)

### 11.7 コミット分割

- **コミット6(サーバー)**: `app.py` の `is_active` ゲート + `test_app_discovery.py` のテスト
- **コミット7(web)**: `useHashRoute.js` の新ルート + `App.jsx` の分岐 + `DiscoveryRoot.jsx` の `showExpected` + それぞれのテスト

各コミット単独で revert 可能にすること。

### 11.8 検証コマンド

```
cd server/sf-history && python -m pytest -q
cd exp_ranking/web && npx vitest run
cd exp_ranking/web && npm run build
git diff -w -- <触ったファイル>
```

サーバーの手元確認は、合成 fixture ではなく**単体テスト**で行うこと(統括が使った fixture はスクラッチパッド限りで、リポジトリには置かない)。

### 11.9 ロールバック

コミット6・7をそれぞれ単独 revert すれば §1〜§10 の状態(= 全訪問者に見える・5件とも対象)に戻る。

### 11.10 完了報告テンプレ

- 追加コミット(ハッシュと1行要約):
- 受け入れ基準 #1〜#10 の実測値(表の全行。未達は未達と書く):
- 検証コマンド出力の要点:
- `git diff -w` で確認した差分のファイル一覧と行数:
- 計画との差異・判断した点:
- 残課題・watch-item:
