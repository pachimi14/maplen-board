# IMPL_PLAN_push-no-fetch — push で起動した Pages の実行では、ランキングを取得しない

状態: **承認済み**(2026-12-10、ユーザー「出して」。LULU-218)
前提コミット: `b4725b5`(`main` = `origin/main`)
作業場所: ブランチ `ci/push-no-fetch`(`main` から作成)。作業フォルダ本体は別作業で `feat/raffle-s13-season` にあるため、別の作業ツリーで実装する(本体のブランチは切り替えない)
関連: DECISION_LOG LULU-150(公式 API がデータセンター回線に 403)、LULU-151(PC 取得を主系に)、LULU-152(cron の静音化)、LULU-217(今回の失敗)

## 0. 目的と背景

**成功したとき、ユーザーの何が変わるか**: コードを push すれば、その日のランキングが取得済みかどうかに関係なく、web が数分で本番に出る。push が原因で公開が 10 分かけて失敗することが無くなる。

### ユーザーの指摘(2026-12-10、原文)

> 取得って、githubて動ていてるの?
> なぜ取得しようとする処理残ってる？それがおかしくない?それを残してる理由は？

### 今回起きたこと(統括がログで確認済み)

- 2026-12-10 03:38Z、SH-62 の 9 コミットを push。先頭コミットに `[web-only]` の印は無かった。
- その時点で 12-09 ぶんのランキングは未取得(PC の 9:05 JST の取得が、公式 API のメンテナンス中の応答で失敗していた)。
- GitHub の実行(`48465929517`)は取得に進み、公式 API から 403 を 10 回受けて build が失敗。web のビルドに進まず、SH-62 は公開されなかった。

### 現状の仕組み(実コードで確認済み)

- `maplen-board-pages.yml` の「Fetch ranking and export JSON」は `python main.py` の1本で、取得と公開用データの書き出しを続けて行う。
- 取得を飛ばす条件は2つ: (1) その日のぶんが DB に既にある(`SKIP_RUN_IF_RANKING_DAY_EXISTS`)、(2) `SKIP_MSU_RANKING_FETCH=true`。(2) は今、push の先頭コミットのメッセージに `[web-only]` があるときだけ立つ(219 行目)。
- push で起動した実行は取得の待機窓を使わない(`ENFORCE_JST_FETCH_WINDOW` は空)。つまり push からの取得は、公式の再構築が終わったかを待たずに取りに行く経路でもある。
- 取得を担う起動は別にある: PC の定時タスク(取得は PC、公開は `workflow_dispatch`)、手動の `workflow_dispatch`(`force_fetch`)、静音化中の `schedule`。
- **その日のぶんが無いまま取得を飛ばして公開する経路は、本番で実績がある**: 2026-11-19 05:27Z の `[web-only]` の push(実行 `44465351481`)。11-18 ぶんが未取得の状態で、ログは `skipping ranking fetch and Navigator (re-export from SQLite)` → `Exported rankings: ranking_day=2026-11-17` → 4 ジョブとも成功。手元にある最新の日(11-17)のデータをそのまま公開した。

## 0-1. 設計判断

**D1. push で起動した実行は、常に取得を飛ばす。**
`SKIP_MSU_RANKING_FETCH` を「push なら `true`」にする。push は「コードを出す」ための起動で、取得は PC・手動・(復旧後の)定期起動の役目。403 が続く間、push からの取得は成功しない。公式が復旧した後も、待機窓を使わない取得経路を残す理由が無い。

**D2. 変えるのは 219 行目の式1つ。ほかの `[web-only]` の分岐(236 行目・258 行目)は変えない。**
`[web-only]` の印は引き続き使える(236 行目の v2 シャード取り込みの切り替えと、258 行目のデプロイ判定はそのまま)。印が無い push は、取得だけを飛ばし、それ以外は今の「その日のぶんが既にある push」と同じ経路を通る。

**D3. bot のコード(`main.py`・`ranking_day_skip.py`・`config.py`)は変えない。**
取得・リトライ・スキップの判定は今のまま。変えるのは、ワークフローが渡す環境変数の値だけ。

## 0-2. 代替案

| 案 | 内容 | 採否 |
|---|---|---|
| A | 運用で防ぐ(web だけの push は必ず `[web-only]` を付ける) | 不採用。付け忘れると同じ失敗になる。今回がその例 |
| **B(本計画)** | push では取得しない | 推奨 |
| C | 取得が 403 なら失敗にせず、手元のデータで公開を続ける | 不採用。取得ロジック(`main.py`)の変更になり、定期起動や手動実行で「取得できなかったのに成功」と見える経路を作る |

## 0-3. 本計画に含めないもの

- 取得ロジック、リトライ回数、cron の復旧(ユーザー専権)。
- ログの文言「already captured (0 rows >= 1000)」(その日のぶんが無いのに「取得済み」と読める。ログだけの問題で、公開内容には影響しない)。
- Navigator・Retry のワークフロー。

## 1. スコープ

| ファイル | 変更 |
|---|---|
| `.github/workflows/maplen-board-pages.yml` | 219 行目の `SKIP_MSU_RANKING_FETCH` の式を `${{ github.event_name == 'push' && 'true' \|\| '' }}` に変える。直前に理由のコメント(LULU-217、本計画名)を足す |
| `exp_ranking/bot/test_production_env_parity.py` | `EXCLUDED_KEYS["SKIP_MSU_RANKING_FETCH"]` の理由の文字列を、新しい実態(push で起動したときに立つ。PC は立てない)に直す。ロジックは変えない |

`head_commit` は push のときにしか無いので、今の式 `contains(github.event.head_commit.message, '[web-only]')` が真になるのは push のときだけ。新しい式は「push なら常に真」で、今の式が真になる場合をすべて含む。

## 2. 変わってよいもの・いけないもの

**変わってよい**: push で起動した実行が、その日のぶんが未取得でも取得を試みなくなること(手元の最新の日のデータで公開する)。

**変わってはいけない**:
- `workflow_dispatch`(PC の公開・手動実行)と `schedule` で起動した実行の動き。`SKIP_MSU_RANKING_FETCH` はこれらでは今も空で、変更後も空
- `main.py`・`ranking_day_skip.py`・`config.py`・`daily_fetch.py`・`production.env`
- ワークフローの 219 行目とそのコメント以外の行(cron のコメントアウト、`concurrency`、`timeout-minutes`、236 行目、258 行目を含む)
- Navigator・Retry のワークフロー、web、server

## 3. 受け入れ基準(実装担当が実測し、報告に値を書く)

1. `git diff <前提コミット>..HEAD -- .github/workflows/maplen-board-pages.yml` の変更行が、`SKIP_MSU_RANKING_FETCH` の1行と、足したコメント行だけ。
2. ワークフローが YAML として読める(`python -c "import yaml; yaml.safe_load(open(...))"`。PyYAML が無ければ、その旨を報告して基準1と4で代える)。`on` のキーは `push` と `workflow_dispatch` のまま。
3. 式の値の表を報告に書く: `push`(印あり)→ `true`、`push`(印なし)→ `true`、`workflow_dispatch` → 空、`schedule` → 空。
4. `cd exp_ranking/bot && python -m pytest -q` 全緑。件数を変更前と比べて報告する(増減 0 のはず)。
5. `git diff --stat <前提コミット>..HEAD` が §1 の2ファイルだけ。`git diff -w --stat` と一致。
6. **push 後の確認**(統括が行う。push はユーザーの指示を待つ): この変更を push した実行のログで、取得ステップの環境変数が `SKIP_MSU_RANKING_FETCH: true`、`skipping ranking fetch` の行があり、4 ジョブとも成功。次の PC からの `workflow_dispatch` の実行では同じ変数が空で、成功。

## 4. 停止条件(該当したら手を止めて、選択肢付きで報告する)

1. `SKIP_MSU_RANKING_FETCH` を、§1 以外の場所(ほかのステップ、ほかのワークフロー、`daily_fetch.py` の前提)が読んでいて、push で常に `true` になると動きが変わる。
2. `test_production_env_parity.py` が、理由の文字列の変更だけでは緑にならない。
3. bot のコードを変えないと実現できない。

## 5. コミット(1本)

`ci: skip the ranking fetch on push-triggered Pages runs (LULU-217)` — §1 の2ファイル。

`git add -A` は使わない。触ったファイルだけを個別に add する。push はしない。 ブランチの切り替え・マージ・作業ツリーの追加や削除もしない。

## 6. 検証コマンド

```
cd exp_ranking/bot && python -m pytest -q
git diff -w --stat <前提コミット>..HEAD
```

## 7. ロールバック

コミットを revert すると、push の動きは今と同じに戻る(`[web-only]` の印があるときだけ取得を飛ばす)。

## 8. 完了報告テンプレ

```
## 実装完了: push-no-fetch
### コミット
### 受け入れ基準(実測値。1〜5 を番号順に)
### 計画からの逸脱
### 停止条件への該当
```
