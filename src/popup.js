const versionStatus = document.getElementById('qingxi-version');
const installedVersion = chrome.runtime.getManifest().version;
chrome.runtime.sendMessage({type: 'CHECK_QINGXI_VERSION'}).then(result => {
  if (!result || result.unavailable) throw new Error('版本檢查暫時無法使用');
  if (typeof result.url === 'string' && result.url.startsWith('https://github.com/bigcloudly/tycg-doc-a11y-helper/releases')) {
    document.getElementById('qingxi-download').href = result.url;
  }
  if (result.noRelease) {
    versionStatus.textContent = `已安裝 v${installedVersion}，GitHub 尚未發佈正式版本。`;
    return;
  }
  versionStatus.textContent = result.available
    ? `已安裝 v${installedVersion}，可更新至 v${result.latest}。`
    : `已安裝 v${installedVersion}，目前已是最新版本（v${result.latest}）。`;
}).catch(() => {
  versionStatus.textContent = `已安裝 v${installedVersion}，暫時無法檢查最新版本。`;
});
