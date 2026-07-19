/** File-format adapters. Business logic remains in the selected Actions script. */
function prepareActionInput_(scriptConfig, gmailInfo, requestId) {
  const adapter = String(scriptConfig.input_adapter || '').trim();
  if (!adapter) return { payload: {}, statePatch: {} };
  if (adapter === 'excel_ab_rows_v1') {
    return prepareExcelAbRowsInput_(scriptConfig, gmailInfo, requestId);
  }
  throw new Error('Unsupported input_adapter: ' + adapter);
}

function prepareExcelAbRowsInput_(scriptConfig, gmailInfo, requestId) {
  const attachment = selectInputAttachment_(gmailInfo.attachments || [], scriptConfig.input_extensions || '.xlsx');
  if (attachment.blob.getBytes().length > GAS_AUTO_REPLY.MAX_EXCEL_ATTACHMENT_BYTES) {
    throw new Error('Excel attachment exceeds the ' + GAS_AUTO_REPLY.MAX_EXCEL_ATTACHMENT_BYTES + ' byte PoC limit.');
  }

  const temporaryFileId = importExcelAsGoogleSpreadsheet_(attachment.blob, requestId);
  try {
    const spreadsheet = SpreadsheetApp.openById(temporaryFileId);
    const sheet = spreadsheet.getSheets()[0];
    const lastRow = sheet.getLastRow();
    const rows = lastRow < 2 ? [] : sheet.getRange(2, 1, lastRow - 1, 2).getDisplayValues().map(function(values, index) {
      return { row: index + 2, a: values[0], b: values[1] };
    });

    return {
      payload: {
        schema: 'excel_ab_rows_v1',
        file_name: attachment.name,
        sheet_name: sheet.getName(),
        rows: rows
      },
      statePatch: {
        input_adapter: 'excel_ab_rows_v1',
        input_file_name: attachment.name,
        temporary_file_id: temporaryFileId,
        output_file_name: buildProcessedExcelFilename_(attachment.name)
      }
    };
  } catch (err) {
    deleteTemporaryDriveFile_(temporaryFileId);
    throw err;
  }
}

function selectInputAttachment_(attachments, extensionsValue) {
  const extensions = String(extensionsValue || '')
    .split(',')
    .map(function(value) { return value.trim().toLowerCase(); })
    .filter(String);
  const candidates = attachments.filter(function(attachment) {
    const lowerName = String(attachment.name || '').toLowerCase();
    return !extensions.length || extensions.some(function(extension) { return lowerName.endsWith(extension); });
  });
  if (!candidates.length) {
    throw new Error('Required attachment was not found. Allowed extensions: ' + extensions.join(', '));
  }
  if (candidates.length > 1) {
    throw new Error('Multiple matching attachments were found. Attach exactly one input file.');
  }
  return candidates[0];
}

function importExcelAsGoogleSpreadsheet_(blob, requestId) {
  const boundary = 'gas_auto_reply_' + String(requestId).replace(/[^A-Za-z0-9]/g, '');
  const metadata = JSON.stringify({
    name: 'gas-temp-' + requestId + '-' + sanitizeDriveFilename_(blob.getName()),
    mimeType: 'application/vnd.google-apps.spreadsheet'
  });
  const prefix = [
    '--' + boundary,
    'Content-Type: application/json; charset=UTF-8',
    '',
    metadata,
    '--' + boundary,
    'Content-Type: ' + (blob.getContentType() || 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'),
    '',
    ''
  ].join('\r\n');
  const suffix = '\r\n--' + boundary + '--\r\n';
  const payload = Utilities.newBlob(prefix).getBytes()
    .concat(blob.getBytes())
    .concat(Utilities.newBlob(suffix).getBytes());

  const response = driveApiFetch_('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id', {
    method: 'post',
    contentType: 'multipart/related; boundary=' + boundary,
    payload: payload
  });
  return JSON.parse(response.getContentText()).id;
}

function buildReplyAttachments_(actionRow, scriptConfig, resultEnvelope) {
  const adapter = String(scriptConfig.output_adapter || '').trim();
  if (!adapter) return [];
  if (adapter !== 'excel_c_column_v1') throw new Error('Unsupported output_adapter: ' + adapter);
  if (!actionRow.temporary_file_id) throw new Error('Temporary spreadsheet ID is missing.');

  const updates = resultEnvelope && resultEnvelope.output && resultEnvelope.output.rows;
  if (!Array.isArray(updates)) throw new Error('Actions result output.rows must be an array.');

  const spreadsheet = SpreadsheetApp.openById(String(actionRow.temporary_file_id));
  const sheet = spreadsheet.getSheets()[0];
  const maxRow = Math.max(sheet.getLastRow(), 1);
  const columnC = maxRow < 2 ? [] : sheet.getRange(2, 3, maxRow - 1, 1).getValues();
  updates.forEach(function(update) {
    const rowNumber = Number(update.row);
    if (!Number.isInteger(rowNumber) || rowNumber < 2 || rowNumber > maxRow) {
      throw new Error('Invalid output row number: ' + update.row);
    }
    columnC[rowNumber - 2][0] = update.c == null ? '' : String(update.c);
  });
  if (columnC.length) sheet.getRange(2, 3, columnC.length, 1).setValues(columnC);
  SpreadsheetApp.flush();

  const outputName = actionRow.output_file_name || buildProcessedExcelFilename_(actionRow.input_file_name);
  return [exportGoogleSpreadsheetAsExcel_(actionRow.temporary_file_id, outputName)];
}

function exportGoogleSpreadsheetAsExcel_(fileId, outputName) {
  const mime = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  const response = driveApiFetch_(
    'https://www.googleapis.com/drive/v3/files/' + encodeURIComponent(fileId) + '/export?mimeType=' + encodeURIComponent(mime),
    { method: 'get' }
  );
  return response.getBlob().setContentType(mime).setName(outputName);
}

function driveApiFetch_(url, options) {
  const params = Object.assign({ method: 'get', muteHttpExceptions: true }, options || {});
  params.headers = Object.assign({ Authorization: 'Bearer ' + ScriptApp.getOAuthToken() }, params.headers || {});
  const response = UrlFetchApp.fetch(url, params);
  const status = response.getResponseCode();
  if (status < 200 || status >= 300) {
    throw new Error('Google Drive API error ' + status + ': ' + response.getContentText());
  }
  return response;
}

function deleteTemporaryDriveFile_(fileId) {
  if (!fileId) return;
  try {
    driveApiFetch_('https://www.googleapis.com/drive/v3/files/' + encodeURIComponent(fileId), { method: 'delete' });
  } catch (err) {
    console.error('Failed to delete temporary Drive file ' + fileId + ': ' + err);
  }
}

function buildProcessedExcelFilename_(inputName) {
  const safe = sanitizeDriveFilename_(inputName || 'input.xlsx');
  const stem = safe.replace(/\.xlsx$/i, '');
  return stem + '_processed.xlsx';
}

function sanitizeDriveFilename_(name) {
  return String(name || 'input.xlsx').split(/[\\/]/).pop().replace(/[\x00-\x1f\x7f]/g, '_').slice(0, 180);
}
