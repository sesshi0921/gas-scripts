/**
 * Secret manager adapter.
 *
 * PAT is kept in Script Properties instead of the spreadsheet. Script Properties are not
 * visible to spreadsheet viewers. For stricter production isolation, replace these functions
 * with Google Cloud Secret Manager calls.
 */
function setGitHubSecrets(owner, repo, pat, workflowFile) {
  const props = PropertiesService.getScriptProperties();
  props.setProperties({
    [GAS_AUTO_REPLY.PROPERTIES.GITHUB_OWNER]: owner,
    [GAS_AUTO_REPLY.PROPERTIES.GITHUB_REPO]: repo,
    [GAS_AUTO_REPLY.PROPERTIES.GITHUB_PAT]: pat,
    [GAS_AUTO_REPLY.PROPERTIES.GITHUB_WORKFLOW_FILE]: workflowFile || GAS_AUTO_REPLY.DEFAULT_WORKFLOW_FILE
  }, false);
}

function getGitHubSecrets_() {
  const props = PropertiesService.getScriptProperties();
  const owner = props.getProperty(GAS_AUTO_REPLY.PROPERTIES.GITHUB_OWNER);
  const repo = props.getProperty(GAS_AUTO_REPLY.PROPERTIES.GITHUB_REPO);
  const pat = props.getProperty(GAS_AUTO_REPLY.PROPERTIES.GITHUB_PAT);
  const workflowFile = props.getProperty(GAS_AUTO_REPLY.PROPERTIES.GITHUB_WORKFLOW_FILE) || GAS_AUTO_REPLY.DEFAULT_WORKFLOW_FILE;
  if (!owner || !repo || !pat) {
    throw new Error('GitHub secrets are not configured. Run setGitHubSecrets(owner, repo, pat, workflowFile).');
  }
  return { owner, repo, pat, workflowFile };
}
