# IMPL_PLAN_SH69 — 次の価格更新日時を SF タブに出す

状態: **承認待ち**
決定: プレミアム欄に次の更新日時を出す形 = LULU-227/228(2026-12-10「推奨の形で進めて」)。SH-67 から外した部分(LULU-234)。
前提: **SH-67(`feat/sf-premium-steps` 先端 `43f81ed`)の上に作る**(プレミアム欄に足すため)。
変更の範囲: サーバーの `/latest` に 1 項目足す+web の表示。通信の本数は変えない。

## 0. 目的(一文)

プレミアム欄に「次の価格更新: 2026/12/24(木) 00:00 UTC」を出し、今の段階がいつまで続くかを見せる。

## 1. 確認済みの事実

- 鍵つき Open API の各段の `currentPrice` に `endDate` がある(2026-12-11 の VPS 確認: 2026-12-24T00:00:00Z。`startDate` は 2026-12-10T00:00:00Z)。
- `/latest` はこの応答を `fetch_latest.parse_openapi_payload` で読み、`{itemId, latestUpdatedAt, prices, cubes, cubeOrder}` を返す(5 分の TTL キャッシュ)。`latestUpdatedAt` は「`startDate` が読める最小の段」の `startDate`。
- 旧エンドポイント経路 `parse_latest_payload` は `endDate` を持たない。

## 2. 変えるもの

| ファイル | 内容 |
|---|---|
| `server/sf-history/fetch_latest.py` | `parse_openapi_payload` の返り値に `nextUpdateAt` を足す。値 = 段 0..21 のうち `currentPrice.endDate` が読める**最小の段**の `endDate`(`latestUpdatedAt` と同じ選び方)。無ければ `None`。`parse_latest_payload` は `None` |
| `server/sf-history/contract/response_fields.json` | `latest.root` に `nextUpdateAt` |
| `server/sf-history/tests/`(既存テストに追記、または新規) | §5 |
| `exp_ranking/web/src/sfhistory/integrations/sfHistorySource.js` | `normalizeLatestPayload` が `nextUpdateAt`(文字列以外は `null`)を通す |
| `exp_ranking/web/src/sfhistory/integrations/*.test.js` | 追記 |
| `exp_ranking/web/src/sfhistory/SfHistoryRoot.jsx` / `components/PremiumPanel.jsx` | 欄の注記の上に 1 行 |
| 6 ロケール | `sfhistory.premium.nextUpdate` 1 キー |

既存の項目の値・順番は変えない。

## 3. 表示

- プレミアム欄の「選んだ段階での期待値」の下に `次の価格更新: {{date}}`。`{{date}}` は現在値カードの「…時点」と**同じ書式関数**で作る(例: `2026/12/24(木) 00:00 UTC`)。
- `nextUpdateAt` が `null`、読めない、または**今より前**なら行を出さない。
- 文言: ja `次の価格更新: {{date}}` / en `Next price update: {{date}}`。他 4 ロケールは既存の語に合わせて訳す。

## 4. 変えてはいけないもの

- `/latest` の既存 5 項目の値、`/prices`・`/cube-prices`、Cube タブ。
- SH-67 の欄・期待値・表・チャートの振る舞い。

## 5. 受け入れ基準(数値)

1. サーバー: `python -m pytest -q` が既知の 1 件以外すべて通過。テストで固定:
   - 段 0 の `endDate` が `2026-12-24T00:00:00Z` の応答 → `nextUpdateAt` が同じ文字列。
   - 段 0 に `endDate` が無く段 1 にある → 段 1 の値。どこにも無い → `None`。
   - 旧経路 → `None`。
   - `/latest` の応答キーが契約ファイルと一致(既存の契約テスト)。
2. web: vitest 全通過、build 成功。`normalizeLatestPayload` が文字列を通し、数値・欠落は `null`。
3. 6 ロケールの葉キー数が同数(各 +1)。
4. `git diff --stat` と `git diff -w --stat` が一致。
5. 画面(統括): Twilight Mark で `次の価格更新: 2026/12/24(木) 00:00 UTC`。`nextUpdateAt` を消したモックで行が出ない。

## 6. 停止条件

- `fetch_latest.py` の既存の返り値を変えないと書けない。
- SH-67 の部品の作りを変えないと置けない。

## 7. コミット

1. サーバー(`fetch_latest.py`・契約・テスト)。
2. web(正規化・表示・6 ロケール・テスト)。

各コミットで server の pytest と web の vitest が通ること(コミット 1 の時点で web の契約テストが落ちるなら、契約ファイルの変更はコミット 2 に回す)。

## 8. ロールバック

コミット 2 を取り消すと表示が消える。コミット 1 を取り消すと項目が消える(web は `null` として扱うので、2 だけ残っても壊れない)。

## 9. 配置

サーバーの変更は VPS への配置(`fetch_latest.py`・契約ファイル+`sf-history.service` の再起動)が要る。web だけ先に出ても行が出ないだけ。実行はユーザーの指示を待つ。
