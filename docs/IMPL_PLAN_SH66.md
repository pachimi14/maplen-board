# IMPL_PLAN_SH66 — 装備をセットからたどって選ぶ(SF タブ / Cube タブ)

状態: **承認済み**(2026-12-10 ユーザー「出して確認して」。LULU-231。形は「推奨の形で進めて」= セット → 装備の2段、検索欄は残す。LULU-228)
ベース: SH-64 のブランチ `feat/sf-list-add-4` の先頭 `c937cca`(一覧 38 件。SH-64 が main に入る前でも着手できるよう、その上に積む。LULU-231)
作業場所: 別の git worktree、ブランチ `feat/sf-equipment-set-picker`

## 0. 目的(一文)

装備の名前を知らなくても、セットのボタン → 装備のボタンの2クリックで、見たい装備にたどり着けるようにする(経験値ランキングの職業絞り込みと同じ見た目)。

## 1. 確認済みの事実(2026-12-10)

- `/sf-history/equipment` の各装備は `itemId`・`itemName`・`aliasItemIds`・`maxStar`・`aliases` だけで、分類を持たない。
- 公式のアイテムグループ(レベル帯・セット・部位)は 38 装備すべてについて分かっている(公式の一覧 API の控え、取得 2026-12-10T03:02Z)。1 装備が複数グループにまたがる例は 0。
- 38 装備は 9 セットに分かれる: Arcane Umbra 7 / Boss Accessory 6 / AbsoLab 5 / Pitched Boss 5 / Cygnus 4 / Royal Von Leon 4 / Root Abyss 3 / Twilight Mark 3 / Normal 1。
- 今の選択欄(`EquipmentSelector.jsx`)は検索の候補を 30 件までしか並べない。SF タブと Cube タブが同じ部品を使う。
- 職業絞り込みの見た目は `components/RankingControls.jsx` の 107〜139 行(小さいボタンの列、選択中は `variant="default"`、2段目は左に線)。

## 2. 設計

### 2-1 分類の正は一覧ファイル(サーバー)

`server/sf-history/data/sf_history_items.json` の各エントリに `group` を足し、`/equipment` がそのまま配る。web に分類の写しは持たない。

```json
"group": {"equipLevelType": "RANGE_200_TO_209", "equipType": "BOSS_ARCANE_UMBRA_SET", "equipPartType": "WEAPON"}
```

値は公式 API の表記のまま(§8 の表)。`/equipment` は `group` が無いエントリには `null` を返す。

### 2-2 web の並べ方(純粋関数 `domain/equipmentGroups.js`、新規)

- `buildEquipmentSets(items)` → `[{ setKey, label, items: [...] }]`
- セットの並び: そのセットで一番高いレベル帯の下限(`RANGE_200_TO_209` → 200)の高い順、同じなら表示名の昇順
  → Arcane Umbra / Pitched Boss / AbsoLab / Boss Accessory / Twilight Mark / Root Abyss / Cygnus / Normal / Royal Von Leon
- セット内の装備の並び: レベル帯の下限の高い順、同じなら `itemName` の昇順
- セットの表示名(全言語共通の英語。装備名と同じ扱いで、ロケールには入れない):

| `equipType` | 表示名 |
|---|---|
| `BOSS_ARCANE_UMBRA_SET` | Arcane Umbra |
| `BOSS_PITCHED_BOSS_SET` | Pitched Boss |
| `BOSS_ABSOLAB_SET` | AbsoLab |
| `BOSS_BOSS_ACCESSORY_SET` | Boss Accessory |
| `NORMAL_TWILIGHT_MARK` | Twilight Mark |
| `BOSS_ROOT_ABYSS_SET` | Root Abyss |
| `BOSS_CYGNUS_SET` | Cygnus |
| `NORMAL` | Normal |
| `BOSS_ROYAL_VON_LEON_SET` | Royal Von Leon |

  表に無い値が来たら、その値の `_` を空白にして出す(隠さない)。
- `group` が `null` の装備はどのセットにも入れない(検索でだけ選べる)。全装備が `null` なら空配列を返す。

### 2-3 画面(`components/EquipmentSetPicker.jsx`、新規)

- 1段目: ラベル「セット」+ セットのボタン。**表示中のセット**を強調
- 2段目(左に線): 表示中のセットの装備のボタン(文字は `itemName`)。**選択中の装備**を強調
- 最初に表示するセット = 選択中の装備が属するセット
- セットのボタンを押す → 2段目が変わるだけ(選択中の装備・チャート・通信は変わらない)
- 装備のボタンを押す → 検索欄でその装備(代表)を選んだときと同じ処理(`handleSelectEquipment` に同じ形の候補を渡す)
- 検索欄で装備を選ぶ → 表示中のセットが、その装備のセットに切り替わる
- `buildEquipmentSets` が空配列のとき、この部品は何も描かない(今の画面のまま)
- 置き場所: SF タブ・Cube タブとも、今の操作欄(検索欄などの行)のすぐ上に、横幅いっぱいで置く。検索欄は今のまま残す
- 新しい文言は 1 つ: `sfhistory.equipment.setLabel`(6 ロケール。ja「セット」/ en「Set」/ es「Set」/ th「เซ็ต」/ vi「Bộ」/ zh-TW「套裝」)
- localStorage は使わない。新しい npm 依存は足さない

## 3. スコープ

### 変えてよいもの

| ファイル | 内容 |
|---|---|
| `server/sf-history/data/sf_history_items.json` | 38 エントリそれぞれに `group` を足す(§8 の表どおり。ほかの項目は変えない) |
| `server/sf-history/app.py` | `equipment()` の各装備に `"group": item.get("group")` を足す(この1か所だけ) |
| `server/sf-history/contract/response_fields.json` | `equipment.item` に `group` を足す |
| `server/sf-history/tests/test_items_snapshot.py` | 全エントリが `group` の 3 項目(空でない文字列)を持つ / セットごとの件数が §1 のとおり |
| `server/sf-history/tests/`(`equipment` を検査している既存ファイル) | `group` がそのまま配られる / 無いエントリは `null` |
| `exp_ranking/web/src/sfhistory/integrations/sfHistorySource.js`(+テスト) | 装備の正規化で `group` を保つ(3 項目がそろった文字列でなければ `null`) |
| `exp_ranking/web/src/sfhistory/domain/equipmentGroups.js`(+テスト、新規) | §2-2 |
| `exp_ranking/web/src/sfhistory/components/EquipmentSetPicker.jsx`(新規) | §2-3 |
| `exp_ranking/web/src/sfhistory/SfHistoryRoot.jsx`・`CubePricesRoot.jsx` | 部品を置く、検索で選んだときにセットを追随させる |
| `exp_ranking/web/src/sfhistory/sfhistory.css` | 必要なら余白だけ |
| `exp_ranking/web/src/i18n/locales/*.json`(6 つ) | 文言 1 つ |

### 変えてはいけないもの

- `EquipmentSelector.jsx`・`equipmentSearch.js`(検索の挙動は変えない)
- 価格・期待値・チャートの計算(`domain/series.js`・`viewModel.js`・`starforce.js`・`starforceRevamp.js`)と通信の本数
- `sfhistory/discovery/`(新規装備ページ)
- サーバーの `scripts/`・`db.py`・`schema.sql`、`app.py` の `equipment()` 以外
- `gen_item_list.py` を実行しない

## 4. 受け入れ基準(数値)

1. `/equipment`(テスト)と一覧ファイル: 38 件すべてに `group`、セットごとの件数が 7 / 6 / 5 / 5 / 4 / 4 / 3 / 3 / 1。一覧の `group` 以外の項目は変更前と完全一致(検収で機械比較)
2. `buildEquipmentSets`: 38 件の入力で 9 セット、並びが §2-2 のとおり、全セットの装備数の合計が 38、同じ装備が 2 度出ない。`group` が `null` の装備を混ぜると、その装備だけ出ない。全部 `null` なら `[]`
3. web: `npx vitest run` が全部通る(件数は増えるだけ)、`npm run build` が成功
4. サーバー: `python -m pytest` の結果が、新規ぶんを除いて変更前と同じ
5. 画面(統括がローカルで確認): セット 9 個 / Arcane Umbra を押すと装備 7 個 / 装備を押すとチャート・現在値・1段ごとの表がその装備に変わり、通信は検索で選んだときと同じ種類・本数 / セットを押しただけでは通信 0 本 / 検索で別セットの装備を選ぶと表示中のセットが切り替わる / Cube タブでも同じ / 幅 375px で部品が横にはみ出さない / コンソールのエラー 0
6. `group` を返さないサーバー(今の本番)につないだとき、部品が出ず、画面が今と同じ
7. 6 ロケールのキー数が同じ(それぞれ +1)
8. `git diff --stat` と `-w --stat` が一致。触ったファイルは §3 の表のものだけ

## 5. コミット(それぞれ単独で取り消せる)

1. サーバー: 一覧の `group` + `/equipment` + 契約ファイル + テスト
2. web: `sfHistorySource.js` の正規化 + `equipmentGroups.js` + テスト(画面は変わらない)
3. web: 部品 + 2 つのタブへの配置 + 文言(画面が変わる)

## 6. 配置

- web とサーバーはどちらが先でもよい(web が先なら部品が出ないだけ、サーバーが先なら項目が増えるだけ)
- サーバー: VPS の一覧と `app.py` を退避してから差し替え、`sf-history.service` を再起動。**SH-65 の修正が入った `app.py` を上書きして消さないこと**(main から配る)
- 実行はユーザーの指示を待つ

## 7. 停止条件

- `handleSelectEquipment` に検索の候補と同じ形を渡すだけでは選択できない(タブ側の状態の持ち方を変える必要がある)
- 一覧の `group` 以外を変えないとテストが通らない
- §3 の表に無いファイルを触る必要が出た

## 8. 分類の表(一覧に足す値)

| itemId | 名前 | equipLevelType | equipType | equipPartType |
|---|---|---|---|---|
| 1003720 | Chaos Von Bon Helmet | RANGE_138_TO_149 | NORMAL | CAP |
| 1003797 | Royal Warrior Helm | RANGE_150_TO_159 | BOSS_ROOT_ABYSS_SET | CAP |
| 1012757 | Twilight Mark | RANGE_138_TO_149 | NORMAL_TWILIGHT_MARK | FOREHEAD |
| 1022232 | Black Bean Mark | RANGE_128_TO_137 | BOSS_BOSS_ACCESSORY_SET | EYE_ACC |
| 1022277 | Papulatus Mark | RANGE_138_TO_149 | BOSS_BOSS_ACCESSORY_SET | EYE_ACC |
| 1032241 | Dea Sidus Earring | RANGE_128_TO_137 | BOSS_BOSS_ACCESSORY_SET | EAR_ACC |
| 1042257 | Eagle Eye Assassin Shirt | RANGE_150_TO_159 | BOSS_ROOT_ABYSS_SET | CLOTHES |
| 1072485 | Lionheart Battle Boots | RANGE_138_TO_149 | BOSS_CYGNUS_SET | SHOES |
| 1072972 | Royal Von Leon Warrior Boots | RANGE_128_TO_137 | BOSS_ROYAL_VON_LEON_SET | SHOES |
| 1073035 | AbsoLab Pirate Shoes | RANGE_160_TO_169 | BOSS_ABSOLAB_SET | SHOES |
| 1073160 | Arcane Umbra Archer Shoes | RANGE_200_TO_209 | BOSS_ARCANE_UMBRA_SET | SHOES |
| 1082297 | Falcon Wing Sentinel Gloves | RANGE_138_TO_149 | BOSS_CYGNUS_SET | GLOVES |
| 1082613 | Royal Von Leon Warrior Hands | RANGE_128_TO_137 | BOSS_ROYAL_VON_LEON_SET | GLOVES |
| 1082637 | AbsoLab Mage Gloves | RANGE_160_TO_169 | BOSS_ABSOLAB_SET | GLOVES |
| 1082698 | Arcane Umbra Thief Gloves | RANGE_200_TO_209 | BOSS_ARCANE_UMBRA_SET | GLOVES |
| 1102276 | Dragon Tail Mage Cape | RANGE_138_TO_149 | BOSS_CYGNUS_SET | CAPE |
| 1102713 | Royal Von Leon Warrior Cape | RANGE_128_TO_137 | BOSS_ROYAL_VON_LEON_SET | CAPE |
| 1102775 | AbsoLab Knight Cape | RANGE_160_TO_169 | BOSS_ABSOLAB_SET | CAPE |
| 1102940 | Arcane Umbra Knight Cape | RANGE_200_TO_209 | BOSS_ARCANE_UMBRA_SET | CAPE |
| 1113313 | Guardian Angel Ring | RANGE_160_TO_169 | BOSS_BOSS_ACCESSORY_SET | RING |
| 1122150 | Dominator Pendant | RANGE_138_TO_149 | BOSS_BOSS_ACCESSORY_SET | PENDANT |
| 1132272 | Golden Clover Belt | RANGE_138_TO_149 | BOSS_BOSS_ACCESSORY_SET | BELT |
| 1152108 | Lionheart Battle Shoulder | RANGE_138_TO_149 | BOSS_CYGNUS_SET | SHOULDER |
| 1152176 | AbsoLab Mage Shoulder | RANGE_160_TO_169 | BOSS_ABSOLAB_SET | SHOULDER |
| 1212102 | Royal Von Leon Glorier | RANGE_128_TO_137 | BOSS_ROYAL_VON_LEON_SET | WEAPON |
| 1212115 | AbsoLab Shining Rod | RANGE_160_TO_169 | BOSS_ABSOLAB_SET | WEAPON |
| 1332225 | Fafnir Damascus | RANGE_150_TO_159 | BOSS_ROOT_ABYSS_SET | WEAPON |
| 1382265 | Arcane Umbra Staff | RANGE_200_TO_209 | BOSS_ARCANE_UMBRA_SET | WEAPON |
| 1012632 | Berserked | RANGE_160_TO_169 | BOSS_PITCHED_BOSS_SET | FOREHEAD |
| 1022278 | Magic Eyepatch | RANGE_160_TO_169 | BOSS_PITCHED_BOSS_SET | EYE_ACC |
| 1132308 | Dreamy Belt | RANGE_200_TO_209 | BOSS_PITCHED_BOSS_SET | BELT |
| 1004811 | Arcane Umbra Thief Hat | RANGE_200_TO_209 | BOSS_ARCANE_UMBRA_SET | CAP |
| 1053064 | Arcane Umbra Mage Suit | RANGE_200_TO_209 | BOSS_ARCANE_UMBRA_SET | CLOTHES |
| 1152199 | Arcane Umbra Thief Shoulder | RANGE_200_TO_209 | BOSS_ARCANE_UMBRA_SET | SHOULDER |
| 1032330 | Estella Earrings | RANGE_160_TO_169 | NORMAL_TWILIGHT_MARK | EAR_ACC |
| 1113306 | Endless Terror | RANGE_200_TO_209 | BOSS_PITCHED_BOSS_SET | RING |
| 1122430 | Source of Suffering | RANGE_160_TO_169 | BOSS_PITCHED_BOSS_SET | PENDANT |
| 1122443 | Daybreak Pendant | RANGE_138_TO_149 | NORMAL_TWILIGHT_MARK | PENDANT |

## 9. ロールバック

コミット 3 を取り消すと部品が消える(画面が元に戻る)。コミット 1 を取り消すと分類が配られなくなり、部品は自動で出なくなる。VPS は退避したファイルを戻して再起動。

## 10. 完了報告テンプレ

- コミット(ハッシュ・件名)/ 触ったファイル / `git diff --stat` と `-w --stat`
- vitest(変更前後の件数)、build、pytest(変更前後)
- §4 の 1〜4・7・8 の結果(5・6 は統括が画面で確認)
- §7 に当たったこと / 計画と違ったこと
