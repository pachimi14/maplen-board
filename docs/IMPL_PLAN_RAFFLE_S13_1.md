# IMPL_PLAN_RAFFLE_S13_1 — アセンダントTier表を「raffledAt で季節を引く」構造にする(挙動不変)

> 1計画書=1縦切りテーマ(PR-001)。このテンプレの全セクションは必須(PR-002)。
> 承認者: ユーザー / 実装: implementer
> 状態: **ユーザー承認済み**(2026-12-10)。**本計画は挙動不変**。S13 の表と Verus Hilla の追加は後続の `IMPL_PLAN_RAFFLE_S13_2.md` で行う。

## 0. 目的と背景

- 北極星への寄与: 分配計算機が**過去回と新しい季節の両方で正しい金額を出す**ようになる。これが無いと 2026-12-17 の回から、警告を一切出さずに別ボスの当選額を別パーティのクリアへ紐づける。
- 参照する決定: DECISION_LOG LULU-181(Season 12 の層名変更) / LULU-189(Gloom 追加)。本計画に対応する新エントリは LULU-216 を予定。

**背景(統括が 2026-12-10 に実測で確認。推測ではない)**

1. 公式告知 `https://msu.io/maplestoryn/news/events/3599849`(Ascendant Tier Raffle Season 13、期間 2026.12.10 ~ 2027.01.06)で、**Tier とボスの対応が全面的に変わる**。Verus Hilla(Normal/Hard)が追加、Lotus(Hard)・Damien(Hard) が除外。
2. **層IDでは季節を判別できない。** 公式の `layers/static` を読むと、アセンダント層は Season 12 と同じ **`308083`〜`308092`(`Ascendant Tier 1`〜`10`)の使い回し**で、新しい層は作られていない。層名も変わらない。したがって**判別材料は `raffledAt` の日付しかない**。
3. **切り替え点は `raffledAt >= 2026-12-17T00:00:00Z`。** 2026-12-10T00:00:00Z の回を本番照会した結果は S12 の構成(出現 Tier は 5/7/8/9/10 のみ、Tier 6 は 0 件、clears 21件、warnings 0)で、S13 期間の開始(12/10 メンテ後)より前に抽選が終わっている。
4. 現状の `ASCENDANT_TIER_BY_BOSS` は季節の概念を持たない単一定数で、`ASCENDANT_TIER_BY_CLEAR`(web)と1対1で同期している。

**本計画(S13-1)がやること**: 表の中身は **S12 のまま1ミリも変えず**、「`raffledAt` を受け取って表を返す」1段を挟む。全日付で出力が完全一致することを数値で証明する。表の入れ替えとボス追加は S13-2 に分離する(壊れても警告の出ない領域なので、構造変更と値の変更を同一コミットに混ぜると原因帰属ができなくなる)。

## 1. スコープ

- 触るファイル:
  - `server/raffle-api/normalizer.py`
  - `server/raffle-api/tests/test_normalizer.py`
  - `server/raffle-api/tests/test_ascendant_layer_vocabulary.py`
  - `exp_ranking/web/src/raffle/domain/contract.js`
  - `exp_ranking/web/src/raffle/domain/manualClear.js`
  - `exp_ranking/web/src/raffle/integrations/raffleSource.js`
  - `exp_ranking/web/src/raffle/storage/historyCache.js`
  - `exp_ranking/web/src/raffle/domain/contract.test.js`
  - `exp_ranking/web/src/raffle/domain/manualClear.test.js`
  - 上記の呼び出し元で `raffledAt` の受け渡しに必要な最小限のファイル(見つけ次第、報告に列挙すること)
- 触らないもの:
  - `server/raffle-api/msu_client.py`(取得ロジック)
  - `CLASSIFICATION_VERSION` / `RAFFLE_CLASSIFICATION_VERSION`(**6 のまま。上げない**)
  - `TARGET_BOSSES` / `TARGET_COINS` / `BOSS_DIFFICULTIES` / `RAFFLE_BOSSES`(ボス集合は変えない)
  - `_classification` / `_reward_outcome` / `_member_settlement`(分類・精算ロジック)
  - 共有 golden `testdata/raffle/v1/cases/*.json`(**1行も変えない**)
  - i18n(`src/i18n/locales/*.json`)— 本計画に文言追加は無い
  - bot(`exp_ranking/bot/**`)

## 2. 変わってよいもの・いけないもの

- 変わってよい:
  - `ASCENDANT_TIER_BY_BOSS` / `ASCENDANT_TIER_BY_CLEAR` の**置き場所と参照方法**(定数直参照 → 季節セレクタ経由)
  - 関数シグネチャ(`_boss_distribution_context` / `_ascendant_for_boss` / `normalizeJobPayload` / `manualClear` 側が `raffledAt` を受け取る)
  - テストの追加
- 変わってはいけない:
  - **あらゆる `raffledAt` に対する出力**(clears・raffleResults・warnings・errors・excludedRewards が完全一致)
  - 分類バージョン(6)。**上げる必要が生じたら停止条件**
  - 共有 golden の内容
  - 既存の公開エクスポート名(`ASCENDANT_TIER_BY_CLEAR` を消す場合は、消してよいか報告して判断を仰ぐ)

## 3. 受け入れ基準(数値で)

| # | 基準 | 目標値 | 測定方法 |
|---|------|--------|----------|
| 1 | server テスト | 全緑・**fail 0**(現状 358 件から減らさない) | `cd server/raffle-api && python -m pytest -q` |
| 2 | web テスト | 全緑・**fail 0**(現状 988 件 / 79 files から減らさない) | `cd exp_ranking/web && npm run test` |
| 3 | web ビルド | 成功(exit 0) | `cd exp_ranking/web && npm run build` |
| 4 | 共有 golden の差分 | **0 行** | `git diff -w -- testdata/raffle/v1/` が空 |
| 5 | 分類バージョン | server・web とも **6 のまま** | `grep -n "CLASSIFICATION_VERSION" server/raffle-api/normalizer.py exp_ranking/web/src/raffle/domain/contract.js` |
| 6 | 季節セレクタが全日付で S12 表を返す | `2026-11-19` / `2026-12-10` / `2026-12-17` / `2027-01-07` の4点すべてで**現行8エントリと完全一致** | 新規テスト(server・web 両方) |
| 7 | 表の直接参照が残っていない | **0 件**(テストと季節テーブル定義を除く) | `grep -rn "ASCENDANT_TIER_BY_BOSS\|ASCENDANT_TIER_BY_CLEAR" server/raffle-api exp_ranking/web/src` |
| 8 | server と web の表が全季節で一致 | 一致(キー集合・値とも) | 両側の新規テストが同じ期待値表を検証していることを報告に明記 |

## 4. 停止条件

以下に該当したら**実装を止めて選択肢+推奨付きで統括に報告**する(停止報告は歓迎される):

- `historyCache.js` / `raffleSource.js` の呼び出し地点で **`raffledAt` が取得できない**(キャッシュエントリに持っていない等)。勝手に payload 内の `raffleResults[0].raffledAt` から導出しないこと — 不正な payload に季節を選ばせることになるため、設計判断として統括に上げる
- 基準4(golden 差分0)または基準6(全日付で現行一致)が **2回の試行で満たせない**
- `CLASSIFICATION_VERSION` を上げないと通らない事情が出た(**本計画では上げない**)
- スコープ外のファイルを触る必要が生じた
- 計画と実コードの構造差(行番号ズレ以上)

## 5. コミット分割

各コミット単独 revert 可。挙動不変ステップ先行・挙動変更は最後(PR-001)。**本計画は全コミットが挙動不変**。

1. `refactor(raffle-api): look up the ascendant tier table by raffledAt (S13-1 1/3)` — server に季節テーブルとセレクタを導入し、**S12 表のみ**を登録。`_boss_distribution_context` / `_ascendant_for_boss`(358行の `other_target_tiers_cf` を含む)を `raffled_at` 経由に変更
2. `refactor(raffle-web): look up the ascendant tier table by raffledAt (S13-2 2/3)` — web に同じ季節テーブルとセレクタを導入し、`normalizeJobPayload` / `manualClear` とその呼び出し元を `raffledAt` 経由に変更
3. `test(raffle): pin the season table on both sides (S13-1 3/3)` — 基準6・7・8 のテストを server・web 両方に追加

セレクタの形は両側で同形にすること(例):

```
SEASON_TIER_TABLES = (
    ("", S12_ASCENDANT_TIER_BY_BOSS),   # S13-1 ではこの1件のみ。全 raffledAt がここに落ちる
)
def ascendant_tier_table(raffled_at): ...  # 先頭から見て start <= raffled_at の最初の表を返す
```

`raffledAt` は `YYYY-MM-DDTHH:MM:SSZ` 固定(`CreateJobRequest.validate_raffled_at` が木曜 00:00 UTC を強制)なので**文字列の辞書順比較で日付順になる**。日付パースを入れないこと。

## 6. 検証コマンド(コミットごと)

```
cd server/raffle-api && python -m pytest -q
cd exp_ranking/web && npm run test
cd exp_ranking/web && npm run build
git diff -w -- testdata/raffle/v1/            # 空であること(基準4)
git diff -w -- <触ったファイル>                # 改行ノイズ排除・実質差分の確認
grep -rn "ASCENDANT_TIER_BY_BOSS\|ASCENDANT_TIER_BY_CLEAR" server/raffle-api exp_ranking/web/src
```

`git add -A` 禁止。触ったファイルのみ個別 add。

## 7. ロールバック

- コミット単位で revert 可能。
- **分類バージョンを上げないため、server と web を片側だけ revert しても契約は壊れない**(web は `classificationVersion` の一致だけを見ている)。これが本計画をバージョン据え置きで切った理由。
- 配置は S13-2 と合わせて行う。S13-1 単独で VPS へ出す必要はない(挙動不変のため急ぐ理由が無い)。

## 8. 完了報告テンプレ

- 実施コミット(ハッシュ):
- 触ったファイル一覧(`git diff -w --stat`):
- 受け入れ基準の実測値(**表の全行**。件数はそのまま貼る):
- `pytest` / `npm run test` / `npm run build` の出力末尾:
- 基準7の grep 結果(全文):
- `raffledAt` を受け渡すために追加で触ったファイルがあれば、その一覧と理由:
- 停止条件に触れた項目の有無:
