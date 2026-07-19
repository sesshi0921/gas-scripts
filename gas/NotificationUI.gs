/** Optional sidebar notification UI for draft-created events. */
function showNotificationSidebar() {
  const html = HtmlService.createHtmlOutput(getNotificationSidebarHtml_())
    .setTitle('Auto Reply 通知');
  SpreadsheetApp.getUi().showSidebar(html);
}

function getUnreadNotifications() {
  initializeStateSheets();
  return readSheetObjects_(GAS_AUTO_REPLY.SHEETS.NOTIFICATIONS, GAS_AUTO_REPLY.NOTIFICATION_HEADERS)
    .filter((row) => !row.read_at)
    .map((row) => ({
      rowNumber: row._rowNumber,
      createdAt: row.created_at,
      requestId: row.request_id,
      message: row.message,
      url: row.url
    }));
}

function markNotificationsRead(rowNumbers) {
  const rows = Array.isArray(rowNumbers) ? rowNumbers : [];
  rows.forEach((rowNumber) => {
    updateSheetObject_(GAS_AUTO_REPLY.SHEETS.NOTIFICATIONS, GAS_AUTO_REPLY.NOTIFICATION_HEADERS, Number(rowNumber), {
      read_at: nowIso_()
    });
  });
}

function getNotificationSidebarHtml_() {
  return `<!doctype html>
<html>
  <head>
    <base target="_top">
    <style>
      body { font-family: system-ui, -apple-system, BlinkMacSystemFont, sans-serif; padding: 12px; }
      button { margin: 4px 0; }
      .item { border-bottom: 1px solid #ddd; padding: 8px 0; }
      .date { color: #666; font-size: 12px; }
    </style>
  </head>
  <body>
    <h3>Auto Reply 通知</h3>
    <button onclick="requestPermission()">ブラウザ通知を許可</button>
    <button onclick="load()">更新</button>
    <div id="items"></div>
    <script>
      function requestPermission() {
        if ('Notification' in window) Notification.requestPermission();
      }
      function load() {
        google.script.run.withSuccessHandler(function(items) {
          const root = document.getElementById('items');
          root.innerHTML = '';
          if (!items.length) { root.textContent = '未読通知はありません。'; return; }
          const rows = [];
          items.forEach(function(item) {
            rows.push(item.rowNumber);
            const div = document.createElement('div');
            div.className = 'item';
            div.innerHTML = '<div class="date"></div><div></div>' + (item.url ? '<a href="' + item.url + '" target="_blank">Actionsを開く</a>' : '');
            div.children[0].textContent = item.createdAt;
            div.children[1].textContent = item.message;
            root.appendChild(div);
            if ('Notification' in window && Notification.permission === 'granted') {
              new Notification('GAS Auto Reply', { body: item.message });
            }
          });
          google.script.run.markNotificationsRead(rows);
        }).getUnreadNotifications();
      }
      load();
      setInterval(load, 60000);
    </script>
  </body>
</html>`;
}
