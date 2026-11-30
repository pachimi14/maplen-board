# IMPL_PLAN_RAFFLE_ASCENDANT_S12 — Ascendant Tier の改名(Season 12)をラッフル計算機に反映する

> 1計画書=1縦切りテーマ(PR-001)。承認者: ユーザー / 実装: implementer
> 決定: ユーザー(2026-11-30)。Lucid (Easy) は計算対象から外す / 新ボス(Lotus・Damien・Gloom)は今回追加しない

## 0. 目的と背景

### 0.1 目的(一文)

ラッフル履歴を読み込んだとき「Ascendant Tier を特定できませんでした」と出ず、Ascendant の NESO と PowerCrystal が今までどおり各クリアに紐づく。

### 0.2 原因(実データで確認済み)

公式が Season 12(2026-11-12 メンテ後〜)で Ascendant Tier Raffle を「Ascendant Tier 1〜10」に改名した。
一次資料: https://msu.io/maplestoryn/news/events/3579330

| Boss | 新しい Tier | 今回の扱い |
|---|---|---|
| Lotus (Hard) | Ascendant Tier 1 | 計算対象外(表示名のみ) |
| Damien (Hard) | Ascendant Tier 2 | 計算対象外(表示名のみ) |
| Lucid (Normal) | Ascendant Tier 3 | 旧 `Mystic Ascendant` を置換 |
| Will (Easy) | Ascendant Tier 4 | 旧 `Luminous Ascendant` を置換 |
| Lucid (Hard) | Ascendant Tier 5 | 旧 `Divine Ascendant` を置換 |
| Will (Normal) | Ascendant Tier 6 | 旧 `Glorious Ascendant` を置換 |
| Will (Hard) | Ascendant Tier 7 | 旧 `Eternal Ascendant Hard Will` を置換 |
| Gloom (Normal) | Ascendant Tier 8 | 計算対象外(表示名のみ) |
| Guardian Angel Slime (Chaos) | Ascendant Tier 9 | 旧 `Eternal Ascendant Chaos Guardian` を置換 |
| Gloom (Chaos) | Ascendant Tier 10 | 計算対象外(表示名のみ) |

- Lucid (Easy) と Guardian Angel Slime (Normal) は公式が Ascendant ラッフルから除外した
- 統括が本番 API(`api.lulumi-tools.com`、上位6キャラ、raffledAt=2026-11-26T00:00:00Z)で確認した事実:
  - `ascendant_not_found` が15件(LUCID/HARD 6、WILL/HARD 5、SLIME/CHAOS 4)。期待 Tier は旧名
  - 結果一覧の表示名は `[Ascendant Tier Raffle] Ascendant Tier N`(N = 1, 2, 5, 7, 8, 9, 10 を観測。3, 4, 6 は該当キャラが居らず未観測)
  - 照合に使う生の `contents.layerName` は直接は見ていない。旧データの構造(`[グループ名] layerName`)から `Ascendant Tier N` と推定(**要検証**: 基準6 で本番確認)

### 0.3 正の所在と同期面

- Tier 名の正: 公式 API の `contents.layerName`
- 同期面は2つ: `server/raffle-api/normalizer.py` の `ASCENDANT_TIER_BY_BOSS` と `exp_ranking/web/src/raffle/domain/contract.js` の `ASCENDANT_TIER_BY_CLEAR`。web は `clear.ascendantTier` がこの表と一致しないと `invalidClear` にする。**必ず同じ値にする**
- 表示用の表: `exp_ranking/web/src/raffle/domain/resultDisplay.js` の `ASCENDANT_BOSS_LABEL_BY_TIER` と `ASCENDANT_TIER_RANK`

## 1. スコープ

### 触るファイル

- `server/raffle-api/normalizer.py`(`ASCENDANT_TIER_BY_BOSS`、fixture モードの Tier 名、`CLASSIFICATION_VERSION`)
- `server/raffle-api/tests/*`(旧 Tier 名を使うテストの更新・追加)
- `testdata/raffle/v1/ascendant-layers.json` / `testdata/raffle/v1/cases/fixture-lucid.json`
- `exp_ranking/web/src/raffle/domain/contract.js`(`ASCENDANT_TIER_BY_CLEAR`、`RAFFLE_CLASSIFICATION_VERSION`)
- `exp_ranking/web/src/raffle/domain/manualClear.js`(Lucid の難易度一覧から EASY を外す)
- `exp_ranking/web/src/raffle/domain/resultDisplay.js`(表示名と並び順を10 Tier 分)
- 上記に対応する `*.test.js`、必要なら `server/raffle-api/README.md` と `docs/SPEC_RAFFLE_CALCULATOR.md` の Tier 表

### 触らないもの

- `_ascendant_for_boss` の照合アルゴリズム(完全一致 → 前方一致 → ボス名で絞り込み)。表の値だけを変える
- `TARGET_BOSSES` / `RAFFLE_BOSSES`(新ボスは追加しない)
- 精算の計算(`settlement.js` ほか)、`msu_client.py`、i18n の文言
- `docs/SPEC_RAFFLE_CALCULATOR.md` の未コミット差分(別件。該当行以外に触れない。同ファイルを触る場合は自分の行だけを `git add -p` 相当で分けられないなら触らず報告)

## 2. 変わってよいもの・いけないもの

### 変わってよい

- 6つのボス・難易度の期待 Tier 名(上表)
- Lucid (Easy) が計算対象から外れる(サーバーの候補にも手動入力の選択肢にも出ない)
- 分類バージョンが 4 → 5(サーバーと web 同時)。旧バージョンのキャッシュ済み結果は読み直しになる
- Ascendant 結果一覧の表示名と並び順(Tier 番号の大きい順、ボス名ラベル付き)
- **2026-11-12 以前の抽選回**(旧 Tier 名)を読み込むと `ascendant_not_found` の警告になる。API の保持期間(抽選後30日)で 2026-12-12 頃に消える問題なので、旧名との両対応は作らない

### 変わってはいけない

- 新 Tier 名の抽選回での Ascendant NESO / PowerCrystal の帰属(改名前と同じ規則)
- 「Tier 1」が「Tier 10」に前方一致で誤って紐づかないこと(今回 Tier 1 / 10 は対象外だが、候補には現れる)
- 精算結果の計算式

## 3. 受け入れ基準(数値で)

| # | 基準 | 目標値 | 測定方法 |
|---|---|---|---|
| 1 | サーバーと web の Tier 表が一致 | 6件すべて同一文字列。Lucid EASY は両方に無い | 既存の整合テスト、無ければ追加 |
| 2 | 新 Tier 名で解決 | 上表の6つのボス・難易度で `ascendant_not_found` 0件 | 単体テスト(fixture) |
| 3 | Tier 1 / Tier 10 の混同なし | メンバーが「Ascendant Tier 10」しか持たないとき、どの対象クリアにも紐づかない | 単体テスト |
| 4 | テスト | `python -m pytest`(raffle-api)失敗 0、web のテスト失敗 0、`npm run build` 成功 | 検証コマンド |
| 5 | 旧 Tier 名の残存 | コード(テスト以外)に旧6名称が 0件。テスト内は「旧名では解決しない」ことを示す用途のみ可 | grep |
| 6 | 本番確認(配置後・統括が実施) | 0.2 と同じ照会で `ascendant_not_found` 0件、クリア15件の `ascendantTier` が新名 | 統括が本番 API に照会 |

## 4. 停止条件

- 照合アルゴリズムや精算の変更が必要になった
- Tier 名の表が上記3ファイル以外にも正として存在した(正の重複)
- 保存済みデータ(`raffleStorage` / `manualEntryStorage` / `historyCache`)が旧 Tier 名や Lucid EASY を持っていて、バージョン更新だけでは壊れる
- `testdata/raffle/v1/ascendant-layers.json` の再生成に API キーが必要(キーは探さない。手で更新し、出所を報告)
- 新規 npm 依存・i18n キーの追加が必要になった

## 5. コミット分割

1. **(挙動変更・サーバー)** `normalizer.py` + テスト + testdata
2. **(挙動変更・web)** `contract.js` / `manualClear.js` / `resultDisplay.js` + テスト
3. **(ドキュメント)** README / SPEC の Tier 表(触れる場合のみ)

サーバーと web は分類バージョンで結合しているので、1 と 2 は続けて入れる。`git add -A` 禁止、触ったファイルだけをパス指定でコミット。push しない。

## 6. 検証コマンド

```
cd server/raffle-api && python -m pytest
cd exp_ranking/web && npm test -- --run   (プロジェクトの既存のテスト実行方法に従う)
cd exp_ranking/web && npm run build
git diff -w -- <touched files>
```

## 7. ロールバック

コミット1・2 を revert し、サーバーと web を同時に戻す(分類バージョンが揃っていること)。

## 8. 配置(ユーザー専権)

- サーバー: VPS の `raffle-api` に `normalizer.py` を配置して再起動(root)
- web: push(GitHub Pages)
- **両者の分類バージョンがずれている間、web はサーバーの結果を受け付けない**。続けて行う

## 9. 完了報告テンプレ

- 実施コミット(ハッシュ):
- 基準1〜5 の結果:
- 保存済みデータへの影響の調査結果:
- `ascendant-layers.json` をどう更新したか:
- 停止条件に触れた点・計画書と食い違った事実:
