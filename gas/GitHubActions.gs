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

  const maxRetries = 3;
  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    try {
      const res = UrlFetchApp.fetch(url, params);
      const status = res.getResponseCode();
      if (status >= 200 && status < 300) return res;

      const error = new Error('GitHub API error ' + status + ' for ' + path + ': ' + res.getContentText());
      error.httpStatus = status;
      error.retryable = status === 408 || status === 429 || status >= 500;
      if (!error.retryable || attempt === maxRetries) throw error;
    } catch (error) {
      if (attempt === maxRetries || (error && error.retryable === false)) throw error;
      if (error && error.retryable == null) error.retryable = true;
    }
    Utilities.sleep(Math.pow(2, attempt) * 1000);
  }
  throw new Error('GitHub API retry loop ended unexpectedly for ' + path);
}

/**
 * Downloads an Actions artifact without forwarding the GitHub bearer token to
 * the signed object-storage URL returned by GitHub's 302 response.
 */
function downloadGitHubArtifactZip_(path) {
  const secrets = getGitHubSecrets_();
  const redirectRes = UrlFetchApp.fetch('https://api.github.com' + path, {
    method: 'get',
    muteHttpExceptions: true,
    followRedirects: false,
    headers: {
      Authorization: 'Bearer ' + secrets.pat,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'gas-auto-reply-actions-runner'
    }
  });
  const redirectStatus = redirectRes.getResponseCode();
  const headers = redirectRes.getAllHeaders();
  const location = headers.Location || headers.location;
  if (redirectStatus < 300 || redirectStatus >= 400 || !location) {
    throw new Error('GitHub artifact download redirect error ' + redirectStatus + ' for ' + path + ': ' + redirectRes.getContentText());
  }

  const zipRes = UrlFetchApp.fetch(String(location), {
    method: 'get',
    muteHttpExceptions: true,
    followRedirects: true
  });
  const zipStatus = zipRes.getResponseCode();
  if (zipStatus < 200 || zipStatus >= 300) {
    throw new Error('GitHub artifact storage download error ' + zipStatus + ': ' + zipRes.getContentText());
  }
  return zipRes;
}

function dispatchGitHubAction_(requestId, scriptConfig, gmailInfo, actionInput) {
  const secrets = getGitHubSecrets_();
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
      input: actionInput || {},
      dispatched_at: nowIso_()
    }
  };

  const payloadBytes = Utilities.newBlob(JSON.stringify(payload), 'application/json').getBytes().length;
  if (payloadBytes >= GAS_AUTO_REPLY.MAX_DISPATCH_PAYLOAD_BYTES) {
    throw new Error(
      'Dispatch payload is too large (' + payloadBytes + ' bytes). Limit is ' +
      GAS_AUTO_REPLY.MAX_DISPATCH_PAYLOAD_BYTES + ' bytes.'
    );
  }

  githubApiFetch_('/repos/' + encodeURIComponent(secrets.owner) + '/' + encodeURIComponent(secrets.repo) + '/dispatches', {
    method: 'post',
    contentType: 'application/json',
    payload: JSON.stringify(payload)
  });
}

function fetchGitHubActionResult_(requestId) {
  const secrets = getGitHubSecrets_();
  const repoPath = '/repos/' + encodeURIComponent(secrets.owner) + '/' + encodeURIComponent(secrets.repo);
  const artifactName = 'gas-result-' + requestId;
  const artifactsPath = repoPath + '/actions/artifacts?name=' + encodeURIComponent(artifactName) + '&per_page=1';
  const artifacts = JSON.parse(githubApiFetch_(artifactsPath).getContentText()).artifacts || [];
  const artifact = artifacts.find((a) => a.name === artifactName);

  if (!artifact) {
    return { found: false, completed: false, runId: '', runUrl: '', result: null, error: '' };
  }

  const runId = artifact.workflow_run && artifact.workflow_run.id ? artifact.workflow_run.id : '';
  const runUrl = runId ? 'https://github.com/' + secrets.owner + '/' + secrets.repo + '/actions/runs/' + runId : '';

  if (artifact.expired) {
    return {
      found: true,
      completed: true,
      runId: runId,
      runUrl: runUrl,
      result: null,
      error: 'GitHub Actions result artifact has expired.'
    };
  }

  const zipRes = downloadGitHubArtifactZip_(repoPath + '/actions/artifacts/' + artifact.id + '/zip');
  const files = Utilities.unzip(zipRes.getBlob().setName('artifact.zip'));
  const resultFile = files.find((blob) => blob.getName() === 'result.json');
  if (!resultFile) {
    return {
      found: true,
      completed: true,
      runId: runId,
      runUrl: runUrl,
      result: null,
      error: 'Artifact found, but result.json was missing.'
    };
  }

  return {
    found: true,
    completed: true,
    runId: runId,
    runUrl: runUrl,
    result: JSON.parse(resultFile.getDataAsString('UTF-8')),
    error: ''
  };
}
