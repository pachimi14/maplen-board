# IMPL_PLAN_SH55 — 形成済みの価格の線を「強化の後」「決め直しの直後」でも出す

## 0. 目的と背景

**成功したときユーザーの何が変わるか**: `#/starforce/discovery/expected` で、形成済みの星を含む範囲(0→22 など)の「誰も強化しなかった場合」の線が、**その日の記録が1点でもあれば常に出る**。

SH-54(LULU-196)は、形成済みの価格が直線規則に 0.1% 以内で合う日だけ線を出し、強化が入った日(unverified)と決め直し後1時間(pending)は線を出さなかった。
ユーザーの体感(2026-12-04):「線が出ないのは機能の意味がない」。本番でも当日は 0→22 に線が出ていない。

統括が実データ(Estella 1032330、☆16・☆17、5日分、15分ビュー)で試算し、ユーザーが「実装に出して」と承認した引き方を実装する。

### 根拠にした実測(DECISION_LOG LULU-195 追記 / LULU-196)

- 形成済みの価格は「現在値に対する割合」ではなく、**その日の最初の値の 1.25%/時 = 日内固定の金額**で下がる。
- 強化で跳ねた後も、☆17 は強化前とまったく同じ金額ペースで下がる。☆16 は約2時間20分だけ速く下がり、その後は強化前とまったく同じ金額ペースに戻る。
- つまり「今日いちばんゆっくりな下がり方」がその日の基準ペースであり、速い区間はその上に一時的に乗るだけ。

### 試算結果(線 ÷ 実測。あらゆる「現在」から、次に強化が入るまでの全時点)

| 日 | 線 ÷ 実測 |
|---|---|
| 強化のない日(12-01〜12-03) | 1.00000〜1.00009 |
| 強化のあった日(12-04)☆17 | 1.00000〜1.00002 |
| 強化のあった日(12-04)☆16 | 1.00000〜1.030(速い区間の間だけ線が高い=保守方向) |
| 観測開始日(11-30)の最初の1点のみ | 0.979〜0.986(2点目以降 1.00000) |

## 0-1. 設計判断(統括が決定済み。実装担当は再検討せず、そのまま実装する)

- **D1 基準ペース(NESO/時)**: 星ごとに
  `base = min( 0.0125 × first.price / (1 − 0.0125 × h_first),  当日の連続2点間の下落ペースの最小値 )`。
  - 「当日の点」= 最新点と同じ UTC 日で、最新点以前の点のうち、**最新点から遡って連続して** `steps[index] === "C"` かつ価格が正の有限値である点(途中で D の点に当たったらそこで打ち切る)。
  - `first` はその列の最初の点、`h_first` は 00:00 UTC からの時間。
  - 下落ペース = `(p_i − p_{i+1}) / Δh`。**`p_{i+1} < p_i` の組だけ**を使う(上昇=強化、横ばいは無視)。
  - 点が1つだけなら第1項のみ。
- **D2 投影**: 形成済みの星は `max(最新実測値 − base × 経過時間, PRICE_FLOOR)`。D の星は従来どおり ×0.99/分。
- **D3 線を出さない条件**: `missing`(従来どおり)だけ。**`unverified` と `pending` は廃止**。
- **D4 横軸・表**: SH-54 のまま(C を含む範囲は次の 00:00 UTC ちょうどまで。表は +1h/+3h/+6h のうち決め直し前のもの+「決め直しの直前」行。下限値の行は出さない)。
- **D5 期待値の数式は足さない**: 価格ベクトルを投影し、既存の `buildExpectedSeries` / `computeCurrentExpected` を無改造で通す(SH-54 と同じ)。
- **D6 キューブ節は対象外**: 形成済みのキューブ価格の規則は未測定。`unavailableCube` の表示は変えない。
- **D7 受け入れた残リスク(ユーザー承認済み、実装で防がない)**: 決め直しから当日最初の記録までに大きな強化が入ると、第1項が過大になる。2点目以降は第2項で直るが、☆16 型の速い区間の間は直らず、線が実際より安く出る(試算: 翌 00:00 UTC で最大約10%、最長約2時間半)。実データでは未発生。

## 1. スコープ

### 1-1. `exp_ranking/web/src/sfhistory/discovery/domain/decayProjection.js`(+ テスト)

- 追加: `formedDayBase(points, index)` → 基準ペース(NESO/時、正の有限値)または `null`(最新点が C でない・価格が不正など)。D1 の出所と根拠をコメントに書く(LULU-195 追記・LULU-197)。
- `classifyProjection(points, indices)`: mode は `"missing" | "formed" | "forming"`。`formed`(C の添字)と、星ごとの基準ペースの対応(名前は `bases` を推奨)を返す。`formedDayBase` が `null` の C は `missing` 扱い。
- `projectPricesAt` / `buildProjectedPoints`: 第2引数を基準ペースの対応に変え、D2 の式にする。
- 削除: `formedDayOpen`、`formedDaySpanMinutes`、`FORMED_RULE_TOLERANCE`、`FORMED_RULE_MIN_SPAN_MINUTES`、`unverified` / `pending` / `opens`(使用箇所は `DiscoveryRoot.jsx` とテストのみ。確認済み)。
- `FORMED_DROP_PER_HOUR = 0.0125`、`nextUtcMidnight`、`starRangesFromIndices`、SH-53 の全エクスポートは変えない。

### 1-2. `exp_ranking/web/src/sfhistory/discovery/DiscoveryRoot.jsx`

- `buildSfProjection` から `unverified` / `pending` の分岐を削除し、新しい対応を渡す。
- 強化費の節の `ProjectionBlock` から `unavailableKey` の切り替えを削除(強化費の節では unavailable が起きなくなる)。`ProjectionBlock` 自体の `unavailableKey` / `unavailableVars` はキューブ節が使うので残す。

### 1-3. i18n(6ロケール同時)

- **削除**: `sfhistoryDiscovery.projection.unavailable`、`sfhistoryDiscovery.projection.pending`(参照が無くなることを grep で確認してから)。
- **変更**: `sfhistoryDiscovery.projection.noteFormed`(プレースホルダは `{{ranges}}` と `{{timestamp}}` のまま)。
  - ja: 「価格形成中の価格は1分ごとに1%ずつ、形成済みの価格({{ranges}})は今日これまでの下がり幅(1時間ごとにその日の最初の値の約1.25%)で下がるものとして線を引いています。誰かが強化すると価格は上がるため、実際の価格はこの線より高くなることがあります。強化の直後は、この線より速く下がることがあります。形成済みの価格は {{timestamp}} に決め直されるため、線はそこまでです。」
  - en: "Prices still forming fall 1% every minute; formed prices ({{ranges}}) are drawn at the pace seen so far today (each hour, about 1.25% of their value at the start of the day). If anyone enhances, the price goes up, so the real price can end up above this line. Right after an enhancement, the price can fall faster than this line. Formed prices are re-set at {{timestamp}}, so the line stops there."
  - es / th / vi / zh-TW: 既存の用語に合わせて同じ内容を訳す。
- 禁止(全ロケール): 予想・予測・forecast・prediction 相当の語、「この線より下がらない」の断定。
- `unavailableCube`、`note`、`title`、`after`、`beforeReset`、`toFloor` は変えない。

### 1-4. 触らないもの(1文字も変えない)

`domain/series.js`、`starforce.js`、サーバ(`server/**`)、bot、キューブ節の挙動、全帯 D の範囲(0→15 など)の表示値。

## 2. 変わってよいもの・いけないもの

| 変わってよい | 変わってはいけない |
|---|---|
| 形成済みを含む範囲で、強化後・決め直し直後にも線と表が出る | 全帯 D の範囲の線・表の値(SH-53) |
| `noteFormed` の文言、`unavailable` / `pending` キーの削除 | キューブ節の表示・文言 |
| SH-54 の検証系ヘルパとそのテストの削除・置き換え | 強化のない日の投影値(SH-54 の基準値と一致すること) |
| | 通信本数(5本)、新規依存なし |

## 3. 受け入れ基準(数値。実装担当が実測し、報告に数値を書く)

基準系列はすべて `steps = "C"`(1帯)、15分刻み、UTC の同一日。テストは下の**手計算の値**で作る(実装の式を写さない)。

| # | 基準 |
|---|---|
| 1 | **系列A(強化なし)**: `p(h) = 1,200,000 × (1 − 0.0125h)`、点 00:14(1,196,500)〜12:14(1,016,500)。`formedDayBase` = **15,000 ± 0.01**。12:14 からの投影が +60分 **1,001,500** / +180分 **971,500** / +360分 **926,500** / +706分(00:00 UTC)**840,000**(各 ±0.01)。SH-54 の基準値と同じ |
| 2 | **系列A の点 00:14 のみ(1点)**: mode **formed**、base = **15,000 ± 0.01**(SH-54 では pending だった) |
| 3 | **系列B(日中に強化、☆17 型)**: 00:14 1,196,500 / 00:29 1,192,750 / 00:44 1,189,000 / 00:59 1,185,250 / 01:14 1,181,500 / 01:29 1,360,000 / 01:44 1,356,250 / 01:59 1,352,500。mode **formed**(SH-54 では unverified)、base = **15,000 ± 0.01**。01:59 からの投影が +60分 **1,337,500**、00:00 UTC(+1,321分)**1,022,250** |
| 4 | **系列C(強化後に速い区間、☆16 型)**: 系列B の 01:29 以降を 1,600,000 / 01:44 1,591,500 / 01:59 1,583,000 に置き換え(強化後 34,000/時)。base = **15,000 ± 0.01**(速い区間に引きずられない)。01:59 から +60分 **1,568,000**、00:00 UTC **1,252,750** |
| 5 | **系列D(最初の記録より前に強化、残リスクの確認)**: 00:14 1,377,511.25 / 00:29 1,373,761.25 / 00:44 1,370,011.25。点 00:14 のみでは base = **17,269.26 ± 0.01**(過大。D7 の既知の残リスクとして、この値をテストに明記)。点 00:14・00:29 の2点では base = **15,000 ± 0.01**(直る) |
| 6 | 当日の途中で D → C に変わった帯: C になってからの点だけで base を出す(D の点は使わない)。最新点が D なら従来どおり D として ×0.99/分 |
| 7 | 上昇だけ・横ばいだけの組は下落ペースに数えない(例: 2点で価格が上がっていれば第1項のみ) |
| 8 | 全帯 D の範囲では `classifyProjection` が `forming` を返し、SH-53 の関数の戻り値が変わらない(既存テストがそのまま通る) |
| 9 | 6ロケールで `projection.unavailable` と `projection.pending` が無く、`noteFormed` のプレースホルダが `{{ranges}}`・`{{timestamp}}` のみ、キー集合が6言語一致。禁止語 0 件 |
| 10 | `src` 内に `unverified`・`pending`・`formedDayOpen`・`formedDaySpanMinutes`・`FORMED_RULE_` への参照が残っていない(grep 0 件。別機能の同名語があれば報告) |
| 11 | `npx vitest run` 全緑、`npm run build` 成功 |

画面の確認(本番実データのフィクスチャでの答え合わせ)は**統括が検収で行う**。実装担当はブラウザ確認をしなくてよい。

## 4. 停止条件(該当したら手を止めて、選択肢付きで報告する。自分で基準を緩めない)

1. §1-4 のファイルを変えないと実現できない。
2. 受け入れ基準の数値が計算と合わない(統括の算術ミスの可能性。勝手に直さず報告)。
3. 全帯 D の範囲、またはキューブ節の表示値が変わってしまう。
4. `unavailable` / `pending` キーや削除対象のヘルパに、想定外の参照がある。
5. 既存テストのうち、SH-54 の検証系(unverified / pending / formedDayOpen)以外が落ちる。
6. 新規 npm 依存・サーバ変更・通信追加が必要になった。

## 5. コミット分割(2本。それぞれ単独で revert 可能)

1. `feat(web): day-base pace for formed prices (SH-55 1/2)` — `formedDayBase` とそのテストの追加のみ。**既存の挙動は変えない**。
2. `feat(web): always draw the formed-price line at the day's base pace (SH-55 2/2)` — `classifyProjection` / `projectPricesAt` / `buildProjectedPoints` の切り替え、SH-54 の検証系の削除、`DiscoveryRoot.jsx`、6ロケール。

`git add -A` 禁止。触ったファイルのみ個別 add、`git diff -w` で実質差分確認。`docs/` と `docs/SPEC_RAFFLE_CALCULATOR.md` は含めない。push・PR はしない(ユーザー専権)。コミット末尾に `Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>`。

## 6. 検証コマンド

```
cd exp_ranking/web && npx vitest run
cd exp_ranking/web && npm run build
git diff -w --stat HEAD~2 HEAD
```

## 7. ロールバック

コミット2を revert すれば SH-54 の表示(検証に通った日だけ線を出す)に戻る。コミット1は未使用のヘルパとテストだけになるので残しても無害。サーバ・データの変更なし。

## 8. 完了報告テンプレ

```
## 実装完了: SH-55
### コミット
- <hash> ...
### 受け入れ基準(実測値)
| # | 結果 | 実測値 |
### 計画からの逸脱
### 停止条件への該当
### 4ロケール(ja・en 以外)の訳文
```
