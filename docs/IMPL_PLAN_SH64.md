# IMPL_PLAN_SH64 — 4装備を通常の一覧(SF / Cube タブ)に足す(34 → 38)

状態: **承認待ち**(方針はユーザー決定済み 2026-12-10「新規装備は通常の一覧に足す」。LULU-227)
ベース: `main`(この計画書を承認するコミット)
作業場所: 別の git worktree、ブランチ `feat/sf-list-add-4`(共有フォルダのブランチは切り替えない)

## 0. 目的(一文)

監視から外れた2装備と 12-10 追加の2装備を、ほかの装備と同じ画面(`#/starforce`・Cube タブ)で選んで、価格・1段ごとの表・期待値・12-10 以降のチャートを見られるようにする。

| itemId | 名前 | 公式の分類(レベル / セット / 部位) | 経緯 |
|---|---|---|---|
| 1032330 | Estella Earrings | 160〜169 / NORMAL_TWILIGHT_MARK / EAR_ACC | 12-09 に新規装備の監視から外れた |
| 1113306 | Endless Terror | 200〜209 / BOSS_PITCHED_BOSS_SET / RING | 同上 |
| 1122430 | Source of Suffering | 160〜169 / BOSS_PITCHED_BOSS_SET / PENDANT | 12-10 追加 |
| 1122443 | Daybreak Pendant | 138〜149 / NORMAL_TWILIGHT_MARK / PENDANT | 12-10 追加 |

## 1. 確認済みの事実(2026-12-10、統括が実物で確認)

- 4装備とも公式のアイテムグループは **1グループ1装備**(名前違いの仲間なし)。出どころ: 公式の一覧 API の控え(88 グループ / 476 装備、取得 2026-12-10T03:02Z)。
- 公式 `enhance-price/latest` は4装備とも **25 段(itemUpgrade 0〜24)** を返す。通常タブの上限は 22 段なので `maxStar` は 22。
- 公式 `enhance-price/history` は 12-10 00:00 UTC 以降しか返さない(全装備共通)。4装備のチャートは 12-10 からになる。
- 一覧の正は **コミット済みの `server/sf-history/data/sf_history_items.json`**(34 装備)。`scripts/gen_item_list.py` は今の 34 を再現できない(3装備は「監視中の新規装備グループ」から足す作りだが、本番 `discovery/equipment` に監視中のグループは 0)。PC で走らせると 31 に縮む(`ops/README.md` の警告)。
- `/sf-history/equipment`・`/prices`・`/latest`・`/cube-prices`、PC の日次取得 `scripts/update.py`、VPS の `scripts/poll_openapi_prices.py` は、どれも同じ一覧ファイルを読む。`app.py` の `load_items` はファイルの mtime が変わると読み直す(再起動不要)。
- `scripts/update.py` は、履歴が1行も無い組み合わせを **直近 8 時間ぶん** しか取りに行かない(`_window_start`)。12-10 00:00 からの線を欠けなく出すには、一度だけ `scripts/backfill.py` が要る。`backfill.py` は完了済みの組み合わせを飛ばす作り(再開可能)。
- VPS の取り込み `scripts/ingest_increment.py` は一覧を見ずに行を入れる(itemId の絞り込みなし)。

## 2. スコープ

### 変えてよいもの

| ファイル | 内容 |
|---|---|
| `server/sf-history/data/sf_history_items.json` | `items` の末尾に4件を足す(下の §3) |
| `server/sf-history/tests/test_items_snapshot.py`(新規) | コミット済みの一覧そのものを検査するテスト(§4) |
| `server/sf-history/ops/README.md` | 件数の記述を直す(34 → 38、736 → 824、警告文の「34 から 31」→「38 から 31」) |
| `server/sf-history/README.md` | 件数を書いた箇所があれば同じく直す(無ければ触らない) |

### 変えてはいけないもの

- `scripts/gen_item_list.py`・`scripts/update.py`・`scripts/backfill.py`・`fetcher.py`・`app.py`・`db.py`・`schema.sql`(取得・配信のロジックは1行も変えない)
- `exp_ranking/`(web・bot)、`.github/`、maplenEnhancebot リポジトリ
- 既存 34 件のエントリ(1バイトも変えない)。`generatedAt`・`sourceRepo`・`sourceCommit`・`excluded` も変えない
- `scripts/gen_item_list.py` を **実行しない**(一覧が縮む)

## 3. 足す内容

既存エントリと同じ5項目・同じ書式で、itemId の小さい順に末尾へ足す。

```json
{"itemId": 1032330, "itemName": "Estella Earrings", "aliasItemIds": [1032330], "maxStar": 22, "aliases": [{"itemId": 1032330, "itemName": "Estella Earrings"}]}
{"itemId": 1113306, "itemName": "Endless Terror", "aliasItemIds": [1113306], "maxStar": 22, "aliases": [{"itemId": 1113306, "itemName": "Endless Terror"}]}
{"itemId": 1122430, "itemName": "Source of Suffering", "aliasItemIds": [1122430], "maxStar": 22, "aliases": [{"itemId": 1122430, "itemName": "Source of Suffering"}]}
{"itemId": 1122443, "itemName": "Daybreak Pendant", "aliasItemIds": [1122443], "maxStar": 22, "aliases": [{"itemId": 1122443, "itemName": "Daybreak Pendant"}]}
```

(インデント・改行・キー順は、ファイル内の既存エントリに合わせる。上は中身の指定。)

`maxStar` を手で書く理由: 一覧に載らないと履歴が取られず、履歴が無いと `maxStar` をデータから導けない。値 22 の根拠は §1 の公式 API の実物(25 段)。取得後にデータからも 22 になることを §6-3 で確かめる。

## 4. テスト(`tests/test_items_snapshot.py`)

コミット済みの `data/sf_history_items.json` を直接読んで検査する(外部通信なし)。

1. `items` は 38 件
2. `itemId` に重複がない
3. `aliasItemIds` がエントリ間で重ならない(同じ id が2つのエントリに属さない)
4. どのエントリも `itemId`・`itemName`・`aliasItemIds`・`maxStar`・`aliases` を持ち、`itemId` は自分の `aliasItemIds` に入っている
5. 4装備(1032330 / 1113306 / 1122430 / 1122443)がいて、`maxStar` は 22、`aliasItemIds` は自分だけ
6. `maxStar` は全エントリで 20 か 22(今の一覧の実態。それ以外が出たら一覧の壊れ)

## 5. 受け入れ基準(数値)

1. `git diff <ベース> -- server/sf-history/data/sf_history_items.json` が **追加のみ**(既存 34 件の行に変更は、直前エントリの末尾のカンマ1つだけ)。`git diff -w --stat` と `git diff --stat` が一致
2. 一覧は 38 件。先頭 34 件を取り出した JSON が、ベースの 34 件と完全一致(検収で機械比較)
3. `python -m pytest`(`server/sf-history`): 新規テスト 6 件が通る。既存テストの結果は **変更前と同じ**(変更前に落ちていたものがあれば、同じものだけが落ちる。`ops/README.md` に書かれた環境依存の2件を含め、変更前後の一覧を報告する)
4. 触ったファイルは §2 の表のものだけ。§2 の「変えてはいけないもの」の差分は空
5. コミットは 2 つ(① 一覧+テスト ② README の件数)。それぞれ単独で取り消せる

## 6. 配置の手順(実装・検収・main 取り込みの後。**実行はユーザーの指示を待つ**)

順番を守る(一覧を先に VPS に置くと、履歴が届くまでチャートが空になる)。

1. **PC で履歴を取る**(公式 API、SF 4×22 = 88 リクエスト、Cube 4×4 = 16 リクエスト):
   `python scripts\backfill.py --db data\sf_price_history.sqlite` と `python scripts\cube_backfill.py --db data\sf_price_history.sqlite`。完了済みの組み合わせは飛ばされるので、走るのは新しい 4 装備ぶんだけ。**リクエスト数が 88 / 16 と大きく違ったら止めて報告**
2. **VPS に届ける**: `python ops\sf_daily_fetch.py`(通常の日次と同じ経路。取得 → 3日ぶんを書き出し → VPS で `INSERT OR IGNORE`)。12-13 を過ぎてから行う場合は書き出しの日数を広げる
3. **データから `maxStar` を確かめる**: PC の DB で4装備の最大 item_upgrade が 21(= `maxStar` 22)であること
4. **VPS の一覧を差し替える**: VPS の `data/sf_history_items.json` を退避してから、38 件のファイルを置く(再起動不要)
5. **本番で確かめる**: `equipment` が 38 件 / 4装備それぞれ `prices`・`latest`・`cube-prices` が 200 / `prices` の最初の点が `2026-12-10T00:00:00Z` / 画面で4装備を検索して選ぶと、チャート・現在値・1段ごとの表が出る / コンソールのエラー 0 / 既存の装備(Arcane Umbra Staff)の表示が変わらない

## 7. 停止条件(該当したら実装を止めて報告)

- 既存 34 件のどれかを変えないと §4 のテストが通らない
- 既存のテストが、一覧の件数 34 をコミット済みファイルに対して固定していて、変えないと通らない
- 4装備のどれかが、既存エントリの `aliasItemIds` にすでに入っている
- §2 の表に無いファイルを触る必要が出た

## 8. 今回やらないこと

- 外れた2装備の **12-10 より前** の線(5分ごとの記録を通常の履歴に移す作業)。記録は VPS に残っているので、後から別の計画で足せる
- 装備を分類からたどる選び方(別の計画)。今の選択欄は候補を 30 件までしか並べないので、4装備は名前を打って探す
- プレミアム段階の表示(別の計画)
- `gen_item_list.py` を今の一覧を再現できる形に直すこと(バックログ)

## 9. ロールバック

- リポジトリ: コミット①を取り消す(一覧が 34 件に戻る)
- VPS: 退避した `sf_history_items.json` を戻す
- DB に入った4装備の行は残っても害がない(一覧に無い装備は API が返さない)

## 10. 検証コマンド

```
cd server/sf-history && python -m pytest
git diff -w --stat <ベース>..HEAD
git diff --stat <ベース>..HEAD
python - <<'EOF'
import json, subprocess
new = json.load(open("server/sf-history/data/sf_history_items.json", encoding="utf-8"))
old = json.loads(subprocess.run(["git", "show", "<ベース>:server/sf-history/data/sf_history_items.json"], capture_output=True).stdout.decode("utf-8"))
assert new["items"][:34] == old["items"] and len(new["items"]) == 38
assert {k: v for k, v in new.items() if k != "items"} == {k: v for k, v in old.items() if k != "items"}
print("ok")
EOF
```

## 11. 完了報告テンプレ

- コミット(ハッシュ・件名)
- 触ったファイルの一覧と `git diff --stat` / `-w --stat`
- pytest: 変更前の結果(通過数・失敗したテスト名)と変更後の結果
- §5 の 1〜5 それぞれの結果
- §7 に当たったこと、計画と違ったこと
- 実行していないこと(`gen_item_list.py`、backfill、VPS への接続は実装担当は行わない)
