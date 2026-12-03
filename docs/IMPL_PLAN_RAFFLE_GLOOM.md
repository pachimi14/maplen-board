# IMPL_PLAN — 分配対象に Gloom(ダスク)Normal / Chaos を追加する

> 状態: **ユーザー承認済み**(2026-12-03)。表示名は `Gloom`(ja の subtitle のみ「Gloom(ダスク)」併記)/ `Sealed Nodestone` は分配対象外のまま / Normal・Chaos 両方を対象
> ブランチ: `feat/raffle-gloom`(main から切る・push はユーザー専権)
> 実装: implementer(実装担当) / 検収: 統括

## 0. 背景と実測事実(推測ではなく公式経路の実データ)

統括が本番 API(`api.lulumi-tools.com`、EXPランキング上位6キャラ、`raffledAt=2026-11-26T00:00:00Z`)で 2026-12-03 に確認した。

| 項目 | 実測値 |
|---|---|
| `boss.bossName` | **`Gloom`**(表示 layerName は `[Normal] Gloom` / `[Chaos] Gloom`) |
| 難易度 | `[Normal]` と `[Chaos]` の2種が同一回に存在(それぞれ 2 件 / 3 件) |
| Ascendant 層 | `Ascendant Tier 8` が 2 件、`Ascendant Tier 10` が 3 件 = **Normal Gloom ↔ Tier 8 / Chaos Gloom ↔ Tier 10 と件数が一致** |
| ボス層の当選報酬 | `NESO`(分類 NESO)と `Sealed Nodestone`(分類 **OTHER**)のみ。**コイン 0 件・Power Crystal 0 件・箱 0 件** |
| Tier 8 の当選報酬 | `NESO` / `Power Crystal`(分類 POWER_CRYSTAL) |
| Tier 10 の当選報酬 | `NESO` / `Rank 1 Special Skill Ring Box`(分類 EQUIPMENT → web で BOX へ再分類) |

Tier 8 = Normal Gloom / Tier 10 = Chaos Gloom の対応は公式告知(`events/3579330`)に基づき `docs/IMPL_PLAN_RAFFLE_ASCENDANT_S12.md` の表に既に記録済みで、今回の件数一致が裏付けになった。

**未確認で残る1点**: `boss.difficulty` の生 enum 値。正規化後の payload に生値は出ないため公開経路から直接は見えない。`[Normal]` / `[Chaos]` という upstream のラベルは、既に対象である `[Chaos] Guardian Angel Slime` ↔ `DIFFICULTY_CHAOS`、`[Hard] Lucid` ↔ `DIFFICULTY_HARD` と同じ規則なので `DIFFICULTY_NORMAL` / `DIFFICULTY_CHAOS` と判断する(両方とも `BOSS_DIFFICULTIES` に既にある)。**外れた場合は候補が静かに 0 件になる**ため、受け入れ基準7で本番実データ確認を必須にする。

**ユーザー裁定(2026-12-03)**: Gloom は **Normal と Chaos の両方**を対象。**コインは無い。分配対象は NESO(ボス + Ascendant)・Power Crystal・箱(Box)のみ**。`Sealed Nodestone` は従来どおり分類を触らず「分配対象外の報酬」に出す。

## 1. スコープ

`Gloom` を Lucid / Will / Guardian Angel Slime と同格の分配対象ボスとして、**Normal と Chaos の2難易度**で追加する。分配される報酬は **ボスNESO / Ascendant NESO / Power Crystal / Box(Ring Box、売却額入力)**。

### 触るファイル

- `server/raffle-api/normalizer.py`(`TARGET_BOSSES` / `ASCENDANT_TIER_BY_BOSS` / 対象ボスのループ / fixture / `CLASSIFICATION_VERSION`)
- `server/raffle-api/tests/*`(`ASCENDANT_TIER_BY_BOSS` を固定しているテスト、Tier 10 前方一致テスト、新規テスト)
- `exp_ranking/web/src/raffle/domain/contract.js`(`RAFFLE_BOSSES` / `ASCENDANT_TIER_BY_CLEAR` / clears 上限 / `RAFFLE_CLASSIFICATION_VERSION`)
- `exp_ranking/web/src/raffle/domain/partyClears.js`(`DISTRIBUTABLE_BOSSES` / `formatPartyBossName` / 表示順)
- `exp_ranking/web/src/raffle/domain/settlement.js`(`BOSSES`)
- `exp_ranking/web/src/raffle/domain/manualClear.js`(`MANUAL_BOSSES` / 難易度 / 既定難易度 / 入力項目)
- `exp_ranking/web/src/raffle/RaffleCalculatorRoot.jsx`(ボス列挙の全箇所)
- 上記に対応する `*.test.js`
- `exp_ranking/web/src/i18n/locales/{ja,en,es,th,vi,zh-TW}.json`(対象ボス列挙の既存文言5キー)
- `server/raffle-api/README.md` / `docs/SPEC_RAFFLE_CALCULATOR.md` の対象ボス表(該当行のみ)

### 触らないもの

- **取得ロジック(`msu_client.py`)は変更禁止**。新しいエンドポイントを増やさない
- `_ascendant_for_boss` の解決アルゴリズム(完全一致 → 前方一致 → ボス名で絞り込み)。表の値だけを足す
- `_classification` の分類規則(`Sealed Nodestone` は OTHER のまま / Ring Box の判定も現状のまま)
- `TARGET_COINS`(Gloom は追加しない)
- `boxDrops.js` の BOX 再分類規則(`Ring Box` 接尾辞のまま)
- Lucid / Will / Slime の分配金額(既存テストの期待値は 1 NESO も動かない)
- 5% 手数料・PC 除算・送金アルゴリズム・繰越の ±0 チェック
- localStorage の保存形式・キー
- 新規 npm / pip 依存 **0**

## 2. 実装(S1〜S8)

### S1. server: ボス語彙の追加(`normalizer.py`)

- `TARGET_BOSSES` に `"Gloom": "GLOOM"` を追加
- `ASCENDANT_TIER_BY_BOSS` に 2 行追加
  - `("GLOOM", "DIFFICULTY_NORMAL"): "Ascendant Tier 8"`
  - `("GLOOM", "DIFFICULTY_CHAOS"): "Ascendant Tier 10"`
- `normalize_live_history` の `for boss_code in ("LUCID", "WILL", "SLIME")` に `"GLOOM"` を追加
- `BOSS_DIFFICULTIES` は**変更不要**(NORMAL / CHAOS とも既にある)。`difficulty_order` も変更不要
- コメントの「Lotus/Damien/Gloom は未追加」という記述を、Lotus/Damien のみに更新する

### S2. server: コイン無しボスの扱いは既存のまま

`TARGET_COINS.get(boss_code, "")`(LULU-141 S2)で GLOOM も安全。COIN 分類の当選が来たら `excludedRewards` に出る = 黙って消えない。**ここは変更しない**(確認のみ)。

### S3. server: fixture モードの追随

`fixture_result` に GLOOM の clear を **1件**(`bossDifficulty: "CHAOS"` / `ascendantTier: "Ascendant Tier 10"`)追加する。実データの形に合わせ **コイン 0 / 装備 0 / drops は Ring Box 相当1件 / Power Crystal は 0 以外**(Tier 8 で PC が出る実測があるため、PC 入力欄の表示条件 S6 を fixture でも踏めるようにする)。

### S4. server: `CLASSIFICATION_VERSION` を 5 → 6

新しいボスコード `GLOOM` を含む payload を旧 web バンドルが受けると `RAFFLE_BOSSES.includes()` で payload 全体が弾かれる。バージョンを上げて**明示的な不整合表示**に倒す。デプロイ順は §6。

### S5. web: ボス集合と上限の追加

- `domain/contract.js`
  - `RAFFLE_BOSSES` に `"GLOOM"`
  - `ASCENDANT_TIER_BY_CLEAR` に `"GLOOM:NORMAL": "Ascendant Tier 8"` / `"GLOOM:CHAOS": "Ascendant Tier 10"`
  - **clears 上限を 42 → 54 に変更**(ボス難易度ペア 7 → 9、× 最大6人数パターン)。コメントの算式も更新する
  - `RAFFLE_CLASSIFICATION_VERSION` を **6**(server と厳密一致)
- `domain/partyClears.js`: `DISTRIBUTABLE_BOSSES` に `"GLOOM"` / `formatPartyBossName` に `GLOOM → "Gloom"` / `groupPartyClearCandidates` の順を `LUCID, WILL, SLIME, GLOOM`
- `domain/settlement.js`: `BOSSES` に `"GLOOM"`
- `domain/manualClear.js`
  - `MANUAL_BOSSES` に `"GLOOM"`
  - `MANUAL_DIFFICULTIES_BY_BOSS.GLOOM = ["NORMAL", "CHAOS"]`
  - `MANUAL_DEFAULT_DIFFICULTY.GLOOM = "CHAOS"`
  - `MANUAL_ITEM_KEYS_BY_BOSS.GLOOM = ["bossNeso", "ascendantNeso", "powerCrystal", "box"]`(**coin / equipment / ftItem は入れない**)
  - `MANUAL_COIN_NAME_BY_BOSS` は追加しない
- `RaffleCalculatorRoot.jsx`: `{ LUCID, WILL, SLIME }` を列挙している**全箇所**に `GLOOM` を追加する。**`grep -n "SLIME" RaffleCalculatorRoot.jsx` で全数を確認してから着手**(現状 62 / 75 / 131 / 201 / 219 / 303 / 332 / 433 行および 718 行のボタン表記)。取りこぼすと「Gloom を選ぶと落ちる / リセットされない」になる
  - 718 行のボタン表記は `SLIME` のときだけ `"Chaos "` を前置する実装。**GLOOM は2難易度あるので前置しない**(難易度は既存の `manualDifficulty` セレクトで選ぶ。`MANUAL_DIFFICULTIES_BY_BOSS[GLOOM].length === 2` なので自動で活性になる)

### S6. web: Power Crystal 入力の表示条件は既存のまま

LULU-141 S6 で「その clear の `powerCrystalAmount` 合計が 0 なら PC のトグルとレート入力を出さない」= ボス名で分岐しない実装になっている。Gloom Normal(Tier 8)は PC が出るので自動的に表示され、PC が 0 の回では出ない。**変更しない**(確認のみ)。

### S7. i18n(6ロケール同時)

対象ボスを列挙している**既存キー5件**の文言を更新する(キーの新規追加はしない)。`raffle.subtitle` / `raffle.distributionScope` / `raffle.selectBossFirstHelp` / `raffle.noPartyClears` / `raffle.manualSelectBossHelp`。

- 列挙が長くなるため、**各ロケールで「Lucid・Will・Chaos Guardian Angel Slime」に相当する部分を「Lucid・Will・Chaos Guardian Angel Slime・Gloom」に置き換える**だけにする(文の構造は変えない)
- `ja` のみ初出の `raffle.subtitle` で `Gloom(ダスク)` と書き、他の4キーは `Gloom` とする
- 6ファイルすべてに反映し、ロケールパリティテストを緑に保つ

### S8. ドキュメント追随

`server/raffle-api/README.md` と `docs/SPEC_RAFFLE_CALCULATOR.md` の対象ボス表 / Tier 表に Gloom Normal(Tier 8)・Gloom Chaos(Tier 10)を「分配対象」として反映する。**`docs/SPEC_RAFFLE_CALCULATOR.md` には別件の未コミット差分がある**ため、自分の行だけを個別に add できないなら触らずに報告する。

## 3. テスト

### 更新が必要な既存テスト(放置すると赤になる)

1. `server/raffle-api/tests/test_ascendant_layer_vocabulary.py::test_tier_table_covers_exactly_the_six_season_12_targets` — 6 → **8 エントリ**に更新(テスト名も実態に合わせる)
2. 同ファイル `test_member_with_only_ascendant_tier_10_never_links_to_any_target_clear` — **`GLOOM:CHAOS` は Tier 10 が正しい対象**になるので、パラメータから除外し、コメントを「Tier 10 は Gloom Chaos 専用。他のボスには絶対に紐づかない」に改める
3. 同ファイルの自動パラメータ化テスト(`ASCENDANT_TIER_BY_BOSS` を全走査し `testdata/raffle/v1/ascendant-layers.json` に対して**一意解決**を検証)は、Tier 8 / Tier 10 が既に fixture にあるため**fixture 追加は不要**。緑になることを確認する
4. `exp_ranking/web/src/raffle/domain/contract.test.js` — `ASCENDANT_TIER_BY_CLEAR` の期待表に2行追加 / `RAFFLE_CLASSIFICATION_VERSION` を 6 に / 「Tier 10 の clear を拒否する」テストは **`GLOOM:CHAOS` では受理されること**に合わせて書き換える(`LUCID:HARD` の clear に Tier 10 を入れたら `invalidClear`、という形に直す)
5. `resultDisplay.test.js` の Tier 8 / 10 ラベル期待値は**変更不要**(表示名は既に Normal Gloom / Chaos Gloom)

### 新規テスト(synthetic のみ。実 assetKey / wallet / 生レスポンスは置かない)

6. `[Normal] Gloom`(`DIFFICULTY_NORMAL`)の history + `Ascendant Tier 8`(NESO + Power Crystal)から、`boss="GLOOM"` / `bossDifficulty="NORMAL"` / `ascendantTier="Ascendant Tier 8"` の clear が **1件**生成され、その対象メンバーの `powerCrystalAmount` が Tier 8 の PC 量と一致する
7. `[Chaos] Gloom`(`DIFFICULTY_CHAOS`)の history + `Ascendant Tier 10`(NESO + `Rank 1 Special Skill Ring Box`)から、`ascendantTier="Ascendant Tier 10"` の clear が 1件生成され、`category="EQUIPMENT"` の drop が 1件出る
8. Gloom のボス層の `Sealed Nodestone` が **`excludedRewards` に出る**(黙って消えない)
9. Gloom で COIN 分類の報酬が来たら `excludedRewards` に出る(コイン未設定ボスの回帰、S2)
10. **Tier 混同なし**: `Ascendant Tier 8` しか持たないメンバーは `GLOOM:CHAOS` の clear に紐づかない / `Ascendant Tier 10` しか持たないメンバーは `GLOOM:NORMAL` に紐づかない(どちらも `ascendant_not_found`)
11. web: `GLOOM:NORMAL` と `GLOOM:CHAOS` の clear を含む job payload が `contract.js` を通り、`settlement` が `invalid_boss` を出さない
12. web: `buildManualClear({ boss: "GLOOM" })` が coin / equipment / ftItem の drop を**1件も作らない**(`include` でも false)/ 難易度 `NORMAL` と `CHAOS` の両方で `ascendantTier` が正しく入る
13. web: `reclassifyBoxDrops` 経由で Gloom の `Rank 1 Special Skill Ring Box` が `category="BOX"` になる
14. web: Lucid / Will / Slime の既存 settlement テストの期待値が **1つも変わらない**

## 4. 受け入れ基準(数値)

1. `ASCENDANT_TIER_BY_BOSS` / `ASCENDANT_TIER_BY_CLEAR` が **8 エントリ**で server / web 完全一致
2. `CLASSIFICATION_VERSION` = **6** が server / web で一致
3. contract の clears 上限 = **54**
4. Gloom の分配入力に出る項目は **ボスNESO / Ascendant NESO / Power Crystal / Box の4つだけ**(手入力モード)。コイン・装備・FT Item の入力欄は **0 個**
5. Lucid / Will / Slime の既存テスト期待金額の変更 **0 件**(`git diff` に金額の変更が無い)
6. `cd server/raffle-api && python -m pytest -q` 全緑 / `cd exp_ranking/web && npm run test` 全緑 / `npm run build` 成功 / 6ロケールパリティ緑
7. **(配置後・統括が実施)** 本番 API に上位6キャラ・`2026-11-26T00:00:00Z` で照会し、`boss="GLOOM"` の clear が **1件以上**生成され `ascendant_not_found` 警告が **0 件**であること。0 件なら `boss.difficulty` の enum 推定が外れている = 停止条件

## 5. 停止条件(該当したら実装を止めて選択肢付きで報告)

- `_ascendant_for_boss` の解決ロジックを変えないと `Ascendant Tier 8` / `Ascendant Tier 10` が一意解決しない
- `TARGET_COINS` に GLOOM を入れないと実装できない(= コインがあることになる)
- `boxDrops.js` の `Ring Box` 接尾辞規則を変えないと Gloom の箱が BOX にならない
- Lucid / Will / Slime の既存テストの期待金額を変えないと緑にできない
- `msu_client.py` / `_classification` / `difficulty_order` に手を入れないと実装できない
- `RAFFLE_CLASSIFICATION_VERSION` 以外に web / server の契約差分が必要になった
- `RaffleCalculatorRoot.jsx` のボス列挙に、難易度が2つあるボスを前提にしていない箇所が見つかった

## 6. デプロイ順(LULU-122 / LULU-141 の手順を踏襲。実行はユーザー専権)

`CLASSIFICATION_VERSION` を上げるため、web と server の切り替え窓を最小化する。

1. VPS に新しい `normalizer.py` を配置する(**まだ再起動しない**)
2. PR をマージし、GitHub Pages のデプロイ完了を待つ
3. **完了直後に** `raffle-api.service` を再起動する
4. 統括が受け入れ基準7を本番照会で確認する

## 7. 検証コマンド

```
cd server/raffle-api && python -m pytest -q
cd exp_ranking/web && npm run test
cd exp_ranking/web && npm run build
git diff -w -- <触ったファイル>
```

## 8. ロールバック

コミット単位 revert。`CLASSIFICATION_VERSION` を 5 に戻し、server を再起動すれば旧 web と整合する。

## 9. 完了報告テンプレ

- 触ったファイル一覧(`git diff -w --stat`)
- 受け入れ基準 1〜6 それぞれの実測結果(数値をそのまま貼る)
- `pytest` / `npm run test` / `npm run build` の出力末尾
- `grep -n "GLOOM" exp_ranking/web/src/raffle/RaffleCalculatorRoot.jsx` の結果(列挙の取りこぼしが無いことの証拠)
- 停止条件に触れた項目の有無
