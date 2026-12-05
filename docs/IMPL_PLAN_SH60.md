# IMPL_PLAN_SH60 — 強化の1段ぶんの表記を「☆0→☆1」の形にそろえる

状態: **承認済み**(2026-12-05。§0-2 の2点を統括の推奨のまま示し「推奨の2点のまま実装に出しますか?」と尋ね、ユーザーが「実装に出して」と回答。**push はしない**)
前提コミット: 実装に出す時点の `HEAD`(本計画書と LULU-208 を入れた docs コミット)

## 0. 目的と背景

**成功したとき、ユーザーの何が変わるか**: 価格表の「☆17」が「☆16→☆17」と出るようになり、その価格が「どの星からどの星へ上げるときの値段か」を頭の中で読み替えなくて済む。

### ユーザー要望(2026-12-05、原文)

> スタフォの表記、☆0→☆1のようにしたい

### 現状(統括が実コードで確認済み)

画面に出る ☆ の表記は2種類ある。

**(ア) 1段ぶんの強化を指しているもの**(「☆17」= ☆16 から ☆17 へ上げる段。今回の対象)

| # | 場所 | 今の表示(ja) | 出どころ |
|---|---|---|---|
| A | 新規装備ページの価格表の1列目(25行) | `☆1` 〜 `☆25` | `DiscoveryPriceTable.jsx:77`(JSX に直書き) |
| B | 新規装備ページ「最近形成済みになった帯」 | `☆17 … の間に終了しました` | `DiscoveryRecentList.jsx:26`(JSX に直書き) |
| C1 | 「価格形成中です」の注記(新規装備ページと `#/starforce` の両方) | `☆1〜10 / ☆20〜22 は価格形成中です` | `sfhistory.formingBands.range` / `rangeSingle` |
| C2 | 「誰も強化しなかった場合」の注記の中の範囲(新規装備ページ) | `形成済みの価格(☆11〜17)は…` | C1 と同じキー |
| C3 | 「…まで価格形成中でした」の注記(`#/starforce` のみ) | `☆19 は 8/20 … まで価格形成中でした` | `sfhistory.filledBands.range` / `rangeSingle` |

**(イ) 星の数そのものを指しているもの**(今回は変えない)

開始 ☆ / 目標 ☆ の選択欄、プリセットの `0→22`、装備の `☆22まで`、選べないプリセットの説明文。

サーバーの応答には ☆ の文字列は無い(`server/sf-history/*.py` の ☆ はコメントだけ。範囲は `{startStar, endStar}` の数値で返る)。したがって web だけの変更になる。

## 0-1. 設計判断(承認後は実装担当が再検討せず、そのまま実装する)

**D1. 表記は1つの関数で作る。「1を引く」のはその中の1か所だけ。**
`exp_ranking/web/src/sfhistory/domain/format.js` に次を足す。引数は今までと同じ「段の番号」(1〜25。`row.star`、`starForUpgrade()`、`startStar`/`endStar` がそのまま渡せる)。

```js
/** 段(1始まり)の連続した範囲 -> "☆{startBand-1}→☆{endBand}"。1段だけなら endBand を省く。 */
export function formatBandRange(startBand, endBand = startBand) {
  return `☆${startBand - 1}→☆${endBand}`;
}
```

A〜C3 の5か所すべてがこの関数を呼ぶ。呼ぶ側で `- 1` を書かない(ずれの出どころを1か所にするため)。

**D2. 連続した段は「最初の段の手前の星 → 最後の段の星」と書く。**
`☆1〜10` → `☆0→☆10`、`☆20〜22` → `☆19→☆22`、`☆19` → `☆18→☆19`。1段のときと同じ形になる。

**D3. 表記は6言語で同じ。使わなくなる4キーは6ロケールから消す。**
`☆` と `→` だけでできていて訳す語が無い。`sfhistory.formingBands.range`・`sfhistory.formingBands.rangeSingle`・`sfhistory.filledBands.range`・`sfhistory.filledBands.rangeSingle` は呼ばれなくなるので消す(各 692 → 688)。`note` の2キーは残す。

**D4. 価格・期待値・並び順には触れない。**
変えるのはラベルの文字だけ。行と価格の対応(`☆16→☆17` の行に出るのは、今 `☆17` の行に出ている価格)は変えない。

## 0-2. ユーザーに確認した点(決着済み、2026-12-05)

1. **範囲**: (ア)の A〜C3 すべて(= `#/starforce` の注記も含む)。C1 は両ページが同じ文言を使っており、片方だけ古い表記で残すと同じ注記が2通りの書き方になるため。
2. **連続した段の書き方**: D2 の `☆0→☆10`。却下した別案は `☆0→☆1〜☆9→☆10`(両端の段をそれぞれ書く。長い)。

## 0-3. 本計画に含めないもの

- (イ)の表記(選択欄、プリセット `0→22`、`☆22まで`)。
- 価格表の列見出し「星」、注記の中の「同じ星の価格」という言い回し。
- キューブのページ、ランキング側、サーバー、bot。

## 1. スコープ

web のみ。新しい npm 依存なし。

| ファイル | 変更 |
|---|---|
| `exp_ranking/web/src/sfhistory/domain/format.js` | `formatBandRange` を追加。`formatFormingBandRanges` のコメントの例を新表記に |
| `exp_ranking/web/src/sfhistory/domain/format.test.js` | `formatBandRange` のテストを追加(既存テストは書き換えない) |
| `exp_ranking/web/src/sfhistory/discovery/components/DiscoveryPriceTable.jsx` | 1列目を `formatBandRange(row.star)` に |
| `exp_ranking/web/src/sfhistory/discovery/components/DiscoveryRecentList.jsx` | `formatBandRange(starForUpgrade(band.itemUpgrade))` に |
| `exp_ranking/web/src/sfhistory/discovery/DiscoveryRoot.jsx` | 2か所のコールバックを `formatBandRange` に |
| `exp_ranking/web/src/sfhistory/SfHistoryRoot.jsx` | `formingBandsNote`・`filledBandNotes` を `formatBandRange` に |
| `exp_ranking/web/src/i18n/locales/{ja,en,es,th,vi,zh-TW}.json` | 4キーずつ削除 |

## 2. 変わってよいもの・いけないもの

**変わってよい**: §0 の表 A〜C3 の文字列。

**変わってはいけない**:
- 価格表の各行の価格・状態・形成済みになった時刻、行の順番と行数(25)
- 期待値、チャート、「誰も強化しなかった場合」の線と表の数字
- (イ)の表記、`note` の文言、他のすべてのキー
- `formatFormingBandRanges`・`groupFilledBands`・`starRangesFromIndices`・`formingRangesFromSteps`・`buildBandRows`・`starForUpgrade` の中身と既存テスト
- サーバー・bot・ワークフロー・localStorage キー・ハッシュルート

## 3. 受け入れ基準(実装担当が実測し、報告に値を書く)

1. **関数**: `formatBandRange(1)` = `☆0→☆1`、`formatBandRange(25)` = `☆24→☆25`、`formatBandRange(17, 17)` = `☆16→☆17`、`formatBandRange(1, 10)` = `☆0→☆10`、`formatBandRange(20, 22)` = `☆19→☆22`。`formatFormingBandRanges([{startStar:1,endStar:10},{startStar:20,endStar:22}], formatBandRange)` = `["☆0→☆10", "☆19→☆22"]`。
2. **価格表(A)**: 25行の1列目が上から `☆0→☆1` … `☆24→☆25`(k 行目 = `☆{k-1}→☆{k}`)。**変更前後で、k 行目の価格のセルの `title` が全25行で一致**(ラベルだけが変わり、価格がずれていないことの確認。fixture は `fx57.sqlite` 相当、装備は Estella Earrings 1032330)。1列目が折り返さない(行の高さが変更前と同じ)。
3. **最近の一覧(B)**: `itemUpgrade = u` の行が `☆{u}→☆{u+1}` で始まる。
4. **注記(C1・C2)**: 新規装備ページで、変更前に `☆a〜b` と出ていた範囲が `☆{a-1}→☆b` と出る(変更前後の文字列を報告に書く)。
5. **`#/starforce`(C1・C3)**: 形成中の段がある装備を選んだときの注記が新表記で出る。該当する装備がローカルに無い場合は、その旨を報告に書く(統括が単体テストとコードで確認する)。
6. **数字が変わらない**: 新規装備ページの「現在の期待値」と表の全行が変更前と一致。
7. **i18n**: 6ロケールとも 688 キー。`grep -rn "formingBands.range\|filledBands.range" exp_ranking/web/src` が 0 件。
8. **表記の出どころが1つ**: `exp_ranking/web/src/sfhistory` 配下の `.jsx` で、`☆{` を JSX に直書きしている箇所が 0 件。
9. `npx vitest run` 全緑(件数を報告。既存テストの書き換えは 0 件)、`npm run build` 成功、`git diff -w --stat` と `git diff --stat` が一致。

## 4. 停止条件(該当したら手を止めて、選択肢付きで報告する)

1. 既存テストを書き換えないと緑にならない。
2. §0 の表に無い場所で、1段ぶんの強化を ☆ で表示している箇所が見つかった。
3. 基準2で価格のセルが1行でもずれる、または1列目が折り返す。
4. 削除する4キーを、§1 の表に無いファイルが使っている。

## 5. コミット分割(3本。2と3はそれぞれ単独で revert 可能)

1. `feat(web): add one formatter for a star-force step label (SH-60 1/3)` — `format.js` + テスト。画面は変わらない。基準1。
2. `feat(web): label each row of the new-equipment price table as a step (SH-60 2/3)` — A・B。基準2・3・6。
3. `feat(web): write forming ranges as steps and drop the unused range keys (SH-60 3/3)` — C1〜C3 + 6ロケール。基準4・5・7・8・9。

`git add -A` は使わない。触ったファイルだけを個別に add する。push はしない。

## 6. 検証コマンド

```
cd exp_ranking/web
npx vitest run
npm run build
git diff -w --stat <前提コミット>..HEAD
```

画面の確認(基準2〜6)は SH-57〜59 と同じ起動方法。実装担当がブラウザを使えない場合は、その旨を報告に書く(統括が行う)。

## 7. ロールバック

コミット3、コミット2 をそれぞれ revert すれば、その部分だけ元の表記に戻る。コミット1は残してよい。

## 8. 完了報告テンプレ

```
## 実装完了: SH-60
### コミット
### 受け入れ基準(実測値。1〜9 を番号順に)
### 計画からの逸脱
### 停止条件への該当
```
