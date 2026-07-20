/** Gmail monitoring, GitHub Actions dispatch, result polling, and auto-reply pipeline. */
function runAutoReplyCycle() {
  runUpstreamMonitor();
  runDownstreamProcessor();
}

function runUpstreamMonitor() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(GAS_AUTO_REPLY.LOCK_WAIT_MS)) return;
  try {
    runUpstreamMonitorLocked_();
  } finally {
    lock.releaseLock();
  }
}

function runUpstreamMonitorLocked_() {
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
        const requestId = Utilities.getUuid();
        const nextPollAt = addMinutes_(new Date(), Number(config.downstream_delay_minutes || 3)).toISOString();
        let rowNumber = null;
        try {
          rowNumber = appendSheetObject_(GAS_AUTO_REPLY.SHEETS.ACTIONS, GAS_AUTO_REPLY.ACTION_HEADERS, {
            request_id: requestId,
            script_key: config.script_key,
            script_name: config.script_name,
            message_id: gmailInfo.messageId,
            thread_id: gmailInfo.threadId,
            from: gmailInfo.from,
            subject: gmailInfo.subject,
            received_at: gmailInfo.receivedAt,
            workflow_status: 'dispatching',
            result_status: 'not_collected',
            result_json: '',
            run_id: '',
            run_url: '',
            dispatched_at: createdAt,
            next_poll_at: nextPollAt,
            sent_at: '',
            draft_id: '',
            error: '',
            created_at: createdAt,
            updated_at: createdAt,
            input_adapter: '',
            input_file_name: '',
            temporary_file_id: '',
            output_file_name: ''
          });
          seenMessageIds.add(String(gmailInfo.messageId));
          const preparedInput = prepareActionInput_(config, gmailInfo, requestId);
          updateSheetObject_(GAS_AUTO_REPLY.SHEETS.ACTIONS, GAS_AUTO_REPLY.ACTION_HEADERS, rowNumber, Object.assign(
            {},
            preparedInput.statePatch,
            { updated_at: nowIso_() }
          ));
          dispatchGitHubAction_(requestId, config, gmailInfo, preparedInput.payload);
          updateSheetObject_(GAS_AUTO_REPLY.SHEETS.ACTIONS, GAS_AUTO_REPLY.ACTION_HEADERS, rowNumber, {
            workflow_status: 'running',
            next_poll_at: nextPollAt,
            error: '',
            updated_at: nowIso_()
          });
        } catch (err) {
          if (rowNumber) {
            const failedRow = readActionRows_().find(function(row) { return row._rowNumber === rowNumber; });
            if (failedRow) deleteTemporaryDriveFile_(failedRow.temporary_file_id);
            updateSheetObject_(GAS_AUTO_REPLY.SHEETS.ACTIONS, GAS_AUTO_REPLY.ACTION_HEADERS, rowNumber, {
              workflow_status: 'dispatch_failed',
              result_status: 'error',
              next_poll_at: '',
              error: String(err && err.stack ? err.stack : err),
              temporary_file_id: '',
              updated_at: nowIso_()
            });
          } else {
            throw err;
          }
        }
      });

      updateSheetObject_(GAS_AUTO_REPLY.SHEETS.SCRIPTS, GAS_AUTO_REPLY.SCRIPT_HEADERS, config._rowNumber, {
        last_checked_iso: now.toISOString()
      });
    });
}

function findMatchingMessages_(config, fromExclusive, toInclusive, seenMessageIds) {
  const domain = String(config.domain || '').trim();
  const inboundSubjectTemplate = String(config.inbound_subject_template || '').trim();
  const inboundTemplate = String(config.inbound_template || '').trim();
  if (!domain || (!inboundSubjectTemplate && !inboundTemplate) || !config.script_name) return [];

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
      if (inboundSubjectTemplate && message.getSubject().indexOf(inboundSubjectTemplate) < 0) return;
      if (inboundTemplate && message.getPlainBody().indexOf(inboundTemplate) < 0) return;

      matches.push({
        messageId: messageId,
        threadId: thread.getId(),
        from: message.getFrom(),
        subject: message.getSubject(),
        receivedAt: messageDate.toISOString(),
        attachments: message.getAttachments({ includeInlineImages: false, includeAttachments: true }).map(function(blob) {
          return {
            name: blob.getName(),
            contentType: blob.getContentType(),
            blob: blob
          };
        })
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
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(GAS_AUTO_REPLY.LOCK_WAIT_MS)) return;
  try {
    runDownstreamProcessorLocked_();
  } finally {
    lock.releaseLock();
  }
}

function runDownstreamProcessorLocked_() {
  initializeStateSheets();
  const now = new Date();
  const rows = readActionRows_();

  rows.forEach((row) => {
    if (row.sent_at || isTerminalWorkflowStatus_(row.workflow_status)) return;
    if (!row.request_id) return;
    if (!row.next_poll_at) return;
    const nextPoll = parseIsoOrDefault_(row.next_poll_at, null);
    if (!nextPoll) return;
    if (nextPoll > now) return;

    try {
      if (isPollingTimedOut_(row, now)) {
        deleteTemporaryDriveFile_(row.temporary_file_id);
        updateSheetObject_(GAS_AUTO_REPLY.SHEETS.ACTIONS, GAS_AUTO_REPLY.ACTION_HEADERS, row._rowNumber, {
          workflow_status: 'timeout',
          result_status: 'error',
          next_poll_at: '',
          error: 'GitHub Actions result artifact was not found within ' + GAS_AUTO_REPLY.POLL_TIMEOUT_MINUTES + ' minutes.',
          temporary_file_id: '',
          updated_at: nowIso_()
        });
        return;
      }

      const fetched = fetchGitHubActionResult_(row.request_id);
      if (!fetched.found) {
        updateSheetObject_(GAS_AUTO_REPLY.SHEETS.ACTIONS, GAS_AUTO_REPLY.ACTION_HEADERS, row._rowNumber, {
          workflow_status: 'running',
          next_poll_at: addMinutes_(now, GAS_AUTO_REPLY.POLL_RETRY_MINUTES).toISOString(),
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

      if (!fetched.result) {
        deleteTemporaryDriveFile_(row.temporary_file_id);
        basePatch.workflow_status = fetched.error && fetched.error.indexOf('expired') >= 0 ? 'expired' : 'error';
        basePatch.result_status = 'error';
        basePatch.next_poll_at = '';
        basePatch.temporary_file_id = '';
        updateSheetObject_(GAS_AUTO_REPLY.SHEETS.ACTIONS, GAS_AUTO_REPLY.ACTION_HEADERS, row._rowNumber, basePatch);
        return;
      }

      if (!fetched.result.ok) {
        deleteTemporaryDriveFile_(row.temporary_file_id);
        appendNotification_(
          row.request_id,
          'Actions実行結果がエラーでした。返信は作成していません: ' + row.subject,
          fetched.runUrl || ''
        );
        updateSheetObject_(GAS_AUTO_REPLY.SHEETS.ACTIONS, GAS_AUTO_REPLY.ACTION_HEADERS, row._rowNumber, Object.assign(basePatch, {
          workflow_status: 'error',
          result_status: 'error',
          next_poll_at: '',
          temporary_file_id: '',
          updated_at: nowIso_()
        }));
        return;
      }

      Object.assign(row, basePatch);
      const scriptConfig = findScriptConfigByKey_(row.script_key);
      if (!scriptConfig) throw new Error('Script config not found: ' + row.script_key);

      const replyBody = buildReplyBody_(scriptConfig, row, fetched.result);
      const replyAttachments = buildReplyAttachments_(row, scriptConfig, fetched.result);
      deleteTemporaryDriveFile_(row.temporary_file_id);
      updateSheetObject_(GAS_AUTO_REPLY.SHEETS.ACTIONS, GAS_AUTO_REPLY.ACTION_HEADERS, row._rowNumber, Object.assign(basePatch, {
        workflow_status: 'delivering',
        next_poll_at: '',
        temporary_file_id: '',
        updated_at: nowIso_()
      }));
      const delivery = deliverReply_(row, scriptConfig, replyBody, replyAttachments);
      updateSheetObject_(GAS_AUTO_REPLY.SHEETS.ACTIONS, GAS_AUTO_REPLY.ACTION_HEADERS, row._rowNumber, Object.assign(basePatch, {
        workflow_status: delivery.status,
        sent_at: delivery.sentAt || '',
        draft_id: delivery.draftId || '',
        next_poll_at: '',
        updated_at: nowIso_()
      }));
    } catch (err) {
      if (err && err.retryable) {
        updateSheetObject_(GAS_AUTO_REPLY.SHEETS.ACTIONS, GAS_AUTO_REPLY.ACTION_HEADERS, row._rowNumber, {
          workflow_status: 'running',
          result_status: 'not_collected',
          error: String(err && err.stack ? err.stack : err),
          next_poll_at: addMinutes_(new Date(), GAS_AUTO_REPLY.POLL_RETRY_MINUTES).toISOString(),
          updated_at: nowIso_()
        });
        return;
      }
      deleteTemporaryDriveFile_(row.temporary_file_id);
      updateSheetObject_(GAS_AUTO_REPLY.SHEETS.ACTIONS, GAS_AUTO_REPLY.ACTION_HEADERS, row._rowNumber, {
        workflow_status: 'error',
        result_status: 'error',
        error: String(err && err.stack ? err.stack : err),
        next_poll_at: '',
        temporary_file_id: '',
        updated_at: nowIso_()
      });
    }
  });
}

function deliverReply_(actionRow, scriptConfig, body, attachments) {
  const message = GmailApp.getMessageById(actionRow.message_id);
  const subject = buildReplySubject_(scriptConfig, actionRow);
  const to = extractEmailAddress_(actionRow.from);
  const options = attachments && attachments.length ? { attachments: attachments } : {};

  if (truthy_(scriptConfig.auto_send)) {
    if (subject) {
      GmailApp.sendEmail(to, subject, body, options);
    } else {
      message.reply(body, options);
    }
    return { status: 'sent', sentAt: nowIso_(), draftId: '' };
  }

  const draft = subject ? GmailApp.createDraft(to, subject, body, options) : message.createDraftReply(body, options);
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

function buildReplySubject_(scriptConfig, actionRow) {
  const template = String(scriptConfig.outbound_subject_template || '').trim();
  if (!template) return '';
  return renderTemplate_(template, {
    request_id: actionRow.request_id,
    script_key: actionRow.script_key,
    script_name: actionRow.script_name,
    from: actionRow.from,
    subject: actionRow.subject,
    run_id: actionRow.run_id,
    run_url: actionRow.run_url
  });
}

function extractEmailAddress_(from) {
  const match = String(from || '').match(/[a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+/);
  if (!match) throw new Error('Could not extract sender email address from: ' + from);
  return match[0];
}
