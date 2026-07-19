/** Reply template helpers. */
function renderTemplate_(template, values) {
  return String(template || '').replace(/\{\{\s*([a-zA-Z0-9_\.]+)\s*\}\}/g, function(_, key) {
    const parts = key.split('.');
    let cur = values;
    for (const part of parts) {
      if (cur == null || !Object.prototype.hasOwnProperty.call(cur, part)) return '';
      cur = cur[part];
    }
    if (typeof cur === 'object') return JSON.stringify(cur, null, 2);
    return String(cur == null ? '' : cur);
  });
}

function buildReplyBody_(scriptConfig, actionRow, resultEnvelope) {
  const output = resultEnvelope && resultEnvelope.output ? resultEnvelope.output : {};
  const defaultTemplate = [
    'お問い合わせありがとうございます。',
    '',
    '{{result_text}}',
    '',
    'request_id: {{request_id}}'
  ].join('\n');

  return renderTemplate_(scriptConfig.outbound_template || defaultTemplate, {
    request_id: actionRow.request_id,
    script_key: actionRow.script_key,
    script_name: actionRow.script_name,
    from: actionRow.from,
    subject: actionRow.subject,
    run_id: actionRow.run_id,
    run_url: actionRow.run_url,
    ok: resultEnvelope ? resultEnvelope.ok : false,
    status: resultEnvelope ? resultEnvelope.status : '',
    result: output,
    result_text: output.text || output.value || JSON.stringify(output, null, 2),
    result_json: resultEnvelope || {}
  });
}
