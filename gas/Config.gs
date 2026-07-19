/** Configuration and schema definitions for the GAS auto-reply pipeline. */
const GAS_AUTO_REPLY = {
  DISPATCH_EVENT_TYPE: 'gas-run-script',
  DEFAULT_WORKFLOW_FILE: 'gas-dispatch.yml',
  LOCK_WAIT_MS: 30000,
  POLL_RETRY_MINUTES: 1,
  POLL_TIMEOUT_MINUTES: 30,
  MAX_DISPATCH_PAYLOAD_BYTES: 60 * 1024,
  MAX_EXCEL_ATTACHMENT_BYTES: 10 * 1024 * 1024,
  TERMINAL_WORKFLOW_STATUSES: [
    'sent',
    'draft_created',
    'dispatch_failed',
    'error',
    'timeout',
    'cancelled',
    'expired',
    // Delivery has already been claimed. Treat it as terminal for automatic
    // polling to avoid duplicate replies if a later spreadsheet update fails.
    'delivering'
  ],
  SHEETS: {
    SCRIPTS: 'Scripts',
    ACTIONS: 'Actions',
    NOTIFICATIONS: 'Notifications'
  },
  SCRIPT_HEADERS: [
    'script_key',
    'domain',
    'inbound_subject_template',
    'inbound_template',
    'outbound_subject_template',
    'outbound_template',
    'script_name',
    'auto_send',
    'enabled',
    'upstream_delay_minutes',
    'downstream_delay_minutes',
    'last_checked_iso',
    'input_adapter',
    'input_extensions',
    'output_adapter'
  ],
  ACTION_HEADERS: [
    'request_id',
    'script_key',
    'script_name',
    'message_id',
    'thread_id',
    'from',
    'subject',
    'received_at',
    'workflow_status',
    'result_status',
    'result_json',
    'run_id',
    'run_url',
    'dispatched_at',
    'next_poll_at',
    'sent_at',
    'draft_id',
    'error',
    'created_at',
    'updated_at',
    'input_adapter',
    'input_file_name',
    'temporary_file_id',
    'output_file_name'
  ],
  NOTIFICATION_HEADERS: [
    'created_at',
    'request_id',
    'message',
    'url',
    'read_at'
  ],
  PROPERTIES: {
    SPREADSHEET_ID: 'AUTO_REPLY_SPREADSHEET_ID',
    GITHUB_OWNER: 'GITHUB_OWNER',
    GITHUB_REPO: 'GITHUB_REPO',
    GITHUB_PAT: 'GITHUB_PAT',
    GITHUB_WORKFLOW_FILE: 'GITHUB_WORKFLOW_FILE'
  }
};

function nowIso_() {
  return new Date().toISOString();
}

function addMinutes_(date, minutes) {
  return new Date(date.getTime() + Number(minutes || 0) * 60 * 1000);
}

function truthy_(value) {
  if (value === true) return true;
  const s = String(value || '').trim().toLowerCase();
  return ['true', 'yes', 'y', '1', 'on', '送信', '許可'].indexOf(s) >= 0;
}

function parseIsoOrDefault_(value, defaultDate) {
  if (!value) return defaultDate;
  const d = new Date(value);
  return isNaN(d.getTime()) ? defaultDate : d;
}

function isTerminalWorkflowStatus_(status) {
  return GAS_AUTO_REPLY.TERMINAL_WORKFLOW_STATUSES.indexOf(String(status || '')) >= 0;
}

function isPollingTimedOut_(row, now) {
  const dispatchedAt = parseIsoOrDefault_(row.dispatched_at, null);
  if (!dispatchedAt) return false;
  return now.getTime() - dispatchedAt.getTime() > GAS_AUTO_REPLY.POLL_TIMEOUT_MINUTES * 60 * 1000;
}
