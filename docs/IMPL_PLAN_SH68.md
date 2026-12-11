# IMPL_PLAN_SH68 — 強化費の取得を1日1回にする(VPS)

状態: **承認待ち**
決定: 頻度 = 1日1回(2026-12-11「出して書いて」、LULU-236)。背景 = ユーザー「この価格更新は2週間に1回。4時間ごとに取得してチャートを更新する必要はない。」(LULU-235)
変更の範囲: **サーバー(`server/sf-history/`)だけ**。API の応答・web は変えない。

## 0. 目的(一文)

VPS が1日1回、装備ごとに1本だけ鍵つき Open API を呼び、その応答に書かれた「価格の適用期間」からチャートの 4 時間足を埋めるようにして、成果の無い取得(1日 約 8,750 本)を止められる状態にする。

## 1. 確認済みの事実(2026-12-11)

- **鍵つき Open API `dynamicprice`**(VPS から 200): `data.currentPrices.starforce["0".."24"]` の各段に `currentPrice` と `previousPrice`。各々 `price`・`createDate`・`startDate`・`endDate` を持つ。**`step` は無い**。例: Twilight Mark ☆16 の `currentPrice` は 3,413,200、`startDate` 2026-12-10T00:00:00Z、`endDate` 2026-12-24T00:00:00Z、`createDate` 2026-12-10T10:37:33Z。
- **今の取得の成果**: VPS の `sf-history-update`(4時間ごと、公開履歴 API)は全件 403。`sf-history-openapi-poll`(1日 612 本)は 12-10 以降 0 件(`discovery._point_from_entry` が `step` を必須にしているため)。`sf-history-discovery-scan`(1日 約 2,840 本)は監視対象 0。`sf-history-discovery-poll`(5分ごと)は何もしていない。チャートの 12-10 以降の点は、自宅 PC の日次取得(884 本、公開履歴 API)だけが出どころ。
- **チャートの作り**: `/prices` は `sf_price_history_4h` を読む。4h 行は `sf_price_history_hourly` から `aggregate.compute_buckets` で作られ、区間の中で最後の時刻の行の `end_price` を使う。`apply_openapi_bars.py` が「区間の最後の時刻(開始+3h)に 1 行、`step=2`・avg/max/min NULL・`INSERT OR IGNORE`」で時足を足してから `aggregate.update_combo_incremental` を呼ぶ前例がある(`db.insert_openapi_hourly_row_if_absent`)。
- **装備一覧**: `data/sf_history_items.json`(今 34 件、SH-64 で 38 件)。`maxStar` は 22 か 20。サーバーの `UPGRADE_COUNT = 22`(帯 0..21)。

## 2. 方式の比較

| 案 | 内容 | 利点 | 欠点 |
|---|---|---|---|
| **Y(推奨)** | 1日1回の取得結果から、適用期間に完全に入る**終わった 4h 区間**ごとに時足 1 行を `INSERT OR IGNORE` し、既存の集計で 4h 行を作る | API・web・集計は無変更。前例(`apply_openapi_bars`)と同じ書き方。取り逃した日も、次の日の応答(`currentPrice`/`previousPrice` の期間)で自動で埋まる | 同じ価格の行が 4 時間ごとに並ぶ(今のチャートと同じ見た目) |
| X | 「価格と期間」を新しい表に持ち、`/prices` がそこから点を合成する | データの持ち方が素直 | `/prices` の組み立てを変える。表・移行・契約の確認が増える |

Y を推奨する理由: 変更が新しいスクリプト1本で済み、既存の表・API・画面に手を入れない。価格が変わった時点はチャート上で段差としてそのまま見える。

## 3. 変えるもの(触ってよいファイル)

| ファイル | 内容 |
|---|---|
| `scripts/record_daily_prices.py`(新規) | 本体(§4) |
| `tests/test_record_daily_prices.py`(新規) | §6 のテスト |
| `deploy/sf-history-daily-prices.service.example` / `.timer.example`(新規) | §5 |
| `ops/README.md` | 新しい日次の仕組みと、止めるタイマーの説明を追記 |

`app.py`・`db.py`・`aggregate.py`・`fetch_latest.py`・既存スクリプト・`schema.sql`・契約ファイル・web は**変えない**(既存関数の呼び出しだけ)。

## 4. 本体の動き(`record_daily_prices.py`)

1. 鍵は `MSU_OPEN_API_KEY` 環境変数からだけ読む(★秘密情報: 表示・記録しない。`poll_openapi_prices.main` と同じ組み立て)。無ければ終了コード 2。
2. 装備一覧(`--items`、既定 `data/sf_history_items.json`)の各装備に `dynamicprice` を 1 本ずつ。**1 回の実行のリクエスト数 = 装備数**。失敗した装備は飛ばして続け、最後に終了コード 1。
3. 各装備の帯 `s = 0 .. min(maxStar, 22) - 1` について、`currentPrice` と `previousPrice` のそれぞれを「価格の期間」として読む。価格の変換は `fetch_latest.parse_openapi_payload` と同じ(`PRICE_DIVISOR`)。`price` が数値でない・日付が読めない期間は使わない(その帯のその期間だけ)。
4. **書く区間の条件**(全部満たすものだけ):
   - 区間 `[B, B+4h)` がまるごと `[max(startDate, createDate), endDate)` に入る(`createDate` より前は、その価格が存在した証拠が無いので書かない)。
   - `B+4h <= 実行時刻`(終わった区間だけ)。
   - `B >= 2026-12-10T00:00:00Z`(改変前の履歴には書かない)。
   - 書く行 = 時刻 `B+3h`、`end_price` = その期間の価格。`db.insert_openapi_hourly_row_if_absent(kind="SF", ...)`。**既にある行は変えない**。
   - 起きうる影響: 新しい期間の `createDate` が `startDate`(00:00)より後なら、その日の 00:00〜の区間は書かれない(PC の取得が動いている間は PC の行で埋まる)。推測で埋めることはしない。
5. 1 行でも入った帯は、`aggregate.update_combo_incremental` で 4h 行を作り直す。
6. `--dry-run`: 何も書かず、帯ごとに「入れる予定の行数」「既にある行で価格が同じ数」「既にある行で価格が違う数」を出す(§7 の照合に使う)。
7. 最後に 1 行の要約(装備数・リクエスト数・入れた行数・既存と同じ数・既存と違う数・失敗した装備)を標準エラーに出す。**既存と違う数が 1 以上なら終了コード 1**(書き込みは行わない既存行なので害は無いが、気づけるようにする)。

## 5. タイマー

- `sf-history-daily-prices.timer`: `OnCalendar=*-*-* 00:20:00 UTC`(価格の切り替わりは木曜 00:00 UTC)、`Persistent=true`。
- `.service`: `Type=oneshot`、`User=botuser`、`EnvironmentFile=/etc/lulumi-tools/sf-history.env`(**VPS の実在パス**。既存の `.example` にある `sf-history-discovery.env` は VPS に無い)。

## 6. 受け入れ基準(数値)

1. `python -m pytest -q` が、既知の 1 件(`test_build_item_list_derives_max_star_from_real_db`)以外すべて通過。
2. 新しいテスト(fixture の応答。外部 API を呼ばない)で次をすべて固定:
   - 期間に入る区間の行数と価格が正しい(例: `startDate` 12-10T00:00Z・`createDate` 12-10T10:37:33Z・実行 12-11T00:20Z → 12-10T12:00Z〜20:00Z の 3 区間、時刻 15:00/19:00/23:00 の 3 行)。
   - `createDate` を含む区間・終わっていない区間・改変前の区間は書かない。
   - `previousPrice` の期間で前の期間の区間が埋まる。
   - 既にある行は変わらない(価格が違っても上書きしない)。違う数が要約と終了コードに出る。
   - `price` が欠けた帯はその帯だけ飛ばす。1 装備が 500 でも他の装備は書かれ、終了コード 1。
   - `maxStar` 20 の装備は帯 0..19 だけ。
   - 1 回の実行のリクエスト数 = 装備数。
3. VPS での照合(§7-2、統括が実施): 12-10T12:00Z 以降で PC の取得が既に入れた区間について、`--dry-run` の「既存と違う数」が **0**。

## 7. 配置の順(実行は**ユーザーの指示を待つ**)

1. VPS に新しいスクリプトとテストを置く(既存ファイルは変えない)。
2. `--dry-run` を 1 回(38 本)。「既存と違う数」0 を確認。
3. タイマーを入れて有効化。翌日の実行で行が入ること、`/prices` の点が続くことを確認。
4. 止めるタイマー(`stop` と `disable`): `sf-history-update`・`sf-history-openapi-poll`・`sf-history-discovery-scan`・`sf-history-discovery-poll`。
5. **自宅 PC の日次取得は止めない**。キューブの履歴は今もこの取得(公開履歴 API)からだけ入るため。止めるのは Cube タブの計画で決める。

1日の取得は 約 9,600 本 → PC 884 本 + VPS 38 本になる。

## 8. 変えてはいけないもの

- 既存の時足・4h 行の値(`INSERT OR IGNORE` のみ)。改変前(12-10 より前)の行。
- `/prices`・`/latest`・`/cube-prices` の応答と、web の表示。
- PC の日次取得と、PC → VPS の受け渡し。

## 9. 停止条件(当たったら実装を止めて報告)

- 既存の関数を変えないと書けない(`db.py`・`aggregate.py` の変更が要る)。
- 応答の形(`starforce` の段、`currentPrice`/`previousPrice` の項目)が §1 と違う前提でしか書けない。
- テストのために外部 API を呼ぶ必要が出る。

## 10. コミット

1. 本体+テスト。
2. タイマー・サービスの `.example` と `ops/README.md`。

## 11. 検証コマンド

```
cd server/sf-history && python -m pytest -q
git diff --stat <base>..HEAD ; git diff -w --stat <base>..HEAD   # 一致すること
```

## 12. ロールバック

- 新しいタイマーを `disable`、止めたタイマーを `enable --now` で戻す。
- 入った行は `step=2`・`avg_price IS NULL`・`sum_enhance_count=0`・`price_at >= 2026-12-10T12:00:00Z` で特定できる(PC 由来の行は `step` と `avg_price` が入る)。消すのは指示があったときだけ。

## 13. 含めないもの

- キューブ(応答が等級別 `potentialGrades` に変わったため、Cube タブの計画で扱う)。
- 次の更新日時の表示(`/latest` に `endDate` を足す。別の計画)。
- New Equipment タブ(監視を止めると新しいデータは入らない。今も 0 件)。
- 外れた2装備の 12-10 より前の線。

## 14. 完了報告に書くこと

コミット一覧 / 触ったファイル / pytest の件数(前後)/ §6-2 の各テストの名前 / `--stat` と `-w --stat` / 計画と違った点。
