# IMPL_PLAN_RAFFLE_S13_3 — 昇天ティアの表示ラベルを季節対応にする

## 0. 目的(一文)と背景

**12/17 以降の回で、昇天ティア当選カードの見出しが正しいボス名を表示する。**

現状 `resultDisplay.js` の `ASCENDANT_BOSS_LABEL_BY_TIER` は Season 12 固定のため、Season 13(2026-12-17 の回から)では Tier 8 が `Normal Gloom`(実体は Normal Verus Hilla)、Tier 10 が `Chaos Gloom`(実体は Hard Verus Hilla)等と**静かに誤表示**される。層名は `Ascendant Tier N` のままなので警告は1件も出ない。

- 北極星への寄与: 金額が正しくても見出しが別ボスを名乗ると、ユーザーは分配そのものを疑う。表示が嘘をつかないことは信頼の前提。
- **分配金額には一切影響しない。表示のみの欠陥**(S13-2 の検収で実装担当が発見した申し送り、LULU-221)。
- 期限: **2026-12-17T00:00:00Z の回**。S13-1 / S13-2 と**同時に配置**する(分類バージョン不一致の窓を2回作らないため)。

## 1. スコープ

触るファイル(これ以外は触らない):

- `exp_ranking/web/src/raffle/domain/resultDisplay.js`
- `exp_ranking/web/src/raffle/domain/resultDisplay.test.js`
- `exp_ranking/web/src/raffle/RaffleResultCard.jsx`
- `exp_ranking/web/src/raffle/RaffleCalculatorRoot.jsx`(呼び出しの1行のみ)

**web のみ。サーバー変更なし。分類バージョンは 7 のまま据え置き**(ペイロード契約を変えないため)。

## 2. 事前確認済みの事実(統括が実コードで確認済み。推測ではない)

| 事実 | 確認箇所 |
|---|---|
| S12 のティア→ボス名ラベルを持つのは `ASCENDANT_BOSS_LABEL_BY_TIER` **のみ** | `resultDisplay.js:36-47`。`web/src` 全体を S12 ラベル文字列10種で grep し、非テストの該当は本定数だけ(他の該当は S13-2 で対応済みの i18n「分配対象ボス列挙」) |
| `ASCENDANT_TIER_RANK`(`:49-60`)は**季節非依存** | ティア番号 = 順位。S12 も S13 も Tier 10 が最上位 |
| `formatAscendantTierTitle` の本番呼び出しは1箇所 | `RaffleResultCard.jsx:88`(`AscendantRaffleGroup` 内) |
| `AscendantRaffleGroup` の親は `RaffleResultList`、その本番呼び出しも1箇所 | `RaffleResultCard.jsx:104-108` / `RaffleCalculatorRoot.jsx:742` |
| 要求された回は `jobResult.round` で必ず取れる | `RaffleCalculatorRoot.jsx:306` が唯一の非 null 代入で `round: targetRound` を必ず含む |
| 切替日付 `2026-12-17T00:00:00Z` の本番コード出現は**1箇所** | `contract.js:45`(`SEASON_TIER_TABLES`) |
| `result.raffledAt` は型チェックのみで、**要求値との一致は検証されていない** | `contract.js:126` |

最後の1点が設計を決める: **ペイロード自身の `raffledAt` に季節を選ばせてはいけない**(S13-1/S13-2 で確立した「要求された `raffledAt` が正」の原則)。

## 3. 設計

### 採用案: ティア表オブジェクトをキーにラベル表を引く

`resultDisplay.js` は**日付を一切持たない**。季節選択は既存の `ascendantTierTable(raffledAt)` 1実装に委ね、その戻り値(凍結済みテーブルオブジェクト)でラベル表を引く。

```js
import { S12_ASCENDANT_TIER_BY_CLEAR, S13_ASCENDANT_TIER_BY_CLEAR, ascendantTierTable } from "./contract.js";

const ASCENDANT_BOSS_LABELS_BY_SEASON = new Map([
  [S12_ASCENDANT_TIER_BY_CLEAR, S12_ASCENDANT_BOSS_LABEL_BY_TIER],
  [S13_ASCENDANT_TIER_BY_CLEAR, S13_ASCENDANT_BOSS_LABEL_BY_TIER],
]);
```

採用理由:

- 切替日付の正が `contract.js` の1箇所に留まる(**正が2箇所に住む設計は必ず乖離する**)
- 季節選択の実装が1つのまま(同期面を増やさない)
- `contract.js` / `normalizer.py` を触らないので、web と server の `SEASON_TIER_TABLES` の見た目の対称(監査性)を壊さない
- 増える同期面(季節表 ↔ ラベル表)に機械検証を付けられる → 受け入れ基準5

実装の細部(Map か別の等価な手段か)は実装担当の裁量。満たすべきは「**`resultDisplay.js` に日付リテラルが現れない**」と「**季節選択のロジックを2つ目実装しない**」の2点。

### 却下案: `SEASON_TIER_TABLES` に季節ID を足して `raffleSeasonId()` を新設

却下理由: `contract.js:42` のコメントが主張する web ↔ server の `SEASON_TIER_TABLES` の構造的対称が崩れる。対称を保つには `normalizer.py` も同形に直す必要があり、挙動不変のサーバー差分をこの表示専用PRに持ち込むことになる。

### Season 13 のラベル(公式告知 events/3599849)

| Tier | S13 ラベル | (S12 では) |
|---|---|---|
| 1 | `Normal Lucid` | Hard Lotus |
| 2 | `Easy Will` | Hard Damien |
| 3 | `Hard Lucid` | Normal Lucid |
| 4 | `Normal Will` | Easy Will |
| 5 | `Hard Will` | Hard Lucid |
| 6 | `Chaos Guardian Angel Slime` | Normal Will |
| 7 | `Normal Gloom` | Hard Will |
| 8 | `Normal Verus Hilla` | Normal Gloom |
| 9 | `Chaos Gloom` | Chaos Guardian Angel Slime |
| 10 | `Hard Verus Hilla` | Chaos Gloom |

- S13 では Hard Lotus / Hard Damien がラッフルから除外されたため、どのティアにも現れない。
- **S12 の表は1文字も変更しない**(`Hard Lotus` / `Hard Damien` を含めてそのまま残す)。
- 語順は既存どおり「難易度 + ボス名」。Verus Hilla は `Normal Verus Hilla` / `Hard Verus Hilla`(`partyClears.test.js` が既に使う表記と同じ)。日本語併記はしない(ユーザー決定: 全ロケールで `Verus Hilla` のみ)。

### `raffledAt` 欠落時の挙動

`formatAscendantTierTitle(layerName, bossName, raffledAt)` は、`raffledAt` が無い/不正なとき(= `ascendantTierTable` が `null`)**ボスラベルを省略してティア名のみを返す**。

理由: 表示関数が throw すると React の描画が落ちる。一方、最古の季節に黙って落とすのは S13-1 で潰した欠陥そのもの(LULU-216)。ティア名のみは常に真であり、劣化しても嘘にならない。本番の呼び出し元は必ず `jobResult.round` を渡すので、この経路は本番では発生しない。

## 4. 変わってよい / 変わってはいけない

**変わってよい**:

- `formatAscendantTierTitle` のシグネチャ(第3引数 `raffledAt` の追加)
- 2026-12-17 以降の回のティア見出しに出るボス名
- `resultDisplay.test.js` の既存アサーション(`raffledAt` を渡す形への更新)
- `RaffleResultList` / `AscendantRaffleGroup` の props(`raffledAt` 追加)

**変わってはいけない(1つでも変わったら停止)**:

- 2026-12-16T23:59:59Z 以前の回の見出し文字列(全10ティア)
- `ASCENDANT_TIER_RANK` と `sortAscendantResultsByTier` の挙動(季節非依存。`raffledAt` を通さない)
- 未知ティア(例 `Ascendant Tier 11`)のフォールバック(ティア名のみ)
- `RAFFLE_CLASSIFICATION_VERSION`(7)、`SEASON_TIER_TABLES`、両側のティア表
- `testdata/raffle/v1/cases/*.json`(golden。1バイトも)
- `src/i18n/locales/*.json`(新規キーなし。ラベルは英語のボス名で翻訳対象外 — 現状の挙動を維持)
- 分配計算の出力(どの数値も)

## 5. 受け入れ基準(数値)

1. `cd exp_ranking/web && npm run build` が成功する
2. `cd exp_ranking/web && npm test` が全緑。**テスト件数 1172 → 増加**(減少は停止条件)
3. **S12 の回で見出しが変更前と完全一致**: `2026-11-19T00:00:00Z` / `2026-12-10T00:00:00Z` / `2026-12-16T23:59:59Z` の各回で Tier 1〜10 の `formatAscendantTierTitle` 出力が、現行 `resultDisplay.test.js:17-29` の10行の期待値と **10/10 一致**
4. **S13 の回で §3 の表と一致**: `2026-12-17T00:00:00Z` / `2027-01-07T00:00:00Z` で Tier 1〜10 が **10/10 一致**。特に `Ascendant Tier 6 - Chaos Guardian Angel Slime` / `Ascendant Tier 7 - Normal Gloom` / `Ascendant Tier 8 - Normal Verus Hilla` / `Ascendant Tier 9 - Chaos Gloom` / `Ascendant Tier 10 - Hard Verus Hilla`
5. **完備性テスト**: `SEASON_TIER_TABLES` の全エントリ(現在2件)がラベル表を持つことをテストが検証する。将来季節を追加してラベル表を忘れたら**赤になる**こと
6. `raffledAt` を渡さない場合と不正な値の場合に、ボスラベルなしのティア名のみを返すことをテストが検証する
7. `sortAscendantResultsByTier` の既存テストが**無変更で緑**(`resultDisplay.test.js:41-45`)
8. `git diff` と `git diff -w` の差分行数が一致(改行ノイズ 0)
9. `git diff --stat` に `contract.js` / `normalizer.py` / `testdata/` / `locales/` が**現れない**

## 6. 停止条件(該当したら実装を止めて選択肢付きで報告)

- 受け入れ基準3(S12 の見出し不変)が1ティアでも破れる
- `ASCENDANT_BOSS_LABEL_BY_TIER` 以外に季節依存のラベル・ボス名表示が見つかった
- `jobResult.round` が undefined になりうる経路を見つけた
- 採用案が成立しない(循環 import 等)
- 公式告知の表と §3 の表に食い違いを見つけた
- 受け入れ基準の数値を満たせない(**基準を勝手に緩めず停止**)

## 7. コミット分割

**1コミットにまとめる**(`feat(raffle-web): label ascendant tiers by the requested season`)。

理由: 関数シグネチャ変更と呼び出し元の更新を分けると、中間コミットで**本番のラベルが消える**状態が生まれる。表示の一時退行を履歴に残すより、小さな単位でアトミックに入れる方が revert も容易(code-review 観点7「層跨ぎはアトミック優先」)。

## 8. 検証コマンド

```
cd exp_ranking/web && npm run build
cd exp_ranking/web && npm test
git diff -w -- exp_ranking/web/src/raffle/domain/resultDisplay.js exp_ranking/web/src/raffle/domain/resultDisplay.test.js exp_ranking/web/src/raffle/RaffleResultCard.jsx exp_ranking/web/src/raffle/RaffleCalculatorRoot.jsx
git diff --stat
```

## 9. ロールバック

単一コミットなので `git revert <sha>` で完全に戻る。サーバー・golden・i18n・契約に触れないため、revert 後に再配置が必要な箇所はない。

## 10. 完了報告テンプレ

```
## 実装完了: S13-3

### コミット
<sha> <subject>

### 受け入れ基準の実測値
1. build: 成功 / 失敗
2. npm test: NNNN passed(着手前 1172)
3. S12 の回 3日付 × Tier 1-10: NN/30 一致
4. S13 の回 2日付 × Tier 1-10: NN/20 一致
5. 完備性テスト: 追加した / テスト名
6. raffledAt 欠落・不正: テスト名
7. sortAscendantResultsByTier の既存テスト: 無変更で緑 / 変更した(理由)
8. git diff 行数 = git diff -w 行数: N = N
9. 禁止ファイルの出現: なし / あり(ファイル名)

### 計画と違えた点
(なければ「なし」)

### 申し送り(直さず報告した事項)
(なければ「なし」)
```
