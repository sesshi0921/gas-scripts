/** GitHub Actions API client. */
function githubApiFetch_(path, options) {
  const secrets = getGitHubSecrets_();
  const url = 'https://api.github.com' + path;
  const params = Object.assign({
    method: 'get',
    muteHttpExceptions: true,
    followRedirects: true,
    headers: {
      Authorization: 'Bearer ' + secrets.pat,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'gas-auto-reply-actions-runner'
    }
  }, options || {});

  if (options && options.headers) {
    params.headers = Object.assign(params.headers, options.headers);
  }

  const res = UrlFetchApp.fetch(url, params);
  const status = res.getResponseCode();
  if (status < 200 || status >= 300) {
    throw new Error('GitHub API error ' + status + ' for ' + path + ': ' + res.getContentText());
  }
  return res;
}

function dispatchGitHubAction_(scriptConfig, gmailInfo) {
  const secrets = getGitHubSecrets_();
  const requestId = Utilities.getUuid();
  const payload = {
    event_type: GAS_AUTO_REPLY.DISPATCH_EVENT_TYPE,
    client_payload: {
      request_id: requestId,
      script: scriptConfig.script_name,
      script_key: scriptConfig.script_key,
      message_id: gmailInfo.messageId,
      thread_id: gmailInfo.threadId,
      from: gmailInfo.from,
      subject: gmailInfo.subject,
      received_at: gmailInfo.receivedAt,
      dispatched_at: nowIso_()
    }
  };

  githubApiFetch_('/repos/' + encodeURIComponent(secrets.owner) + '/' + encodeURIComponent(secrets.repo) + '/dispatches', {
    method: 'post',
    contentType: 'application/json',
    payload: JSON.stringify(payload)
  });

  return requestId;
}

function fetchGitHubActionResult_(requestId) {
  const secrets = getGitHubSecrets_();
  const workflow = encodeURIComponent(secrets.workflowFile);
  const runsPath = '/repos/' + encodeURIComponent(secrets.owner) + '/' + encodeURIComponent(secrets.repo) +
    '/actions/workflows/' + workflow + '/runs?event=repository_dispatch&per_page=50';
  const runs = JSON.parse(githubApiFetch_(runsPath).getContentText()).workflow_runs || [];

  for (const run of runs) {
    const artifactsPath = '/repos/' + encodeURIComponent(secrets.owner) + '/' + encodeURIComponent(secrets.repo) +
      '/actions/runs/' + run.id + '/artifacts?per_page=100';
    const artifacts = JSON.parse(githubApiFetch_(artifactsPath).getContentText()).artifacts || [];
    const artifact = artifacts.find((a) => a.name === 'gas-result-' + requestId);
    if (!artifact) continue;

    const zipRes = githubApiFetch_('/repos/' + encodeURIComponent(secrets.owner) + '/' + encodeURIComponent(secrets.repo) +
      '/actions/artifacts/' + artifact.id + '/zip');
    const files = Utilities.unzip(zipRes.getBlob().setName('artifact.zip'));
    const resultFile = files.find((blob) => blob.getName() === 'result.json');
    if (!resultFile) {
      return {
        found: true,
        completed: run.status === 'completed',
        runId: run.id,
        runUrl: run.html_url,
        result: null,
        error: 'Artifact found, but result.json was missing.'
      };
    }

    return {
      found: true,
      completed: true,
      runId: run.id,
      runUrl: run.html_url,
      result: JSON.parse(resultFile.getDataAsString('UTF-8')),
      error: ''
    };
  }

  return { found: false, completed: false, runId: '', runUrl: '', result: null, error: '' };
}
