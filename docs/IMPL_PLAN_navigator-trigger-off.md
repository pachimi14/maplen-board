# IMPL_PLAN_navigator-trigger-off — Navigator の自動起動(`workflow_run`)を止め、公開の実行枠を毎日6時間占有しないようにする

> 1計画書=1縦切りテーマ(PR-001)。状態: **承認済み**(2026-12-11 起案、統括 / 同日ユーザー承認「案 A で出して」)
> 本計画は GitHub Actions の起動条件の変更 = **ユーザー専権事項**。承認と push はユーザーの明示指示を待つ。
> 参照: DECISION_LOG **LULU-239**(発見の経緯) / **LULU-152**・`IMPL_PLAN_navigator-cron-silence.md`(cron 静音化の前例) / **LULU-150**(公式 403) / **LULU-170**(`world_id` はベストエフォート、ユーザー決定)

## 0. 目的と背景

- **目的(一文)**: PC の取得のあとの公開や web の push が、動く見込みのない Navigator の終了を最大6時間待たされないようにする。
- **北極星への寄与**: 朝の取得が失敗して 13:00 / 20:00 に取り直したとき、その日のランキングがすぐ公開される(待ちで夕方にずれ込まない)。
- **実測した事実**:
  - `MapleN Board Navigator` は Pages の公開(push 以外)が成功するたびに `workflow_run` で起動する。Pages と同じ `concurrency: maplen-board-pages`(`cancel-in-progress: false`)を使う。
  - Navigator は各キャラの worldId を Navigator API から取るが、GitHub の回線からは **HTTP 403**(2026-12-11 run 48684304257 のログ)。1件ごとに再試行で約20秒かかり、対象 4,139 件では約23時間かかるため、**毎回ジョブ上限の6時間で打ち切り**になる。
  - 直近 60 回(2026-11-15 以降)の結論は **cancelled 34 / skipped 26 / success 0**。worldId は 11-15 以降1件も更新されていない。
  - 2026-12-11、SH-63〜67 の push の公開(run 48700374923)が Navigator の終了待ちで止まり、ユーザー指示で Navigator を取り消して開始した(LULU-239)。
  - ローカル DB(`exp_ranking/bot/data/ranking.db`、読み取りのみ): 12-10 の 10,936 体のうち `world_id` 空は **436 体**(11-15 時点は 0 体)。Navigator を止めても止めなくても、この数は変わらない(どのみち1件も取れていないため)。
- **前例との関係**: LULU-152 で Navigator の **cron** は止めたが、`workflow_run` は「Navigator は公式ランキング API を叩かないので 403 の原因でも被害者でもない」という前提で残した。**この前提は誤りだった**(Navigator API も GitHub 回線から 403)。本計画はその残りを止める。

## 1. 代替案

| 案 | 内容 | 利点 | 欠点 |
|---|---|---|---|
| **A(推奨)** | Navigator の `workflow_run` 起動を止める(コメントアウト)。手動実行(`workflow_dispatch`)は残す | 1ファイル・起動条件だけの変更。データは今と同じ(どのみち取れていない)。Release への `--clobber` 上書きの経路(LULU-152 ②)も閉じる。戻すのは `#` を外すだけ | `world_id` 空のキャラは増え続ける(今と同じ) |
| B | worldId の取得を自宅 PC の日次取得に移す(`NAVIGATOR_FETCH_ENABLED` を PC で有効化) | `world_id` が再び埋まる | PC の取得が1日あたり約 3,700 リクエスト・25 分以上延びる。PC からの Navigator API の可否は未確認。取得処理の設定変更になる |
| C | Navigator を「403 が続いたら早めに諦める」ように直す | 占有時間が短くなる | bot のコード変更(`navigator.py`、事前承認が要る範囲)。毎日起動して失敗する状態は残る。成功扱いで終わると Release 上書きの経路が開く |

**推奨は A**。理由: ① LULU-170 でユーザーが `world_id` をベストエフォートと決めている ② Navigator は 4 週間近く1件も取れておらず、止めても失うデータが無い ③ 変更が起動条件の数行だけで、戻すのも1アクション。B は `world_id` を埋めたくなった時点で別計画にする(A と両立する)。

## 2. スコープ

### 変えるもの
- `.github/workflows/maplen-board-navigator.yml` の `on:` の `workflow_run:` ブロック(4行)をコメントアウトし、理由と戻し方のコメントを添える。

### 変えないもの(差分 0 行)
- Navigator の `workflow_dispatch`、`concurrency`、`permissions`、`jobs` 全体(`build` の `if:` 式も不変。`workflow_run` 分岐は到達しなくなるだけ)
- `maplen-board-pages.yml`、`lulumi-ranking-retry.yml`、そのほかのワークフロー
- bot のコード(`navigator.py`・`main.py`・`config.py` ほか)、PC の日次取得(`ops/daily_fetch.bat`・タスク)
- web

## 3. 受け入れ基準(数値)

1. `yaml.safe_load` で変更後の Navigator の `on` のキー集合が **{`workflow_dispatch`} の1つだけ**(空の `workflow_run:` や `schedule:` が残っていない)。
2. 変更前後の YAML を両方 parse し、`concurrency`・`permissions`・`jobs` が **完全一致**。
3. `git show -w` の変更行は **コメント行と `workflow_run:` ブロックの4行だけ**(それ以外 0 行)。`git diff --stat` = `git diff -w --stat`。
4. bot `python -m pytest` が変更前と同じ結果(全緑)。
5. 本番(push 後、ユーザー指示のあと): 次の PC の公開 dispatch が成功したあと、**Navigator の run が新しく作られない**(`gh run list --workflow "MapleN Board Navigator"` の最新が 2026-12-11 の取り消し済みのまま)。

## 4. 停止条件

- Navigator の YAML に `workflow_run` 以外で自動起動する経路が見つかった(計画の前提が崩れる)→ 停止・報告。
- 受け入れ基準 2 で `jobs` などに差分が出た → 停止・報告。
- bot のテストがワークフローの起動条件を検査していて落ちた → 直さずに停止・報告。

## 5. 実装手順(実装担当)

1. `on:` の `workflow_run:` から `branches: [main, master]` までの4行を `#` でコメントアウトし、直上に「静音化中(LULU-240)。理由: GitHub 回線から Navigator API が 403 で毎回6時間占有。戻し方: この4行の `#` を外す。起動条件の変更はユーザー専権」のコメントを置く(LULU-152 の cron の書き方に合わせる)。
2. 受け入れ基準 1〜4 を実測し、1 コミット(触ったファイルのみ個別 add、`git add -A` 禁止)。push はしない。

## 6. 検証コマンド

```
python -c "import yaml,sys; d=yaml.safe_load(open('.github/workflows/maplen-board-navigator.yml',encoding='utf-8')); print(sorted((d.get('on') or d.get(True)).keys()))"
git show -w --stat HEAD
cd exp_ranking/bot && python -m pytest -q
```

## 7. ロールバック

このコミットを revert して push する(または4行の `#` を外す)。起動条件だけの変更なので、データの巻き戻しは不要。

## 8. 完了報告テンプレ

- コミット: `<hash>`(1本)
- 基準1: `on` のキー = `[...]`
- 基準2: concurrency / permissions / jobs 一致 = yes/no
- 基準3: `git show -w` の変更行(コメント以外) = N 行
- 基準4: bot pytest = N passed, N skipped
- 停止条件への該当: なし / あり(内容)
