const RELEASES_PAGE = 'https://github.com/bigcloudly/tycg-doc-a11y-helper/releases';
const REPO_API = 'https://api.github.com/repos/bigcloudly/tycg-doc-a11y-helper';
const LATEST_RELEASE_API = REPO_API + '/releases/latest';
let versionCheck;
let versionCheckUntil = 0;

function compareGuangmingVersions(left, right) {
  const a = left.split('.').map(Number);
  const b = right.split('.').map(Number);
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const difference = (a[i] || 0) - (b[i] || 0);
    if (difference) return Math.sign(difference);
  }
  return 0;
}

function parseReleaseTag(tag) {
  if (typeof tag !== 'string') return null;
  return /^v?(\d{1,5}(?:\.\d{1,5}){1,3})$/.exec(tag)?.[1] ?? null;
}

function sanitizeReleaseUrl(rawUrl) {
  if (typeof rawUrl !== 'string') return RELEASES_PAGE;
  try {
    const url = new URL(rawUrl);
    if (!url.username && !url.password && !url.search && !url.hash &&
        /^https:\/\/github\.com\/bigcloudly\/tycg-doc-a11y-helper\/releases(?:\/tag\/v?\d{1,5}(?:\.\d{1,5}){1,3})?$/.test(rawUrl)) {
      return url.href;
    }
  } catch {
    return RELEASES_PAGE;
  }
  return RELEASES_PAGE;
}

function releaseFetchOptions() {
  return {
    credentials: 'omit',
    redirect: 'error',
    cache: 'no-cache',
    headers: { Accept: 'application/vnd.github+json' },
    signal: AbortSignal.timeout(8000)
  };
}

async function readGuangmingVersion() {
  const response = await fetch(LATEST_RELEASE_API, releaseFetchOptions());
  const installed = chrome.runtime.getManifest().version;
  if (response.status === 404) {
    try {
      const repoResponse = await fetch(REPO_API, releaseFetchOptions());
      const repoData = repoResponse.ok && await repoResponse.json();
      if (repoData && repoData.private === false) {
        return { installed, available: false, noRelease: true, url: RELEASES_PAGE };
      }
    } catch {
      // Network and JSON errors also leave the repository status unknown.
    }
    throw new Error('無法確認 GitHub 倉庫是否公開');
  }
  if (!response.ok) throw new Error('無法讀取 GitHub Releases');
  const data = await response.json();
  const latest = parseReleaseTag(data?.tag_name);
  if (data?.draft || data?.prerelease || !latest) throw new Error('無效的正式版本');
  const url = sanitizeReleaseUrl(RELEASES_PAGE + '/tag/' + data.tag_name);
  const comparison = compareGuangmingVersions(latest, installed);
  return { installed, latest, comparison, available: comparison > 0, url };
}

function checkGuangmingVersion() {
  if (!versionCheck || Date.now() >= versionCheckUntil) {
    versionCheckUntil = Date.now() + 60 * 60 * 1000;
    versionCheck = readGuangmingVersion().catch(() => {
      versionCheckUntil = Date.now() + 60 * 1000;
      return { installed: chrome.runtime.getManifest().version, url: RELEASES_PAGE, unavailable: true };
    });
  }
  return versionCheck;
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    RELEASES_PAGE, REPO_API, LATEST_RELEASE_API, compareGuangmingVersions, parseReleaseTag,
    sanitizeReleaseUrl, readGuangmingVersion, checkGuangmingVersion,
    resetVersionCheckCache: () => {
      versionCheck = undefined;
      versionCheckUntil = 0;
    }
  };
}
