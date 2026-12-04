# IMPL_PLAN_SH56 — 破線(誰も強化しなかった場合)にもツールチップを出す

## 0. 目的と背景

**成功したときユーザーの何が変わるか**: `#/starforce/discovery/expected` のチャートで、破線の部分にカーソルを合わせると、実線の部分と同じように**時刻と値**が出る。

ユーザー要望(2026-12-04):「破線の部分にも既存のチャートと同じように、チャートにカーソルを合わせた時に時間と期待値などを出してほしい」。

### 現状(実コードで確認済み)

- 破線は `SfHistoryChart` の `extraSeries`(key `"projection"`)として描かれ、未来の行は主系列の `expected` が `null`(`buildFutureBlanks`)。
- `ChartTooltipContent` は `point.expected == null` なら `null` を返すので、破線の上では何も出ない(ホバー時の丸印だけ出る)。
- `mergeExtraSeriesColumns` は追加系列の `confirmed_<key>` / `bridge_<key>` しか行に載せない。
- `extraSeries` の呼び出し元は `DiscoveryRoot.jsx`(強化費の節・キューブ節)と `CubePricesRoot.jsx`(キューブ比較)の2ファイルだけ。

## 0-1. 設計判断(統括が決定済み)

- **D1 明示的に頼んだ系列だけ**: `extraSeries` の要素に任意の `tooltipLabel`(翻訳済みの文字列)を足す。**`tooltipLabel` を持つ系列だけ**がツールチップの対象になる。持たない系列(`CubePricesRoot.jsx` のキューブ比較)は、行データも表示も今のまま。
- **D2 主系列が優先**: 行の主系列 `expected` が `null` でないときは、既存のツールチップをそのまま出す(最新の実測点は実測として出る)。主系列が `null` で、`tooltipLabel` を持つ系列に値があるときだけ、その系列のツールチップを出す。該当が複数あれば `extraSeries` の並び順で最初のもの。
- **D3 出す内容**: 時刻(UTC と現地時刻。既存の `pointKind` の扱いと同じ関数で)/ `tooltipLabel` / 値(`formatExactNeso`、色はその系列の `color`)/ 前の点との差(既存キー `sfhistory.chart.tooltipDeltaFromPrev` と既存の `sfh-delta-up` / `sfh-delta-down`。差が `null` なら出さない)。平均との差・バケット範囲の行は出さない。
- **D4 文言を増やさない**: ラベルは呼び出し側が既存キー `sfhistoryDiscovery.projection.title`(「誰も強化しなかった場合」)を渡す。**新しい i18n キーは足さない**。
- **D5 値の正は既存の系列**: ツールチップの値は、破線を描いているのと同じ行(`extraSeries[].series` の `expected`)から取る。計算を足さない。

## 1. スコープ

### 1-1. `exp_ranking/web/src/sfhistory/components/SfHistoryChart.jsx`(+ `SfHistoryChart.test.js`)

- `mergeExtraSeriesColumns`: `tooltipLabel` を持つ系列についてだけ、行に値と差の列(例: `expected_<key>` / `delta_<key>`)を追加で載せる。`tooltipLabel` の無い系列の出力は今と同じ。
- 純粋関数を1つ export(名前は任せる。例: `extraTooltipPoint(row, extraSeries)`): D2 の規則で `{ label, color, expected, delta }` か `null` を返す。JSX を含めず、単体テストできる形にする。
- `ChartTooltipContent`: 主系列の `expected` が `null` のとき、上の関数の結果があれば D3 の内容を出す。主系列側の既存の描画は変えない。

### 1-2. `exp_ranking/web/src/sfhistory/discovery/DiscoveryRoot.jsx`

- 強化費の節・キューブ節の `extraSeries`(key `"projection"`)に `tooltipLabel: t("sfhistoryDiscovery.projection.title")` を足す。それ以外は変えない。

### 1-3. 触らないもの(1文字も変えない)

`CubePricesRoot.jsx`、`SfHistoryRoot.jsx`、`domain/**`(`chartColumns.js`・`series.js`・`format.js`)、`discovery/domain/decayProjection.js`、`i18n/locales/*.json`、サーバ、bot。

## 2. 変わってよいもの・いけないもの

| 変わってよい | 変わってはいけない |
|---|---|
| `tooltipLabel` を渡した破線の上でツールチップが出る | 実線(主系列)の上のツールチップの内容 |
| | `extraSeries` を渡さない呼び出し、`tooltipLabel` の無い呼び出しの行データと描画(`mergeExtraSeriesColumns` の既存テストが無改造で通る) |
| | 線・表・注記の値、通信本数、i18n キー集合 |

## 3. 受け入れ基準

| # | 基準 |
|---|---|
| 1 | 純粋関数: 主 `expected` が `null`、`tooltipLabel` 付き系列の値が 1000・差が −10 の行 → `{ label, color, expected: 1000, delta: -10 }` |
| 2 | 純粋関数: 主 `expected` が 500(非 null)の行 → `null`(主系列が優先) |
| 3 | 純粋関数: 追加系列に `tooltipLabel` が無い → `null`。行に `expected_<key>` 相当の列も載らない |
| 4 | 純粋関数: 主も追加系列も値が `null` の行 → `null` |
| 5 | `tooltipLabel` 付きが2系列あり両方に値 → `extraSeries` の並びで最初の系列 |
| 6 | `mergeExtraSeriesColumns` の既存テスト5件が**書き換えなしで**通る。`extraRowsList` が空なら `mainRows` そのものを返す挙動も不変 |
| 7 | `git diff --stat` で §1-3 のファイルに差分が無い。i18n 6ロケールのキー数が変わらない(688) |
| 8 | `npx vitest run` 全緑、`npm run build` 成功 |

画面の確認(破線にカーソルを合わせて、表の値と一致する時刻・値が出ること、実線側が変わらないこと、キューブ比較ページが変わらないこと)は**統括が検収で行う**。

## 4. 停止条件(該当したら手を止めて、選択肢付きで報告する)

1. §1-3 のファイルを変えないと実現できない。
2. 既存テストの書き換えが必要になった。
3. 新しい i18n キー・新規 npm 依存が必要になった。
4. recharts の制約で、主系列が `null` の行ではツールチップ自体が呼ばれない(`active` にならない)など、この方式が成立しないと分かった。

## 5. コミット

1本: `feat(web): show the tooltip on the no-enhancement dashed line (SH-56)`。
`git add -A` 禁止。触ったファイルのみ個別 add、`git diff -w` で実質差分確認。`docs/` は含めない。push はしない。末尾に `Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>`。

## 6. 検証コマンド

```
cd exp_ranking/web && npx vitest run
cd exp_ranking/web && npm run build
git diff -w --stat HEAD~1 HEAD
```

## 7. ロールバック

コミットを revert すれば、破線の上でツールチップが出ない状態(SH-55)に戻る。データ・サーバの変更なし。

## 8. 完了報告テンプレ

```
## 実装完了: SH-56
### コミット
### 受け入れ基準(実測)
| # | 結果 | 実測 |
### 計画からの逸脱
### 停止条件への該当
```
