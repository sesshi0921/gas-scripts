/** Setup utilities. Run these manually from the Apps Script editor. */
function setupAutoReplyProject() {
  initializeStateSheets();
  seedExampleScriptConfigs();
}

function seedExampleScriptConfigs() {
  initializeStateSheets();
  const existingKeys = new Set(readScriptConfigs_().map((row) => String(row.script_key)));
  const examples = [
    {
      script_key: 'guid_example',
      domain: 'example.com',
      inbound_subject_template: '',
      inbound_template: 'GUIDを発行してください',
      outbound_subject_template: 'GUID発行結果',
      outbound_template: 'ご依頼のGUIDを発行しました。\n\n{{result_text}}\n\nrequest_id: {{request_id}}\nActions: {{run_url}}',
      script_name: 'guid_generator',
      auto_send: 'FALSE',
      enabled: 'TRUE',
      upstream_delay_minutes: 5,
      downstream_delay_minutes: 3,
      last_checked_iso: '',
      input_adapter: '',
      input_extensions: '',
      output_adapter: ''
    },
    {
      script_key: 'tongue_twister_example',
      domain: 'example.com',
      inbound_subject_template: '',
      inbound_template: '早口言葉をください',
      outbound_subject_template: '早口言葉の結果',
      outbound_template: '早口言葉を1つ選びました。\n\n{{result_text}}\n\nrequest_id: {{request_id}}',
      script_name: 'tongue_twister',
      auto_send: 'FALSE',
      enabled: 'TRUE',
      upstream_delay_minutes: 5,
      downstream_delay_minutes: 3,
      last_checked_iso: '',
      input_adapter: '',
      input_extensions: '',
      output_adapter: ''
    },
    {
      script_key: 'concatinate_excel_A_B',
      domain: 'example.com',
      inbound_subject_template: '[test] concatenate excel',
      inbound_template: '',
      outbound_subject_template: 'Excel加工結果',
      outbound_template: 'A列とB列を連結し、C列へ設定しました。\n\n{{result_text}}\n\nrequest_id: {{request_id}}\nActions: {{run_url}}',
      script_name: 'concatinate_excel_A_B',
      auto_send: 'FALSE',
      enabled: 'TRUE',
      upstream_delay_minutes: 5,
      downstream_delay_minutes: 3,
      last_checked_iso: '',
      input_adapter: 'excel_ab_rows_v1',
      input_extensions: '.xlsx',
      output_adapter: 'excel_c_column_v1'
    }
  ];

  examples.forEach((example) => {
    if (!existingKeys.has(example.script_key)) {
      appendSheetObject_(GAS_AUTO_REPLY.SHEETS.SCRIPTS, GAS_AUTO_REPLY.SCRIPT_HEADERS, example);
    }
  });
}

function installAutoReplyTriggers(upstreamEveryMinutes, downstreamEveryMinutes) {
  const upstream = normalizeTriggerMinutes_(upstreamEveryMinutes || 5);
  const downstream = normalizeTriggerMinutes_(downstreamEveryMinutes || 1);
  ScriptApp.getProjectTriggers().forEach((trigger) => {
    const handler = trigger.getHandlerFunction();
    if (handler === 'runUpstreamMonitor' || handler === 'runDownstreamProcessor') {
      ScriptApp.deleteTrigger(trigger);
    }
  });

  ScriptApp.newTrigger('runUpstreamMonitor').timeBased().everyMinutes(upstream).create();
  ScriptApp.newTrigger('runDownstreamProcessor').timeBased().everyMinutes(downstream).create();
}

function normalizeTriggerMinutes_(minutes) {
  const allowed = [1, 5, 10, 15, 30];
  const n = Number(minutes);
  if (allowed.indexOf(n) >= 0) return n;
  throw new Error('Trigger minutes must be one of: ' + allowed.join(', '));
}

function uninstallAutoReplyTriggers() {
  ScriptApp.getProjectTriggers().forEach((trigger) => {
    const handler = trigger.getHandlerFunction();
    if (handler === 'runUpstreamMonitor' || handler === 'runDownstreamProcessor') {
      ScriptApp.deleteTrigger(trigger);
    }
  });
}

function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu('Auto Reply')
    .addItem('通知サイドバーを開く', 'showNotificationSidebar')
    .addItem('上流を手動実行', 'runUpstreamMonitor')
    .addItem('下流を手動実行', 'runDownstreamProcessor')
    .addToUi();
}
