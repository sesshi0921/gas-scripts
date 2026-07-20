# gas-scripts

GAS から GitHub Actions の汎用ワークフローを実行し、一定時間後に Actions の結果を GAS が回収して Gmail の返信メールを送信または下書き作成するためのサンプル実装です。

## 全体像

```mermaid
sequenceDiagram
  autonumber
  participant Gmail
  participant GAS
  participant Sheet as State Spreadsheet
  participant GH as GitHub API
  participant Actions

  GAS->>Gmail: n分ごとに対象ドメイン/定型文の新着を検索
  GAS->>Sheet: Scripts設定とActions状態を参照/更新
  GAS->>GH: repository_dispatch(request_id, script_name, mail info)
  GH->>Actions: gas-dispatch.yml を起動
  Actions->>Actions: actions-scripts/runner.py が指定スクリプトを実行
  Actions->>GH: gas-result-{request_id}/result.json をArtifact保存
  GAS->>GH: m分後以降にArtifactを検索/取得
  GAS->>Gmail: result.jsonから返信本文を生成し送信または下書き作成
  GAS->>Sheet: ステータスを sent/draft_created/error に更新
```

## リポジトリ構成

```text
.github/workflows/gas-dispatch.yml      # GASから叩く汎用GitHub Actionsワークフロー
actions-scripts/
  action_interface.py                   # 実行スクリプト共通インターフェース
  runner.py                             # script_nameから実装をロードし result.json を出力
  scripts/
    guid_generator.py                   # GUIDを生成するサンプル
    tongue_twister.py                   # 早口言葉をランダム出力するサンプル
    concatinate_excel_A_B.py            # A/B列からC列を作るExcel処理ロジック
  data/tongue_twisters.json             # 早口言葉100個
gas/
  appsscript.json                       # Apps Script manifest
  *.gs                                  # GAS側ソース
```

## GitHub Actions 側

### 起動方式

GAS は次の GitHub REST API を `POST` します。

```text
POST /repos/{owner}/{repo}/dispatches
{
  "event_type": "gas-run-script",
  "client_payload": {
    "request_id": "GAS generated UUID",
    "script": "guid_generator",
    "script_key": "guid_example",
    "message_id": "...",
    "thread_id": "..."
  }
}
```

`repository_dispatch` API は GET クエリだけではなく、PAT を `Authorization` ヘッダーに入れた POST が必要です。この実装では PAT を URL クエリに載せず、GAS の Script Properties に保存します。

### スクリプト追加方法

1. `actions-scripts/scripts/{script_name}.py` を作成する
2. `Script(ActionScript)` クラスを定義する
3. `run(context)` で JSON シリアライズ可能な `dict` を返す
4. GAS の `Scripts` シートの `script_name` に `{script_name}` を登録する

例:

```python
from action_interface import ActionScript, ScriptContext

class Script(ActionScript):
    def run(self, context: ScriptContext):
        return {"text": "返信に使う文字列"}
```

存在しない `script_name` が渡された場合、Actions は Artifact に次のような結果を残します。

```json
{
  "ok": false,
  "status": "error",
  "error": { "code": "SCRIPT_NOT_FOUND", "message": "script module not found: ..." }
}
```

GAS はこの `result.json` を読んで `Actions` シートの `result_status=error` にします。

### Actions結果取得の方式

GASは `request_id` からArtifact名 `gas-result-{request_id}` を作り、次のAPIで直接検索します。

```text
GET /repos/{owner}/{repo}/actions/artifacts?name=gas-result-{request_id}&per_page=1
```

以前のように workflow runs 最大50件を総当たりせず、Artifact名検索で見つかったZIPだけを取得します。見つからない状態が `POLL_TIMEOUT_MINUTES`、デフォルト30分、を超えると `timeout` にして終端化します。

## GAS 側の状態管理シート

`setupAutoReplyProject()` で以下のシートを作成します。

### Scripts

| 列 | 内容 |
| --- | --- |
| `script_key` | GAS側設定の一意キー |
| `domain` | 監視対象送信元ドメイン。例: `example.com` |
| `inbound_subject_template` | 受信件名に含まれる定型文。空なら件名は判定しない |
| `inbound_template` | 受信本文に含まれる定型文。空なら本文は判定しない |
| `outbound_subject_template` | 送信/下書き件名テンプレート。空なら元メールへのスレッド返信 |
| `outbound_template` | 送信/下書き本文テンプレート |
| `script_name` | Actions側の `actions-scripts/scripts/{script_name}.py` |
| `auto_send` | `TRUE` なら送信、`FALSE` なら下書き作成 |
| `enabled` | 監視有効フラグ |
| `upstream_delay_minutes` | 初回チェック範囲のデフォルト分数 |
| `downstream_delay_minutes` | dispatch後、結果取得を始めるまでの分数 |
| `last_checked_iso` | 最終チェック時刻 |
| `input_adapter` | 添付をActions入力JSONへ変換するGASアダプター |
| `input_extensions` | 受け付ける添付拡張子（カンマ区切り） |
| `output_adapter` | Actions結果を返信添付へ戻すGASアダプター |

### Actions

メール単位の実行状態です。主なステータス:

- `dispatching`: GASがメールを捕捉し、GitHub Actions起動前または起動中
- `running`: Actions実行中またはArtifact待ち
- `completed`: 結果回収済み、返信処理前
- `delivering`: Gmail返信/下書き作成を開始済み。二重送信防止のため自動再処理しません
- `sent`: メール送信済み
- `draft_created`: 下書き作成済み
- `dispatch_failed`: Actions起動失敗
- `error`: Actions結果またはGAS処理エラー。終端扱いで再ポーリングしません
- `timeout`: dispatch後、設定時間内に結果Artifactが見つからなかった。終端扱いです
- `expired`: 結果Artifactが期限切れ。終端扱いです

下流処理は `sent` / `draft_created` / `dispatch_failed` / `error` / `timeout` / `expired` / `delivering` を終端ステータスとして扱い、GitHub APIを叩き続けないようにしています。

### Notifications

`auto_send=FALSE` のとき、下書き作成通知を記録します。スプレッドシートのメニュー `Auto Reply > 通知サイドバーを開く` からブラウザ通知を許可できます。

## 初心者向けのGAS配置手順

GASを初めて触る場合は、まず [`docs/gas-beginner-setup.md`](docs/gas-beginner-setup.md) を見てください。GoogleスプレッドシートからApps Scriptを開き、`gas/*.gs` と `appsscript.json` をどこに貼るか、定型メール設定JSONをどう扱うかを手順化しています。

定型メール設定のJSONサンプルは [`config/script-configs.sample.json`](config/script-configs.sample.json) です。

## セットアップ

### 1. GitHub PAT を用意

必要権限の目安:

- `repository_dispatch` 作成: repository contents write 相当
- Actions run / artifact 参照: actions read 相当

クラシック PAT なら対象リポジトリに対する `repo` が簡単です。fine-grained PAT の場合は対象リポジトリを限定し、Contents write と Actions read を付けてください。

### 2. GAS にソースを配置

`gas/` 配下を Apps Script プロジェクトに配置してください。`clasp` を使う場合は、このディレクトリを Apps Script プロジェクトとして push します。

### 3. 初期化

Apps Script エディタで次を実行します。

```javascript
setStateSpreadsheetId('状態管理に使うSpreadsheet ID'); // コンテナバインドなら省略可
setGitHubSecrets('OWNER', 'REPO', 'PAT', 'gas-dispatch.yml');
setupAutoReplyProject();
installAutoReplyTriggers(5, 1); // 上流5分ごと、下流1分ごと
```

`setupAutoReplyProject()` はサンプルとして以下を `Scripts` シートに追加します。

- `guid_example`: `GUIDを発行してください` を受けると `guid_generator` を実行
- `tongue_twister_example`: `早口言葉をください` を受けると `tongue_twister` を実行
- `concatinate_excel_A_B`: 添付ExcelのA/B列からC列を作る `concatinate_excel_A_B` を実行

本番利用時は `domain` を実際の送信元ドメインに変更してください。

## Excel添付処理: concatinate_excel_A_B

このフローではExcel本体をGitHubへ送信しません。GASがGmail添付の `.xlsx` を一時的なGoogleスプレッドシートへ変換し、最初のワークシートの2行目以降からA/B列の表示値だけをJSON化してActionsへ渡します。Actionsは各行の `A + B` を返し、GASがC列へ反映して再び `.xlsx` として返信へ添付します。

```text
Gmail(.xlsx)
  -> GAS: 一時Googleスプレッドシート化、A/B列抽出
  -> Actions: concatinate_excel_A_B（C列値を返す）
  -> GAS: C列反映、.xlsx出力、送信/下書き
  -> GAS: 一時ファイル削除
```

制約:

- 入力は `.xlsx` 1ファイルのみ、最初のワークシートを対象とします。
- 1行目は見出しとして保持し、2行目以降を処理します。
- Dispatch JSONを60KB未満に抑えるため、大きな表はエラー終了します。
- PoCの入力ファイル上限は10MBです。
- Excel→Googleスプレッドシート→Excelの変換により、マクロ、外部リンク、高度な書式などは保持できない場合があります。
- 一時ファイルは処理成功、Actionsエラー、dispatch失敗、タイムアウト時に削除します。
- GitHub APIの429、408、5xxは一時障害として扱い、一時ファイルを保持したまま再ポーリングします。
- GitHub API呼び出しは1秒、2秒、4秒の待機を挟んで最大3回再試行します。
- `drive.file` OAuth scopeを追加しているため、更新後の初回実行ではDrive権限の再承認が必要です。
- Apps Scriptの既定Google CloudプロジェクトでもDrive APIが有効になるよう、マニフェストでDrive拡張サービスv3を有効化しています。

## テンプレート変数

`outbound_subject_template` と `outbound_template` では以下を使えます。

- `{{result_text}}`: script結果の `output.text` または `output.value`
- `{{result.value}}`: script結果の任意フィールド
- `{{request_id}}`
- `{{script_key}}`
- `{{script_name}}`
- `{{from}}`
- `{{subject}}`
- `{{run_url}}`
- `{{result_json}}`

## ローカル実行確認

```bash
python actions-scripts/runner.py \
  --script guid_generator \
  --request-id local-test \
  --payload-file /tmp/payload.json \
  --output /tmp/result.json

python actions-scripts/runner.py \
  --script tongue_twister \
  --request-id local-test \
  --payload-file /tmp/payload.json \
  --output /tmp/result.json
```

存在しないスクリプトのエラー確認:

```bash
python actions-scripts/runner.py \
  --script missing_script \
  --request-id local-test \
  --payload-file /tmp/payload.json \
  --output /tmp/result.json
```

## 注意点

- PAT は URL クエリに載せないでください。ログやメール転送で漏れやすいため、この実装では Script Properties に保存します。
- Gmail の時刻検索は日付単位の検索後に GAS 側で厳密に `last_checked_iso < messageDate <= now` をフィルタします。
- 時間主導トリガーはブラウザUIを直接開けません。下書き作成時は `Notifications` シートに記録し、サイドバーを開いている場合にブラウザ通知します。
- Actions Artifact の保持期間は `retention-days: 14` です。必要に応じて変更してください。
