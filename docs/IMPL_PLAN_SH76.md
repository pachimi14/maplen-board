# IMPL_PLAN_SH76 — 自宅 PC の日次取得からキューブの履歴取得を外す

状態: **承認済み(ユーザー「出して」、2026-12-11)**
作成: 2026-12-11(統括)。SH-70 §3 D(ユーザー決定「推奨どおり」、LULU-266)の実施計画。
承認者: ユーザー / 実装: implementer

## 0. 目的と背景

- **一文**: 画面で使わなくなったキューブの履歴取得(1日 304 リクエスト)をやめ、公式への負荷と PC の日次処理の時間を減らす。
- **今の動き**(2026-12-11 実測):
  - タスク `LulumiSfDailyFetch` が 5:00 と 17:00(JST)に `ops/sf_daily_fetch.py` を動かす。
  - その中の `scripts/update.py` が、SF(12-11 5:00 の実行で 748 組。装備を 38 件にした後の組数は次の実行のログで確かめる)のあとにキューブ(`run_cube_update`、装備 38 × 4 種 = 152 組、各 1 リクエスト)を取る。
  - 1 日 2 回なので、キューブは 1 日 **304 リクエスト**(SH-70 の資料にあった「152」は 1 回分だった)。
- **止めてよい理由**:
  - 12-10 の改変後、公開の履歴 API はキューブの等級を指定しないとレア等級の価格を返す。今取っているのはその値で、1 本の価格(2 週間固定)が並ぶだけ。
  - SH-70 で Cube タブは改変前の履歴と `/latest` の等級別の今の価格だけを使うようになった。改変後のキューブ履歴はどの画面にも出ない(`CubePricesRoot.jsx` は `preRevampRows` で 12-10 より前だけを使い、`endDate` は表示に使っていない)。
  - 等級別の改変後の履歴が要るようになったら、公開 API から等級を指定してまとめて取れる見込み(SH-70 §3 C。保持期間の保証は無い)。
- 参照: LULU-261(SH-70 書き直し)、LULU-266〜268(SH-70 承認・検収・リリース)、SH-47(PC 日次取得の設置)、SH-39 §6(キューブの差分取得)。

## 1. スコープ

- 触るファイル(すべて `server/sf-history/` の下):
  - `scripts/update.py`: キューブの手順を飛ばす引数 `--skip-cube` を足す。
  - `ops/sf_daily_fetch.py`: `update.py` に `--skip-cube` を渡す。dry-run の説明文(「SF + CUBE, ~884 requests」)を今の数に直す。
  - `ops/README.md`: キューブを取らなくなったことと、戻し方。
  - テスト: `tests/test_update.py`、`tests/test_sf_daily_fetch.py`(必要なら `tests/test_ingest_increment.py` などキューブ 0 行の受け取りの確認)。
- 触らないもの:
  - SF の取得(`run_update`)と、その予算・待ち時間・窓の決め方。
  - `run_cube_update` の中身(引数を付けなければ今と同じに動くこと)。
  - `scripts/cube_backfill.py`(新しい装備の改変前の履歴を手で取るときに使う)。
  - `export_increment.py`・`ingest_increment.py`・VPS のコードとデータ・DB の形。キューブの既存の行は消さない。
  - タスクスケジューラの登録(時刻・回数)。web。

## 2. 変わってよいもの・いけないもの

- 変わってよい:
  - PC の日次処理で、キューブのリクエストが 0 本になる(1 回 152 本 → 0 本)。
  - ログの「sf-history cube update: …」の行が「skipped」を示す 1 行になる。
  - 送る差分ファイルのキューブ行が、直近 3 日の窓から外れるにつれて 0 行になる。
- 変わってはいけない:
  - SF の取得・書き出し・VPS への受け渡しの結果(SF の行数・組数・リクエスト数)。
  - `update.py` を引数なしで動かしたときの動き(SF のあとにキューブを取る)と終了コード。
  - `--skip-cube` を付けたときの終了コード: SF が正常なら **0**(今の決まりでは、キューブの結果が無いと 3 になる。飛ばしたときは失敗扱いにしない)。SF の安全装置が働いたときは今と同じ 2。
  - VPS の `/cube-prices`・`/latest` の応答と Cube タブの表示。

## 3. 受け入れ基準(数値で)

| # | 基準 | 目標値 | 測定方法 |
|---|------|--------|----------|
| 1 | `update.py --skip-cube` で、キューブ用の `Fetcher` が作られず、リクエストが 0 本 | 0 本 | テスト(`run_cube_update` を呼んだら失敗する差し替えで確認) |
| 2 | `--skip-cube` の結果と終了コード | `cube` は `skipped: true` を持つ結果、SF 正常で終了コード 0、SF の安全装置で 2 | テスト(`_exit_code` を直接) |
| 3 | 引数なしの `update.py` | 今と同じ(SF → キューブ、終了コード 0/2/3 の決まりも同じ) | 既存テストが全通過 |
| 4 | `sf_daily_fetch.py` が `update.py` に `--skip-cube` を渡す | 渡している | テスト(組み立てたコマンドを確認)と `--dry-run` の出力 |
| 5 | キューブ 0 行の差分ファイルの受け渡し | `export_increment` が `rowsCube: 0` で書き出し、`ingest_increment` が SF だけ取り込んで整合性チェック ok | テスト(既存に無ければ足す) |
| 6 | サーバーのテスト | 既知の環境依存の 1 件(`test_gen_item_list.py::test_build_item_list_derives_max_star_from_real_db`)を除き全通過 | `cd server/sf-history && python -m pytest -q` |
| 7 | 改行コード | `git diff --stat` と `git diff -w --stat` が一致(字下げの変更が無ければ) | 2 つのコマンドを比べる |
| 8 | 実機(統括が行う。実装担当は行わない) | 次の定時実行のログで、キューブ 0 リクエスト・SF は今と同じ組数で全成功・受け渡し OK | `server/sf-history/logs/sf_daily_fetch_<日付>.log` |

## 4. 停止条件

- `--skip-cube` を足すために、`run_update`(SF)や `run_cube_update` の中身を変える必要が出たとき。
- キューブ 0 行の差分ファイルを `ingest_increment.py` が受け取れず、VPS 側のコードを変える必要が出たとき。
- 既存テストのどれかが、終了コードの決まりの変更なしには通らないとき。
- 公式 API へのリクエストが要る確認が出たとき(テストは外部 API を使わない)。

## 5. 検証コマンド

```
cd server/sf-history
python -m pytest -q
python ops/sf_daily_fetch.py --dry-run
git diff --stat main..HEAD
git diff -w --stat main..HEAD
```

`--dry-run` は取得も書き出しも送信もしない。実際の取得(`--no-deliver` を含む)は実装担当は行わない。

## 6. コミット

1. `update.py` に `--skip-cube`、終了コードの扱い、テスト。
2. `sf_daily_fetch.py` から渡す、dry-run の説明文、`ops/README.md`、テスト。

各コミットは単独で revert できること。末尾に `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`。push しない。

## 7. 配置

- PC で動くスクリプトなので、main に取り込めば次の定時実行(5:00 か 17:00)から効く。VPS の配置は無い。
- 取り込みと push はユーザーの指示を待つ。取り込んだあと、次の定時実行のログで基準 8 を統括が確かめる。
- 定時実行の最中(`LulumiSfDailyFetch` が Running)には取り込まない。

## 8. ロールバック

- `sf_daily_fetch.py` の `--skip-cube` を外す(コミット 2 の revert)だけで、次の実行から今と同じに戻る。
- 止めていた間のキューブの履歴は、次の実行の差分取得(直近 8 時間の窓)では埋まらない。要るときは `scripts/cube_backfill.py` で取り直す(改変後はレア等級の価格であることに注意)。

## 9. 作らないもの

- 等級別の改変後のキューブ履歴の取得(SH-70 §3 C。要るとき別の計画)。
- SF の取得頻度の見直し(改変後は 2 週間固定だが、SF タブの改変後の期間の判定は履歴を使う。別の話)。
- DB に入っている改変後のレア等級のキューブ行の削除。

## 10. 完了報告テンプレ

- コミット一覧(ハッシュと一行)
- テスト結果(件数、失敗があれば名前)
- 基準 1〜7 の実測
- `--dry-run` の出力(該当行)
- 計画と違えた点とその理由
