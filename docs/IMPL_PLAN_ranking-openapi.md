# IMPL_PLAN_ranking-openapi — 経験値の日次更新を Open API に移し、PC の仕事を「新規参入の発見」だけにする

> 1計画書=1縦切りテーマ(PR-001)。全セクション必須(PR-002)。
> 承認者: ユーザー / 実装: implementer
> **§0.6 の Phase 0 ゲートを通らない限り Phase 1 以降に進まない。**

## 0. 目的と背景

### 0.1 北極星への寄与

「毎朝の習慣」が**PC の電源に依存しなくなる**。いま PC が止まった日は board が更新されず、それを誰にも知らせない(未決 #1)。経験値スナップショットは**取り逃すと永久に埋まらない**(ランキングAPI は現在値しか返さない)。実測で既に穴がある — `meta.snapshotDays = 87` / `snapshotRetentionDays = 90`、**90日のうち3日分が欠損**。

本変更後は、PC が1日止まっても既知の全キャラ(10,792体)のスナップショットは VPS が生成する。遅れるのは**その日に新しく Lv225 に到達した数体だけ**で、次回の名簿取得で追いつく。

### 0.2 参照する決定

- `docs/DECISION_LOG.md` **未決 #1**(PC 単一障害点。「PC が動かない日はサイトが更新されず、それを誰にも知らせない」)
- **LULU-151**(PC 定時実行が主系)/ **LULU-152**(GitHub cron・VPS timer の静音化でフォールバックが0になった)
- **LULU-184**(`characters/{assetKey}` が VPS から 200。ただし件数見積り「約5,500体」は**誤り**、正しくは 10,792 体 — 本計画書で訂正)
- **LULU-166**(公式ドキュメント36本に**ランキング/レベル列挙は存在しない**ことが確定)

### 0.3 事実関係(ラベル: ✅=実コード/実測で確認済み、⚠=要検証)

**上流の割り当て**

| 事実 | 上流 | VPS から | 備考 |
|---|---|---|---|
| Lv225+ の母集団の列挙 | `msu.io/maplestoryn/api/msn/ranking` | ✅ **403** | 実効 **10件/ページ**(`API_MAX_PAGE_SIZE = 10`)。10,792体 = **約1,080 req** |
| 各キャラの level/exp/job/world/image | `openapi.msu.io/v1rc1/characters/{assetKey}` | ✅ **200** | 1体1リクエストで全項目 |

**列の対応(実測: `CHARd0jb40dgurmc73cmegqg` / Benjapol)**

| bot の保存列 | openapi のパス | 判定 |
|---|---|---|
| `character_name` | `common.name` = `Benjapol` | ✅ 一致 |
| `level` | `common.level` = 271 | ✅ 一致 |
| `exp` | `common.exp` = `3341542785090` | ✅ **同一定義**。rankings.json(11-29) は 3,090,078,713,222、openapi(11-30) は 3,341,542,785,090 で1日分増加。`expPercent` 19.559 → `expr` 21.150 も整合 |
| `class_code` | `common.job.classCode` = 8 | ⚠ **P0-3 実測: 写像追加が必要**(下記) |
| `job_code` | `common.job.jobCode` = 423 | ⚠ 同上 |
| `image_url` | `image.imageUrl` | ✅ **P0-2 合格(10/10 が HTTP 200 + `image/png`)**。ホストは `market-static.../transient/` → `gamedatahub-static.msu.io/.../static/` に変わる |
| `character_asset_key` | `assetKey` | ✅ 一致 |
| `character_meta.world_id` | `common.world.code` / `common.world.name` | ✅ **全件で返る(10/10)**。Navigator を置き換える(LULU-170)。**値の一致は求めない** — §0.3.1 |
| `rank` | **無い** | ローカル計算(全件の exp を揃えてソート) |
| `rank_fluctuation` | **無い** | ローカル計算(前日の計算 rank との差) |
| `totalExpFrom240` | `common.totalExp` = 15,799,068,841,129 | ✅ **別物**(rankings.json は 141,519,389,098,940)。独自導出値なので**従来どおり `level_exp.py` で計算**。openapi の `totalExp` は**使わない** |

**新規参入者の発見**

- 新規 Lv225+ 到達者は totalExp が最小なので、ランキングの**末尾**に現れる ✅(ソート順から導出)
- したがって末尾数ページで発見できる。1,080ページ全部を歩く必要はない
- ⚠ **末尾何ページ必要かは未測定**(Phase 0 の測定項目)

**Navigator ワークフロー**

- `.github/workflows/maplen-board-navigator.yml` の目的は「Sync Navigator worldId (server)」✅ — **サーバー取得専用**
- cron は LULU-152 で静音化済みだが、`workflow_run`(Pages 完了後)で**今も連鎖起動している** ✅
- `common.world.code` / `.name` が全件で返るので(10/10)、**このワークフローを置き換える**(決定 LULU-170)
- 副産物として、現在 `world_id` が空の **292体**(Lv225+ 10,792体のうち)が埋まる。Navigator は3日ローテーションなので構造的に取り残しが出るが、openapi は毎日全件を返す

### 0.3.1 列ごとの正確性の要求水準(決定 LULU-170)

**すべての列に同じ厳しさを課すのは誤り。**要求水準は、その列が約束している事象の性質で決まる。

| 水準 | 対象列 | 方針 | 不一致が出たときの扱い |
|---|---|---|---|
| **厳格** | `exp` / `level` / そこから導く `totalExpFrom240` / `dailyGain` 等 | **ゲートにする。**値が狂えばランキングという商品そのものが壊れる | **即時に調査・修正。**とくに過大方向の誤差は許容しない |
| **ベストエフォート** | `world_id` / `image_url` / `job` 表示名 | **上流の値をそのまま採用する。**一致は求めず、ゲートにもしない | **調査しない。**上流が誤った値を返しているなら、それは上流の問題として扱う |

`world_id` がベストエフォートであることは**既存の運用がすでに体現している** — Navigator は3日に1回のローテーション取得で、全キャラの world が常に最新である保証をもともと置いていない(`navigator.py` の `WORLD_REFRESH_ROTATION`)。

> **統括の訂正**: 本計画書の初版は `world` を P0-1 のゲート条件に入れ、Phase 0 の world 不一致を停止条件として扱っていた。これは要求水準の区別を置かなかった設計ミス。あわせて、統括が「50体中10体(20%)の不一致」と報告した数値も誤り — 実際の Phase 0 出力は標本10体、DBに値がある4体のうち不一致1件、残る6体は `world_db: null`(標本に Lv225未満が混在し、我々の母集団外のキャラだった)。

### 0.4 正(source of truth)の所在

| 対象 | 正 | どこで |
|---|---|---|
| Lv225+ の**母集団** | msu.io ランキングAPI(末尾) | **PC のみ**(openapi に列挙は無い。LULU-166) |
| 各キャラの **level / exp / job / world / image** | openapi `characters/{assetKey}` | **VPS** |
| `rank` / `rank_fluctuation` / `totalExpFrom240` / 各 gain / `expPercent` | **こちらの計算** | 従来どおり(`level_exp.py` / `analysis.py`) |

**これは正の分割ではない。** 「誰が Lv225+ か」と「そのキャラの数値は何か」は別の事実で、それぞれに単一の源がある。同じ判断を2箇所に置くことはしない。

### 0.5 計算かデータか

- `level` / `exp` / `job` / `world` / `image` = **外部データ**。定期的に変わるので、誰かが毎日取る必要がある → クラウドで払う
- `rank` / 各 gain / `totalExpFrom240` / `expPercent` = **計算**。全件の exp が揃えば導出できる → 取得先を変えても計算式は変えない

### 0.6 Phase 0(ゲート。実装の前に測る) — **完了**

ここを外すと**全キャラの経験値が狂う**。数リクエストで済むので必ず先に測る。

**本計画の真の未知は2つだけだった** — ①openapi の `exp` が我々の `exp` と同じ定義か ②`image.imageUrl` が実際に画像を返すか。どちらも実測済みで合格。**Phase 0 はここで終了し、実装に入る。**

| # | 測ること | 方法 | ゲート条件 |
|---|---|---|---|
| P0-1 | exp/level の同日一致 | **Lv225+ に限定した**任意10体を**同じ日に** ランキングAPI(PC) と openapi(VPS) で取得し突き合わせ | **exp の減少 0件**、**level の不一致 0件**。exp の増加は取得時刻差として許容。`world` / `job` 表示名は**ゲートにしない**(§0.3.1)が、不一致件数は記録する |
| P0-2 | `image.imageUrl` が実際に画像を返すか | 10体の URL に HEAD/GET | **✅ 実施済み・合格**: 10/10 が HTTP 200 / `image/png` / `gamedatahub-static.msu.io` |
| P0-3 | `classCode`/`jobCode` の写像 | 10体の `common.job` を `job_names.py` の既存写像と突き合わせ | **⚠ 実施済み・写像追加が必要**: `display_equal` 7/10。`JOB_DISPLAY_BY_BASE` 未収載が3件(Shade / Dawn Warrior は文字列完全一致なので写像追加のみ、`Arch Mage F/P` は既存表示 `Arch Mage(Fire / Poison)` と**表記差あり**)。**ゲートではなく実作業項目**(§0.3.1 ベストエフォート)。全職業ぶんの写像追加の規模は要実測 |
| ~~P0-4~~ | ~~末尾の新規流入数~~ | **Phase 0 から外す** | **境界探索は測定ではなく実装の一部**。Lv225 の境界ページは毎日動くので、本番コードが毎日探す必要がある → §5 コミット4(`fetch_new_entrants.py`)に移す。末尾の取得枚数は**多めに固定**し(既定20ページ = 1日20リクエスト)、取りこぼし 0件を受入基準#5 で確認する。20リクエストを5リクエストに最適化するために2日かける価値はない |
| ~~P0-5~~ | ~~レート~~ | **Phase 0 から外す** | 公式のレート制限(Test key 10 RPS / 50,000 RPD)は既知で、10,792 req = **21.6% / 約18分**は算術で出る。**本番が毎日やることを本番前に一度リハーサルするだけ**で、429 が出るなら本番初日に判る。レートは受入基準#4 として**本番初日の実測**で確認する |

**ゲート判定: 通過。** P0-1(exp 減少 0件 / level 一致 10/10)と P0-2(画像 10/10)が合格。`world` / `job` 表示名の不一致は停止条件ではない(§0.3.1)。P0-3 の写像追加は**実作業項目**として §5 コミット1 に含める。

Phase 0 の実行は**ユーザー承認後**。本番DBには書き込まない(`--db` で一時DBを指定)。

## 1. スコープ

### 触るファイル

- **新規** `exp_ranking/bot/openapi_character.py`(1体のレスポンスを `SnapshotRow` 相当に写す純粋関数。ネットワークは呼び出し側)
- **新規** `exp_ranking/bot/update_from_openapi.py`(既知 assetKey 全件を openapi で更新 → `ranking_snapshot` 書き込み)
- **新規** `exp_ranking/bot/phase0_compare.py` / `compare_paths.py`(計測・比較用。本番DBには書かない)
- **新規** `exp_ranking/bot/fetch_new_entrants.py`(ランキングAPI の**末尾ページのみ**取得 → 未知 assetKey を `character_meta` に登録。**PC 手動起動**)
- **新規** `exp_ranking/bot/test_openapi_character.py` / `test_update_from_openapi.py` / `test_fetch_new_entrants.py`(既存のテストは `exp_ranking/bot/` 直下に `test_*.py` で置かれているので、それに合わせる。`tests/` サブディレクトリは作らない)
- `exp_ranking/bot/sqlite_storage.py` — **`rank` の出所が API → 計算に変わるため、`UNIQUE(snapshot_date, rank)` の扱いを確認・必要なら調整**。⚠ **これはデータモデル変更にあたるため、§4 の停止条件に該当したら必ず停止して承認を取る**

### 触らないもの(明示列挙)

- **`exp_ranking/bot/main.py` の取得ロジック(fetch / リトライ / スキップ)** — CLAUDE.md で**変更禁止**。本計画は `main.py` を1行も変えない。新規経路は別ファイル
- `exp_ranking/bot/mvp_export.py` の出力形式 / **v2シャード形式** / `dataFormatVersion`
- `exp_ranking/bot/level_exp.py` / `analysis.py` — `totalExpFrom240` や各 gain の計算式は不変
- `exp_ranking/bot/navigator.py` / `enrich_rankings_navigator.py` — 停止するが**削除はしない**(ロールバック用)
- `exp_ranking/web/**` すべて
- `server/sf-history/**` すべて(タスク1と並列に進めるため、**このPRはこのディレクトリに一切触らない**)

### ユーザー専権(実装担当は実行せず、依頼して待つ)

1. VPS への新規 timer 設置(日次 openapi 更新) — 取得スケジュールの変更
2. `.github/workflows/maplen-board-navigator.yml` の無効化 — 取得スケジュールの変更
3. PC タスクスケジューラの変更(1,080req の日次 → 末尾取得の手動/低頻度)
4. 新規 npm 依存: **なし**(Python 側も標準 + 既存 `requests` のみ)

## 2. 変わってよいもの・いけないもの

### 変わってよい

- `image_url` のホストとパス(`market-static.../transient/` → `gamedatahub-static.../static/`)。※P0-2 が通ること
- `rank` / `rank_fluctuation` の**出所**(API 提供値 → こちらの計算値)。値そのものは一致すること(基準#3)
- `character_meta.world_id` の供給元(Navigator → openapi)
- 日次更新の実行場所(PC → VPS)と、PC の1日あたりリクエスト数(約1,080 → 約10)

### 変わってはいけない

- **`exp` / `level` の値**(データ正確性が最優先。過大方向の誤差も許容しない)。`job` 表示名 / `worldId` / `image_url` は**ベストエフォート**なので対象外(§0.3.1)
- `totalExpFrom240` / `dailyGain` / `weeklyGain` / `monthlyGain` / `expPercent` / `expTo250` の**計算式**
- **`historyKey`**(`asset:` + assetKey)。URL・ピン留め・比較の共通キー
- `rankings.json` と v2シャードの**形式**(`dataFormatVersion = 2`、キー集合、`historyShardCount = 64`)
- **既存90日の `ranking_snapshot` 行**(変化 0件)
- 「同一 `snapshot_date` に同一 `rank` が重複しない」性質
- `main.py` 経路を単体で動かしたときの挙動(= 従来経路はいつでも復帰できる)

## 3. 受け入れ基準(数値で)

| # | 基準 | 目標値 | 測定方法 |
|---|---|---|---|
| 1 | P0-1 突き合わせ | exp の減少 **0件**、level 不一致 **0件**(Lv225+ の10体)。`world` / `job` の不一致は**件数を記録するのみ** | Phase 0 スクリプト出力 |
| 2 | P0-2 画像 | **10/10** が HTTP 200 + `image/*` — **✅ 達成済み** | 同上 |
| 3 | **1日並走** | 同日に両経路でスナップショットを生成し、同一 assetKey の `exp` 減少 **0件**、計算 `rank` の一致率 **≥ 99%**(新規未発見分を除く) | 比較スクリプトの出力 |
| 4 | レート | 10,792 req で 429 **0件**、所要 **≤ 30分**、クォータ消費 **≤ 25%** | 実行ログ |
| 5 | 末尾取得の取りこぼし | 新規 assetKey の取りこぼし **0件**(末尾 **20ページ**固定) | 翌日の全件突き合わせ |
| 6 | 既存履歴不変 | `ranking_snapshot` の既存行の変化 **0件** | 切替前後のハッシュ比較 |
| 7 | 出力形式不変 | `rankings.json` の `meta` キー集合と `characters[0]` のキー集合が**完全一致** | 切替前後の JSON キー diff |
| 8 | テスト | pytest 失敗 **0** | `cd exp_ranking/bot && python -m pytest` |
| 9 | **PC 停止耐性** | 名簿取得を意図的にスキップした日に、既知全キャラ(10,792体)のスナップショットが**生成される** | 1日分の実測 |
| 10 | Navigator 置き換えの証明 | Navigator を止めた状態で `character_meta.world_id` の欠損が **0件**(現在 292件 → 0件)。**値の一致は基準にしない**(§0.3.1) | 切替後の DB 検査 |
| 11 | `job` 表示名の網羅 | `rankings.json` の `className`/`jobName` 相当が**空・null・英語フォールバックのまま 0件** | 切替後の JSON 検査 |

## 4. 停止条件

- **P0-1 で `exp` の減少、または `level` の不一致が1件でも出た**(最重要。データ正確性)。`world` / `job` 表示名の不一致は停止条件では**ない**(§0.3.1)
- 本番初日の全件実行で 429 が出て 10 RPS を維持できない
- 末尾20ページを取っても新規流入を取りこぼす(末尾取得という前提が崩れる)
- `job` 表示名の写像追加が10職種を超える規模になった(実作業量の報告が必要。停止して規模を伝える)
- **`UNIQUE(snapshot_date, rank)` の変更や既存履歴の再構成が避けられなくなった**(データモデル変更は事前承認必須)
- `main.py` の取得ロジックを触る必要が生じた(変更禁止)
- `mvp_export.py` の出力形式 / v2シャード形式を変える必要が生じた(事前承認必須)
- 基準#3 の rank 一致率が 99% を下回った
- VPS timer / GitHub workflow / PC タスクの変更が必要になった(ユーザー専権 — 依頼して待つ)

## 5. コミット分割

各コミット単独 revert 可。挙動不変先行(PR-001)。

1. **(挙動不変) `openapi_character.py` + テスト** — レスポンス1件を写す純粋関数のみ。ネットワーク無し、固定 fixture で単体テスト
2. **(挙動不変) Phase 0 計測スクリプト** — 一時DBに対してのみ動作。本番DBに触らない。結果を報告
3. **(挙動不変) `update_from_openapi.py`** — `--db` 必須(既定値なし)。本番DB以外で全件更新が通ることをテスト
4. **(挙動不変) `fetch_new_entrants.py`** — 末尾ページのみ取得。`--pages` で枚数指定、既定は P0-4 の実測値
5. **(挙動変更) 並走比較** — 同日に別DBで openapi 経路を回し、基準#3 の比較レポートを出す。**本番の公開物は変えない**
6. **(挙動変更) 切替** — 日次更新を openapi 経路に。PC は末尾取得のみ
7. **(ドキュメント) `exp_ranking/bot/README.md` / `DEPLOY.md`** — 新しい運用手順。Navigator 停止手順(ユーザー作業)

## 6. 検証コマンド(コミットごと)

```
cd exp_ranking/bot && python -m pytest                           # 1,3,4: 全緑
cd exp_ranking/bot && python -m pytest test_openapi_character.py -v         # 1
cd exp_ranking/bot && python phase0_compare.py --out <tmp>                 # 2: P0-1..P0-5
cd exp_ranking/bot && python update_from_openapi.py --db <tmp>.sqlite --dry-run   # 3: 1リクエストも出さない確認
cd exp_ranking/bot && python fetch_new_entrants.py --db <tmp>.sqlite --pages 10   # 4
cd exp_ranking/bot && python compare_paths.py --a <tmp_api>.sqlite --b <tmp_openapi>.sqlite   # 5: 基準#3
cd exp_ranking/web && npm run build                              # web 不触の証明
git diff -w -- <touched files>                                   # 改行ノイズ排除
```

## 7. ロールバック

- **コミット6を revert すれば従来経路に即復帰**。`main.py` は無改造なので、PC のタスクスケジューラを戻すだけで元の取得が動く
- DB は**追記のみ**。既存90日の行は触らない(基準#6)
- `maplen-board-navigator.yml` は削除せず無効化のみ。`schedule:` の `#` を戻せば復活(LULU-152 と同じ手順)
- VPS timer は `systemctl disable --now` で停止
- API キーは環境ファイルのみ。コードにも repo にも値を置かない

## 8. 代替案の比較

| 案 | 内容 | 利点 | 欠点 | 判定 |
|---|---|---|---|---|
| **A(本採用)** | 日次更新 = VPS の openapi(10,792 req)/ 新規発見 = PC の末尾取得(約10 req、手動または低頻度) | PC が止まっても既知全員が更新される。PC の負荷が**約100分の1**。Navigator 巡回が消えて取得系統が2本→1本 | 新規参入の発見だけ PC に残る | **推奨** |
| A' | A と同じだが `image_url` は既存値を保持(openapi の URL を使わない) | 画像の挙動が完全に不変 | 新規キャラの画像は末尾取得から来るので実質同じ | **P0-2 が通らない場合のみ採用** |
| B | 全部 openapi(新規発見も) | PC 依存が完全に消える | **不可能**。Lv225+ を列挙する API が存在しない(LULU-166 で公式仕様として確定) | 却下 |
| C | 現状維持(PC で 1,080 req 日次) | 変更コスト0 | 取り逃しが**永久**(既に3日欠損)。未決 #1 が残り続ける | 却下 |
| D | PC で末尾だけ取り、既知キャラは更新しない | PC の負荷は同じく約100分の1 | **既知キャラの exp が更新されない = board が止まる**。本末転倒 | 却下 |

### 増える同期面と、その機械検証

同期面は **`ranking_snapshot` に書く経路が2つになること**(openapi 経路 / 従来の `main.py` 経路)。これは切替期間だけの一時的な状態で、検証は**基準#3(1日並走比較)**で機械判定する。切替後は**1日1経路のみが書く**ことを運用規約にする(同日に両方が書くと `UNIQUE(snapshot_date, rank)` で衝突するため、衝突は静かな破壊ではなくエラーとして出る = 安全側)。

### 支配項の概算(要実測)

- openapi: 10,792 req/日。Test key 10 RPS で **約18分**、日次クォータ(50,000)の **21.6%**
- タスク1(強化費の openapi 化)と並走した場合の合計: 約 11,000 req/日 = **約22%**。上限内
- PC: 総件数1 + 末尾 N ページ ≈ **約10 req**(現状 約1,080 req)

### 正典文書との矛盾チェック

- CLAUDE.md「取得ロジック(`main.py` fetch/リトライ/スキップ)は変更禁止」— **`main.py` を触らない**。新規経路は別ファイル(LULU-184 の「別経路・別データ形状なので新規の縦切り計画書が必要」と一致)
- CLAUDE.md「アルゴリズム・データモデル・キャッシュキー・v2シャード形式の変更は事前承認必須」— `UNIQUE(snapshot_date, rank)` に手を入れる必要が出たら**停止条件**として扱う
- CLAUDE.md「キャラ正準ID = `historyKey`(assetKey ベース)」— 本計画は assetKey を軸にするので整合。むしろ openapi は assetKey でしか引けないため、この決定が前提として効いている
- **CLAUDE.md の「CI=GitHub Actions(毎日 JST 9:05〜自動取得・エクスポート・コミット)」は実態と乖離している**(実態は PC のタスクスケジューラ主系。未決 #1 / LULU-151)。本計画の完了時に CLAUDE.md の当該行を実態に合わせる必要がある — **統括が別途ユーザーに確認して更新する**(実装担当は触らない)

## 9. 完了報告テンプレ

- Phase 0 の実測値(P0-1〜P0-5 の全項目):
- 実施コミット(ハッシュ):
- 受け入れ基準の実測値(§3 の表の全10行):
- 1日並走比較の結果(exp 減少件数 / rank 一致率):
- ユーザー専権項目の実施状況(VPS timer / Navigator 無効化 / PC タスク):
- 残課題・watch-item:

## 10. 切替(コミット6)の設計 — **10.2 は B 案に決定(ユーザー、2026-12-01)。10.1 の既定値 90 分は未承認**

コミット1〜5の検収で、§1〜§8 が決めていなかった点が2つ見つかった。どちらも切替の前に決める必要がある。

### 10.1 取得時刻の規則(実装済み・既定値は提案)

ランキングAPI はリセット(UTC 00:00 = JST 9:00)時点の値を1日中返すので、いつ取っても同じ値になる。openapi は**取得時点**の値を返す。ランキング日は「UTC 日付 −1」なので、リセットから遅れて取るほど、翌日ぶんの経験値がその日のスナップショットに入り、その日の `dailyGain` が過大になる(翌日は過小)。

- `update_from_openapi.py` に `--max-minutes-after-reset`(既定 90)を置く。開始または完了がこれを超えたら何も書かない
- 書けなかった日は、**PC で従来経路(`main.py`)を回せば正確な値で埋まる**(ランキングAPI は次のリセットまで同じ値を返す)。PC も動かなければ、その日は穴のまま(今と同じ。古い値では埋めない)
- 切替日だけは、窓が「24時間 + リセットから取得までの分数」になる。この超過ぶんは避けられない。大きさは並走比較(`compare_paths.py` の exp 増加量の分布)で実測してから切替を判断する

### 10.2 日次更新をどこで走らせるか(選択肢)

現在の日次処理は「Release の DB を取得 → 取得 → Release に書き戻す → Pages ワークフローを起動 → 公開確認」(`daily_fetch.py`)。Pages ワークフローは `SKIP_RUN_IF_RANKING_DAY_EXISTS` により、その日の行が DB にあれば `main.py` の取得を飛ばす。

| 案 | 内容 | 新たに要るもの | 欠点 |
|---|---|---|---|
| **B(推奨)** | Pages ワークフローの `python main.py` の前に `update_from_openapi.py` の1ステップを足す。起動は VPS の既存の定刻 dispatch(`dispatch_pages_workflow.sh`)を JST 9:05 に戻す | GitHub Secrets に `MSU_OPEN_API_KEY`。ワークフロー1ステップ。VPS の dispatch timer の再有効化 | openapi が GitHub ランナーから 200 を返すかは**未確認**(1リクエストの試験 run で判る)。ランナーの起動待ちが 90 分を超えた日は書けない |
| A | VPS で全工程を回す(DB 取得・更新・Release 書き戻し・dispatch) | VPS に bot 一式と Python 環境、Release を書ける GitHub トークン(現在の dispatch 専用トークンより権限が広い)、API キーの環境ファイル | VPS に置く秘密と部品が増える。Release の読み書きを VPS 用に作り直す(現状は `gh` CLI 前提で、VPS に `gh` は無い) |
| C | PC で openapi 経路を回す | なし | PC 依存が残る。目的を満たさない(却下) |

B を推す理由: Release の読み書き・ゲート・エクスポート・公開はワークフローに既にあり、足すのは1ステップだけ。VPS は今までと同じ「定刻に起動ボタンを押す」役のままで、新しいトークンが要らない。失敗した run は GitHub が通知するので、未決 #1 の「静かな異常」も一部埋まる。B が成り立たない(ランナーから openapi が取れない)と判ったら A にする。

**決定(ユーザー、2026-12-01): B 案。** 先に、openapi が GitHub ランナーから取得できるかを `.github/workflows/openapi-probe.yml`(手動起動のみ・最大2リクエスト)で確かめる。キー付きの結果が 200 なら B で進め、遮断されていれば A に切り替える。

### 10.3 どちらの案でも要るユーザー専権の操作

1. API キーの置き場所の追加(B: GitHub Secrets / A: VPS の環境ファイル)
2. 起動の時刻設定(VPS timer。JST 9:05)
3. `maplen-board-navigator.yml` の無効化と、PC の日次タスクの変更(§1 のとおり)

### 10.4 PC に残る仕事(切替後)

- 新規参入の発見: `fetch_new_entrants.py`(手動。実測の見込みは約 33 リクエストで、§0 の「約 10」は過小だった)。Release の DB に反映する手順はコミット6で作る
- 取得が窓に間に合わなかった日の穴埋め: 従来の日次処理をそのまま1回回す

### 10.5 B 案の進め方(2026-12-01)

本番に書き込むのは手順4だけ。手順1〜3は本番の公開物・Release・DB を変えない。

| # | 内容 | 誰が | 状態 |
|---|---|---|---|
| 1 | `openapi-probe.yml`(手動起動・最大2リクエスト)で、ランナーから openapi が 200 を返すか確かめる | secret の登録と push の GO はユーザー | ワークフローは実装済み(`d017e5c`、未 push) |
| 2 | `openapi-parallel.yml`(手動起動)で1日並走: Release の DB を取得 → 複製から当日行を除く → openapi 経路で当日を作る → `compare_paths.py` で従来経路と比較。Release には書かない | 従来経路の当日分が公開された後に起動 | 実装済み(`5f3a6ee` / `c766ca4`、未 push) |
| 3 | 手順2の結果で基準#3(exp 減少 0・rank 一致 ≥ 99%)と基準#4(429 が 0・≤ 30分)を判定。exp 増加量の分布から、切替日の過大量を見積もる | 統括が報告、判断はユーザー | 未 |
| 4 | 切替(コミット6): Pages ワークフローの `python main.py` の前に openapi 更新の1ステップを足す。当日行が既にある run と、リセットから 90 分を過ぎた run では何もしない。VPS の定刻 dispatch を JST 9:05 に戻し、PC の日次タスクと Navigator を止める | 実装は実装担当、timer・ワークフロー・PC タスクはユーザー専権 | 未 |

手順4の受け入れ基準に足すもの: **openapi のステップで当日行が書けた run は、ランキングAPI(msu.io)に1リクエストも出さない**(ランナーからは 403 になるため)。
