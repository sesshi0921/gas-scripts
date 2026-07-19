/** Spreadsheet-backed state store. */
function setStateSpreadsheetId(spreadsheetId) {
  PropertiesService.getScriptProperties().setProperty(
    GAS_AUTO_REPLY.PROPERTIES.SPREADSHEET_ID,
    spreadsheetId
  );
}

function getStateSpreadsheet_() {
  const props = PropertiesService.getScriptProperties();
  const id = props.getProperty(GAS_AUTO_REPLY.PROPERTIES.SPREADSHEET_ID);
  if (id) return SpreadsheetApp.openById(id);

  const active = SpreadsheetApp.getActiveSpreadsheet();
  if (active) return active;
  throw new Error('State spreadsheet is not configured. Run setStateSpreadsheetId(spreadsheetId).');
}

function initializeStateSheets() {
  const ss = getStateSpreadsheet_();
  ensureSheet_(ss, GAS_AUTO_REPLY.SHEETS.SCRIPTS, GAS_AUTO_REPLY.SCRIPT_HEADERS);
  ensureSheet_(ss, GAS_AUTO_REPLY.SHEETS.ACTIONS, GAS_AUTO_REPLY.ACTION_HEADERS);
  ensureSheet_(ss, GAS_AUTO_REPLY.SHEETS.NOTIFICATIONS, GAS_AUTO_REPLY.NOTIFICATION_HEADERS);
}

function ensureSheet_(ss, name, headers) {
  let sheet = ss.getSheetByName(name);
  if (!sheet) sheet = ss.insertSheet(name);

  const current = sheet.getRange(1, 1, 1, headers.length).getValues()[0];
  const needsHeader = current.join('') === '' || headers.some((h, i) => current[i] !== h);
  if (needsHeader) {
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
    sheet.setFrozenRows(1);
    sheet.autoResizeColumns(1, headers.length);
  }
  return sheet;
}

function readSheetObjects_(sheetName, headers) {
  const sheet = getStateSpreadsheet_().getSheetByName(sheetName);
  if (!sheet) return [];
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return [];
  const values = sheet.getRange(2, 1, lastRow - 1, headers.length).getValues();
  return values.map((row, idx) => {
    const obj = { _rowNumber: idx + 2 };
    headers.forEach((h, i) => (obj[h] = row[i]));
    return obj;
  });
}

function appendSheetObject_(sheetName, headers, obj) {
  const sheet = getStateSpreadsheet_().getSheetByName(sheetName);
  const row = headers.map((h) => obj[h] == null ? '' : obj[h]);
  sheet.appendRow(row);
  return sheet.getLastRow();
}

function updateSheetObject_(sheetName, headers, rowNumber, patch) {
  const sheet = getStateSpreadsheet_().getSheetByName(sheetName);
  const range = sheet.getRange(rowNumber, 1, 1, headers.length);
  const row = range.getValues()[0];
  headers.forEach((h, i) => {
    if (Object.prototype.hasOwnProperty.call(patch, h)) row[i] = patch[h];
  });
  range.setValues([row]);
}

function readScriptConfigs_() {
  return readSheetObjects_(GAS_AUTO_REPLY.SHEETS.SCRIPTS, GAS_AUTO_REPLY.SCRIPT_HEADERS);
}

function readActionRows_() {
  return readSheetObjects_(GAS_AUTO_REPLY.SHEETS.ACTIONS, GAS_AUTO_REPLY.ACTION_HEADERS);
}

function findScriptConfigByKey_(scriptKey) {
  return readScriptConfigs_().find((row) => String(row.script_key) === String(scriptKey));
}

function appendNotification_(requestId, message, url) {
  appendSheetObject_(GAS_AUTO_REPLY.SHEETS.NOTIFICATIONS, GAS_AUTO_REPLY.NOTIFICATION_HEADERS, {
    created_at: nowIso_(),
    request_id: requestId,
    message: message,
    url: url || '',
    read_at: ''
  });
}
