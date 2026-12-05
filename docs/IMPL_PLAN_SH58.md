# IMPL_PLAN_SH58 — 新規装備ページの期待値を「スターキャッチ無し」の確率で計算する

状態: **承認待ち**(ユーザーが「実装に出して」と言うまで実装担当に出さない)
前提コミット: `d8476cf`(SH-57 の4コミットを含む。未 push)

## 0. 目的と背景

**成功したとき、ユーザーの何が変わるか**: `#/starforce/discovery/expected` の期待値(現在値・履歴チャート・「誰も強化しない場合」の線と表)が、スターキャッチを使わずに叩く人が実際に払う額と同じ前提の数字になる。

### ユーザー決定(2026-12-05、原文)

> あー、スターキャッチは無し前提にしたい。

範囲を尋ねたところ(サイト全体 / 新規装備ページだけ / 切り替えを付ける):

> 新規装備ページだけ

### 現状(統括が実コードで確認済み)

- 期待値の計算は `exp_ranking/web/src/sfhistory/starforce.js` の `expectedStarforceCostExact` 1か所。引数 `withoutStarCatch` は既にあり、既定値 `false`(= スターキャッチあり)。
- それを呼ぶのは `sfhistory/domain/series.js` の `buildExpectedSeries` / `computeCurrentExpected` の2関数だけで、どちらも `withoutStarCatch` を渡していない。
- この2関数を **通常装備ページ(`#/starforce`、`domain/viewModel.js`)と新規装備ページが共有**している。新規装備側の呼び出しは4か所:
  - `discovery/DiscoveryRoot.jsx:317`(`buildExpectedSeries`)
  - `discovery/domain/discoverySeries.js:32`(`computeCurrentExpected`、`currentExpectedFromPoints` の中)
  - `discovery/domain/sfProjection.js:45`(`buildExpectedSeries`)・`:47`(`computeCurrentExpected`)
- `starforce.js` は別リポジトリ(maplenEnhancebot)の写しで、`starforce.test.js` の冒頭に「直接編集しない」とある。golden fixture(`__fixtures__/sf_expected.json`)は **スターキャッチありの計算しか照合していない**。`withoutStarCatch` を通るテストはこのリポジトリに1本も無い。
- 画面にも6ロケールの文言にも「スターキャッチ」という語は無い(前提を説明している箇所が無い)。

### 数字の変化(統括の実測。Estella Earrings、2026-12-05 00:00 UTC の記録)

| 区間 | あり(現在の表示) | 無し(本計画後) | 差 |
|---|---|---|---|
| ☆15→17 | 20,374,533.64 | 23,150,795.84 | +13.6% |
| ☆15→22 | 416,852,460.96 | 581,561,009.41 | +39.5% |
| ☆0→22 | 432,117,501.61 | 599,619,102.37 | +38.8% |

誤差の方向: 現状は「無しで叩く人」に対して**安く見える**(非保守方向)。本計画はそれを解消する方向の変更。

## 0-1. 設計判断(統括が決定済み。実装担当は再検討せず、そのまま実装する)

**D1. `starforce.js` は1文字も変えない。既存の `withoutStarCatch: true` を使う。**
写しであり、直接編集は禁止されているため。確率表を新しく持つこともしない(確率の正を2か所にしない)。

**D2. 無し前提の確率は、あり前提の表を 1.05 で割り戻した値(`applyStarCatchInverse`)になる。☆15〜17 だけ端数がずれるが、許容する。**
統括が25段すべてを出力して確認した。☆0〜14・☆18〜24 は切りのよい値(例: ☆12 40 / 59.4 / 0.6%、☆18 30 / 67.2 / 2.8%)に一致。☆15〜17 だけ 30 / 67.8949 / 2.1051% で、ゲーム内表示(ユーザー提供のスクリーンショット、☆15: 30.00 / 67.90 / 2.10%)と 0.0051 ポイントずれる。期待値への影響は統括の実測で **+0.057〜0.058%**(☆15→17 +0.0573%、☆15→22 +0.0579%、☆0→22 +0.0562%)。**高く出る側(保守方向)**であり、直すには写し元のリポジトリの変更が要るため、本計画では直さない。

**D3. 前提の正は `discovery/domain/discoverySeries.js` の1か所に置く。**
4か所の呼び出しがそれぞれ `withoutStarCatch` を書くと、1か所だけ書き忘れたときに「現在値とチャートの最後の点が食い違う」状態がテスト緑のまま通る。次のとおりにする。

- `series.js` の2関数に **省略可能な第4引数 `options`** を足し、`options?.withoutStarCatch === true` のときだけ `expectedStarforceCostExact` に `withoutStarCatch: true` を渡す。第4引数なしの呼び出し(= `#/starforce`)は今と同じ値を返す。
- `discoverySeries.js` に次の3つを足す。
  - `export const DISCOVERY_EXPECTED_OPTIONS = Object.freeze({ withoutStarCatch: true });`
  - `export function discoveryExpectedSeries(points, startStar, targetStar)` — `buildExpectedSeries(points, startStar, targetStar, DISCOVERY_EXPECTED_OPTIONS)` を返すだけ
  - `export function discoveryCurrentExpected(prices, startStar, targetStar)` — `computeCurrentExpected(prices, startStar, targetStar, DISCOVERY_EXPECTED_OPTIONS)` を返すだけ
- 新規装備側の4か所は、この2つの関数(と、それを使う既存の `currentExpectedFromPoints`)だけを呼ぶ。`discovery/` 配下で `series.js` の `buildExpectedSeries` / `computeCurrentExpected` を import してよいのは `discoverySeries.js` だけにする(受け入れ基準7で機械的に確認する)。

**D4. 画面に前提を1行で書く。**
同じ種類の数字が2つのページで別の前提になるため、変えた側のページに書く。場所は「強化費の期待値の推移」の見出し(`<h2>`)の直下、常時表示。見た目は既存の注記と同じ `text-sm text-slate-400`。キーは `sfhistoryDiscovery.history.noteNoStarCatch`。通常装備ページ(`#/starforce`)には何も足さない(ユーザー決定の範囲外)。

| ロケール | 文言 |
|---|---|
| ja | スターキャッチを使わない場合の確率で計算しています。 |
| en | Calculated with the success rates without Star Catch. |
| es | Calculado con las probabilidades sin Star Catch. |
| th | คำนวณด้วยอัตราสำเร็จแบบไม่ใช้ Star Catch |
| vi | Tính theo tỉ lệ thành công khi không dùng Star Catch. |
| zh-TW | 以不使用 Star Catch 時的機率計算。 |

ja 以外は機能名を英語の「Star Catch」のまま書く(各言語の公式名称を統括が確認できていないため)。

## 0-2. 本計画に含めないもの

- **一般公開(`#/starforce/discovery` にチャートを出すこと)**。ユーザーは可否を尋ねただけで、公開するとは決めていない。決まったら別の計画書にする。
- 通常装備ページ(`#/starforce`)の前提・文言の変更。
- あり/無しを切り替える操作部品。
- ☆15〜17 の端数のずれ(D2)の修正。
- 「自分の強化で価格が上がる」注記。

## 1. スコープ

web のみ。サーバー・bot・ワークフローには触れない。新しい npm 依存なし。

| ファイル | 変更 |
|---|---|
| `exp_ranking/web/src/sfhistory/domain/series.js` | 2関数に省略可能な第4引数(D3) |
| `exp_ranking/web/src/sfhistory/domain/series.test.js` | **追加のみ**(既存テストは1行も変えない) |
| `exp_ranking/web/src/sfhistory/discovery/domain/discoverySeries.js` | 定数1つ + 関数2つ、`currentExpectedFromPoints` の中の呼び先 |
| `exp_ranking/web/src/sfhistory/discovery/domain/sfProjection.js` | 呼び先2か所と import |
| `exp_ranking/web/src/sfhistory/discovery/DiscoveryRoot.jsx` | 呼び先1か所と import、注記1行 |
| `exp_ranking/web/src/sfhistory/discovery/domain/*.test.js` | 期待値の前提が変わるテストの更新 + 追加 |
| `exp_ranking/web/src/i18n/locales/{ja,en,es,th,vi,zh-TW}.json` | キー1つずつ |

## 2. 変わってよいもの・いけないもの

**変わってよい**: `#/starforce/discovery/expected` の期待値の数字(現在値・チャート・線・表)。見出し直下の注記1行。

**変わってはいけない**:
- `#/starforce` の数字・見た目・通信(`viewModel.js`、`SfHistoryRoot` 以下は差分ゼロ)
- `starforce.js`、`__fixtures__/sf_expected.json`、`starforce.test.js`(差分ゼロ)
- `#/starforce/discovery`(チャート無しのページ)の表示と通信
- 「誰も強化しない場合」の線の**価格側**の計算(`decayProjection.js` は差分ゼロ。変わるのは価格から期待値に直す確率だけ)
- キューブ価格の履歴(確率を使っていない)
- API・DB・v2シャード・localStorage キー

## 3. 受け入れ基準(数値。実装担当が実測し、報告に数値を書く)

基準に使う価格(Estella Earrings、2026-12-05T00:00:00Z の `prices`、添字 0〜24):

```
[159.655718,319.31146099999995,478.967209,638.6229539999999,798.278701,957.9344480000001,1117.5901920000001,1277.2459390000001,1436.9016840000002,1596.5574310000002,211344.265969,257048.299875,307772.25703100004,363617.69016299996,424680.440416,1225049.081152,1225049.081152,640059.083886,722856.3741489999,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001]
```

1. **`#/starforce` が変わらない(コミット1)**: `series.test.js` の既存テストを1行も変えずに全緑。追加テストで、上の価格について `buildExpectedSeries(points, a, b)`・`buildExpectedSeries(points, a, b, undefined)`・`buildExpectedSeries(points, a, b, {})` の `expected` と、`expectedStarforceCostExact({ startStar: a, targetStar: b, sfPrices })` が `Object.is` で一致((a, b) = (0, 17)・(15, 17)・(15, 22)・(0, 22))。`computeCurrentExpected` も同じ。
2. **無し前提の値(実データ)**: `discoveryCurrentExpected(prices, a, b)` が次の値に相対誤差 1e-9 以内で一致。
   - (15, 17) = 23,150,795.840792336
   - (15, 22) = 581,561,009.4121649
   - (0, 17) = 41,208,888.79440329
   - (0, 22) = 599,619,102.365775
3. **無し前提の値(手計算との照合)**: 全段の価格を 1,000,000 にしたとき、`discoveryCurrentExpected(prices, 0, 11)` = Σ 1,000,000 ÷ 成功率(成功率は ☆0 から順に 0.95, 0.90, 0.85, 0.85, 0.80, 0.75, 0.70, 0.65, 0.60, 0.55, 0.50)= **15,551,898.6517…** に相対誤差 1e-9 以内で一致。☆0〜10 は失敗しても星が下がらないので、各段の期待回数は 1 ÷ 成功率になる。テストの期待値は関数を呼ばず、この式で書くこと。
4. **確率表**: `effectiveProbabilities(star, { withoutStarCatch: true })` の4つの値が、全25段で下の表と 0.0001(0.01 ポイント)以内で一致。期待値側は下の表をテストに直書きする(関数から作らない)。

   | ☆ | 成功 | 維持 | 下落 | 破壊 |
   |---|---|---|---|---|
   | 0〜10 | 0.95, 0.90, 0.85, 0.85, 0.80, 0.75, 0.70, 0.65, 0.60, 0.55, 0.50 | 残り全部 | 0 | 0 |
   | 11 | 0.45 | 0 | 0.55 | 0 |
   | 12 | 0.40 | 0 | 0.594 | 0.006 |
   | 13 | 0.35 | 0 | 0.637 | 0.013 |
   | 14 | 0.30 | 0 | 0.686 | 0.014 |
   | 15 | 0.30 | 0.679 | 0 | 0.021 |
   | 16・17 | 0.30 | 0 | 0.679 | 0.021 |
   | 18・19 | 0.30 | 0 | 0.672 | 0.028 |
   | 20 | 0.30 | 0.63 | 0 | 0.07 |
   | 21 | 0.30 | 0 | 0.63 | 0.07 |
   | 22 | 0.03 | 0 | 0.776 | 0.194 |
   | 23 | 0.02 | 0 | 0.686 | 0.294 |
   | 24 | 0.01 | 0 | 0.594 | 0.396 |

5. **現在値・チャート・線が同じ前提**: 同じ `points` について、`currentExpectedFromPoints(points, a, b)` が `discoveryExpectedSeries(points, a, b)` の最後の点と `toBe` で一致。`buildSfProjection` の線の最初の点(`extraSeries[0].series[0].expected`)が `currentExpectedFromPoints` と相対誤差 1e-12 以内で一致。
6. **前提が実際に効いている**: 上の価格で `discoveryCurrentExpected(prices, 15, 22)` ÷ `computeCurrentExpected(prices, 15, 22)` が 1.39〜1.40 の範囲(統括の実測 1.3951)。
7. **呼び先が1か所に集まっている**: 次のコマンドの出力が `discoverySeries.js` の1ファイルだけ。
   ```
   grep -rlE "import .*(buildExpectedSeries|computeCurrentExpected).* from" exp_ranking/web/src/sfhistory/discovery --include=*.js --include=*.jsx | grep -v "\.test\."
   ```
8. **i18n**: 6ロケールすべてに `sfhistoryDiscovery.history.noteNoStarCatch` があり、キー総数が各 691(現在 690)。
9. **画面(ローカル、コミット2の後)**: `#/starforce/discovery/expected` で見出しの直下に注記が出る。`#/starforce/discovery` には出ない。現在値の表示が、同じ fixture の最後の点を `discoveryCurrentExpected` に通した値と表示桁まで一致(値を報告に書く)。
10. **差分ゼロの確認**: `git diff --stat <前提コミット>..HEAD -- exp_ranking/web/src/sfhistory/starforce.js exp_ranking/web/src/sfhistory/starforce.test.js exp_ranking/web/src/sfhistory/__fixtures__ exp_ranking/web/src/sfhistory/domain/viewModel.js exp_ranking/web/src/sfhistory/discovery/domain/decayProjection.js server exp_ranking/bot` が空。
11. `npx vitest run` 全緑(現在 83 ファイル / 1091 件。増えた件数を報告)、`npm run build` 成功、`git diff -w --stat` と `git diff --stat` が一致。

## 4. 停止条件(該当したら手を止めて、選択肢付きで報告する。自分で基準を緩めない)

1. `series.test.js` の既存テスト、または `sfhistory/discovery/` の外にあるテストを書き換えないと緑にならない。
2. 基準2・3・4・6 のどれかが満たせない(`starforce.js` を直せば通る、という場合も直さずに止まる)。
3. `discovery/` 配下に、上の4か所以外で期待値を計算している箇所が見つかった。
4. `decayProjection.js` を変えないと基準5が満たせない。
5. 既存テストの期待値を書き換える必要があり、その理由が「前提がスターキャッチ無しになったから」以外である。

## 5. コミット分割(2本。それぞれ単独で revert 可能)

1. `refactor(web): let the expected-cost series take calculation options (SH-58 1/2)` — `series.js` + `series.test.js`(追加のみ)。**挙動不変**。基準1。
2. `feat(web): new-equipment expected cost without Star Catch (SH-58 2/2)` — `discoverySeries.js`・`sfProjection.js`・`DiscoveryRoot.jsx`・`discovery/domain/*.test.js`・6ロケール。**挙動変更**。数字の変更と注記を同じコミットに入れる(数字だけ・注記だけが単独で残らないようにするため)。基準2〜11。

`git add -A` は使わない。触ったファイルだけを個別に add する。push はしない。

## 6. 検証コマンド

```
cd exp_ranking/web
npx vitest run src/sfhistory/domain/series.test.js          # コミット1
npx vitest run                                               # コミット2
npm run build
git diff -w --stat <前提コミット>..HEAD
# ローカル画面(基準9)。SH-57 と同じ起動方法:
#   $env:SF_HISTORY_DB_PATH=<fixture>; $env:SF_HISTORY_ALLOWED_ORIGINS="http://localhost:5173"
#   python -m uvicorn app:app --host 127.0.0.1 --port 8791      (server/sf-history で)
#   $env:VITE_SF_HISTORY_API_BASE="http://127.0.0.1:8791"; npx vite --port 5173 --strictPort
```

## 7. ロールバック

コミット2を revert すると、新規装備ページの数字はスターキャッチあり前提に戻り、注記も消える。コミット1は挙動不変なので残してよい。データ・サーバーの変更は無いので、戻す対象は web のビルドだけ。

配置の順序は SH-57 と同じ(LULU-201 の (c): サーバーを先に、web を後に)。本計画ぶんにサーバーの作業は無い。

## 8. 完了報告テンプレ

```
## 実装完了: SH-58
### コミット
### 受け入れ基準(実測値。1〜11 を番号順に)
### 書き換えた既存テスト(ファイル・テスト名・旧期待値→新期待値・理由)
### 計画からの逸脱
### 停止条件への該当
```
