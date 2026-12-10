# IMPL_PLAN_SH62 — SF タブ(`#/starforce`)を 2026-12-10 の強化改変に合わせる

状態: **承認済み**(2026-12-10。§0-2 の1点にユーザーが「案 A で出して」と回答。**push はしない**)
前提コミット: 実装に出す時点の `HEAD`
関連: DECISION_LOG LULU-212(改変の事実と現状)、LULU-213(ユーザー決定と検算)

## 0. 目的と背景

**成功したとき、ユーザーの何が変わるか**: SF タブの現在値と 12-10 以降の線が、今のゲームのルールで計算した期待値になる。12-10 より前の線は当時のルールのまま残り、境目に縦線が入る。

### ユーザー要望・決定(原文)

> 強化費および強化確率の改変が来た。LTの強化費ヒストリーのページを改修してほしい
> 旧ルールの計算のまま境目に線を引いて残す

### 現状(統括が本番と実コードで確認済み)

- 本番の SF タブは、12-10 の新しい価格を**旧ルール**(下がる失敗・☆12 からの破壊・スターキャッチ・チャンスタイムあり)で計算している。Arcane Umbra Staff ☆0→22 の現在値は 6.71B と出ていて、新ルールでは 3,721,054,915.66(約 1.8 倍高く表示)。
- 計算は `sfhistory/starforce.js`(maplenEnhancebot からの移植物。ヘッダに「直接編集しない」)。呼ぶのは `sfhistory/domain/series.js` の `buildExpectedSeries`(履歴の各点)と `computeCurrentExpected`(現在値)の2か所。この2関数は新規装備ページ(`discovery/domain/discoverySeries.js`)も使っている。
- `/sf-history/prices` の点は `date` が ISO の UTC(例 `2026-12-09T16:00:00Z`)。12-09 16:00Z が旧制度の最後の確定点、12-10 00:00Z が新制度の最初の点(今は暫定点)。12-09 20:00Z の点は無い(メンテナンス中)。
- 新制度の価格は、次のプレミアム更新(2週間に1度、木曜 00:00 UTC)まで動かない。時間帯や曜日による差は無くなった。

## 0-1. 設計判断

**D1. 新ルールの計算は LT 側の新しいファイルに持つ。`starforce.js` は1バイトも変えない。**
新ルールは「成功 / 維持 / 重大な失敗(☆10 に戻る)」の3つだけで、下がる失敗もチャンスタイムも無い。maplenEnhancebot 側の更新を待つと LT の修正が止まる。旧ルールの計算は 12-10 より前の点のために残すので、`starforce.js` とその golden テストはそのまま使い続ける。

**D2. どちらのルールで計算するかは、点の日時で決める。境目は `2026-12-10T00:00:00Z`。**
`date` が境目より前の点は旧ルール、境目以降の点は新ルール。現在値は常に新ルール(現在値は「今」の値で、今は境目より後)。境目の定数は新しいファイルの1か所に置く。

**D3. 切り替えは呼ぶ側が明示したときだけ効く(SH-58 D3 と同じ形)。**
`buildExpectedSeries` / `computeCurrentExpected` の第4引数 `options` に項目を足す。渡さなければ今までと完全に同じ動き。SF タブ(`viewModel.js`)だけが渡す。新規装備ページは渡さないので、この計画では1つも変わらない(閉じるかどうかは別の計画)。

**D4. 境目の縦線は、チャートに境目の前後の点が両方あるときだけ引く。**
線の位置は「境目以降の最初の点」。期間内がすべて新制度(または、すべて旧制度)なら線も注記も出さない。注記は1行で、事実だけを書く。

**D5. 期間平均・高値・安値・「現在の位置」は変えない。**
どの点も「その時点のルールと価格での期待値」なので、表示している線の集計として正しいまま。「改変前の平均は 3.53B、今は 3.72B」という比較はそのまま読める。

**D6. SF タブの曜日×時間帯の表は外す(案 A。ユーザー決定 2026-12-10)。**

## 0-2. ユーザーに確認した点(決着済み: **案 A**、2026-12-10、原文「案 A で出して」)

**曜日×時間帯の表をどうするか。**

| 案 | 内容 | 向いている場合 |
|---|---|---|
| **A(採用)** | SF タブから表を外す(`SfHistoryRoot.jsx` の描画と import だけ) | 今後の強化の目安として見せたい |
| B(不採用) | そのまま残す | 改変前の記録として見たい |

A を推奨する理由: 新制度の価格は2週間に1度しか動かず、曜日や時間帯で安くなることが無い。表が見せるのは「何曜日の何時が安いか」なので、残すと当てはまらなくなった旧制度の傾向を今の目安のように見せることになる。案 A を採用したので、§5 のコミット4まで行う。

表の部品(`WeekdayHeatmap.jsx`)・集計(`weekdayStats.js`)・文言(`sfhistory.heatmap.*`)は Cube タブも使っているので、どちらの案でも消さない。Cube タブの表は Cube タブの計画で決める。

## 0-3. 本計画に含めないもの

- New Equipment タブ(`#/starforce/discovery`)と Cube タブ(`#/starforce/cube-prices`)。
- プレミアムステップ・次の更新時刻の表示(上流 Open API の新しい応答の形を VPS で確認してから別の計画にする)。
- 重大な失敗の防止(15→16・16→17、費用 1.5 倍)。サイトは今も防止ありの計算を出していない。
- サーバー・bot・VPS。web だけの変更。
- 新装備2つ(Source of Suffering・Daybreak Pendant)を SF タブの装備一覧に足すこと。

## 1. スコープ

web のみ。新しい npm 依存なし。

| ファイル | 変更 |
|---|---|
| `exp_ranking/web/src/sfhistory/starforceRevamp.js`(新規) | 新ルールの計算。§1-1 |
| `exp_ranking/web/src/sfhistory/starforceRevamp.test.js`(新規)+ `__fixtures__/sf_revamp_expected.json`(新規) | §3 基準1〜3 のテスト |
| `exp_ranking/web/src/sfhistory/domain/series.js` | `buildExpectedSeries` に `options.revampAt`、`computeCurrentExpected` に `options.revamp` を追加。§1-2 |
| `exp_ranking/web/src/sfhistory/domain/viewModel.js` | 上の2つを渡す。`buildScreenModel` の戻り値は同じ形のまま |
| `exp_ranking/web/src/sfhistory/domain/chartColumns.js` | 境目の縦線の位置を返す純粋関数を追加。§1-3 |
| `exp_ranking/web/src/sfhistory/components/SfHistoryChart.jsx` | 縦線(`ReferenceLine`)と注記1行 |
| `exp_ranking/web/src/sfhistory/sfhistory.css` | 縦線の見た目に必要な場合のみ |
| `exp_ranking/web/src/i18n/locales/*.json`(6つ) | `sfhistory.chart.revampLegend` を追加(削除するキーは無い) |
| 上記に対応する `*.test.js` | 追加のみ。既存テストの期待値は書き換えない |
| (案 A のみ)`exp_ranking/web/src/sfhistory/SfHistoryRoot.jsx` | `<WeekdayHeatmap>` の描画と、その import を外す。`WeekdayHeatmap.jsx`・`weekdayStats.js`・`sfhistory.heatmap.*` は Cube タブが使うので触らない |

### 1-1. 新ルールの計算(`starforceRevamp.js`)

```
export const REVAMP_AT = "2026-12-10T00:00:00Z";
export const REVAMP_PROBABILITIES   // 添字 s = ☆s→☆(s+1)。{ success, majorFailure }
export function isRevampDate(isoDate)            // Date.parse(isoDate) >= Date.parse(REVAMP_AT)
export function requiredPriceStarsRevamp(startStar, targetStar)
export function expectedStarforceCostRevamp({ startStar, targetStar, sfPrices })
```

確率(%。DECISION_LOG LULU-212 ③。残りは「維持」):

| ☆s→ | 成功 | 重大な失敗 | | ☆s→ | 成功 | 重大な失敗 |
|---|---|---|---|---|---|---|
| 0 | 99.75 | 0 | | 13 | 31.5 | 0 |
| 1 | 94.5 | 0 | | 14 | 21 | 0 |
| 2 | 89.25 | 0 | | 15 | 15.75 | 2.08 |
| 3 | 89.25 | 0 | | 16 | 15.75 | 2.08 |
| 4 | 84 | 0 | | 17 | 15.75 | 6.74 |
| 5 | 78.75 | 0 | | 18 | 15.75 | 6.74 |
| 6 | 73.5 | 0 | | 19 | 15.75 | 7.14 |
| 7 | 68.25 | 0 | | 20 | 15.75 | 7.14 |
| 8 | 63 | 0 | | 21 | 15.75 | 9.52 |
| 9 | 57.75 | 0 | | 22 | 3.15 | 19.37 |
| 10 | 42 | 0 | | 23 | 2.1 | 29.37 |
| 11 | 36.75 | 0 | | 24 | 1.05 | 39.58 |
| 12 | 36.75 | 0 | | | | |

ルール: ☆s で1回強化すると価格 `sfPrices[s]` を払う。成功で ☆(s+1)、重大な失敗で ☆10、それ以外は ☆s のまま。スターキャッチ・チャンスタイム・重大な失敗の防止は無い。

- `requiredPriceStarsRevamp`: 目標が ☆15 以下なら `startStar 〜 targetStar−1`。☆16 以上なら `min(startStar, 10) 〜 targetStar−1`(☆15 以上で重大な失敗が起きると ☆10 からやり直すため)。
- 引数の検査は `starforce.js` と同じ範囲(0 ≤ start < target ≤ 25、整数)。必要な価格が欠けていたら例外。`starforce.js` から import してよいのは定数 `STAR_FORCE_MIN` / `STAR_FORCE_MAX` だけ。
- 解き方は実装担当に任せる(基準1 の値に一致すればよい)。

### 1-2. `series.js` の追加(渡さなければ今までどおり)

- `buildExpectedSeries(points, startStar, targetStar, { revampAt })`: `revampAt` があり、点の `date` がそれ以降なら、その点は `requiredPriceStarsRevamp` で欠けを判定し `expectedStarforceCostRevamp` で計算する。それより前の点、および `revampAt` を渡さない呼び出しは、今のコードと同じ経路。
- `computeCurrentExpected(latestPrices, startStar, targetStar, { revamp: true })`: 新ルールで計算する。渡さなければ今のコードと同じ経路。
- `viewModel.js` は `revampAt: REVAMP_AT` と `revamp: true` を渡す。

### 1-3. 境目の縦線

- `chartColumns.js` に、チャート用の行の配列から「`date` が境目以降の最初の行」を返す関数を足す。その行が先頭(期間内がすべて新制度)か、無い(すべて旧制度)なら `null`。
- `SfHistoryChart.jsx` は、それが `null` でないとき、その行の X 位置に縦の `ReferenceLine` を1本引き、チャートの下の注記(既存の `provisionalLegend` / `filledBandLegend` と同じ並び)に `sfhistory.chart.revampLegend` を1行出す。期間平均の横線と見分けがつく色・線種にする。
- 文言(ja / en。残り4言語は既存の用語に合わせて実装担当が訳し、報告に全文を書く):
  - ja: `縦線は 2026-12-10 の強化改変です。線より前は当時のルール、線から後は現在のルールで計算した期待値です。`
  - en: `The vertical line marks the 2026-12-10 enhancement revamp. Values before it use the rules of that time; values from it onward use the current rules.`

## 2. 変わってよいもの・いけないもの

**変わってよい**: SF タブの現在値、12-10 00:00Z 以降の点の値、それに連動する期間平均・高値・安値・「現在の位置」・ツールチップの差分。縦線と注記1行の追加。(案 A)SF タブの曜日×時間帯の表が無くなること。

**変わってはいけない**:
- 12-10 00:00Z より前の全ての点の値(1ビットも)
- `sfhistory/starforce.js`、`starforce.test.js`、`__fixtures__/sf_expected.json`
- 新規装備ページ(`sfhistory/discovery/` 以下)と Cube タブの表示・数字・通信(Cube タブの曜日×時間帯の表を含む)
- `components/WeekdayHeatmap.jsx`、`domain/weekdayStats.js`、`sfhistory.heatmap.*` の文言
- `buildScreenModel` の戻り値の形、通信の本数、localStorage キー
- サーバー・bot・ワークフロー

## 3. 受け入れ基準(実装担当が実測し、報告に値を書く)

1. **基準値との一致**(相対誤差 1e-9 以内)。価格は Arcane Umbra Staff の 12-10 の値(下の配列、添字 s = ☆s→☆(s+1))。基準値は統括が再帰と厳密な連立一次方程式の2通りで計算して一致させたもの(LULU-213)。

   ```
   prices = [146300, 307300, 483900, 677500, 889200, 1120400, 1372500, 1647000, 1945600, 2269800,
             2985400, 3731800, 4664700, 5830900, 7288600, 15302300, 16067400, 16870800, 17714300,
             18600000, 19530000, 20506500, 21531800, 22608400, 23738800]
   ```

   | 範囲 | 期待値 |
   |---|---|
   | 0→1 | 146,666.666667 |
   | 10→11 | 7,108,095.238095 |
   | 0→15 | 98,727,746.269292 |
   | 0→17 | 334,150,549.969909 |
   | 15→17 | 235,422,803.700616 |
   | 0→21 | 2,243,927,003.451230 |
   | 0→22 | 3,721,054,915.658273 |
   | 15→22 | 3,622,327,169.388980 |
   | 17→22 | 3,386,904,365.688364 |
   | 22→25 | 15,798,305,361,885.654297 |
   | 0→25 | 15,802,026,416,801.312500 |

2. **手計算と合う形**: 目標が ☆15 以下の範囲では、期待値 = Σ `prices[s] / 成功率[s]`(テストはこの式を別に書いて照合する)。確率表の全 25 行で 成功 + 重大な失敗 ≤ 100%、☆0〜14 の重大な失敗は 0。
3. **必要な価格**: `requiredPriceStarsRevamp(12, 14)` = `[12, 13]`、`(12, 16)` = `[10, …, 15]`、`(0, 22)` = `[0, …, 21]`。
4. **切り替え**: 境目をまたぐ `points`(前に2点以上、後に2点以上)で、`revampAt` を渡した結果は、前の点が「渡さない結果」と `===` で一致し、後の点が `expectedStarforceCostRevamp` の値と一致する。`revampAt` を渡さない結果と、`revamp` を渡さない `computeCurrentExpected` は、変更前と同じ値(既存テストを書き換えずに緑)。
5. **縦線の位置**: すべて旧制度 → `null`、すべて新制度 → `null`、またぐ → 境目以降の最初の行。
6. `npx vitest run` 全緑。既存テストの書き換え・削除は 0 件。増えた件数を報告に書く。
7. `npm run build` 成功。`git diff -w --stat` と `git diff --stat` が一致。
8. `git diff --stat <前提コミット>..HEAD -- exp_ranking/web/src/sfhistory/starforce.js exp_ranking/web/src/sfhistory/starforce.test.js exp_ranking/web/src/sfhistory/__fixtures__/sf_expected.json exp_ranking/web/src/sfhistory/discovery exp_ranking/web/src/sfhistory/CubePricesRoot.jsx exp_ranking/web/src/sfhistory/components/WeekdayHeatmap.jsx exp_ranking/web/src/sfhistory/domain/weekdayStats.js server exp_ranking/bot` が空。
9. 6 言語のキー数が同じ(688 + 1 = 689)。削除したキーは 0。
10. **画面**(統括が行う。本番 API の控えを返す簡易サーバーで確認): Arcane Umbra Staff ☆0→22 の現在値が 3,721,054,915.66 相当の表示、12-09 16:00Z 以前の点の値が変更前と同じ、30 日表示で縦線1本と注記1行、(案 A)SF タブに表が無い。

## 4. 停止条件(該当したら手を止めて、選択肢付きで報告する)

1. `starforce.js` か、その golden テストを変えないと実装できない。
2. 基準1 のどれかが 1e-9 を超えてずれる(基準値と確率表のどちらが正しいかを決める必要がある)。
3. 既存テストの期待値を書き換えないと緑にならない。
4. 新規装備ページか Cube タブの表示・テストが変わる。
5. `points` の `date` が ISO の UTC でない点が見つかる。
6. 新しい npm 依存が要る。

## 5. コミット(挙動不変を先に、挙動変更は後に。各コミット単独で revert 可)

1. `feat(web): add the Dec 10 revamp star force cost model (SH-62)` — `starforceRevamp.js`・テスト・fixture。呼ぶ側なし(挙動不変)。
2. `feat(web): compute star force costs with the revamp rules from Dec 10 (SH-62)` — `series.js`・`viewModel.js`・テスト。現在値と 12-10 以降の点が変わる。
3. `feat(web): mark the Dec 10 revamp on the star force chart (SH-62)` — `chartColumns.js`・`SfHistoryChart.jsx`・(必要なら)CSS・6 言語・テスト。
4. (案 A のみ)`feat(web): remove the weekday-by-hour table from the star force tab (SH-62)` — `SfHistoryRoot.jsx` の描画と import だけ。

`git add -A` は使わない。触ったファイルだけを個別に add する。push はしない。

## 6. 検証コマンド

```
cd exp_ranking/web
npx vitest run
npm run build
git diff -w --stat <前提コミット>..HEAD
```

## 7. ロールバック

コミット4 → 3 → 2 → 1 の順に、必要なものだけ revert する。2 を revert すると本番は旧ルールの計算に戻る(今の本番と同じ状態)。

## 8. 完了報告テンプレ

```
## 実装完了: SH-62
### コミット
### 受け入れ基準(実測値。1〜9 を番号順に)
### 追加した文言(6 言語の全文)
### 計画からの逸脱
### 停止条件への該当
```
