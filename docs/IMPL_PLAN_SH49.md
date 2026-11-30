# IMPL_PLAN_SH49 — 新装備の名簿取得を PC の手動起動スクリプトにする

> 1計画書=1縦切りテーマ(PR-001)。全セクション必須(PR-002)。
> 承認者: ユーザー / 実装: implementer
> 本書は旧 SH49(PC で日次スキャン全体を回す案)を**全面的に置き換える**。決定: LULU-174

## 0. 目的と背景

### 0.1 目的(一文)

装備が追加されたとき、**PC でスクリプトを1回手動起動すれば**、VPS が新装備の価格形成を追跡し始める。PC の常時起動は要らない。

### 0.2 現状(実コードで確認済み)

`scripts/scan_discovery.py` の `run_scan` は1回の実行で3つのことをしている。

| 段階 | 関数 | 上流 | リクエスト数 | VPS から |
|---|---|---|---|---|
| ①グループ一覧 | `fetch_all_groups` | `msu.io/.../stats/enhance-group` | 1〜2 | **403** |
| ②各グループの装備一覧 | `fetch_group_items` | `msu.io/.../stats/enhance-group/items` | 84 | **403** |
| ③各装備の帯の判定 | `fetch_item_steps` | `openapi.msu.io/.../dynamicprice` | 472 | 200 |

- ①②が**名簿**、③が**価格形成の判定**。VPS の日次スキャンは①で 403 になり、③まで到達しない。そのため監視対象グループは最後に成功した時点のまま止まっている
- 5分ポーリング(`poll_discovery.py`)は Open API のみで動いており正常。**本計画では触らない**
- 新しく追加された装備は名簿に載らない限り、5分ポーリングの対象にならない。**価格形成中の値は後から取り直せない**ので、追加から名簿取得までの間のデータは失われる

### 0.3 設計

```
[PC・手動] ops/fetch_discovery_roster.py
   ①② を実行(約85リクエスト・1分未満・API キー不要)
   → 名簿ファイル(JSON)を作る → 前回との差分(追加された装備)を画面に表示
   → ssh(名簿専用の鍵 + forced command)で VPS へ送る
        ↓
[VPS] scripts/ingest_roster.py … 検証して data/discovery_roster.json に置く(原子的に置換)
        ↓
[VPS・timer] scripts/scan_discovery.py --roster data/discovery_roster.json
   ①② を名簿ファイルから読み、③(Open API)だけを実行 → 既存の判定・書き込みはそのまま
        ↓
[VPS・timer] poll_discovery.py(5分・現状のまま)
```

- **名簿の正**: VPS の `data/discovery_roster.json`(PC が最後に送ったもの)。DB のテーブルにはしない(毎回まるごと置き換える全量スナップショットであり、SH50 と `schema.sql` / `db.py` が衝突しない)
- **名簿は「全部そろっているか、送らないか」**: ②が1グループでも失敗したら、PC スクリプトは名簿を作らず非0で終了する。
  理由: `run_scan` は「今回の名簿に居ないグループ」を監視解除する(`deactivate_discovery_groups_not_in`)。欠けた名簿を送ると、次に手動起動するまで**毎回**そのグループが監視から外れ続ける
- **`--roster` を付けない `scan_discovery.py` の挙動は変えない**(従来どおり msu.io から取る)
- 名簿の古さでは止めない。装備追加時だけ更新する設計なので、古いのが通常状態。スキャンは名簿の取得日時をログに出す
- 配送経路は価格用(SH-47)と**鍵も forced command も分ける**。価格の取り込み(`ingest_increment.py`)には触らない

### 0.4 スキャンの頻度

`--roster` 化で VPS のスキャンは Open API だけになる。頻度は timer の設定で、**ユーザー専権**。
推奨は **4時間に1回**(472 × 6 = 2,832 リクエスト/日 = 日次上限の 5.7%)。現行の example は日次。

## 1. スコープ

### 触るファイル

- **新規** `server/sf-history/ops/fetch_discovery_roster.py`(PC 用)+ `ops/fetch_discovery_roster.bat`(ダブルクリック起動。既存 `sf_daily_fetch.bat` と同じ流儀)
- **新規** `server/sf-history/scripts/ingest_roster.py`(VPS 用)
- `server/sf-history/scripts/scan_discovery.py`(`--roster` の追加のみ。`run_scan` に名簿を渡す引数を足す)
- `server/sf-history/tests/test_scan_discovery.py`(追記)+ **新規** テスト2本
- `server/sf-history/deploy/sf-history-discovery-scan.service.example`(`--roster` 付きの ExecStart)/ `.timer.example`(4時間毎の例)
- `server/sf-history/ops/README.md`(手順: 鍵・wrapper・手動起動・即時スキャン)

### 触らないもの

- `scripts/poll_discovery.py` / `discovery.py` / `db.py` / `schema.sql` / `fetcher.py` / `fetch_latest.py`
- `scripts/ingest_increment.py` / `scripts/export_increment.py` / `ops/sf_daily_fetch.py`(価格の経路)
- `app.py` / web 側 / `exp_ranking/**`
- SH50 が追加するファイル(`poll_openapi_prices.py` ほか)

### ユーザー専権(実装担当は手順を書いて依頼する)

1. PC で名簿専用の ssh 鍵を作る
2. VPS に wrapper(`ingest_roster.sh`)を置き、`authorized_keys` に forced command 付きで公開鍵を1行追加する
3. VPS のスキャンの service / timer を `--roster` 付きに差し替える
4. コードの VPS への配置、git push

## 2. 変わってよいもの・いけないもの

### 変わってよい

- VPS のスキャンが名簿を読む場所(msu.io → 名簿ファイル)。`--roster` 指定時のみ
- 名簿が更新されるタイミング(毎日自動 → PC で手動起動したとき)

### 変わってはいけない

- 判定の規則(`discovery.is_monitored` / `steps_consistent` / 代表装備の固定)と、DB への書き込み内容
- `--roster` を付けないときの `scan_discovery.py` の挙動
- 5分ポーリングの挙動
- 価格の配送経路(SH-47)

## 3. 受け入れ基準(数値で)

| # | 基準 | 目標値 | 測定方法 |
|---|---|---|---|
| 1 | 同じ名簿なら同じ結果 | 同一の上流応答に対し、`--roster` 経由と従来経路で、監視グループ・生スナップショットへの書き込みが**完全一致** | 単体テスト(同じ fixture で両経路を回して DB を比較) |
| 2 | 欠けた名簿を送らない | ②が1件でも失敗したとき、名簿ファイルの生成 **0件**・送信 **0回**・終了コード非0 | 単体テスト |
| 3 | 壊れた名簿を置かない | 形式不正の入力で、VPS の名簿ファイルが**変化しない**・終了コード非0 | 単体テスト |
| 4 | 既存テスト | pytest 失敗 **0**(既存の `test_scan_discovery.py` を含む) | `python -m pytest` |
| 5 | 実機(PC) | 実行1回で、グループ数・装備数・**前回から追加された装備の一覧**が表示される。リクエスト ≤ 100、429 が 0件 | ユーザーが実行して確認 |
| 6 | 実機(VPS) | 名簿送信後のスキャンが終了コード0で完了し、追加された装備のグループが監視対象に入る | `scan_runs` と監視グループの SQL |

## 4. 停止条件

- `run_scan` の判定・書き込み部分の変更が必要になった(名簿の受け渡し以外を触る必要が出た)
- `db.py` / `schema.sql` / `discovery.py` / 価格の配送コードの変更が必要になった
- msu.io が PC からも 403 / 429 を返した(回避策を探さず報告)
- ユーザー専権の操作が必要になった(依頼して待つ)

## 5. コミット分割

1. **(挙動不変)** `scan_discovery.py` に `--roster` を追加 + テスト(基準1)。`--roster` なしの挙動は不変
2. **(挙動不変)** `scripts/ingest_roster.py` + テスト(基準3)
3. **(挙動不変)** `ops/fetch_discovery_roster.py` + `.bat` + テスト(基準2)
4. **(ドキュメント)** `deploy/` の example 更新 + `ops/README.md` の手順

## 6. 検証コマンド

```
cd server/sf-history && python -m pytest
cd server/sf-history && python ops/fetch_discovery_roster.py --no-deliver     # PC 実機(名簿取得のみ・送信なし)
cd server/sf-history && python scripts/scan_discovery.py --roster <名簿> --db <tmp>.sqlite   # VPS 側
git diff -w -- <touched files>
```

`--no-deliver` の実機実行は msu.io に約85リクエストを送る。実装担当はテスト(fixture)までとし、**実機実行はユーザーが行う**。

## 7. ロールバック

- VPS のスキャンの service から `--roster` を外せば従来の挙動に戻る(403 で失敗する状態に戻るだけ)
- 名簿ファイルと名簿用の鍵は、消しても価格・5分ポーリングに影響しない
- `scan_discovery.py` の変更は引数の追加のみで、コミット1を単独で revert できる

## 8. 代替案の比較

| 案 | 内容 | 判定 |
|---|---|---|
| **本採用** | PC は名簿だけ(手動)。判定は VPS(Open API) | PC は装備追加時に1分動けばよい |
| 旧 SH49 | PC で日次スキャン全体を回し、監視グループを VPS に送る | **却下**(ユーザー)。PC の毎日稼働が要る。VPS で取れる Open API まで PC に寄せていた |
| 名簿を価格の経路(`ingest_increment.py`)に相乗りさせる | 鍵と wrapper の追加が要らない | **却下**。価格取り込み(全件ロールバック・バックアップ付き)に別の関心事を混ぜる。穴の修復経路を壊す危険がある |
| 名簿を DB のテーブルにする | SQL で見られる | **却下**。全量を毎回置き換えるだけのデータ。SH50 と `schema.sql` / `db.py` が衝突する |

同期面は「PC が作る名簿の形式」と「VPS のスキャンが読む形式」の1つ。検証は基準1(同じ応答から両経路で同じ DB になること)と基準3(形式不正を拒否)。

## 9. 完了報告テンプレ

- 実施コミット(ハッシュ):
- 基準1〜4 の結果:
- 名簿ファイルの形式(キー一覧):
- ユーザーへの依頼事項と手順(鍵 / wrapper / `authorized_keys` / service・timer / 実機実行 / 即時スキャンのコマンド):
- 停止条件に触れた点・計画書と食い違った事実:
