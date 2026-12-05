# IMPL_PLAN_SH59 — 新規装備ページ(`#/starforce/discovery`)で強化費の期待値チャートを一般公開する

状態: **承認済み**(2026-12-05。未決だった「キューブ価格の履歴も公開するか」にユーザーが「一緒に公開する」と回答。統括はその前に「この1点が決まれば実装に出せる」と伝えてあり、これをもって実装に出す。**push はしない** — 公開そのものは web の push で起き、それはユーザーの指示を待つ)
前提: **SH-58 の2コミットが検収合格していること**(同じファイルに触るため、SH-58 の後に積む)。SH-58 は 2026-12-05 に検収合格(LULU-204)。前提コミットは `ea0f962` より後の、実装に出す時点の `HEAD`。

## 0. 目的と背景

**成功したとき、ユーザーの何が変わるか**: 新規装備ページを普通に開いた人が、いま URL を知っている人だけが見ている期待値・履歴チャート・「誰も強化しなかった場合」の線と表を見られるようになる。

### ユーザー決定(2026-12-05、原文)

> 現在個人用で公開されている強化チャートについて、既存の新規装備ページで公開することはできる？

> 一般公開を目的としている。

これは 2026-12-04 の決定「公開範囲はurlをしってる人のみ」(IMPL_PLAN_SH51 §11.1)を**置き換える**。

### 現状(統括が実コードで確認済み)

- `#/starforce/discovery` と `#/starforce/discovery/expected` は同じ `DiscoveryRoot`。違いは `App.jsx` が後者にだけ `showExpected` を渡すこと(`App.jsx:108` と `:115`)。
- `showExpected` が切り替えているもの: 期待値の節(現在値・履歴チャート・線・表)と**キューブ価格の履歴の節**の表示、および3本の通信(`price-history`・`cube-price-history`・`reference-price-history`。`shouldLoadPriceHistory` / `shouldLoadCubePriceHistory` で `showExpected === true` のときだけ飛ぶ)。
- 記録が止まった装備(`is_active = 0`)を選ぶと、`price-history` は 404 を返し、画面は「推移を描けるだけの価格記録がまだありません。」を出す(`DiscoveryRoot.jsx` の `notFound` 分岐。エラー表示ではない)。
- 3本の API は今も認証なしで誰でも取れる。公開で変わるのはデータの見え方ではなく、普通に開いた人の画面に出るかどうかと、通信の本数。
- ナビゲーションの「新規装備」タブは `#/starforce/discovery` を指している(`SfHistoryTabs.jsx`)。

## 0-1. 設計判断(統括が決定済み。実装担当は再検討せず、そのまま実装する)

**D1. `App.jsx` の1行で公開する。`showExpected` の仕組みは消さない。**
`route.name === "starforceDiscovery"` の分岐を `<DiscoveryRoot showExpected />` にする。`showExpected` の prop と `shouldLoad*` の関数は残す(戻すときに1行で済む。使われなくなった仕組みの片付けは、公開が定着してから別の計画にする)。

**D2. `#/starforce/discovery/expected` はそのまま残す。**
すでに URL を渡した相手のリンクを切らないため。公開後は2つの URL が同じ画面になる。転送や正規化は足さない。

**D3. キューブ価格の履歴も一緒に公開する(ユーザー決定 2026-12-05、原文「一緒に公開する」)。**
同じ `showExpected` で切り替わっているため、分けない限り一緒に出る。

**D4. 期待値の下に「現在の価格のまま強化できた場合の金額」と1行書く(§0-2 の2)。**
期待値は記録された現在の価格で最後まで叩けた場合の計算だが、実際には叩くと価格が上がる(形成済みの星はその日の最初の値の 1.5 倍まで。形成中の星は叩いた次の更新で数十万以上に上がる — LULU-202)。一般の閲覧者には、実際より安く見える側の食い違いになる。場所は SH-58 の注記(`noteNoStarCatch`)の次の行、同じ見た目。キーは `sfhistoryDiscovery.history.noteCurrentPrices`。

| ロケール | 文言 |
|---|---|
| ja | 現在の価格のまま最後まで強化できた場合の金額です。強化すると価格は上がるため、実際に払う額はこれより多くなることがあります。 |
| en | This is the cost if every attempt were made at the current prices. Enhancing raises the prices, so the amount you actually pay can be higher. |
| es | Es el coste si todos los intentos se hicieran a los precios actuales. Mejorar sube los precios, así que lo que pagues realmente puede ser mayor. |
| th | เป็นค่าใช้จ่ายในกรณีที่ตีบวกทุกครั้งด้วยราคาปัจจุบัน การตีบวกทำให้ราคาสูงขึ้น ค่าใช้จ่ายจริงจึงอาจมากกว่านี้ |
| vi | Đây là chi phí nếu mọi lần cường hóa đều theo giá hiện tại. Cường hóa làm giá tăng, nên số tiền thực trả có thể cao hơn. |
| zh-TW | 這是以目前價格完成所有強化時的金額。強化會讓價格上升,實際支付的金額可能更高。 |

「強化」の訳語は、各ロケールの既存の `sfhistoryDiscovery.projection.note` に合わせてある(es mejorar / th ตีบวก / vi cường hóa / zh-TW 強化)。

## 0-2. ユーザーに確認した点(決着済み)

1. **キューブ価格の履歴も公開するか** → 「一緒に公開する」(2026-12-05)。切り替えは分けない。
2. **D4 の注記を入れるか** → 入れる。統括の提案で、ユーザーには文言を示して「不要なら外す」と2回伝え、外す指示は出ていない。あとで不要になった場合はコミット1だけを revert すれば外れる。

## 0-3. 本計画に含めないもの

- サーバー・API の変更(キャッシュ、アクセス制限、レート制限)。閲覧者が増えたときの負荷は未測定で、公開後に見る(§7)。
- `showExpected` の仕組みの片付け、`/expected` の転送。
- zh-TW の「目前價格」(期待値のカードの見出しが「現在の価格」になっている既知の不具合、LULU-193 のバックログ)。通常装備ページと共有の文言なので別件。
- 全部が形成中の範囲で「下限値に着く時刻」が出る件(LULU-199 のバックログ)。
- OG 画像・検索向けの対応。

## 1. スコープ

web のみ。サーバー・bot・ワークフローには触れない。新しい npm 依存なし。

| ファイル | 変更 |
|---|---|
| `exp_ranking/web/src/App.jsx` | `starforceDiscovery` の分岐に `showExpected` を渡す(1行)+ その上のコメント |
| `exp_ranking/web/src/sfhistory/discovery/DiscoveryRoot.jsx` | 注記1行(D4)。「`/expected` でだけ通信する」と書いてあるコメントの更新 |
| `exp_ranking/web/src/sfhistory/discovery/domain/discoverySeries.js`・`discoveryCubeSeries.js` | コメントの更新のみ(関数の中身は変えない) |
| `exp_ranking/web/src/i18n/locales/{ja,en,es,th,vi,zh-TW}.json` | キー1つずつ |

## 2. 変わってよいもの・いけないもの

**変わってよい**: `#/starforce/discovery` に期待値の節とキューブ価格の履歴の節が出ること、その通信が飛ぶこと。期待値の節の注記が1行増えること(両方の URL で)。

**変わってはいけない**:
- 期待値・線・表の**数字**(SH-58 完了時点と同じ)
- `#/starforce`、`#/starforce/cube-prices`、ランキング側の全ページ
- `#/starforce/discovery/expected` の表示(注記1行が増える以外)
- `shouldLoadPriceHistory` / `shouldLoadCubePriceHistory` の中身とそのテスト
- API・DB・v2シャード・localStorage キー・ハッシュルートの一覧(`useHashRoute.js` は差分ゼロ)

## 3. 受け入れ基準(数値。実装担当が実測し、報告に数値を書く)

1. **公開されている**: ローカルで `#/starforce/discovery` を新しく開き、参照装備のある装備(Estella Earrings 1032330)を選んだとき、`price-history`・`cube-price-history`・`reference-price-history` への通信がそれぞれ**ちょうど1本**(重複なし)。参照装備の無い装備でも3本とも1本ずつ(`reference-price-history` は `reference: null` を返す。SH-57 からの挙動)。**【訂正 2026-12-05】** 当初ここに「参照装備の無い装備では `reference-price-history` が 0 本」と書いたのは統括の誤り。画面は装備を選ぶたびに1本投げ、参照装備の有無はサーバーの応答で知る作りで、本計画はそこを変えていない(LULU-206)。
2. **2つの URL が同じ画面**: 同じ装備・同じ範囲で、`#/starforce/discovery` と `#/starforce/discovery/expected` の `main` の `innerText` が一致。
3. **数字が変わらない**: 同じ fixture で、公開前(前提コミット)の `/expected` と、公開後の `/discovery` の「現在の期待値」と表の全行が一致(値を報告に書く)。
4. **記録が止まった装備**: `price-history` が 404 の装備を選ぶと、「推移を描けるだけの価格記録がまだありません。」が出て、赤・黄色のエラー文は出ない。コンソールに例外が出ない。
5. **注記**: 見出しの下に SH-58 の注記、その次に D4 の注記が出る(両方の URL で)。
6. **i18n**: 6ロケールすべてに `sfhistoryDiscovery.history.noteCurrentPrices` があり、キー総数が各 692(SH-58 後の 691 + 1)。
7. **差分ゼロの確認**: `git diff --stat <前提コミット>..HEAD -- exp_ranking/web/src/board exp_ranking/web/src/sfhistory/domain exp_ranking/web/src/sfhistory/starforce.js exp_ranking/web/src/sfhistory/discovery/domain/decayProjection.js exp_ranking/web/src/sfhistory/discovery/domain/sfProjection.js server exp_ranking/bot` が空。`discoverySeries.js`・`discoveryCubeSeries.js` の差分はコメント行だけ。
8. `npx vitest run` 全緑(件数を報告。既存テストの書き換えは 0 件のはず)、`npm run build` 成功、`git diff -w --stat` と `git diff --stat` が一致。

## 4. 停止条件(該当したら手を止めて、選択肢付きで報告する。自分で基準を緩めない)

1. 既存テストを書き換えないと緑にならない。
2. `showExpected` 以外に、`/expected` でだけ動くようにしている箇所が見つかった(`route.name` を直接見ている等)。
3. 基準1で通信が重複する、または基準2で2つの URL の画面が一致しない。
4. 基準3で数字が変わる。
5. `App.jsx` の1行とコメント以外の変更をしないと公開できない。

## 5. コミット分割(2本。それぞれ単独で revert 可能)

1. `feat(web): say the expected cost assumes current prices (SH-59 1/2)` — `DiscoveryRoot.jsx` の注記 + 6ロケール。この時点で見えるのは `/expected` だけ。基準5・6。
2. `feat(web): show the expected-cost charts on the new-equipment page (SH-59 2/2)` — `App.jsx` の1行 + コメントの更新。**公開そのもの。最後に置く**。基準1〜4・7・8。

`git add -A` は使わない。触ったファイルだけを個別に add する。push はしない。

## 6. 検証コマンド

```
cd exp_ranking/web
npx vitest run
npm run build
git diff -w --stat <前提コミット>..HEAD
# ローカル画面(基準1〜5)。SH-57・58 と同じ起動方法:
#   $env:SF_HISTORY_DB_PATH=<fixture>; $env:SF_HISTORY_ALLOWED_ORIGINS="http://localhost:5173"
#   python -m uvicorn app:app --host 127.0.0.1 --port 8791      (server/sf-history で)
#   $env:VITE_SF_HISTORY_API_BASE="http://127.0.0.1:8791"; npx vite --port 5173 --strictPort
```

## 7. ロールバックと、公開後に見ること

- **戻し方**: コミット2を revert すると、チャートは再び `/expected` だけになる(1行)。コミット1は残してよい。
- **配置の順序**: サーバー(SH-57 の参照装備の記録)→ web。web を push した時点で公開になる。push はユーザーの指示を待つ。
- **公開後に見ること**: ①LULU-201 の (a)(b)(決め直し後の線の値と実際の開始値の比較、参照装備の記録が取れていること) ②VPS の `sf-history.service` の応答時間と CPU。3本の API にはキャッシュもレート制限も無く、装備を選ぶたびに `price-history`(圧縮後 18〜30 KB)などが飛ぶ。問題が出たら別の計画で対処する。

## 8. 完了報告テンプレ

```
## 実装完了: SH-59
### コミット
### 受け入れ基準(実測値。1〜8 を番号順に)
### 計画からの逸脱
### 停止条件への該当
```
