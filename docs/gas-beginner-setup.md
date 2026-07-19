# GAS 初心者向けセットアップ手順

この文書は「GASをほぼ触ったことがない」前提で、今回作った `gas/*.gs` をどこに置くか、定型メール設定をどこに書くかを説明します。

## まず知っておく用語

- **Google Apps Script / GAS**: Google の自動化スクリプト環境です。
- **Apps Script プロジェクト**: GAS のコード置き場です。`Config.gs` などのファイルをここに作ります。
- **コンテナバインド**: Googleスプレッドシートから `拡張機能 > Apps Script` で作るGASプロジェクトです。今回はこちらが一番簡単です。
- **状態管理スプレッドシート**: 設定・実行状況・通知を保存するスプレッドシートです。
- **スクリプトプロパティ**: PATなど、シートに置きたくない秘密情報を保存するGAS内の保管場所です。

## おすすめ構成

最初はこの形にしてください。

```text
Googleスプレッドシート 1個
  └─ 拡張機能 > Apps Script で作ったGASプロジェクト
       ├─ Config.gs
       ├─ SpreadsheetStore.gs
       ├─ SecretManager.gs
       ├─ GitHubActions.gs
       ├─ Templates.gs
       ├─ GmailPipeline.gs
       ├─ Setup.gs
       ├─ NotificationUI.gs
       ├─ ConfigImport.gs
       └─ appsscript.json
```

コンテナバインドにすると、`setStateSpreadsheetId(...)` を呼ばなくても、開いているスプレッドシートが状態管理シートとして使われます。

## 1. 状態管理用スプレッドシートを作る

1. Google Drive で新しい Google スプレッドシートを作る
2. 名前を例として `GAS Auto Reply State` にする
3. そのスプレッドシートで `拡張機能 > Apps Script` を開く

## 2. GASファイルを配置する

Apps Script エディタの左側に「ファイル」があります。

### `.gs` ファイル

このリポジトリの `/gas` フォルダにある `.gs` ファイルを、Apps Script 側にも同じ名前で作って中身をコピーします。

配置するファイル:

| Apps Script側のファイル名 | コピー元 |
| --- | --- |
| `Config.gs` | `/gas/Config.gs` |
| `SpreadsheetStore.gs` | `/gas/SpreadsheetStore.gs` |
| `SecretManager.gs` | `/gas/SecretManager.gs` |
| `GitHubActions.gs` | `/gas/GitHubActions.gs` |
| `Templates.gs` | `/gas/Templates.gs` |
| `GmailPipeline.gs` | `/gas/GmailPipeline.gs` |
| `Setup.gs` | `/gas/Setup.gs` |
| `NotificationUI.gs` | `/gas/NotificationUI.gs` |
| `ConfigImport.gs` | `/gas/ConfigImport.gs` |

作り方:

1. Apps Script 左側の `+` を押す
2. `スクリプト` を選ぶ
3. ファイル名を `Config` のように入力する
   - Apps Script 上では `.gs` を付けなくてもOKです
4. 中身をコピー＆ペーストする
5. 同じことを全ファイル分やる

### `appsscript.json`

`appsscript.json` は権限設定ファイルです。

1. Apps Script 左側の歯車アイコン `プロジェクトの設定` を開く
2. `「appsscript.json」マニフェスト ファイルをエディタで表示する` をONにする
3. 左側に `appsscript.json` が出る
4. `/gas/appsscript.json` の中身をコピーして貼り付ける

## 3. GitHub PAT とリポジトリ情報を登録する

Apps Script エディタ上部の関数選択から、手動実行用の関数を選んで実行できます。

ただし `setGitHubSecrets` は引数が必要なので、初回だけ `Setup.gs` などに一時的な関数を作るのが簡単です。

例:

```javascript
function myInitialSetup() {
  setGitHubSecrets(
    'あなたのGitHubユーザー名またはOrganization名',
    'リポジトリ名',
    'github_pat_xxxxxxxxxxxxxxxxxxxx',
    'gas-dispatch.yml'
  );
  setupAutoReplyProject();
  installAutoReplyTriggers(5, 1);
}
```

これを一度だけ実行します。初回実行時に Google から権限許可を求められます。

実行が終わったら、PATを直接書いた `myInitialSetup` は削除するか、PAT部分を消してください。PAT自体は `Script Properties` に保存済みです。

## 4. `setupAutoReplyProject()` 実行後にできるシート

スプレッドシートに以下のタブが作られます。

### `Scripts`

「どんなメールが来たら、どのActionsスクリプトを実行し、どんな返信を作るか」を管理します。

重要な列:

| 列 | 例 | 説明 |
| --- | --- | --- |
| `script_key` | `guid_example` | 設定の名前。重複しない文字列 |
| `domain` | `example.com` | 送信元メールのドメイン |
| `inbound_template` | `GUIDを発行してください` | 受信メール本文に含まれているべき文字列 |
| `outbound_template` | `ご依頼のGUID...` | 返信本文テンプレート |
| `script_name` | `guid_generator` | GitHub Actions側で実行するPythonファイル名 |
| `auto_send` | `FALSE` | `TRUE`なら即返信、`FALSE`なら下書き |
| `enabled` | `TRUE` | この設定を有効にするか |

### `Actions`

メールごとの処理状況です。基本的には自動で書かれるので手入力不要です。

見るべき列:

- `workflow_status`
  - `dispatching`: GASがメールを捕捉して、Actions起動処理中
  - `running`: Actions待ち
  - `delivering`: 返信/下書き作成を開始済み。二重作成防止のため自動再処理しません
  - `sent`: 送信済み
  - `draft_created`: 下書き作成済み
  - `dispatch_failed`: Actions起動に失敗
  - `error`: エラー。自動では再試行しません
  - `timeout`: 一定時間、Actions結果が見つからなかった
  - `expired`: Actions結果Artifactが期限切れ
- `result_json`: Actions の実行結果
- `run_url`: GitHub Actions の実行URL
- `error`: エラー詳細

`error` / `timeout` / `expired` は終端扱いです。放置してもGitHub APIを叩き続けません。再実行したい場合は、対象メールの `Actions` 行を確認したうえで、手動で新しく処理してください。

### `Notifications`

`auto_send=FALSE` で下書きが作られたときの通知です。

スプレッドシートを開き直すと、メニューに `Auto Reply` が出ます。そこから `通知サイドバーを開く` を選ぶと、ブラウザ通知を許可できます。

## 5. 定型メール設定はどこに書く？

基本は **スプレッドシートの `Scripts` シート** に書きます。

ただし、GitHubで設定を管理したい場合は JSON でも持てるようにしました。

サンプル:

```text
/config/script-configs.sample.json
```

JSON の1要素が `Scripts` シートの1行になります。

```json
{
  "script_key": "guid_example",
  "domain": "example.com",
  "inbound_template": "GUIDを発行してください",
  "outbound_template": "ご依頼のGUIDを発行しました。\n\n{{result_text}}\n\nrequest_id: {{request_id}}",
  "script_name": "guid_generator",
  "auto_send": false,
  "enabled": true,
  "upstream_delay_minutes": 5,
  "downstream_delay_minutes": 3
}
```

### JSONからシートに取り込む方法

1. `/config/script-configs.sample.json` を自分用に編集する
2. Apps Script の `ConfigImport.gs` にある `importScriptConfigsExample()` の `jsonText` 部分に貼る
3. `importScriptConfigsExample()` を実行する

または、自分用の関数を作ります。

```javascript
function importMyConfigs() {
  const jsonText = `ここにJSONを貼る`;
  importScriptConfigsFromJson(jsonText, true); // true = 同じscript_keyがあれば上書き
}
```

## 6. 返信テンプレートで使える変数

`outbound_template` には `{{...}}` の形で変数を書けます。

よく使うもの:

| 変数 | 意味 |
| --- | --- |
| `{{result_text}}` | Actionsスクリプトが返した本文向けテキスト |
| `{{result.value}}` | Actionsスクリプトの出力値 |
| `{{request_id}}` | GASとActionsの照合ID |
| `{{from}}` | 受信メールのFrom |
| `{{subject}}` | 受信メールの件名 |
| `{{run_url}}` | GitHub Actions実行URL |

例:

```text
ご依頼ありがとうございます。

実行結果はこちらです。
{{result_text}}

管理ID: {{request_id}}
```

## 7. 最初のテスト方法

1. `Scripts` シートの `domain` を、自分がテスト送信に使うメールアドレスのドメインに変える
   - 例: 自分のメールが `alice@example.com` なら `example.com`
2. `auto_send` は最初は必ず `FALSE` にする
3. 対象メールから Gmail に、本文 `GUIDを発行してください` のメールを送る
4. Apps Script で `runUpstreamMonitor` を手動実行する
5. `Actions` シートに1行追加されることを確認する
6. GitHub の Actions が終わるまで待つ
7. Apps Script で `runDownstreamProcessor` を手動実行する
8. Gmail に下書きが作成されることを確認する

手動で動いたら、`installAutoReplyTriggers(5, 1)` で定期実行にします。

## 8. よくあるつまずき

### 権限エラーが出る

初回実行時に Google の承認が必要です。`詳細` → `安全ではないページに移動` のような表示が出る場合がありますが、自分で作ったGASなので許可します。

### GitHub API error 401

PATが間違っているか、期限切れです。`setGitHubSecrets(...)` をもう一度実行してください。

### GitHub API error 404

`owner` / `repo` / `workflowFile` が間違っている可能性が高いです。

### Actionsが動かない

GitHubリポジトリ側に `.github/workflows/gas-dispatch.yml` が入っているか確認してください。また、Actions が無効化されていないか確認してください。

### 下書きも送信もされない

`Actions` シートの `workflow_status`, `result_json`, `error` を見てください。`SCRIPT_NOT_FOUND` なら `Scripts.script_name` と `actions-scripts/scripts/*.py` の名前が合っていません。
