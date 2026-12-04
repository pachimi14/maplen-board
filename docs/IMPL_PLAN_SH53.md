# IMPL_PLAN_SH53 — 「誰も強化しなかった場合」の下落カーブと到達時刻

## 0. 目的と背景

**一文**: `#/starforce/discovery/expected` の2つのチャートに、現在値から先の「誰も強化しなかった場合」の下落カーブを重ね、併せて「何時頃いくらになるか」を表で出す。

**根拠は LULU-193(実測、2026-12-04)**: `step = D`(価格形成中)の帯・キューブの動的価格は **1分ごとに ×0.99** で減衰する。

- 連続サンプル間の分あたり倍率は中央値 **0.990000**、99パーセンタイルも **0.990000**(SF帯 5,454区間 + キューブ 3,010区間)
- 対数線形フィットの **R² = 1.0000**(キューブ全6種)、SF帯 0.998〜0.999
- **半減期 68.97 分**(= ln0.5/ln0.99 の理論値 68.968 分と一致)。1時間 ×0.5472
- **近似ではなくゲーム側の定数とみてよい精度**

**やってはいけないこと(この計画の芯)**: 上向きのスパイク(= 誰かが強化した)はプレイヤー行動であり予測できない。だからこのカーブは**予想値ではない**。「誰も強化しなければこうなる」という条件付きの値であり、**UI で「予想価格」と名乗らせてはならない**。名乗らせると、コストを実際より安く見せる**非保守方向の誤差**になる(判断原則2「約束と請求の一致」)。

**北極星への寄与**: 間接。SH-51/SH-52 と同じ非公開ルート上のユーザー専用の道具。

---

## 0-1. 設計判断(統括が決定済み。実装担当は再検討せず、そのまま実装する)

**D1 — 定数 `DECAY_PER_MINUTE = 0.99` は web の domain に1箇所だけ置く。**
サーバーには持たせない(サーバーはこの定数を一切使わない。使わない側に正を置かない)。
定数の宣言には**出典をコメントで必ず書く**: LULU-193 / 測定日 2026-12-04 / R²=1.0000 / 半減期 68.97分 /
「測定値であって推測ではない。再測定で変わりうる」。

**D2 — 予測を出すのは「依存する価格が全部 `step = D` のとき」だけ。**
- キューブチャート: **選択中のキューブ**の最新点の `steps[j]` が `D` のときだけ。
- SF 期待値チャート: **選択中の☆レンジが必要とする帯が全部** `D` のときだけ。
- 1つでも `C`(形成済み)が混ざれば**カーブも表も出さず**、理由の注記だけ出す。
- **`C` の減衰率は LULU-193 で「未確定」と記録済み**(分あたり中央値 0.999757 だが 48時間半減期と一致せずデータ不足)。
  **絶対に外挿しないこと**。推測して埋めるのは捏造。これに反する実装は停止条件1。

**D3 — SF 期待値の予測は `現在の期待値 × 0.99^経過分`。期待値モデルを再計算しない。**
`expectedStarforceCostExact` は確率行列が価格に依存せず rhs だけが価格に比例する線形系なので、
全帯を同率 k 倍すれば出力もちょうど k 倍になる。**この線形性はテストで数値的に示すこと**(§3 #4)。
`starforce.js` を呼び直して25本の価格を作り直す実装にはしない(同じ計算を2通りで持たない)。

**D4 — チャートへの出し方(`SfHistoryChart.jsx` と `chartColumns.js` に1文字も差分を入れない)。**
`mergeExtraSeriesColumns` は main 系列に無い日付の行を捨てる(`if (!target) continue;`)ので、
未来の点を描くには **main 系列側に未来の日付の行を持たせる**必要がある。したがって:

- `series`(main) = `[...実測行, ...未来の各時刻 {date, expected: null, closed: true}]`
  → 未来では `confirmed` が null になるので**実線は最後の実測点で止まる**。
- `extraSeries` = `[{ key: "projection", series: [最後の実測点, ...未来行], color: <実測と別色>, strokeWidth: 1.5 }]`
  予測系列の行は**全て `closed: false`** にする。`withChartColumns` の `bridge` が全行に乗り
  `confirmed` が全行 null になるため、**既存コンポーネントのまま破線で描かれる**。
  破線は既存の「まだ確定していない値」という意味そのものなので、
  SH-38 の「同じ線種に2つ目の意味を載せない」には抵触しない(同じ意味の延長)。
  実測と予測は**色でも**区別する。

**D5 — チャートに載せる水平線(horizon)は6時間固定。**
半減期 69分なので6時間で ×0.0277。これ以上伸ばすとY軸が床付近まで潰れて**実測が読めなくなる**。
刻みは取得した系列の `granularityMinutes` に合わせる(既定15分 → 24点)。
ユーザーに horizon を選ばせるUIは作らない(スコープ外)。

**D6 — 「何時頃いくらになるか」の本体は表。**
表にはY軸の問題が無いので horizon 制限を掛けない。行は **+1h / +3h / +6h / +12h / +24h** と
**床(`1e-06`)に着く時刻**。時刻は絶対時刻で出す(既存 `formatTimestamp` を使う)。
値は既存 `formatCompactNeso`、`title` に `formatExactNeso`(既存の現在値カードと同じ作法)。

**D7 — 置き場所は既存の非公開ルート `#/starforce/discovery/expected`。**
新ルートを作らない → `useHashRoute.js` / `App.jsx` に差分は出ない(出たら停止条件6)。
SF 期待値 section の中(チャートの下)に表、キューブ section の中(チャートの下)に表。

---

## 1. スコープ

### 1-1. 新規 `exp_ranking/web/src/sfhistory/discovery/domain/decayProjection.js`(+ テスト)

純粋関数のみ。DOM にも fetch にも触れない。

| 関数 | 契約 |
|---|---|
| `DECAY_PER_MINUTE` | `0.99`。出典コメント必須(D1) |
| `PRICE_FLOOR` | `1e-06`。**既存 `discoverySeries.js` / サーバーの値と同じ**。2つ目の定義を作らず、既に web 側にあるならそれを import する(無ければここで定義し、以後ここを正とする) |
| `projectedValue(current, minutes)` | `max(current * 0.99 ** minutes, PRICE_FLOOR)`。`current` が null/0以下なら `null` |
| `minutesToFloor(current)` | 床に着くまでの分。既に床以下なら `0`。`null` 入力は `null` |
| `buildProjectionRows(lastDate, current, { stepMinutes, horizonMinutes })` | `[{date, expected, closed: false}]`。**先頭は `lastDate` 時点の `current` そのもの**(実測点との接続点)。以降 `stepMinutes` 刻みで `horizonMinutes` まで。`date` は `YYYY-MM-DDTHH:MM:SSZ` 形式(既存の点と同じ) |
| `buildFutureBlanks(rows)` | `rows` の**先頭を除く**各行を `{date, expected: null, closed: true}` にしたもの(main 系列に継ぐ用) |
| `projectionTable(lastDate, current, hoursList)` | `[{hours, date, value}]` + 別途 `floorAt`。`hoursList` は `[1,3,6,12,24]` |
| `isProjectable(steps, indices)` | `indices` が指す `steps` の文字が**全部 `"D"`** なら true。`steps` が文字列でない/範囲外を含むなら false |

**`isProjectable` に渡す `indices`**: キューブは `[選択中キューブの index]`、SF は
**`starforce.js#requiredPriceStars(startStar, targetStar)` が返す星の配列をそのまま使う**
(どの帯が必要かの正は既存のその関数1箇所。ここで2つ目の判定を書かない)。

### 1-2. `DiscoveryRoot.jsx`

- SF 期待値 section: `isProjectable(latestPoint(historyState.points)?.steps, requiredPriceStars(range.startStar, range.targetStar))` が true のとき、
  `historyCurrentExpected` を起点に D4 の形でカーブを重ね、チャートの下に D6 の表を出す。false のときは注記 `projection.unavailable` のみ。
- キューブ section: 同様に、選択中キューブの step で判定し、その現在値を起点にする。
- **既存の `historySeries` / `cubeSeries` の計算そのものは変えない**。main に未来の空行を**継ぐ**だけ。

### 1-3. i18n(5キー × 6ロケール、同時追加)

| キー | ja |
|---|---|
| `sfhistoryDiscovery.projection.title` | 誰も強化しなかった場合 |
| `sfhistoryDiscovery.projection.note` | 1分ごとに1%ずつ下がります(半減期 約69分)。誰かが強化すると価格は上がるため、この線より高くなることはあっても低くなることはありません。 |
| `sfhistoryDiscovery.projection.unavailable` | 形成済みの価格が含まれるため、この範囲では下落の見通しを出していません。 |
| `sfhistoryDiscovery.projection.after` | {{hours}}時間後 |
| `sfhistoryDiscovery.projection.toFloor` | 下限値 0.000001 に着くのは {{timestamp}} |

他5ロケールは既存 `sfhistoryDiscovery.*` の訳し方に揃える。**「予想」「予測」「forecast」「prediction」に相当する語を使わないこと**(D2)。

### 1-4. 触らないもの(1文字も変えない)

`components/SfHistoryChart.jsx` / `domain/chartColumns.js` / `domain/series.js` / `domain/cubeSeries.js` /
`starforce.js` / `discovery/domain/discoverySeries.js` / `discovery/domain/discoveryCubeSeries.js` /
`discovery/integrations/discoverySource.js` / `board/useHashRoute.js` / `App.jsx` / `board/useRankingBoard.js` /
`SfHistoryRoot.jsx` / `CubePricesRoot.jsx` / **`server/` 配下すべて** / **`exp_ranking/bot/` 配下すべて**

このテーマは **web のみ**。サーバーの変更は無い(= VPS 配置も不要)。

---

## 2. 変わってよいもの・いけないもの

**変わってよい**: `#/starforce/discovery/expected` の2つの section の表示(破線カーブと表が増える)。

**変わってはいけない**:
- `#/starforce` / `#/starforce/cube-prices` / `#/starforce/discovery` の挙動 — 1ピクセルも
- 実測部分の描画(実線は最後の実測点で止まり、それより前は**今と同じ**)
- API リクエストの本数と宛先(**この変更でリクエストは1本も増えない**。すべて取得済みデータから計算する)

---

## 3. 受け入れ基準(数値で。実装担当が実測し、報告に数値を書く)

| # | 基準 |
|---|---|
| 1 | `projectedValue(1000, 69)` が **500 ± 1**(半減期 68.97分)。`projectedValue(1000, 60)` が **547.2 ± 0.5**。`projectedValue(1000, 2100)` が **PRICE_FLOOR ちょうど**(1000 が床に着くのは約 2062 分後なので、2100 分では床で止まっている)。**【訂正 2026-12-04】当初ここを `projectedValue(1000, 1440)` が床ちょうど、としていたのは統括の誤り**(1440 分では 5.18e-04 までしか下がらない)。床到達時間は現在値に依存する。LULU-193 も併せて訂正済み |
| 2 | `minutesToFloor(138650)` が **42.5h ± 0.05h(= 2547〜2553 分)**。実値 2552.67 分 = 42.545h。**【訂正 2026-12-04】当初併記した「2548 ± 2 分」は統括の分換算ミス**で、同じ行の 42.5h±0.05h と矛盾していた。時間側が正 |
| 3 | `buildProjectionRows` の先頭行が `lastDate` と `current` そのもの、行数が `horizonMinutes / stepMinutes + 1`、全行 `closed: false`、`date` が5分境界でなく **`stepMinutes` 刻みで厳密に増える** |
| 4 | **線形性の数値証明**: `expectedStarforceCostExact` に、ある価格配列と、その全要素を `k = 0.99**60` 倍した配列を与え、出力の比が **k と相対誤差 1e-12 以内**で一致することをテストで示す(D3 の前提。崩れたら停止条件1) |
| 5 | `isProjectable("DDDDD", [0,2,4])` が true、`isProjectable("DDCDD", [0,2,4])` が **false**、`isProjectable("DDCDD", [0,1])` が true、`isProjectable(null, [0])` が false |
| 6 | ローカルで `#/starforce/discovery/expected` を開き、**キューブ section で破線カーブが実測の右に出て、実線が最後の実測点で止まっている**こと(実線が未来まで伸びていたら NG) |
| 7 | 同ページの SF 期待値 section で、**☆16-17 を含むレンジ(例 0→22)では注記 `unavailable` が出てカーブも表も出ない**こと。Estella の ☆16-17 は `C` のため(本番実測で確認済み) |
| 8 | SF 期待値 section で、**`D` だけで構成されるレンジを選ぶとカーブと表が出る**こと(どのレンジで出たかを報告に書く) |
| 9 | 表の行が `+1h / +3h / +6h / +12h / +24h` と床到達時刻の計6行。値が LULU-193 の実測表と一致(Black Cube 現在値 138.65K なら +1h=75.86K / +6h=3.72K / +24h=0.07、床到達 42.5h 後) |
| 10 | **この変更でネットワークリクエストが1本も増えない**こと(Resource Timing で、変更前後のリクエスト本数が同じ) |
| 11 | `#/starforce/discovery`(公開ルート)の挙動不変。`price-history` / `cube-price-history` ともリクエスト **0 件** |
| 12 | `#/starforce` / `#/starforce/cube-prices` の挙動不変(目視 + コンソールエラー 0) |
| 13 | `npx vitest run` 全緑 / `npm run build` 成功 |
| 14 | 新規コンソールエラー **0 件** |
| 15 | 新 i18n キー5つが **6ロケール全部**に存在し、どのロケールにも「予想/予測/forecast/prediction」に相当する語が**無い**こと |
| 16 | `git diff -w` で §1-4「触らないもの」への差分 **0 行** |

**測定環境**: 実装担当は **VPS に触らない / 本番 API を叩かない**。ローカルの uvicorn(fixture)+ `npm run dev` で測ること。本番での確認は配置後に統括が行う。

---

## 4. 停止条件(該当したら手を止めて、選択肢付きで報告する。自分で基準を緩めない)

1. **基準 #4 の線形性が成り立たない**(D3 の前提が崩れた)
2. `SfHistoryChart.jsx` / `chartColumns.js` に差分を入れないと D4 が実現できないと分かった
3. 既存テストを書き換えないと緑にできない
4. 新規 npm 依存が必要になった(**ユーザー専権事項。絶対に勝手に入れない**)
5. 受け入れ基準の数値が未達
6. `useHashRoute.js` / `App.jsx` / クエリ契約に差分が必要だと分かった
7. **`C`(形成済み)の価格を外挿しないと実装できない**と思えたとき(D2。推測で埋めない)
8. 計画書に書かれていない挙動変更が必要だと分かった

---

## 5. コミット分割(2本。それぞれ単独で revert 可能にする)

| # | 内容 | 触るファイル |
|---|---|---|
| 1 | **挙動不変**: `decayProjection.js` + そのテスト(線形性の数値証明を含む)。UI からはまだ呼ばない | `discovery/domain/decayProjection.js`(新規) / `decayProjection.test.js`(新規) |
| 2 | **挙動変更**: UI 配線 + i18n 6ロケール | `discovery/DiscoveryRoot.jsx` / `i18n/locales/*.json` ×6 |

**挙動不変を先に**。`git add -A` 禁止、触ったファイルのみ個別 add + `git diff -w` で確認。

---

## 6. 検証コマンド

```bash
# コミット1
cd exp_ranking/web && npx vitest run
git diff -w -- exp_ranking/web/src/sfhistory/discovery/domain/

# コミット2
cd exp_ranking/web && npx vitest run && npm run build
git diff -w -- exp_ranking/web/src/

# ローカル挙動(両コミット後)
cd server/sf-history && python -m uvicorn app:app --port 8785
cd exp_ranking/web && npm run dev     # CORS 許可は 5173
#  -> #/starforce/discovery/expected : 破線カーブ + 表、実線は最後の実測点で停止
#  -> #/starforce/discovery          : price-history / cube-price-history とも 0 件
```

---

## 7. ロールバック

コミット1・2はそれぞれ単独 `git revert` で戻せる。コミット2だけ戻せば UI は SH-52 の状態に戻り、
コミット1の純粋関数は誰からも呼ばれないまま残る(無害)。**サーバー変更が無いので VPS のロールバックは不要**。

---

## 8. 完了報告テンプレ

```
## 実装完了: SH-53

### コミット
- <hash> <subject>   (domain, 挙動不変)
- <hash> <subject>   (UI + i18n)

### 受け入れ基準(実測値)
#1  69分=<v> 60分=<v> 1440分=<v>
#2  <v> 分
#3  OK/NG            #4  比=<v> 相対誤差=<v>
#5  OK/NG            #6  OK/NG
#7  OK/NG            #8  出たレンジ=<範囲>
#9  OK/NG(値を列挙)   #10 変更前=<n>本 変更後=<n>本
#11 OK/NG            #12 OK/NG
#13 vitest <n> passed / build OK
#14 <n> 件           #15 6ロケール OK/NG(禁止語の確認方法も書く)
#16 <n> 行

### 計画からの逸脱
(無ければ「無し」。有れば**必ず**何を・なぜ・どう判断したかを書く)

### 停止条件への該当
(無ければ「無し」)
```
