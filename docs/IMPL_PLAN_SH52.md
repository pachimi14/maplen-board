# IMPL_PLAN_SH52 — 新規装備キューブの価格履歴チャート

## 0. 目的と背景

**一文**: `#/starforce/discovery/expected` で、新規装備のキューブ6種それぞれの価格推移をチャートで見られるようにする。

**背景(実測、2026-12-04)**: 5分ポーリング(`scripts/poll_discovery.py`)は `sf_discovery_cube_price_history` にキューブ価格を書き続けている。VPS 実測で合計 129,048 行、うち現在ポーリング中の2件は

| 装備 | キューブ6種それぞれの点数 | 期間 |
|---|---|---|
| Estella Earrings (1032330) | 各 2,204 点 | 2026-11-30T10:19Z 〜 2026-12-04T06:05Z(継続中) |
| Endless Terror (1113306) | 各 2,204 点 | 同上 |

(6種 = Occult 2711000 / Bonus Occult 2730000 / Red 5062009 / Black 5062010 / Bonus Potential 5062500 / White 5062503。1ポーリングあたり current + distinct previous の最大2行が入るため、点数は経過時間 ÷ 5分 の約2倍になる — `discovery.parse_dynamicprice_cube_points` の仕様どおりで異常ではない。)

**出口が無い**: 蓄積したキューブ履歴を今読んでいるのは `db.find_discovery_cube_transitions_for_item`(価格形成中→形成済みの遷移時刻判定)だけ。価格そのものは `/sf-history/discovery/prices` が `cubes[]` として**現在値1点**を返すのみ(= ページの価格表の数字)。履歴 API もチャートも無い。

**北極星への寄与**: 間接。SH-51 と同じ非公開ルート上の、ユーザー専用の道具。検索/SNS からの集客には寄与しないことを承知のうえでユーザーが指示(2026-12-04「作って」)。

---

## 0-1. 設計判断(統括が決定済み。実装担当は再検討せず、そのまま実装する)

**D1 — レスポンスの点の形を `{date, cubes: [...], steps}` にする。**
これにより既存 `exp_ranking/web/src/sfhistory/domain/cubeSeries.js` の
`buildCubeSeries(points, cubeOrder, cubeType)` が**無改造でそのまま使える**
(中身は `point.cubes[index]` を読み、`index` は `cubeOrder.indexOf(cubeType)`)。
系列計算を2つ目に書かない(architecture-review Step 7「同期面を増やさない」)。
- `cubeOrder` に渡すのは**キューブ itemId の配列**(数値)。`indexOf` は数値でも動く。
- `buildCubeSeries` が返す `provisional: false / asOf: null / closed: true` は、
  5分ポーリングの瞬時値ポイントとして正しい既定値(暫定バケットの概念が無い)。
- **`cubeSeries.js` に1文字も差分を入れないこと**。入れる必要が出たら停止条件1。

**D2 — `CUBE_TYPE_ORDER` / `CUBE_TYPE_DISPLAY_NAMES` は使わない。**
あれは既存装備ページ(SH-41)の4種・`cube_sub_type` キー(RED/BLACK/…)の概念で、
discovery の6種・`cube_item_id` キーとは別物。Occult / Bonus Occult は向こうに存在しない。
**表示名の正はサーバーの `discovery.cube_display_name`(既存、6件の静的表)**で、
レスポンスの `cubes[].cubeName` として配る。**web 側に2つ目の名前表を作らない**。

**D3 — 置き場所は既存ルート `#/starforce/discovery/expected` の2つ目の section。**
新ルートを作らない。理由: ユーザーは既にこの URL を持っている / 同じ5分ポーリング由来のデータ /
公開範囲のゲート条件も同じ。したがって **`board/useHashRoute.js` と `App.jsx` には差分が出ない**
(出るなら停止条件6)。

**D4 — `is_active = 1` ゲートは SF 版(`/discovery/price-history`)と同じ。**
文言も同じ `itemId <id> is not currently monitored` / `unknown discovery itemId <id>`。
これは秘匿ではない(認証もレート制限も無い) — 止まった古い記録を出さないためだけ。
**API への認証・トークン・難読化の追加は禁止**(スコープ外。LULU-191 と同じ扱い)。

**D5 — チャートは既存 `SfHistoryChart` に `pointKind="instant"`。**
瞬時値なので4時間バケット表示にしない(SH-51 で追加済みのオプトイン)。

**D6 — `cubeOrder` をレスポンスに別途持たせない。**
順序の正は `cubes[]` の並び(cube_item_id 昇順)1箇所。クライアントは
`cubes.map(c => c.cubeItemId)` を `buildCubeSeries` の `cubeOrder` 引数に渡す。
同じ順序情報を2フィールドに持つと乖離する。

---

## 1. スコープ

### 1-1. サーバー(`server/sf-history/`)

**新ルート `GET /sf-history/discovery/cube-price-history`**

クエリ: `itemId`(必須) / `granularityMinutes`(許可リスト {5,15,60}、既定 15) / `days`(1..180、既定 14)。
検証と例外の出し方は `/sf-history/discovery/price-history` を**そのまま写す**(別ロジックを作らない)。

レスポンス:

```json
{
  "itemId": 1032330,
  "itemName": "Estella Earrings",
  "granularityMinutes": 15,
  "days": 14,
  "startDate": "2026-11-30T10:20:00Z",
  "endDate": "2026-12-04T06:05:00Z",
  "cubes": [
    { "cubeItemId": 2711000, "cubeName": "Occult Cube" },
    { "cubeItemId": 2730000, "cubeName": "Bonus Occult Cube" },
    { "cubeItemId": 5062009, "cubeName": "Red Cube" },
    { "cubeItemId": 5062010, "cubeName": "Black Cube" },
    { "cubeItemId": 5062500, "cubeName": "Bonus Potential Cube" },
    { "cubeItemId": 5062503, "cubeName": "White Cube" }
  ],
  "points": [
    { "date": "2026-11-30T10:20:00Z", "cubes": [0.000001, 0.000001, 123.4, 35760.29, 35160.03, 36486.37], "steps": "DDDDDD" }
  ]
}
```

- `points[i].cubes[j]` は `cubes[j].cubeItemId` の価格。長さは全点で `cubes` と同じ。
- `null` になるのは「その `price_at` にその cube の行が無い」場合**だけ**。
  **床 `discovery.PRICE_FLOOR`(1e-06)は実在の価格なので、数値のまま返す**
  (null 化は非保守方向の誤差。LULU-190 で確定済みの判断)。
- `steps` は1 cube につき1文字: `D` DISCOVERY / `C` CHANGE / `-` 行なし。
  `discovery.step_code` / `STEP_CODE_MISSING` をそのまま使う。
- `cubes[].cubeName` は `discovery.cube_display_name(cube_item_id)`。

**新 DB アクセサ `db.discovery_cube_price_history_for_item(conn, item_id, *, days, granularity_minutes)`**

戻り値 `{"cubeItemIds": [昇順], "points": [{"priceAt": <実在の price_at>, "cubes": {cube_item_id: (price, step)}}]}`。
READ-ONLY(SELECT のみ)。**`discovery_price_history_for_item` と同じ作りにする**:

- 窓は `[この item の最新 price_at - days, 最新 price_at]`(「今」ではなく item 自身の最新行を基準に取る)。行が1つも無ければ空。
- バケット代表は `discovery.select_bucket_representatives` を**そのまま呼ぶ**(別実装を作らない)。
- 1スナップショットは**1つの実在 `price_at`**のみを含む。異なる時刻の値を混ぜない。丸めた時刻を発明しない。
- `cubeItemIds` は**窓の中に実際に行がある** cube を `SELECT DISTINCT cube_item_id ... ORDER BY cube_item_id` で列挙する。
  `latest_discovery_cubes_for_item`(最新1点ベース)は使わない — 履歴の正は履歴テーブル1箇所。

**契約ファイル** `server/sf-history/contract/response_fields.json` に `discoveryCubePriceHistory` を追加
(`test_response_contract.py` が実レスポンスのキー集合を突き合わせる)。

**テスト** は `tests/test_app_discovery.py` / `tests/test_db_discovery.py` に追加(新ファイルを作らない)。

### 1-2. web(`exp_ranking/web/src/`)

| ファイル | 変更 |
|---|---|
| `sfhistory/discovery/integrations/discoverySource.js` | `loadCubePriceHistory(itemId, {granularityMinutes, days, signal})` + `normalizeDiscoveryCubePriceHistoryPayload` を追加。既存 `loadPriceHistory` と同じ形(404 → `code: "notFound"`) |
| `sfhistory/discovery/integrations/discoverySource.test.js` | 上記のテスト追加 |
| `sfhistory/discovery/domain/discoveryCubeSeries.js` **(新規)** | 薄いアダプタのみ: `shouldLoadCubePriceHistory(showExpected, selectedItemId)`(既存 `shouldLoadPriceHistory` と同条件)、`cubeOrderFromCubes(cubes)` = `cubes.map(c => c.cubeItemId)`、`defaultCubeSelection(cubes)`(先頭の cubeItemId、空なら null)、`formingCubeNamesFromSteps(latestPoint, cubes)`(`steps` が `D` の cube 名の配列)。**価格の計算は一切しない** |
| `sfhistory/discovery/domain/discoveryCubeSeries.test.js` **(新規)** | 上記のテスト |
| `sfhistory/discovery/components/DiscoveryCubeTypeSelector.jsx` **(新規)** | `cubes`(= `[{cubeItemId, cubeName}]`)・`value`・`onChange`。既存 `CubeTypeSelector.jsx` と**同じ CSS クラス**(`.sfh-select-group` / `.sfh-field-label` / `.sfh-period-tabs` / `.sfh-period-tab` / `.sfh-period-tab-active`)。新 CSS を作らない。ラベルは既存キー `sfhistoryCube.cubeType.label` を流用(同一概念に2つ目のキーを作らない) |
| `sfhistory/discovery/DiscoveryRoot.jsx` | `showExpected` のときだけ取得する effect を1本追加(依存 `[showExpected, selectedItemId]`)。既存 SF 期待値 section の**下に**2つ目の section。選択 cube の系列は `buildCubeSeries(points, cubeOrderFromCubes(cubes), selectedCubeItemId)` |
| `i18n/locales/{ja,en,es,th,vi,zh-TW}.json` | 下記3キーを**6ロケール全部に同時追加** |

**新 i18n キー(3つ×6ロケール)**

| キー | ja |
|---|---|
| `sfhistoryDiscovery.cubeHistory.title` | キューブ価格の推移 |
| `sfhistoryDiscovery.cubeHistory.loadError` | キューブ価格の履歴を読み込めませんでした。しばらくしてから再読み込みしてください。 |
| `sfhistoryDiscovery.cubeHistory.noData` | 履歴を描けるだけの価格記録がまだありません。 |

他5ロケールは既存 `sfhistoryDiscovery.history.*` の訳し方に揃える。
**キューブ名(Occult Cube 等)は i18n にしない** — このアプリは装備名もキューブ名も全ロケールで英語表記
(`cubeSeries.js` の `CUBE_TYPE_DISPLAY_NAMES` の header comment にある既存方針)。

### 1-3. 触らないもの(1文字も変えない)

`scripts/poll_discovery.py` / `scripts/scan_discovery.py`(取得ロジック) /
`discovery.py` の `CUBE_NAMES`・`cube_display_name`・`PRICE_FLOOR`・`select_bucket_representatives`・`step_code` /
既存の全ルート(`/sf-history/prices`・`/latest`・`/cube-prices`・`/equipment`・`/discovery/{equipment,prices,recent,price-history}`) /
`domain/cubeSeries.js`・`domain/series.js`・`domain/chartColumns.js`・`components/SfHistoryChart.jsx`・`components/CubeTypeSelector.jsx` /
`board/useHashRoute.js`(`QUERY_DEFAULTS`・`QUERY_PARAM_ORDER`・`normalizeQuery`・`serializeQuery` を含む) /
`App.jsx` / `board/useRankingBoard.js` / `SfHistoryRoot.jsx` / `CubePricesRoot.jsx` /
`exp_ranking/bot/` 配下すべて

---

## 2. 変わってよいもの・いけないもの

**変わってよい**: `#/starforce/discovery/expected` の表示(SF 期待値 section の下にキューブ section が増える)。
`/sf-history/discovery/cube-price-history` という**新しい**エンドポイントの存在。

**変わってはいけない**:
- `#/starforce`(強化履歴)・`#/starforce/cube-prices`・`#/starforce/discovery`(公開ルート)の挙動 — 1ピクセルも
- 既存の全エンドポイントのレスポンス(キー集合・値・ステータス)
- `#/starforce/discovery` から `cube-price-history` へのリクエストが**1件も出ない**こと
- URL のクエリ契約(どのページでも)

---

## 3. 受け入れ基準(数値で。実装担当が実測し、報告に数値を書く)

**測定環境の切り分け(統括が指定)**: 実装担当は **VPS に触らない / 本番 API を叩かない**。
#1〜#9 はローカル fixture(既存 `tests/conftest.py` の作り方に合わせて 6 cube × 複数 price_at を
投入したもの)に対して測り、**fixture の形(cube 数・price_at 数・床を入れた箇所)も報告に書く**。
#10〜#11 はローカルの uvicorn + `npm run dev` で測る。
**本番実データでの再測定(現時点で Estella/Endless 各 2,204 点)は配置後に統括が行う**。


| # | 基準 |
|---|---|
| 1 | `GET /discovery/cube-price-history?itemId=1032330` が **200**。`cubes` の長さ **6**。`points` の長さは同条件の `/discovery/price-history` と**同数**(現時点 367) |
| 2 | 全点で `points[i].cubes.length === cubes.length` かつ `points[i].steps.length === cubes.length` |
| 3 | `itemId=1113306` も **200**、`cubes` の長さ 6 |
| 4 | `itemId` が 1004811 / 1053064 / 1152199 → **404**、本文 `itemId <id> is not currently monitored` |
| 5 | 未知 `itemId`(例 999999) → **404**、本文 `unknown discovery itemId 999999` |
| 6 | `granularityMinutes=7` → **400** / `days=0` → **400** / `days=181` → **400** |
| 7 | 床 `1e-06` が**数値のまま**返る個数 > 0、かつ返った `null` は「その price_at にその cube の行が無い」ケースのみ(件数を報告) |
| 8 | レスポンス identity サイズ **≤ 100 KB**、gzip **≤ 50 KB**(SF 版が identity 101 KB / gzip 18 KB、cube は6系列なので大幅に小さいはず。超えたら停止条件5) |
| 9 | このルートの処理中に upstream(公式 API)へのリクエスト **0 件**(DB の SELECT のみ) |
| 10 | `#/starforce/discovery`(公開ルート)を**素のロード**して `cube-price-history` へのリクエスト **0 件**。測定は `performance.getEntriesByType('resource')`(Resource Timing)で行う — **ブラウザの network パネルは別オリジン `api.lulumi-tools.com` への XHR を拾わないので根拠にしない**(LULU-191 で記録した統括の測定ミス) |
| 11 | `#/starforce/discovery/expected` でキューブ6種の選択ボタンが出て、切り替えるとチャートの系列が変わる(2種以上で現在値が異なることを確認) |
| 12 | `#/starforce`・`#/starforce/cube-prices`・`#/starforce/discovery` の挙動不変(目視 + 下記テスト全緑) |
| 13 | `cd server/sf-history && python -m pytest` 全緑(`test_gen_item_list.py::test_build_item_list_leaves_the_existing_catalog_items_byte_identical` の1件のみ既知の失敗 = LULU-156。**この1件は調査しない**) |
| 14 | `cd exp_ranking/web && npx vitest run` 全緑 / `npm run build` 成功 |
| 15 | ローカルで両ルートを開いて**新規コンソールエラー 0 件** |
| 16 | 新 i18n キー3つが**6ロケール全部**に存在(`ja,en,es,th,vi,zh-TW`) |
| 17 | `git diff -w` で「触らないもの」(§1-3)への差分 **0 行** |

---

## 4. 停止条件(該当したら手を止めて、選択肢付きで報告する。自分で基準を緩めない)

1. **`buildCubeSeries` を無改造で使えない**と分かった(D1 の前提が崩れた)
2. 既存テストを書き換えないと緑にできない
3. `cubeSeries.js` / `series.js` / `chartColumns.js` / `SfHistoryChart.jsx` / `CubeTypeSelector.jsx` に差分が必要だと分かった
4. **新規 npm 依存が必要**になった(ユーザー専権事項。絶対に勝手に入れない)
5. 受け入れ基準の数値が未達(特に #8 のサイズ)
6. `useHashRoute.js` / `App.jsx` / `useRankingBoard.js` / クエリ契約に差分が必要だと分かった(D3 では不要のはず)
7. 計画書に書かれていない挙動変更が必要だと分かった

---

## 5. コミット分割(2本。それぞれ単独で revert 可能にする)

| # | 内容 | 触るファイル |
|---|---|---|
| 1 | server: `/discovery/cube-price-history` + `db.discovery_cube_price_history_for_item` + contract + tests | `app.py` / `db.py` / `contract/response_fields.json` / `tests/test_app_discovery.py` / `tests/test_db_discovery.py` |
| 2 | web: loader + domain アダプタ + selector + section + i18n 6ロケール | `discoverySource.js`(+test) / `discoveryCubeSeries.js`(新規+test) / `DiscoveryCubeTypeSelector.jsx`(新規) / `DiscoveryRoot.jsx` / `i18n/locales/*.json` ×6 |

**挙動不変と挙動変更を混ぜない**。コミット1は新ルートの追加のみで既存ルートに差分を作らない。
**`git add -A` 禁止**。触ったファイルのみ個別 add し、`git diff -w` で実質差分を確認してからコミットする。

---

## 6. 検証コマンド(コミットごと)

```bash
# コミット1(server)
cd server/sf-history && python -m pytest
git diff -w -- server/sf-history/

# コミット2(web)
cd exp_ranking/web && npx vitest run && npm run build
git diff -w -- exp_ranking/web/src/

# ローカル挙動(両コミット後)
cd server/sf-history && python -m uvicorn app:app --port 8785
cd exp_ranking/web && npm run dev
#  -> #/starforce/discovery        : cube-price-history へのリクエスト 0 件(Resource Timing で確認)
#  -> #/starforce/discovery/expected: キューブ選択 + チャート、コンソールエラー 0
```

---

## 7. ロールバック

- コミット1・2はそれぞれ単独 `git revert` で戻せる(web だけ戻す / server だけ戻す、どちらも成立する:
  web を戻せば新ルートは誰も呼ばなくなるだけ、server を戻せば web 側は 404 を受けて
  既存の `noData` 表示に落ちる)。
- VPS は配置前に `*.bak-$(date +%Y%m%d)-sh52` へ退避してから置換し、戻すときはそれを書き戻して
  `systemctl restart sf-history.service`(**配置は統括が実施。実装担当は VPS に触らない**)。

---

## 8. 完了報告テンプレ

```
## 実装完了: SH-52

### コミット
- <hash> <subject>   (server)
- <hash> <subject>   (web)

### 受け入れ基準(実測値)
#1  points=<n> cubes=<n>        #2  OK/NG
#3  OK/NG                        #4  OK/NG
#5  OK/NG                        #6  OK/NG
#7  床の個数=<n> null の個数=<n>  #8  identity=<n>B gzip=<n>B
#9  OK/NG                        #10 OK/NG(測定方法: Resource Timing)
#11 OK/NG                        #12 OK/NG
#13 pytest <n> passed / <n> failed(既知1件のみか)
#14 vitest <n> passed / build OK
#15 コンソールエラー <n> 件       #16 6ロケール OK/NG
#17 触らないものへの差分 <n> 行

### 計画からの逸脱
(無ければ「無し」。有れば**必ず**何を・なぜ・どう判断したかを書く)

### 停止条件への該当
(無ければ「無し」)
```
