/** Gmail monitoring, GitHub Actions dispatch, result polling, and auto-reply pipeline. */
function runAutoReplyCycle() {
  runUpstreamMonitor();
  runDownstreamProcessor();
}

function runUpstreamMonitor() {
  initializeStateSheets();
  const actionRows = readActionRows_();
  const seenMessageIds = new Set(actionRows.map((row) => String(row.message_id)));
  const now = new Date();

  readScriptConfigs_()
    .filter((config) => truthy_(config.enabled))
    .forEach((config) => {
      const lastChecked = parseIsoOrDefault_(config.last_checked_iso, addMinutes_(now, -Number(config.upstream_delay_minutes || 5)));
      const messages = findMatchingMessages_(config, lastChecked, now, seenMessageIds);

      messages.forEach((gmailInfo) => {
        const createdAt = nowIso_();
        try {
          const requestId = dispatchGitHubAction_(config, gmailInfo);
          appendSheetObject_(GAS_AUTO_REPLY.SHEETS.ACTIONS, GAS_AUTO_REPLY.ACTION_HEADERS, {
            request_id: requestId,
            script_key: config.script_key,
            script_name: config.script_name,
            message_id: gmailInfo.messageId,
            thread_id: gmailInfo.threadId,
            from: gmailInfo.from,
            subject: gmailInfo.subject,
            received_at: gmailInfo.receivedAt,
            workflow_status: 'running',
            result_status: 'not_collected',
            result_json: '',
            run_id: '',
            run_url: '',
            dispatched_at: createdAt,
            next_poll_at: addMinutes_(new Date(), Number(config.downstream_delay_minutes || 3)).toISOString(),
            sent_at: '',
            draft_id: '',
            error: '',
            created_at: createdAt,
            updated_at: createdAt
          });
          seenMessageIds.add(String(gmailInfo.messageId));
        } catch (err) {
          appendSheetObject_(GAS_AUTO_REPLY.SHEETS.ACTIONS, GAS_AUTO_REPLY.ACTION_HEADERS, {
            request_id: Utilities.getUuid(),
            script_key: config.script_key,
            script_name: config.script_name,
            message_id: gmailInfo.messageId,
            thread_id: gmailInfo.threadId,
            from: gmailInfo.from,
            subject: gmailInfo.subject,
            received_at: gmailInfo.receivedAt,
            workflow_status: 'dispatch_failed',
            result_status: 'error',
            result_json: '',
            run_id: '',
            run_url: '',
            dispatched_at: createdAt,
            next_poll_at: '',
            sent_at: '',
            draft_id: '',
            error: String(err && err.stack ? err.stack : err),
            created_at: createdAt,
            updated_at: createdAt
          });
        }
      });

      updateSheetObject_(GAS_AUTO_REPLY.SHEETS.SCRIPTS, GAS_AUTO_REPLY.SCRIPT_HEADERS, config._rowNumber, {
        last_checked_iso: now.toISOString()
      });
    });
}

function findMatchingMessages_(config, fromExclusive, toInclusive, seenMessageIds) {
  const domain = String(config.domain || '').trim();
  const inboundTemplate = String(config.inbound_template || '').trim();
  if (!domain || !inboundTemplate || !config.script_name) return [];

  const afterDate = Utilities.formatDate(addMinutes_(fromExclusive, -24 * 60), Session.getScriptTimeZone(), 'yyyy/MM/dd');
  const query = 'from:' + domain + ' after:' + afterDate;
  const threads = GmailApp.search(query, 0, 100);
  const matches = [];

  threads.forEach((thread) => {
    thread.getMessages().forEach((message) => {
      const messageDate = message.getDate();
      const messageId = message.getId();
      if (messageDate <= fromExclusive || messageDate > toInclusive) return;
      if (seenMessageIds.has(String(messageId))) return;
      if (!senderMatchesDomain_(message.getFrom(), domain)) return;
      if (message.getPlainBody().indexOf(inboundTemplate) < 0) return;

      matches.push({
        messageId: messageId,
        threadId: thread.getId(),
        from: message.getFrom(),
        subject: message.getSubject(),
        receivedAt: messageDate.toISOString()
      });
    });
  });

  return matches;
}

function senderMatchesDomain_(from, domain) {
  const normalizedDomain = String(domain || '').replace(/^@/, '').toLowerCase();
  const match = String(from || '').toLowerCase().match(/[a-z0-9._%+\-]+@([a-z0-9.\-]+)/);
  return !!match && (match[1] === normalizedDomain || match[1].endsWith('.' + normalizedDomain));
}

function runDownstreamProcessor() {
  initializeStateSheets();
  const now = new Date();
  const rows = readActionRows_();

  rows.forEach((row) => {
    if (row.sent_at || row.workflow_status === 'sent' || row.workflow_status === 'draft_created') return;
    if (!row.request_id || row.workflow_status === 'dispatch_failed') return;
    const nextPoll = parseIsoOrDefault_(row.next_poll_at, now);
    if (nextPoll > now) return;

    try {
      const fetched = fetchGitHubActionResult_(row.request_id);
      if (!fetched.found) {
        updateSheetObject_(GAS_AUTO_REPLY.SHEETS.ACTIONS, GAS_AUTO_REPLY.ACTION_HEADERS, row._rowNumber, {
          workflow_status: 'running',
          next_poll_at: addMinutes_(now, 1).toISOString(),
          updated_at: nowIso_()
        });
        return;
      }

      const resultJson = fetched.result ? JSON.stringify(fetched.result, null, 2) : '';
      const basePatch = {
        run_id: fetched.runId,
        run_url: fetched.runUrl,
        result_json: resultJson,
        result_status: fetched.result && fetched.result.ok ? 'success' : 'error',
        workflow_status: fetched.completed ? 'completed' : 'running',
        error: fetched.error || (fetched.result && fetched.result.error ? JSON.stringify(fetched.result.error) : ''),
        updated_at: nowIso_()
      };

      if (!fetched.completed || !fetched.result) {
        basePatch.next_poll_at = addMinutes_(now, 1).toISOString();
        updateSheetObject_(GAS_AUTO_REPLY.SHEETS.ACTIONS, GAS_AUTO_REPLY.ACTION_HEADERS, row._rowNumber, basePatch);
        return;
      }

      if (!fetched.result.ok) {
        appendNotification_(
          row.request_id,
          'Actions実行結果がエラーでした。返信は作成していません: ' + row.subject,
          fetched.runUrl || ''
        );
        updateSheetObject_(GAS_AUTO_REPLY.SHEETS.ACTIONS, GAS_AUTO_REPLY.ACTION_HEADERS, row._rowNumber, Object.assign(basePatch, {
          workflow_status: 'error',
          result_status: 'error',
          next_poll_at: '',
          updated_at: nowIso_()
        }));
        return;
      }

      Object.assign(row, basePatch);
      const scriptConfig = findScriptConfigByKey_(row.script_key);
      if (!scriptConfig) throw new Error('Script config not found: ' + row.script_key);

      const replyBody = buildReplyBody_(scriptConfig, row, fetched.result);
      const delivery = deliverReply_(row, scriptConfig, replyBody);
      updateSheetObject_(GAS_AUTO_REPLY.SHEETS.ACTIONS, GAS_AUTO_REPLY.ACTION_HEADERS, row._rowNumber, Object.assign(basePatch, {
        workflow_status: delivery.status,
        sent_at: delivery.sentAt || '',
        draft_id: delivery.draftId || '',
        next_poll_at: '',
        updated_at: nowIso_()
      }));
    } catch (err) {
      updateSheetObject_(GAS_AUTO_REPLY.SHEETS.ACTIONS, GAS_AUTO_REPLY.ACTION_HEADERS, row._rowNumber, {
        workflow_status: 'error',
        result_status: 'error',
        error: String(err && err.stack ? err.stack : err),
        next_poll_at: addMinutes_(now, 5).toISOString(),
        updated_at: nowIso_()
      });
    }
  });
}

function deliverReply_(actionRow, scriptConfig, body) {
  const message = GmailApp.getMessageById(actionRow.message_id);
  if (truthy_(scriptConfig.auto_send)) {
    message.reply(body);
    return { status: 'sent', sentAt: nowIso_(), draftId: '' };
  }

  const draft = message.createDraftReply(body);
  const draftId = draft && draft.getId ? draft.getId() : '';
  appendNotification_(
    actionRow.request_id,
    '返信下書きを作成しました: ' + actionRow.subject,
    actionRow.run_url || ''
  );
  try {
    getStateSpreadsheet_().toast('返信下書きを作成しました: ' + actionRow.subject, 'GAS Auto Reply', 10);
  } catch (e) {
    // Time-driven triggers may not have an active browser. Notification sheet remains the source of truth.
  }
  return { status: 'draft_created', sentAt: '', draftId: draftId };
}
