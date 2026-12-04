# IMPL_PLAN_SH54 — 形成済みの価格を含む範囲にも「誰も強化しなかった場合」の線を出す(次の決め直しまで)

状態: 承認済み(ユーザー 2026-12-04「9時までで線を引いてほしい」) / 実装担当: implementer / 関連: LULU-193, LULU-194(SH-53), LULU-195

## 0. 目的と背景

**目的の一文**: `#/starforce/discovery/expected` で、形成済み(`step = C`)の価格を含む範囲(例 0→22)でも「誰も強化しなかった場合」の破線を、**次の 00:00 UTC(09:00 JST)の決め直しまで**描く。

SH-53 の線は形成中(`D`)のルール(×0.99/分)しか知らないため、`C` を1つでも含む範囲では出していない(D2 ゲート)。本番の現状は ☆16・☆17 が `C` で、プリセット 0→17 / 0→21 / 0→22 が全て出ない。

LULU-195 の実測で `C` のルールが分かった:

- **日内は直線**: `p(h) = open × (1 − 0.0125 × h)`。`h` は 00:00 UTC からの時間、`open` は 00:00 UTC の値。3日 × 2帯の直線フィットは残差 0.0000%、傾きは `0.012503/時`。`0.0125`(= 30%/24h)を使った投影と実測の差は +1h で +0.0004% 以下、日末まで +0.0089% 以下(常に正 = 線が実測よりわずかに高い = 保守方向)。
- **毎日 00:00 UTC に決め直される**(規則は未解明)。**00:00 UTC を跨いで外挿してはならない**(決め直しで戻る直前の安値を将来値として見せる非保守方向の誤差になる)。
- **日中に強化が入ると挙動が変わる**(未解明。12-04 の ☆16 は直線にならなかった)。その日は式とのずれが 16〜39% になる(強化の無い日は最大 0.0089%)。

## 0-1. 設計判断(統括が決定済み。実装担当は再検討せず、そのまま実装する)

**D1. `C` の定数は web ドメイン1箇所**。`FORMED_DROP_PER_HOUR = 0.0125` と `FORMED_RULE_TOLERANCE = 0.001` を `decayProjection.js` に置く。出典コメント必須(LULU-195、2026-12-04 実測、フィット値 0.012503・残差 0.0000%、0.0125 での誤差 ≤ +0.0089%、「実測であって推測ではない。1装備・2帯・3日分」)。サーバは持たない。

**D2. `C` の線は「その日のデータが式と一致しているとき」だけ描く(実行時の自己検証)**。最新点と同じ UTC 日の点すべてについて、その日の最初の点から逆算した `open` による式の値と実測の相対差が `FORMED_RULE_TOLERANCE`(0.1%)以内であること。1点でも外れたら、その星は「未検証」で、**その星に依存する範囲は線を出さない**。強化の有無を推定するのではなく、式との一致だけを見る(未解明の挙動を全部この1条件で弾く)。

**D3. 期待値の計算は既存関数を無改造で使う**。未来の価格点 `{ date, prices[25], steps, closed: false }` を作り、既存の `domain/series.js#buildExpectedSeries` / `computeCurrentExpected` に通す。**期待値の数式を新たに書かない**(同期面を増やさない)。期待値が価格ベクトルに対して加法的に線形であることは統括が実測済み(C分 + D分 = 全体、相対誤差 1.8e-16)。

**D4. 未来の価格の作り方(1価格ずつ)**。最新点の時刻を t0、Δ分後について:
- `steps[i] === "D"` → `projectedValue(price, Δ分)`(既存。×0.99^分、床 1e-06)
- `steps[i] === "C"` かつ検証済み → `price − FORMED_DROP_PER_HOUR × open_i × (Δ分 / 60)`(最新の実測値を起点にする。式の値ではなく実測値に繋ぐ)
- それ以外(`-`・null・未検証の `C`)→ その範囲は投影しない

**D5. 地平**。依存する価格に `C` が1つも無い範囲は **SH-53 と同じ 6時間**(変更なし)。`C` を含む範囲は **次の 00:00 UTC まで**(最新点の UTC 日の翌日 00:00:00Z。最終点はちょうどその時刻 = 決め直しの直前の値)。00:00 UTC を1分でも越える点を作らない。

**D6. 表**。`C` を含む範囲では、+1h / +3h / +6h のうち**決め直し時刻より前のものだけ**と、最後に「決め直しの直前」行(時刻 = 次の 00:00 UTC、値 = 線の最終点と同じ値)。**床到達行は出さない**(`C` があると床に着かない)。`C` を含まない範囲の表は SH-53 のまま。

**D7. SF 節の線と表の計算は1本化する**。`C` を含まない範囲も D4 の「1価格ずつ」で計算する(全体スケール方式と相対差 1e-9 以内で一致することをテストで示す)。キューブ節は一切変えない。

**D8. 同じ隠しルート。新ルート・通信追加なし**。必要なデータは既に取得済みの `price-history` の `points` だけ。

## 1. スコープ

### 1-1. `exp_ranking/web/src/sfhistory/discovery/domain/decayProjection.js`(+ テスト)に追加

既存の export は**変更しない**(キューブ節が使っている)。追加する純粋関数(名前は目安。責務は固定):

- `FORMED_DROP_PER_HOUR` / `FORMED_RULE_TOLERANCE`(D1)
- `nextUtcMidnight(isoDate)` → その UTC 日の翌日 `00:00:00Z` の ISO 文字列
- `formedDayOpen(points, index)` → 最新点と同じ UTC 日の点だけを見て、全点で `steps[index] === "C"` かつ価格が正の有限値、かつ式との相対差が全点 ≤ `FORMED_RULE_TOLERANCE` なら `open`(数値)を返す。そうでなければ `null`。`open = 最初の点の価格 / (1 − FORMED_DROP_PER_HOUR × その点の h)`
- `classifyProjection(points, indices)` → `{ mode, formed, unverified, opens }`
  - `mode`: `"forming"`(全て `D`)/ `"formed"`(`C` を含み、`C` は全て検証済み。`D` が0個でもよい)/ `"unverified"`(検証に通らない `C` がある)/ `"missing"`(範囲外・`-`・null がある。`unverified` より優先)
  - `formed` / `unverified`: 該当する index の配列(昇順)。`opens`: `{ [index]: open }`
- `projectPricesAt(lastPoint, opens, minutes)` → D4 の価格配列(依存しない index はそのまま通してよい)
- `buildProjectedPoints(lastPoint, opens, { stepMinutes, horizonMinutes, untilIso })` → `[{ date, prices, steps, closed: false }]`。先頭は最新点そのもの(Δ0)。`untilIso` があればそこまで(`stepMinutes` 刻み + 最後にちょうど `untilIso` の点)、無ければ `horizonMinutes` まで
- `starRangesFromIndices(indices)` → `[{ startStar, endStar }]`(☆ = index + 1、連続をまとめる。`formatFormingBandRanges` が受け取る形)

### 1-2. `DiscoveryRoot.jsx`

- SF 節の `historyProjectable` / `historyProjection` を `classifyProjection` ベースに置き換える。線の行は `buildExpectedSeries(buildProjectedPoints(...), startStar, targetStar)` の結果(`closed: false` はそのまま伝わる)。未来の空行は既存 `buildFutureBlanks`。
- 表の値は `computeCurrentExpected(projectPricesAt(...), startStar, targetStar)`。
- `mode` ごとの表示: `forming` → SH-53 と同じ(注記 `projection.note`・+1h/+3h/+6h・床到達行)。`formed` → 注記 `projection.noteFormed`・D6 の表。`unverified` → `projection.unavailable`({{ranges}} = 未検証の星)。`missing` → 何も出さない。
- キューブ節(`cubeProjection` / `cubeProjectable`)は**変更しない**。

### 1-3. i18n(6ロケール同時)

| キー | 種別 | ja |
|---|---|---|
| `sfhistoryDiscovery.projection.noteFormed` | 新規 | `価格形成中の価格は1分ごとに1%ずつ、形成済みの価格({{ranges}})は1時間ごとにその日の最初の値の1.25%ずつ下がります。誰かが強化すると価格は上がるため、実際の価格はこの線より高くなることがあります。形成済みの価格は {{timestamp}} に決め直されるため、線はそこまでです。` |
| `sfhistoryDiscovery.projection.beforeReset` | 新規 | `決め直しの直前` |
| `sfhistoryDiscovery.projection.unavailable` | **文言変更** | `形成済みの価格({{ranges}})が、直近の決め直し以降、一定の速さで下がっていないため、下落の線は出していません(誰かが強化した後などに起こります)。` |

en の基準訳: noteFormed = `Prices still forming fall 1% every minute; formed prices ({{ranges}}) fall every hour by 1.25% of their value at the start of the day. If anyone enhances, the price goes up, so the real price can end up above this line. Formed prices are re-set at {{timestamp}}, so the line stops there.` / beforeReset = `Just before the re-set` / unavailable = `The formed prices ({{ranges}}) have not been falling at their steady rate since the last re-set, so no decline line is shown (this happens after someone enhances, for example).`

- `{{ranges}}` は既存の `sfhistory.formingBands.range` / `rangeSingle` と `formatFormingBandRanges` で作る(新しい範囲書式を作らない)。`{{timestamp}}` は既存 `formatTimestamp`。
- **禁止語(全ロケール)**: 予想 / 予測 / forecast / prediction と各言語の相当語。「この線より低くならない」に相当する絶対主張も禁止(LULU-194)。
- 既存の `projection.note` / `title` / `after` / `toFloor` は変更しない。

### 1-4. 触らないもの(1文字も変えない)

`SfHistoryChart.jsx` / `domain/chartColumns.js` / `domain/series.js` / `starforce.js` / `discoverySeries.js` / `discoveryCubeSeries.js` / `useHashRoute.js` / `App.jsx` / `server/**` / `exp_ranking/bot/**`。`decayProjection.js` の既存 export のシグネチャと挙動。新規 npm 依存なし。

## 2. 変わってよいもの・いけないもの

- 変わってよい: SF 節で `C` を含む範囲の表示(「出せません」→ 線と表、または新文言の「出せません」)。
- 変わってはいけない: `C` を含まない範囲の線・表の**表示値**(SH-53 と同じ)。キューブ節の全て。ネットワーク要求の本数。`#/starforce/discovery`(expected でない方)の表示。

## 3. 受け入れ基準(数値で。実装担当が実測し、報告に数値を書く)

テスト用の `C` 価格列(以下「基準列」): `open = 1,200,000`、UTC 日 `2026-12-03` の 00:14 から 12:14 まで15分刻み49点、各点 `open × (1 − 0.0125 × h)`(00:14 = 1,196,500 / 06:14 = 1,106,500 / 12:14 = 1,016,500)。

| # | 基準 |
|---|---|
| 1 | `formedDayOpen(基準列, i)` が **1,200,000 ± 1** |
| 2 | 基準列の1点を **+0.05%** ずらしても #1 は数値を返す。**+0.5%** ずらすと `null`。途中から ×1.15 に跳ねた列は `null`。当日の点のどれかが `steps[i] !== "C"` なら `null`。前日の点がどんな値でも結果は変わらない(当日の点だけを見る) |
| 3 | `nextUtcMidnight("2026-12-03T12:14:00Z")` が `"2026-12-04T00:00:00Z"`。`"2026-12-03T23:59:00Z"` も同じ。`"2026-12-04T00:00:00Z"` は `"2026-12-05T00:00:00Z"` |
| 4 | 基準列の最新点(12:14、1,016,500)から `C` の投影値: +60分 **1,001,500** / +180分 **971,500** / +360分 **926,500** / +706分(= 00:00 UTC ちょうど)**840,000**(各 ±1)。同じ点の `D` 価格 20,000 は +60分 **10,943.13** / +360分 **536.66**(±0.01) |
| 5 | `buildProjectedPoints(..., { stepMinutes: 15, untilIso: "2026-12-04T00:00:00Z" })` の最終点の `date` がちょうど `2026-12-04T00:00:00Z`、**それより後の点が0個**、全点 `closed === false`、先頭の `prices` が最新点と一致 |
| 6 | `classifyProjection`: 全 `D` → `forming` / `C` が基準列 → `formed`(`formed` に該当 index、`opens` に 1,200,000±1)/ `C` が跳ねた列 → `unverified` / 依存 index に `-` か null → `missing`(`C` が未検証でも `missing` を返す) |
| 7 | **線形分解との一致(独立な方法)**: `C` と `D` が混ざった価格ベクトルで、`computeCurrentExpected(projectPricesAt(t))` と「`C` だけ残して他を0にしたベクトルの期待値(t 時点)+ `D` だけ残したベクトルの期待値 × 0.99^t」の相対差が **1e-9 未満**。範囲 0→22・0→17・19→25、t = 60 / 180 / 360 分(`D` が床に着かない価格で) |
| 8 | **SH-53 との一致**: 全 `D` の範囲(0→15 を含む3範囲以上)で、1価格ずつの投影による期待値と `projectedValue(現在の期待値, t)` の相対差が **1e-9 未満**(t = 60 / 180 / 360) |
| 9 | `starRangesFromIndices([15, 16])` → `[{ startStar: 16, endStar: 17 }]`、`[15, 17]` → 2範囲、`[]` → `[]` |
| 10 | `npx vitest run` 全緑(既存 1028 件 + 追加分)。`npm run build` 成功 |
| 11 | 6ロケールのキー集合が一致(3キー分。欠落0)。禁止語と絶対主張のヒット0 |
| 12 | `git diff -w` で §1-4 のファイルに差分ゼロ |

ブラウザでの確認(本番実データのフィクスチャでの答え合わせ)は**統括が検収で行う**。実装担当はブラウザ確認をしなくてよい。VPS・本番 API に対する測定もしない。

## 4. 停止条件(該当したら手を止めて、選択肢付きで報告する。自分で基準を緩めない)

1. §1-4 のファイルを変えないと実現できない。
2. `buildExpectedSeries` / `computeCurrentExpected` を無改造で再利用できない(期待値の数式を書き足す必要が出た)。
3. 基準 #7 または #8 が 1e-9 を満たさない(線形性の前提が崩れている)。
4. `C` を含まない範囲で、SH-53 の表示値が変わってしまう。
5. 受け入れ基準の数値そのものが計算と合わない(統括の算術ミスの可能性。勝手に直さず報告)。
6. 既存テストが落ちる(LULU-156 の既知1件 `test_gen_item_list` は bot 側で対象外。調査不要)。
7. 新規 npm 依存・サーバ変更・通信追加が必要になった。

## 5. コミット分割(2本。それぞれ単独で revert 可能にする)

1. `feat(web): formed-price projection helpers (SH-54 1/2)` — `decayProjection.js` + テスト。**UI は変えない(挙動不変)**。
2. `feat(web): draw the no-enhancement line through formed prices until the daily re-set (SH-54 2/2)` — `DiscoveryRoot.jsx` + 6ロケール。

`git add -A` 禁止。触ったファイルのみ個別 add、`git diff -w` で実質差分確認。push・PR・VPS 配置はしない(ユーザー専権)。

## 6. 検証コマンド

```
cd exp_ranking/web && npx vitest run
cd exp_ranking/web && npm run build
git diff -w --stat HEAD~2 HEAD
```

## 7. ロールバック

コミット2を revert すれば表示は SH-53 に戻る(文言キーも戻る)。コミット1は未使用のヘルパとテストだけになるので残しても無害。サーバ・データの変更なし。

## 8. 完了報告テンプレ

```
## 実装完了: SH-54
### コミット
- <hash> ...
### 受け入れ基準(実測値)
| # | 結果 | 実測値 |
### 計画からの逸脱
### 停止条件への該当
### 5ロケール(en 以外)の訳文
```

## 9. 追補(2026-12-04、検収で見つけた P0 と修正)

検収で、D2 の自己検証が**決め直し直後は素通りする**ことが分かった(当日の点が少ないと `open` を検査対象の点から逆算するため。強化後の価格は元の絶対傾きで直線に下がるので、最初の標本より前に強化が入ると約45分間は 0.1% を超えない)。再現(真の open 1,200,000、00:05 に ×1.151): 点 00:14〜00:44 で mode = formed、24:00 の線が実際の 0.947 倍(非保守方向)。

修正(コミット `8950144`): `FORMED_RULE_MIN_SPAN_MINUTES = 60` を追加。当日の最初の点から最新点までが 60 分未満なら、規則に合っていても mode `pending`(線も表も出さず、`projection.pending` を表示)。優先順位は missing > unverified > pending > formed > forming。

| # | 追加の受け入れ基準 | 実測 |
|---|---|---|
| 13 | 上の再現系列で、点 00:14 のみ / 〜00:29 / 〜00:44 が pending、〜00:59 が unverified | 一致(修正前は formed×3) |
| 14 | 強化なしの基準系列(open 1,200,000)で、スパン 45 分が pending、60 分ちょうどが formed(open 誤差 < 0.001%) | 一致 |
| 15 | 既存基準 #1〜#12 がそのまま通る。vitest 全緑、build 成功 | 82 files / 1068 passed、build 成功 |

決定と検収の記録は DECISION_LOG LULU-196。
