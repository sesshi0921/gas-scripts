# あなたが入力する場所

指定Driveフォルダ内に `GAS Auto Reply State` というスプレッドシートを作成済みです。

## 1. 秘密情報

秘密情報はスプレッドシートには書かないでください。Apps Script エディタで一度だけ次のような関数を作って実行します。

```javascript
function myInitialSetup() {
  setGitHubSecrets(
    'GitHubのowner名',
    'GitHubのrepo名',
    'PATをここに貼る',
    'gas-dispatch.yml'
  );
  setupAutoReplyProject();
  installAutoReplyTriggers(5, 1);
}
```

実行後、PATを直接書いた `myInitialSetup` は削除するか、PAT部分を消してください。

## 2. 受信/送信の定型

`GAS Auto Reply State` スプレッドシートの `Scripts` タブを編集します。

あなたが主に編集する列:

| 列 | 入力するもの |
| --- | --- |
| `script_key` | 設定名。例: `guid_example` |
| `domain` | 監視する送信元ドメイン。例: `example.com` |
| `inbound_subject_template` | 受信メール件名に含まれる文字。空なら件名判定なし |
| `inbound_template` | 受信メール本文に含まれる文字。空なら本文判定なし |
| `outbound_subject_template` | 送信/下書きメールの件名。空なら元メールへの返信になります |
| `outbound_template` | 送信/下書きメールの本文 |
| `script_name` | GitHub Actions側スクリプト名。例: `guid_generator` / `tongue_twister` |
| `auto_send` | 最初は必ず `FALSE` 推奨。`TRUE` で自動送信 |
| `enabled` | `TRUE` で有効 |
| `upstream_delay_minutes` | 通常 `5` |
| `downstream_delay_minutes` | 通常 `3` |
| `input_adapter` | 通常は空。Excel A/B→Cでは `excel_ab_rows_v1` |
| `input_extensions` | 許可する添付拡張子。Excel A/B→Cでは `.xlsx` |
| `output_adapter` | 通常は空。Excel A/B→Cでは `excel_c_column_v1` |

## Excel A/B→C の設定

`concatinate_excel_A_B` 行は、件名に `[test] concatenate excel` を含むメールへ添付された `.xlsx` を処理します。
最初のワークシートの2行目以降を対象に、A列とB列の表示値を連結してC列へ書き込み、`*_processed.xlsx` を返信へ添付します。

最初は `auto_send=FALSE` のまま下書きと添付ファイルを確認し、問題がなければ `TRUE` に変更してください。

## 3. 件名についての注意

`outbound_subject_template` を空にすると、Gmailの元スレッドに返信下書きを作ります。

`outbound_subject_template` を入れると、指定件名で新規メール/新規下書きを作ります。Gmailの仕様上、元スレッドへの通常返信では件名を自由に変えにくいためです。

## 4. 最初におすすめの設定

- `auto_send`: `FALSE`
- `enabled`: `TRUE`
- `domain`: テスト送信に使う自分のメールドメイン
- `inbound_template`: `GUIDを発行してください`
- `script_name`: `guid_generator`

この状態で手動実行テストしてください。
