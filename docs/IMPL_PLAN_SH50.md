# IMPL_PLAN_SH50 — 強化費の4時間足を VPS の Open API 取得に切り替える

> 1計画書=1縦切りテーマ(PR-001)。全セクション必須(PR-002)。
> 承認者: ユーザー / 実装: implementer
> 決定: `docs/DECISION_LOG.md` LULU-173

## 0. 目的と背景

### 0.1 目的(一文)

強化費の4時間足が **PC の電源なしで更新され続ける**。PC に残るのは「穴が開いたときの手動修復」だけになる。

### 0.2 現状(実コード・実DBで確認済み)

- 4時間足の材料は `sf_price_history_hourly`。取得元は `msu.io/.../enhance-price/history` で、**VPS からは 403**。現在は PC の日次中継(SH-47)だけが供給している
- 1実行のリクエスト数は SF 34装備 × 22帯 = 748 + キューブ 34 × 4 = 136 = **884**。実在する組合せは SF **736** / キューブ **136**(PC の DB で確認。上限★が低い装備は帯が少ない)
- 1時間足テーブルは**画面に出ていない**。用途は ①4時間足の材料(`aggregate.py`: バケット内で最も新しい1時間行の `end_price` を採用) ②未集計バケットの仮表示(`app.py`) ③最大★の導出など内部処理、の3つ
- `openapi.msu.io/v1rc1/enhancement/items/{item_id}/dynamicprice` は VPS から取得でき、**装備1件のリクエストで全帯 + 全キューブ**の現在価格を返す。**34リクエストで 884 を置き換えられる**
- **価格の単位は確認済み**: Open API の `price ÷ 1e18` が `end_price` と同じ単位(SH-1 / SH-23。`fetch_latest.py` の `PRICE_DIVISOR`)。現在の画面も、進行中の足にこの値を使っている(`app.py`)
- `sf_price_history_hourly.step` は全 2,784,492 行が **2**。読んでいるコードは無い

### 0.3 この方式の性質(設計を決めている事実)

| | 履歴API(現行・PC のみ) | Open API(本計画・VPS) |
|---|---|---|
| 返すもの | 確定済みの時間バケットの終値 | **取得した瞬間の現在価格** |
| 取り直し | できる(最大90日) | **できない**(取り逃したら終わり) |

Open API で作る足は「本物の4時間足」ではなく、**バケット終了直前の現在価格で代用した足**である。したがって次の2点を設計の柱にする。

1. **古い値で埋めない。** 4時間足は、バケット終了直前の決まった時間帯に取れた値でだけ作る。取れなければ**穴のまま残す**。
   理由: 穴は気付けて、PC から履歴を取り直せば本物の値で埋まる。それらしい値が入っていると誰も気付けず、しかも取り込みが `INSERT OR IGNORE`(`ingest_increment.py`)なので**本物の値で上書きもできない**
2. **終了直前の値が公式の終値と一致するかは未確認。** 切替の前に実データで突き合わせる(§3 基準1)。一致しなければこの計画は成立しないので停止する

### 0.4 設計

```
[timer] 各4時間バケットの終了 10分前 / 6分前 / 2分前 の3回(保険は再試行で持つ)
  └ poll_openapi_prices.py … 34装備を取得 → [新] sf_openapi_price_samples に保存
       └ apply_openapi_bars.py … バケットごとに「最終10分に取れた最新サンプル」だけを
                                  sf_price_history_hourly / sf_cube_price_history_hourly に1行書く
                                  (price_at = バケットの最後の1時間 / INSERT OR IGNORE)
            └ 既存の aggregate / cube_aggregate を呼ぶ → 4時間足(既存のまま)
```

- **最終10分にサンプルが無い (装備, 帯, バケット) には何も書かない**(穴)
- 書くのは **1時間足テーブルに既に存在する組合せだけ**(SF 736 / キューブ 136)。Open API は ★22〜25 の帯も返すが書かない。書くと最大★の導出が変わる
- `STEP_TYPE_DISCOVERY` の帯は書かない(履歴API にも現れない帯。Discovery 系の別テーブルの担当)
- 書く行の値: `end_price` = サンプル価格 / `step` = 2 / `avg_price`・`max_price`・`min_price` = NULL(無い数字を作らない)/ `sum_enhance_count` = 0 / `fetched_at` = サンプル取得時刻
- どの1時間行が Open API 由来かは、新テーブル側に記録する(`applied_hour_at`)。**既存テーブルのスキーマは変更しない**
- `app.py` / `aggregate.py` / `cube_aggregate.py` は**変更しない**(既存関数を呼ぶだけ)
- リクエスト数: 34 × 3回 × 6バケット = **612/日**(Test key 日次上限 50,000 の 1.2%)

### 0.5 穴の検出と修復

- **検出**: ①最終回(2分前)の後もサンプルが無い装備があれば、スクリプトが非0で終了する(systemd の failed に出る) ②グラフに欠けが出る ③確認用 SQL を `ops/README.md` に書く
- **修復**: PC で既存の `ops/sf_daily_fetch.py` を**手動実行**する(履歴API から取り直して VPS に送る。既存の仕組みをそのまま使う)。SH-47 の中継コードと ssh 経路は**残す**

## 1. スコープ

### 触るファイル

- **新規** `server/sf-history/scripts/poll_openapi_prices.py`
- **新規** `server/sf-history/scripts/apply_openapi_bars.py`
- **新規** `server/sf-history/scripts/compare_openapi_vs_history.py`(§3 基準1 の突き合わせ)
- `server/sf-history/schema.sql`(新テーブル `sf_openapi_price_samples` の追加のみ)
- `server/sf-history/db.py`(新テーブルのアクセサ追加のみ。既存関数は変更しない)
- **新規** `server/sf-history/tests/` 配下に上記のテスト
- `server/sf-history/deploy/`(新 timer / service の example)
- `server/sf-history/ops/README.md`(運用手順・穴の確認 SQL・修復手順)

### 触らないもの

- `app.py` / `aggregate.py` / `cube_aggregate.py` / `fetch_latest.py` / `discovery.py`(import して使うだけ)
- `scripts/update.py` / `fetcher.py` / `scripts/export_increment.py` / `scripts/ingest_increment.py` / `ops/sf_daily_fetch.py`(穴の修復で使い続ける)
- `scripts/scan_discovery.py` / `scripts/poll_discovery.py`(5分ポーリングは現状のまま)
- `exp_ranking/**`(タスク3が並列で入る) / web 側すべて

### ユーザー専権(実装担当は実行せず、手順を書いて依頼する)

1. VPS への新 timer の設置
2. VPS の `sf-history-update.timer`(4時間毎・403 で全件失敗中)の停止
3. PC の日次タスクから価格取得を外す(切替後)
4. git push

## 2. 変わってよいもの・いけないもの

### 変わってよい

- 今後の4時間足の値の出所(履歴API の終値 → バケット終了直前の Open API 現在価格)
- 今後の1時間足テーブルが「1バケットにつき最後の1時間の行だけ」になること(画面には出ない)
- 今後の行の `avg_price` / `max_price` / `min_price` が NULL、`sum_enhance_count` が 0 になること(誰も読んでいない)
- 取得に失敗したバケットが、修復されるまで穴として見えること

### 変わってはいけない

- **既存の行**(1時間足・4時間足・キューブ両テーブル。変化 0件)
- `/sf-history/prices` / `/cube-prices` / `/latest` / `/equipment` の応答の形と、`/equipment` の最大★
- `end_price` の単位
- 4時間足の導出規則(`aggregate.py`)
- Discovery 系のテーブルと5分ポーリング
- SH-47 の中継コードと ssh 経路

## 3. 受け入れ基準(数値で)

| # | 基準 | 目標値 | 測定方法 |
|---|---|---|---|
| 1 | **公式終値との一致**(切替の関門) | 1日分(6バケット × 既存組合せ)について、サンプル値と、PC 中継が届けた同バケット最終1時間行の `end_price` の相対差が**全件 ≤ 1%**。分布(一致率・中央値・最大)を報告 | `compare_openapi_vs_history.py` |
| 2 | 古い値で埋めない | 最終10分にサンプルが無いバケットに書かれる行 **0件** | 単体テスト |
| 3 | 既存行不変 | 既存行の変化 **0件** | 適用前後の比較(テスト + 本番) |
| 4 | 応答不変 | `/equipment` の最大★が全装備で切替前と**同一**。`/prices` の確定済み過去点が**同一** | 切替前後の curl 比較 |
| 5 | テスト | pytest 失敗 **0** | `cd server/sf-history && python -m pytest` |
| 6 | PC なしで更新 | PC の価格取得を止めた1日で、6バケットすべてに SF 736 / キューブ 136 の足が**ある** | 本番 SQL |
| 7 | レート | 429 が **0件** | 実行ログ |

## 4. 停止条件

- **基準1 で相対差が 1% を超える組が出た**(この方式の前提が崩れる。分布を添えて報告)
- 既存の組合せ(SF 736 / キューブ 136)のうち、Open API の応答に現れないものがある
- 帯ごとの取得時刻・`step` を既存パーサ(`fetch_latest.py` / `discovery.py`)から得られず、既存モジュールの変更が必要になった
- `app.py` / `aggregate.py` / `cube_aggregate.py` / 中継コードの変更が必要になった
- 既存テーブルのスキーマ変更が必要になった
- 429 が出た
- ユーザー専権の操作が必要になった(依頼して待つ)

## 5. コミット分割

1. **(挙動不変)** `sf_openapi_price_samples` + `db.py` アクセサ + テスト
2. **(挙動不変)** `poll_openapi_prices.py` + テスト + timer/service の example。サンプル保存のみで、1時間足テーブルには書かない
3. **(挙動不変)** `apply_openapi_bars.py` + テスト。まだ timer には載せない
4. **(挙動不変)** `compare_openapi_vs_history.py` + テスト
5. — **ここで止まる** — ユーザーが poll の timer を設置 → 1日分たまったら基準1 を測って報告 → **切替はユーザーが結果を見て決める**
6. **(挙動変更)** 切替: timer の example に apply を載せる + `ops/README.md`(運用・穴の確認・修復・`sf-history-update.timer` 停止・PC タスク変更の手順)

## 6. 検証コマンド

```
cd server/sf-history && python -m pytest
cd server/sf-history && python scripts/poll_openapi_prices.py --db <tmp>.sqlite
cd server/sf-history && python scripts/apply_openapi_bars.py --db <tmp>.sqlite --dry-run
cd server/sf-history && python scripts/compare_openapi_vs_history.py --db <db>
git diff -w -- <touched files>
```

API キーは `MSU_OPEN_API_KEY` 環境変数からのみ読む。値を出力しない。

## 7. ロールバック

- timer を止めれば新しい行は増えない。PC の日次タスクに価格取得を戻せば従来どおり(中継コードは無改造)
- Open API 由来の1時間行は `sf_openapi_price_samples.applied_hour_at` で特定できる。それを削除して既存の 4時間足再構築(`rebuild_4h.py` / `cube_rebuild_4h.py`)を回し、PC から履歴を取り直せば本物の値に戻る
- 新テーブルは削除しても既存機能に影響しない

## 8. 代替案の比較

| 案 | 内容 | 判定 |
|---|---|---|
| **本採用** | 4時間に1回(終了直前に3回試行)。最終10分の値だけで足を作り、無ければ穴 | 穴は気付けて PC で修復できる |
| 1時間毎に取得し、バケット内の最新値を採用 | 最後の回が失敗すると1〜3時間前の値が確定足になる | **却下**。欠損が隠れ、`INSERT OR IGNORE` のため後から本物で上書きもできない |
| サンプルを新テーブルに置かず、直接1時間足テーブルへ | テーブルが増えない | **却下**。基準1 の突き合わせ期間中の置き場が無く、Open API 由来の行を後から特定できない |
| 現状維持(PC の日次中継) | 変更なし | **却下**。PC の常時起動が必要なまま |

同期面は「1時間足テーブルに2つの出所の行が並ぶ」こと1つ。検証は基準1(切替前の実データ突き合わせ)と `applied_hour_at` による特定。

## 9. 完了報告テンプレ

- 実施コミット(ハッシュ):
- 基準1 の結果(対象件数 / 完全一致率 / 相対差の中央値・最大):
- 基準2〜7 の実測値:
- ユーザーへの依頼事項と手順(timer 設置 / `sf-history-update.timer` 停止 / PC タスク):
- 停止条件に触れた点・計画書と食い違った事実:
