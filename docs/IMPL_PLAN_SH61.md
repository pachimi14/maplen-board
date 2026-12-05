# IMPL_PLAN_SH61 — 個人用の URL(`#/starforce/discovery/expected`)を止める

状態: **承認済み**(2026-12-05。§0-2 の1点にユーザーが「A にする」と回答。要望「個人用のページを停止したい」の残りの未決はこれだけだったので、これをもって実装に出す。**push はしない**)
前提コミット: 実装に出す時点の `HEAD`

## 0. 目的と背景

**成功したとき、ユーザーの何が変わるか**: 強化チャートを見られる場所が、公開している新規装備ページ(`#/starforce/discovery`)の1つだけになる。どこからもリンクされていない別の入口が残らない。

### ユーザー要望(2026-12-05、原文)

> 個人用のページを停止したい。

「個人用のページ」は `#/starforce/discovery/expected` を指すものとして起案している(このセッションでユーザーが「現在個人用で公開されている強化チャート」と呼んだページ)。

これは IMPL_PLAN_SH59 の D2(「`/expected` はそのまま残す」)を**置き換える**。

### 現状(統括が実コードで確認済み)

- SH-59 以降、`#/starforce/discovery/expected` と `#/starforce/discovery` は同じ画面(どちらも `<DiscoveryRoot showExpected />`)。
- `/expected` はどこからもリンクされていない(`SfHistoryTabs.jsx` は `#/starforce/discovery` を指す)。
- `/expected` を知っているコードは4ファイル: `board/useHashRoute.js`(`parseHash` と `buildHash` の分岐)、`board/useHashRoute.test.js`(SH-51 の describe 1つ、テスト2件)、`App.jsx`(分岐とテーマの条件)、`board/useRankingBoard.js`(`RANKING_SKIP_ROUTES`)。ほかはコメント2か所(`decayProjection.js:2`、`discoverySeries.js:29`)。
- 知らないパスは `parseHash` が `list`(ランキングの一覧)に落とす(例: `#/starforce/discovery/expected/x` → `list`。既存テストあり)。

## 0-1. 設計判断

**D1. ルートごと消す。止めたあとの URL はランキングの一覧が開く。**(案 A。ユーザー決定 2026-12-05)
`starforceDiscoveryExpected` というルート名と、それを見ている分岐をすべて消す。`#/starforce/discovery/expected` は、ほかの知らないパスと同じ扱いになる。

**D2. `showExpected` の仕組みは今回も消さない。**
呼ぶ側は `App.jsx` の1か所だけになるが、SH-59 D1 の「チャートの公開を1行で戻せる」ための仕組みで、公開は今日始まったばかり。片付けは別の計画にする。

## 0-2. ユーザーに確認した点(決着済み: **案 A**、2026-12-05、原文「A にする」)

**止めたあと、古い URL を開いた人に何を見せるか。**

| 案 | 古い URL を開くと | 向いている場合 |
|---|---|---|
| **A(採用)** | ランキングの一覧が開く(知らない URL と同じ扱い) | URL を知っているのが本人だけ、または古い入口を完全に無くしたい |
| B(不採用) | 新規装備ページ(`#/starforce/discovery`)が開く | URL をほかの人に渡してあり、その人たちにもチャートを見せ続けたい |

A を推奨する理由: 「止める」という要望にそのまま合い、古い入口のコードが1行も残らない。B は `parseHash` に読み替えの1行とテスト1件が残り続ける。

## 0-3. 本計画に含めないもの

- `showExpected` の仕組みの片付け。
- サーバー・API(3本の履歴 API は公開ページが使うので、そのまま)。
- 新規装備ページの表示内容。

## 1. スコープ

web のみ。新しい npm 依存なし。

| ファイル | 変更(案 A) |
|---|---|
| `exp_ranking/web/src/board/useHashRoute.js` | `parseHash` の `/starforce/discovery/expected` の分岐と、`buildHash` の `starforceDiscoveryExpected` の分岐を削除。コメントの更新 |
| `exp_ranking/web/src/board/useHashRoute.test.js` | SH-51 の describe(2件)を、「`#/starforce/discovery/expected` は `list` に落ちる。`#/starforce/discovery` は変わらない」の1件に置き換える |
| `exp_ranking/web/src/App.jsx` | `starforceDiscoveryExpected` の分岐を削除。`usesDashboardTheme` の条件からも外す。コメントの更新 |
| `exp_ranking/web/src/board/useRankingBoard.js` | `RANKING_SKIP_ROUTES` から `starforceDiscoveryExpected` を外す |
| `exp_ranking/web/src/sfhistory/discovery/domain/decayProjection.js`・`discoverySeries.js` | `/expected` に触れているコメント2か所の更新のみ |

案 B は不採用。実装するのは案 A だけ。

## 2. 変わってよいもの・いけないもの

**変わってよい**: `#/starforce/discovery/expected` を開いたときの画面。

**変わってはいけない**:
- `#/starforce/discovery` の表示・数字・通信の本数(各1本)
- `#/starforce`、`#/starforce/cube-prices`、ランキング側の全ページ、ほかのハッシュルート
- `DiscoveryRoot.jsx`、`showExpected`、`shouldLoadPriceHistory` / `shouldLoadCubePriceHistory`
- サーバー・bot・ワークフロー・localStorage キー

## 3. 受け入れ基準(実装担当が実測し、報告に値を書く)

1. `parseHash("#/starforce/discovery/expected").name` が `list`。`parseHash("#/starforce/discovery").name` は `starforceDiscovery` のまま。
2. `grep -rn "starforceDiscoveryExpected" exp_ranking/web/src` が 0 件。`grep -rn "discovery/expected" exp_ranking/web/src` は、置き換えたテストだけ。
3. **画面**: `#/starforce/discovery/expected` を新しく開くと、ランキングの一覧が出て、`sf-history` への通信が 0 本。`#/starforce/discovery` は変更前と同じ `main` の `innerText`。
4. `npx vitest run` 全緑。件数は 1113 − 2 + 1 = **1112**。書き換える既存テストは §1 の describe 1つだけ。
5. `npm run build` 成功、`git diff -w --stat` と `git diff --stat` が一致。
6. `git diff --stat <前提コミット>..HEAD -- exp_ranking/web/src/sfhistory/discovery/DiscoveryRoot.jsx exp_ranking/web/src/i18n server exp_ranking/bot` が空。`decayProjection.js`・`discoverySeries.js` の差分はコメント行だけ。

## 4. 停止条件(該当したら手を止めて、選択肢付きで報告する)

1. §1 の describe 以外の既存テストを書き換えないと緑にならない。
2. §1 の表に無い場所が `starforceDiscoveryExpected` または `/expected` に依存している。
3. 基準3で `#/starforce/discovery` の画面が変わる。

## 5. コミット(1本)

`feat(web): retire the URL-only expected-cost route (SH-61)` — §1 の全ファイル。挙動の変更は「古い URL の行き先」の1つだけなので分けない。

`git add -A` は使わない。触ったファイルだけを個別に add する。push はしない。

## 6. 検証コマンド

```
cd exp_ranking/web
npx vitest run
npm run build
git diff -w --stat <前提コミット>..HEAD
```

画面の確認(基準3)は SH-57〜60 と同じ起動方法。実装担当がブラウザを使えない場合は、その旨を報告に書く(統括が行う)。

## 7. ロールバック

コミットを revert すると `/expected` が元どおり開く。

## 8. 完了報告テンプレ

```
## 実装完了: SH-61
### コミット
### 受け入れ基準(実測値。1〜6 を番号順に)
### 計画からの逸脱
### 停止条件への該当
```
