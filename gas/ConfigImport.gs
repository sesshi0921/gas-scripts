/** Utilities to import script/domain/mail-template definitions from JSON. */
function importScriptConfigsFromJson(jsonText, replaceExisting) {
  initializeStateSheets();
  const parsed = JSON.parse(jsonText);
  if (!Array.isArray(parsed)) {
    throw new Error('Script config JSON must be an array.');
  }

  const rows = parsed.map(normalizeScriptConfigFromJson_);
  const existing = readScriptConfigs_();
  const existingByKey = new Map(existing.map((row) => [String(row.script_key), row]));

  rows.forEach((row) => {
    const old = existingByKey.get(String(row.script_key));
    if (old && replaceExisting) {
      updateSheetObject_(GAS_AUTO_REPLY.SHEETS.SCRIPTS, GAS_AUTO_REPLY.SCRIPT_HEADERS, old._rowNumber, row);
    } else if (!old) {
      appendSheetObject_(GAS_AUTO_REPLY.SHEETS.SCRIPTS, GAS_AUTO_REPLY.SCRIPT_HEADERS, row);
    }
  });
}

function normalizeScriptConfigFromJson_(item) {
  const required = ['script_key', 'domain', 'script_name'];
  required.forEach((key) => {
    if (!item[key]) throw new Error('Missing required script config field: ' + key);
  });

  return {
    script_key: String(item.script_key),
    domain: String(item.domain),
    inbound_subject_template: String(item.inbound_subject_template || ''),
    inbound_template: String(item.inbound_template || ''),
    outbound_subject_template: String(item.outbound_subject_template || ''),
    outbound_template: String(item.outbound_template || ''),
    script_name: String(item.script_name),
    auto_send: item.auto_send === true ? 'TRUE' : 'FALSE',
    enabled: item.enabled === false ? 'FALSE' : 'TRUE',
    upstream_delay_minutes: item.upstream_delay_minutes || 5,
    downstream_delay_minutes: item.downstream_delay_minutes || 3,
    last_checked_iso: item.last_checked_iso || ''
  };
}

/**
 * Paste config/script-configs.sample.json into the backtick string below, then run this
 * helper once from the Apps Script editor if you prefer JSON-based setup.
 */
function importScriptConfigsExample() {
  const jsonText = `[
  {
    "script_key": "guid_example",
    "domain": "example.com",
    "inbound_subject_template": "",
    "inbound_template": "GUIDを発行してください",
    "outbound_subject_template": "GUID発行結果",
    "outbound_template": "ご依頼のGUIDを発行しました。\\n\\n{{result_text}}\\n\\nrequest_id: {{request_id}}\\nActions: {{run_url}}",
    "script_name": "guid_generator",
    "auto_send": false,
    "enabled": true,
    "upstream_delay_minutes": 5,
    "downstream_delay_minutes": 3
  },
  {
    "script_key": "tongue_twister_example",
    "domain": "example.com",
    "inbound_subject_template": "",
    "inbound_template": "早口言葉をください",
    "outbound_subject_template": "早口言葉の結果",
    "outbound_template": "早口言葉を1つ選びました。\\n\\n{{result_text}}\\n\\nrequest_id: {{request_id}}",
    "script_name": "tongue_twister",
    "auto_send": false,
    "enabled": true,
    "upstream_delay_minutes": 5,
    "downstream_delay_minutes": 3
  }
]`;
  importScriptConfigsFromJson(jsonText, true);
}
