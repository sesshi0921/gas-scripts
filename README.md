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

## GAS 側の状態管理シート

`setupAutoReplyProject()` で以下のシートを作成します。

### Scripts

| 列 | 内容 |
| --- | --- |
| `script_key` | GAS側設定の一意キー |
| `domain` | 監視対象送信元ドメイン。例: `example.com` |
| `inbound_template` | 受信本文に含まれる定型文 |
| `outbound_template` | 返信本文テンプレート |
| `script_name` | Actions側の `actions-scripts/scripts/{script_name}.py` |
| `auto_send` | `TRUE` なら送信、`FALSE` なら下書き作成 |
| `enabled` | 監視有効フラグ |
| `upstream_delay_minutes` | 初回チェック範囲のデフォルト分数 |
| `downstream_delay_minutes` | dispatch後、結果取得を始めるまでの分数 |
| `last_checked_iso` | 最終チェック時刻 |

### Actions

メール単位の実行状態です。主なステータス:

- `running`: Actions実行中またはArtifact待ち
- `completed`: 結果回収済み、返信処理前
- `sent`: メール送信済み
- `draft_created`: 下書き作成済み
- `dispatch_failed` / `error`: エラー

### Notifications

`auto_send=FALSE` のとき、下書き作成通知を記録します。スプレッドシートのメニュー `Auto Reply > 通知サイドバーを開く` からブラウザ通知を許可できます。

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

本番利用時は `domain` を実際の送信元ドメインに変更してください。

## テンプレート変数

`outbound_template` では以下を使えます。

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
