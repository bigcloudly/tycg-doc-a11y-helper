const versionStatus = document.getElementById('guangming-version');
const installedVersion = chrome.runtime.getManifest().version;
chrome.runtime.sendMessage({type: 'CHECK_GUANGMING_VERSION'}).then(result => {
  if (!result || result.unavailable) throw new Error('版本檢查暫時無法使用');
  if (typeof result.url === 'string' && /^https:\/\/github\.com\/bigcloudly\/tycg-doc-a11y-helper\/releases(?:\/tag\/v?\d{1,5}(?:\.\d{1,5}){1,3})?$/.test(result.url)) {
    document.getElementById('guangming-download').href = result.url;
  }
  if (result.noRelease) {
    versionStatus.textContent = `已安裝 v${installedVersion}，GitHub 尚未發佈正式版本。`;
    return;
  }
  versionStatus.textContent = result.available
    ? `已安裝 v${installedVersion}，可更新至 v${result.latest}。`
    : result.comparison < 0
      ? `已安裝 v${installedVersion}，高於 GitHub 最新正式版（v${result.latest}）。`
      : `已安裝 v${installedVersion}，目前已是最新版本（v${result.latest}）。`;
}).catch(() => {
  versionStatus.textContent = `已安裝 v${installedVersion}，暫時無法檢查最新版本。`;
});
