# IMPL_PLAN_RAFFLE_S13_2 — Season 13 の Tier 表と Verus Hilla を追加する(挙動変更)

> 1計画書=1縦切りテーマ(PR-001)。このテンプレの全セクションは必須(PR-002)。
> 承認者: ユーザー / 実装: implementer
> 状態: **ユーザー承認済み**(2026-12-10)。前提: `IMPL_PLAN_RAFFLE_S13_1.md`(季節セレクタ、検収合格 `428b5fd`/`b76dca1`/`f42a002`)が同じブランチに入っていること。
> **期限: 2026-12-17T00:00:00Z の回まで。** これを過ぎると本番が静かに誤った分配額を出す。

## 0. 目的と背景

- 北極星への寄与: 12/17 以降の回でも分配計算機が**正しいボスに正しい当選額を紐づける**。これが無いと、警告ゼロのまま別ボスの当選額が別パーティのクリアに載る。
- 参照する決定: DECISION_LOG **LULU-216**(S13 の確定事実・S13-1 の検収) / LULU-189(Gloom 追加) / LULU-181(Season 12)

**確定事実(LULU-216。すべて実測済み・推測ではない)**

- 公式告知 `https://msu.io/maplestoryn/news/events/3599849`(Season 13、2026.12.10 ~ 2027.01.06)
- アセンダント層は S12 と**同じ層ID 308083〜308092 の使い回し**。層ID・層名から季節は判別できず、**`raffledAt` だけが判別材料**
- 切替点は **`raffledAt >= 2026-12-17T00:00:00Z`**(2026-12-10 の回は実照会で S12 構成と確認済み)
- `Verus Hilla` の実値: `bossName="Verus Hilla"` / `DIFFICULTY_NORMAL`(layerId 205048) / `DIFFICULTY_HARD`(205049)。**enum の推測は不要**
- S13 は Tier 1〜5 が NESO+Power Crystal、**Tier 6〜10 は NESO のみ**

**Season 13 の表(公式告知より。これをそのまま実装する)**

| Tier | bossName | difficulty | ボスコード |
|---|---|---|---|
| 1 | Lucid | DIFFICULTY_NORMAL | LUCID |
| 2 | Will | DIFFICULTY_EASY | WILL |
| 3 | Lucid | DIFFICULTY_HARD | LUCID |
| 4 | Will | DIFFICULTY_NORMAL | WILL |
| 5 | Will | DIFFICULTY_HARD | WILL |
| 6 | Guardian Angel Slime | DIFFICULTY_CHAOS | SLIME |
| 7 | Gloom | DIFFICULTY_NORMAL | GLOOM |
| 8 | **Verus Hilla** | DIFFICULTY_NORMAL | **VERUS** |
| 9 | Gloom | DIFFICULTY_CHAOS | GLOOM |
| 10 | **Verus Hilla** | DIFFICULTY_HARD | **VERUS** |

**ユーザー決定(2026-12-10)**

- Verus Hilla を分配対象に**含める**(Normal・Hard の両方)
- 表示名は**全ロケールで `Verus Hilla` のみ。日本語の併記はしない**(Lucid・Will と同じ扱い)
- 新ボスコードは **`VERUS`**
- Verus Hilla に**コインは無い**(`TARGET_COINS` に追加しない)。S13 の Tier 8/10 は NESO と箱のみなので**パワクリも無い**

**統括の設計判断(実装担当が勝手に変えないこと)**

- 手入力モードの項目は**季節で増減させず和集合を保つ**。ダスク(Normal)は S13 で Tier 8→7 に下がりパワクリが無くなるが、`MANUAL_ITEM_KEYS_BY_BOSS.GLOOM` から `powerCrystal` を**外さない**(余分な入力欄は 0 を入れれば済むが、欄を消すと過去回の入力が失われるため)
- `raffledAt` を**必須化**する(S13-1 の watch-item)。現状 web は `raffledAt` が undefined だと最も古い季節に黙ってフォールバックし、server は `None` で TypeError になり**非対称**。季節が2件になる本計画では「渡し忘れ = 静かに旧表」が実害になる

## 1. スコープ

- 触るファイル:
  - `server/raffle-api/normalizer.py`
  - `server/raffle-api/tests/test_normalizer.py` / `tests/test_ascendant_layer_vocabulary.py` / `tests/test_app.py`
  - `exp_ranking/web/src/raffle/domain/contract.js` / `manualClear.js` / `partyClears.js` / `settlement.js` / `partyShare.js`
  - `exp_ranking/web/src/raffle/storage/raffleStorage.js`
  - `exp_ranking/web/src/raffle/RaffleCalculatorRoot.jsx`
  - 上記の `*.test.js`
  - `exp_ranking/web/src/i18n/locales/{ja,en,es,th,vi,zh-TW}.json`(**6ロケール同時**)
  - `testdata/raffle/v1/cases/fixture-lucid.json`(共有 golden)
- 触らないもの:
  - `server/raffle-api/msu_client.py`(取得ロジック)
  - `_classification` / `_reward_outcome` / `_member_settlement`(分類・精算ロジック)
  - `S12_ASCENDANT_TIER_BY_BOSS` / `S12_ASCENDANT_TIER_BY_CLEAR` の**中身**(S12 の表は1文字も変えない)
  - bot(`exp_ranking/bot/**`)
  - 新規 npm 依存(**追加禁止**)

## 2. 変わってよいもの・いけないもの

- 変わってよい:
  - `raffledAt >= 2026-12-17T00:00:00Z` の回の出力(S13 の表が適用される)
  - 分類バージョン **6 → 7**(server と web を**同時に**。片側だけ上げると web が payload 全体を拒否する)
  - `clears` 上限 **54 → 66**(6 party sizes × (3難易度×2ボス[Lucid/Will] + 1×1[Slime] + 2×1[Gloom] + 2×1[Verus Hilla]) = 6 × 11)
  - ボス集合に `VERUS` が増えることによる UI の選択肢・並び
- 変わってはいけない:
  - **`raffledAt <= 2026-12-10T00:00:00Z` の回の出力**(S12 の表のまま。clears・警告・金額が1つも変わらないこと)
  - 既存4ボスの分類・精算ロジック、コイン対応(`TARGET_COINS` は Lucid/Will のみ)
  - `Sealed Nodestone` の扱い(OTHER のまま、分配対象外)

## 3. 受け入れ基準(数値で)

| # | 基準 | 目標値 | 測定方法 |
|---|------|--------|----------|
| 1 | server テスト | 全緑・fail 0(着手前 **362** から減らさない) | `cd server/raffle-api && python -m pytest -q` |
| 2 | web テスト | 全緑・fail 0(着手前 **1148 / 84 files** から減らさない) | `cd exp_ranking/web && npm run test` |
| 3 | web ビルド | 成功(exit 0) | `cd exp_ranking/web && npm run build` |
| 4 | 分類バージョン | server・web とも **7** | `grep -n "CLASSIFICATION_VERSION" server/raffle-api/normalizer.py exp_ranking/web/src/raffle/domain/contract.js` |
| 5 | clears 上限 | **66** | `grep -n "66" exp_ranking/web/src/raffle/domain/contract.js` + テスト「67件で `invalidClears`、66件で通る」 |
| 6 | S13 表の一致 | server・web とも **10エントリ**が §0 の表と完全一致 | 両側の新規テスト(期待値を**リテラルで**書くこと。実装から導出しない) |
| 7 | S12 の回が不変 | `2026-12-10T00:00:00Z` で解決される表が **S12 の8エントリと完全一致** | 両側のテスト |
| 8 | 切替点 | `2026-12-10`→S12 / `2026-12-17`→S13 の**両方**を検証 | 両側のテスト |
| 9 | `raffledAt` 必須化 | 欠落・空文字・不正形式で**季節を黙って選ばない**(web は `{ok:false}`、server は例外)。各1テスト | 両側の新規テスト |
| 10 | ボス列挙の取りこぼし | **11箇所すべてに `VERUS` が存在**(下記リスト) | `grep -n "GLOOM" <各ファイル>` と同じ行に `VERUS` があることを1件ずつ確認し、**grep 出力を報告に全文貼る** |
| 11 | i18n | 6ロケール × 5キー = **30文字列すべて**に `Verus Hilla` が入り、**ja 以外に `・` が無い** | `grep -n "Verus Hilla" src/i18n/locales/*.json` の件数と、30文字列の全文を報告に貼る |
| 12 | golden | `classificationVersion` が 7、`VERUS` の clear が **Tier 8 / Tier 10 の2件**追加され、**既存の期待値は1つも変わらない** | `git diff -w -- testdata/raffle/v1/` を報告に全文貼る |
| 13 | **(配置後・統括が実施)** 本番照会 | `raffledAt=2026-12-17T00:00:00Z` で `ascendant_not_found` **0件**、`SLIME` が **Tier 6**、`GLOOM` が **Tier 7/9**、`VERUS` が **Tier 8/10** | 統括が実施 |

### 基準10 のボス列挙11箇所(LULU-189 で特定済み。ここを漏らすと静かに壊れる)

1. `contract.js` の `RAFFLE_BOSSES`
2. `contract.js` の `S13_ASCENDANT_TIER_BY_CLEAR`(新規)
3. `partyClears.js` の `DISTRIBUTABLE_BOSSES`
4. `partyClears.js` の `formatPartyBossName`(`"Verus Hilla"` を返す)
5. `partyClears.js` のグループ並び順(`["LUCID","WILL","SLIME","GLOOM","VERUS"]`)
6. `settlement.js` の `BOSSES`
7. `partyShare.js`(共有リンク)
8. `storage/raffleStorage.js`(localStorage)
9. `manualClear.js` の `MANUAL_BOSSES` / `MANUAL_DIFFICULTIES_BY_BOSS` / `MANUAL_DEFAULT_DIFFICULTY` / `MANUAL_ITEM_KEYS_BY_BOSS`
10. `RaffleCalculatorRoot.jsx` のボス列挙(前回は8行。**行番号は変わっているので必ず grep で全数当たること**)
11. `normalizer.py` の `TARGET_BOSSES` と `normalize_live_history` の対象ボスループ

**7 と 8 を落とすと、Verus Hilla の税率・配分率の設定が localStorage と共有リンクから静かに消える**(LULU-189 で実際に計画書から漏れた箇所)。

### 基準11 の i18n(**機械的置換禁止**。前回これで P1 を出した)

対象キーは `raffle.subtitle` / `raffle.distributionScope` / `raffle.selectBossFirstHelp` / `raffle.noPartyClears` / `raffle.manualSelectBossHelp` の5つ。各言語の列挙規則で書くこと。**`・` は日本語専用**。

| ロケール | 並列(「〜と〜」) | 否定の選択(「〜も〜も無い」) |
|---|---|---|
| ja | `…Chaos Guardian Angel Slime・Gloom・Verus Hilla` | 同じ(`・` 区切り) |
| en | `Lucid, Will, Chaos Guardian Angel Slime, Gloom, and Verus Hilla` | `… Gloom, or Verus Hilla` |
| es | `Lucid, Will, Chaos Guardian Angel Slime, Gloom y Verus Hilla` | `… Gloom ni a Verus Hilla` |
| th | `Lucid, Will, Chaos Guardian Angel Slime, Gloom และ Verus Hilla` | `… Gloom หรือ Verus Hilla` |
| vi | `Lucid, Will, Chaos Guardian Angel Slime, Gloom và Verus Hilla` | `… Gloom hoặc Verus Hilla` |
| zh-TW | `Lucid、Will、Chaos Guardian Angel Slime、Gloom 與 Verus Hilla` | `… Gloom 或 Verus Hilla` |

zh-TW の `selectBossFirstHelp` と `manualSelectBossHelp` は既存文が**空白なし**(`…Slime與Gloom`)なので、その2キーだけ `…Slime、Gloom與Verus Hilla` と空白なしで揃えること。ja の `raffle.subtitle` にある `Gloom(ダスク)` の併記は**そのまま残す**(Verus Hilla には併記を付けない)。

## 4. 停止条件

以下に該当したら**実装を止めて選択肢+推奨付きで統括に報告**する(停止報告は歓迎される):

- 基準7(S12 の回が不変)が満たせない
- `VERUS` を足すと既存4ボスの精算金額が変わる
- 基準10 の11箇所以外にボス集合の列挙を見つけた(**その場で足さずに報告**。計画の穴なので統括が記録する)
- 基準5の上限 66 の算出が実コードの構造と合わない
- 受け入れ基準の未達が2回の試行で解消しない
- スコープ外のファイルを触る必要が生じた

## 5. コミット分割

各コミット単独 revert 可。挙動不変ステップ先行・挙動変更は最後(PR-001)。

1. `fix(raffle): require raffledAt when resolving the season table` — 基準9。**まだ S13 の表は足さない**ので挙動不変
2. `feat(raffle-api): add Season 13 and Verus Hilla as distribution targets` — server(S13 表・`VERUS`・分類バージョン 7・fixture・テスト)
3. `feat(raffle-web): add Season 13 and Verus Hilla to the boss sets and contract` — web ドメイン・UI(基準10 の11箇所)・上限 66・分類バージョン 7
4. `i18n(raffle): list Verus Hilla among distribution-target bosses in 6 locales` — 基準11
5. golden の更新は **2 と同じコミット**に入れること(server の出力と golden は同時に緑でなければ CI 履歴が赤くなる。層跨ぎはアトミック優先)

## 6. 検証コマンド(コミットごと)

```
cd server/raffle-api && python -m pytest -q
cd exp_ranking/web && npm run test
cd exp_ranking/web && npm run build
git diff -w -- testdata/raffle/v1/
git diff -w -- <触ったファイル>
grep -rn "GLOOM" exp_ranking/web/src/raffle server/raffle-api/normalizer.py   # 同じ行/近傍に VERUS があるか全数確認
grep -c "Verus Hilla" exp_ranking/web/src/i18n/locales/*.json                 # 各5件
```

`git add -A` 禁止。触ったファイルのみ個別 add。**`git push` 禁止**(ユーザー専権)。

## 7. ロールバック

- コミット単位 revert。
- **分類バージョンを 7 に上げるため、server と web は必ず同時に戻すこと**(片側だけ戻すと web が payload 全体を `invalidFormat` で拒否して計算機が無反応になる)。
- 最終手段: `SEASON_TIER_TABLES` から S13 のエントリを外せば全日付が S12 表に戻る(ただし 12/17 以降の結果は誤りになる)。
- 配置順は LULU-189 と同じ: VPS に `normalizer.py` を置く(再起動しない)→ マージして Pages 公開完了を確認 → **その直後に** `raffle-api.service` を再起動 → 統括が基準13を確認。

## 8. 完了報告テンプレ

- 実施コミット(ハッシュ):
- 触ったファイル一覧(`git diff -w --stat`):
- 受け入れ基準の実測値(**1〜12 の全行**。件数はそのまま貼る):
- 基準10 の grep 出力(**全文**):
- 基準11 の30文字列(**全文**):
- 基準12 の golden 差分(**全文**):
- `pytest` / `npm run test` / `npm run build` の出力末尾:
- 停止条件に触れた項目の有無:
