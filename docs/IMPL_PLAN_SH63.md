# IMPL_PLAN_SH63 — SF タブに「1段ごとの強化費」の表を足す

状態: **承認済み**(2026-12-10 起案・同日承認。表の置き場所は「下」= チャートの下。LULU-224)
前提コミット: 本ファイルを承認済みにしたコミット(`main` の先頭。SHA は依頼文に書く)
作業場所: 前提コミットから切ったブランチ `feat/sf-step-price-table` の別作業ツリー(パスは依頼文に書く)。作業フォルダ本体(`main`)には触らない
関連: DECISION_LOG LULU-212〜215(12-10 の強化改変と SH-62)、LULU-220(本計画の起案)

## 0. 目的と背景

**成功したとき、ユーザーの何が変わるか**: SF タブで装備を選ぶと、☆0→☆1 から最大の星までの各段の強化費が表で見える。「どの段がいくらか」を、期待値から逆算せずに直接読める。

### ユーザーの要望(2026-12-10、原文)

> 17までって安くなったんじゃなかった？
> うーん、これ、新装備のぺーじみたいにできない?
> 案 A で書いて

案 A = 「SF タブに1段ごとの価格表を足す。期待値とチャートは今のまま残す」。

### 背景(統括が本番データで確認済み)

- 12-10 の改変で、価格は装備グループごとの固定値になった(☆15 以上はプレミアムステップが乗る)。
- Arcane Umbra Staff では、☆0→15 は改変前より安く(98.7M。改変前30日は 165.4M〜443.8M)、☆15→17 は高い(235.4M。改変前30日は 98.8M〜213.0M)。今の SF タブは範囲の期待値しか出さないので、この内訳が画面から読めない。
- 新規装備ページ(`#/starforce/discovery`)には1段ごとの価格表(`DiscoveryPriceTable`)がある。SF タブには無い。
- 表に必要なデータは今の API が返している: `/sf-history/latest?itemId=` の `prices`(`prices[s]` が ☆s→☆(s+1) の段の価格。Staff は 22 個 = `maxStar` 22)。SF タブはこの応答を既に `latestState.prices` として持っている(現在値の計算に使用)。**サーバーの変更は要らない**。

## 0-1. 設計判断

**D1. 表のデータは `latestState.prices`(現在値と同じ出どころ)。新しい通信を足さない。**
表と「現在値」が別の時点の価格を指すことが無い。通信の本数も変わらない。

**D2. 行は `maxStar` 個。`prices[s]` が無い・数でない段は `--` を出す(行は減らさない)。**
行の数は装備一覧の `maxStar`(Staff は 22、`maxStar` 20 の装備は 20)。ラベルは既存の `formatBandRange(s + 1)`(= `☆s→☆(s+1)`、LULU-208 の表記)を使う。表記のルールを2箇所に書かない。

**D3. 列は2つ: 段 / 価格 (NESO)。**
新規装備ページの表にある「状態」「形成済みになった時刻」は、新制度では意味が無いので出さない。成功率・プレミアムステップの列は本計画に含めない(§0-3)。

**D4. 価格の数字は `formatExactNeso` と同じ規則(3桁区切り、小数は最大2桁)で、単位は列の見出しに書く。**
API の値には浮動小数の端数が乗ることがある(Staff の ☆21→☆22 は `20506500.000000004`)。表では `20,506,500` と出す。
同じ規則を2箇所に書かないため、`format.js` に数字部分だけを返す `formatExactAmount(value)` を切り出し、`formatExactNeso` はそれに ` NESO` を付けるだけにする(**出力は1文字も変わらない**。コミット1)。
新規装備ページの `formatDiscoveryPrice`(小数6桁固定)は使わない。あれは 0.000001 単位の小さな価格を見せるためのもので、新制度の価格(100 単位の整数)に付けると `.000000` が全行に並ぶ。

**D5. 置き場所はチャートの下(独立した1ブロック)。** ← §0-2 でユーザーが「下」に決定
見出し「1段ごとの強化費」、その下に「{{timestamp}} 時点」(既存の `sfhistory.summary.currentAsOf` と `latestState.latestUpdatedAt` を使う。現在値のカードと同じ時刻)、その下に表。
`latestState.status` が `ready` でない間は、表の代わりに既存の文言を出す: 読み込み中は `sfhistory.loading`、失敗は `sfhistory.summary.currentUnavailable`。

**D6. 既存の表示(範囲の選択、期間、現在値、期間平均・高値・安値、現在の位置、チャート、縦線)は変えない。**

## 0-2. 表の置き場所(決定済み: 下)

| 案 | 内容 | 向いている場合 |
|---|---|---|
| **下(推奨)** | チャートの下に置く | 範囲を選ぶ欄と、その結果(現在値・チャート)を今のまま近くに置きたい |
| 上 | 新規装備ページと同じく、装備の選択のすぐ下に置く | 新規装備ページと同じ並びにしたい |

「下」を推奨する理由: SF タブは装備と範囲の選択欄が1行に並んでいて、その直下に結果が出る。表(22 行、約 700px)を上に置くと、範囲を選んでから結果を見るまでに毎回スクロールが要る。「上」にする場合は、範囲の選択欄を表の下に移す変更が加わる(新規装備ページはその並び)。

## 0-3. 本計画に含めないもの

- 成功率・重大な失敗の確率の列、プレミアムステップ、次の価格更新の時刻(プレミアムステップは API がまだ返していない。LULU-212 の提案④)。
- 改変前の価格との比較の列。
- 選択中の範囲の行の強調。
- 期間平均・高値・安値・「現在の位置」を外すこと(案 B)、Cube タブとの統合(案 C)。
- 新規装備ページ、Cube タブ、サーバー、bot。

## 1. スコープ

| ファイル | 変更 |
|---|---|
| `exp_ranking/web/src/sfhistory/domain/format.js` | `formatExactAmount(value)` を追加し、`formatExactNeso` をそれ経由にする(出力不変) |
| `exp_ranking/web/src/sfhistory/domain/format.test.js`(既存のテストファイル名に合わせる) | `formatExactAmount` のテストを追加。既存のテストは変更しない |
| `exp_ranking/web/src/sfhistory/domain/stepPrices.js`(新規) | `buildStepPriceRows(prices, maxStar)` → `[{ step, star, price }]`(`step` = s、`star` = s+1、`price` は有限の数か `null`) |
| `exp_ranking/web/src/sfhistory/domain/stepPrices.test.js`(新規) | 上のテスト |
| `exp_ranking/web/src/sfhistory/components/StepPriceTable.jsx`(新規) | 2列の表。段は `formatBandRange(row.star)`、価格は `formatExactAmount`(`null` は `--`)。価格の列は右寄せ・`tabular-nums` |
| `exp_ranking/web/src/sfhistory/SfHistoryRoot.jsx` | チャートのカードの後ろに、見出し・時刻・表(または読み込み中/失敗の文言)を足す |
| `exp_ranking/web/src/i18n/locales/{ja,en,es,th,vi,zh-TW}.json` | `sfhistory.priceTable.title` / `.star` / `.price` の3キーを6言語に追加 |

### 追加する文言

| キー | ja | en | es | th | vi | zh-TW |
|---|---|---|---|---|---|---|
| `sfhistory.priceTable.title` | 1段ごとの強化費 | Cost per star | Coste por estrella | ค่าอัปเกรดต่อดาว | Chi phí mỗi sao | 每一星的強化費用 |
| `sfhistory.priceTable.star` | 星 | Star | Estrella | ดาว | Sao | 星 |
| `sfhistory.priceTable.price` | 価格 (NESO) | Price (NESO) | Precio (NESO) | ราคา (NESO) | Giá (NESO) | 價格 (NESO) |

`.star` と `.price` は、各言語の `sfhistoryDiscovery.prices.star` / `.price` と同じ値。新規装備ページのキーをそのまま参照しないのは、あのページを閉じる提案(LULU-212 の②)があり、閉じるとキーごと消えるため。

## 2. 変わってよいもの・いけないもの

**変わってよい**: SF タブのチャートの下に、表のブロックが1つ増えること。

**変わってはいけない**:
- SF タブの既存の表示と数字(D6)。通信の種類と本数(`equipment`・`prices`・`latest` 各1本)
- `formatExactNeso` の出力(ツールチップなど既存の呼び出し元すべて)
- `starforce.js`・`starforceRevamp.js`・`domain/series.js`・`domain/viewModel.js`・`components/SfHistoryChart.jsx`・`components/SummaryCards.jsx`
- `sfhistory/discovery/` 以下すべて、`CubePricesRoot.jsx`、`integrations/` 以下
- 既存の i18n キーとその値(追加の3キー以外)
- `server/`、`exp_ranking/bot/`、`.github/`

## 3. 受け入れ基準(実装担当が実測し、報告に値を書く)

テストの入力に使う価格(本番 API の 2026-12-10 の Arcane Umbra Staff、22 個):

```
[146300, 307300, 483900, 677500, 889200, 1120400, 1372500, 1647000, 1945600, 2269800,
 2985400, 3731800, 4664700, 5830900, 7288600, 15302300, 16067400, 16870800, 17714300,
 18600000, 19530000, 20506500.000000004]
```

1. `buildStepPriceRows(上の配列, 22)` は 22 行。1行目は `{ step: 0, star: 1, price: 146300 }`、最後は `step: 21, star: 22`。
2. `buildStepPriceRows(上の配列, 20)` は 20 行(`maxStar` を超えるぶんは出さない)。`buildStepPriceRows([100, null, "x"], 4)` は 4 行で、価格は `100, null, null, null`。`buildStepPriceRows(null, 3)` は 3 行すべて `null`。
3. `formatExactAmount(146300)` = `146,300`、`formatExactAmount(20506500.000000004)` = `20,506,500`、`formatExactAmount(801041.92)` = `801,041.92`、`formatExactAmount(null)` = `--`。
4. `formatExactNeso` の既存のテストが、テストを変更せずに全部通る。加えて、上の4つの値で `formatExactNeso(v) === formatExactAmount(v) + " NESO"`(`null` のときは両方 `--`)。
5. 表のラベルは `formatBandRange` の出力そのまま(1行目 `☆0→☆1`、最後 `☆21→☆22`)。コンポーネントの中に `☆` や `→` を組み立てる式を書かない。
6. `npx vitest run` 全緑。件数を変更前と比べて報告する(増える。減らない)。
7. `npm run build` 成功。
8. 6ロケールのキー数が、変更前より各 3 増え、6言語でキーの集合が一致。
9. `git diff <前提コミット>..HEAD --stat` が §1 のファイルだけ。`git diff -w --stat` と一致(改行ノイズなし)。
10. §2 の「変わってはいけない」ファイルの diff が空。
11. **画面の確認**(統括が行う): Staff で 22 行、各行の価格が API の `latest.prices` と一致(差 0)。`maxStar` 20 の装備で 20 行。装備を切り替えると表も変わる。現在値・期間平均・高値・安値・現在の位置・チャート・縦線が変更前と同じ。幅 375px でページが横にスクロールしない。コンソールのエラー 0。

## 4. 停止条件(該当したら手を止めて、選択肢付きで報告する)

1. `latestState.prices` の形が §0 の前提と違う(`prices[s]` が ☆s→☆(s+1) でない、長さが `maxStar` と合わない装備がある、など)。
2. 表を出すために `viewModel.js`・`series.js`・`integrations/` の変更が要る。
3. `formatExactNeso` の出力を変えないと `formatExactAmount` を切り出せない。
4. 新しい npm 依存が要る。

## 5. コミット(3本。挙動不変を先に、画面の変更を最後に)

1. `refactor(web): extract formatExactAmount from formatExactNeso (SH-63 1/3)` — `format.js` とそのテスト。出力不変。
2. `feat(web): add the per-star price rows and table (SH-63 2/3)` — `stepPrices.js`・そのテスト・`StepPriceTable.jsx`・6ロケールの3キー。この時点では画面に出ない。
3. `feat(web): show the per-star price table on the star force tab (SH-63 3/3)` — `SfHistoryRoot.jsx`。

`git add -A` は使わない。触ったファイルだけを個別に add する。push はしない。

## 6. 検証コマンド

```
cd exp_ranking/web && npx vitest run && npm run build
git diff -w --stat <前提コミット>..HEAD
```

## 7. ロールバック

コミット3を revert すると、表は画面から消える(1・2 は呼ぶ側が無くなるだけで残してよい)。

## 8. 完了報告テンプレ

```
## 実装完了: SH-63
### コミット
### 受け入れ基準(実測値。1〜10 を番号順に)
### 計画からの逸脱
### 停止条件への該当
```
