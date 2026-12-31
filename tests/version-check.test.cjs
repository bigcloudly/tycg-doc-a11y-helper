const { test } = require('node:test');
const assert = require('node:assert/strict');
const {
  RELEASES_PAGE, REPO_API, LATEST_RELEASE_API, compareGuangmingVersions, parseReleaseTag,
  sanitizeReleaseUrl, readGuangmingVersion, checkGuangmingVersion, resetVersionCheckCache
} = require('../src/version-check.js');

const installed = '0.1.0';
const url = RELEASES_PAGE + '/tag/v0.2.0';

test('compare versions', () => {
  assert.equal(compareGuangmingVersions(installed, '0.2.0'), -1);
  assert.equal(compareGuangmingVersions(installed, installed), 0);
  assert.equal(compareGuangmingVersions('0.1', installed), 0);
  assert.equal(compareGuangmingVersions('0.10.48', installed), 1);
  assert.equal(compareGuangmingVersions('1.0.0', '0.99.99'), 1);
});

test('parse stable tags', () => {
  assert.equal(parseReleaseTag('v0.2.0'), '0.2.0');
  assert.equal(parseReleaseTag('0.2.0'), '0.2.0');
  assert.equal(parseReleaseTag('1.2.3.4'), '1.2.3.4');
  for (const tag of ['', null, 2, '1.x', '1.2.3.4.5', '1.123456', 'v1.2-beta']) {
    assert.equal(parseReleaseTag(tag), null);
  }
});

test('restrict downloads to repository releases', () => {
  assert.equal(sanitizeReleaseUrl(url), url);
  for (const raw of ['https://example.org/', 'javascript:void(0)', 'invalid',
    url.replace('https://', 'https://user:pass@'), url + '?a=1', url + '#x',
    RELEASES_PAGE + '/download/v0.2.0/a.zip', RELEASES_PAGE + '-other',
    RELEASES_PAGE + '/%2e%2e/issues', RELEASES_PAGE + '-other/tag/v1.0']) {
    assert.equal(sanitizeReleaseUrl(raw), RELEASES_PAGE);
  }
});

test('release checks and cache', async t => {
  const originalFetch = global.fetch;
  const originalChrome = global.chrome;
  global.chrome = { runtime: { getManifest: () => ({ version: installed }) } };
  t.after(() => {
    global.fetch = originalFetch;
    global.chrome = originalChrome;
    resetVersionCheckCache();
  });

  const release = { tag_name: 'v0.2.0', html_url: 'https://evil.example/' };
  const newer = { installed, latest: '0.2.0', comparison: 1, available: true, url };
  const unavailable = { installed, unavailable: true, url: RELEASES_PAGE };
  const fetch = t.mock.fn(async () => Response.json(release));
  global.fetch = fetch;
  assert.deepEqual(await checkGuangmingVersion(), newer);
  assert.deepEqual(await checkGuangmingVersion(), newer);
  assert.equal(fetch.mock.callCount(), 1);
  assert.equal(fetch.mock.calls[0].arguments[0], LATEST_RELEASE_API);

  for (const [tag_name, comparison] of [[installed, 0], ['0.0.9', -1]]) {
    global.fetch = async () => Response.json({ ...release, tag_name });
    assert.deepEqual(await readGuangmingVersion(), {
      installed, latest: tag_name, comparison, available: false,
      url: RELEASES_PAGE + '/tag/' + tag_name
    });
  }
  const missingRelease = () => new Response(null, { status: 404 });
  global.fetch = async api => {
    if (api === LATEST_RELEASE_API) return missingRelease();
    assert.equal(api, REPO_API);
    return Response.json({ private: false });
  };
  resetVersionCheckCache();
  assert.deepEqual(await checkGuangmingVersion(), {
    installed, available: false, noRelease: true, url: RELEASES_PAGE
  });

  for (const repoResponse of [missingRelease(), Response.json({ private: true })]) {
    global.fetch = async api => api === REPO_API ? repoResponse : missingRelease();
    resetVersionCheckCache();
    assert.deepEqual(await checkGuangmingVersion(), unavailable);
  }

  for (const invalid of [{ draft: true }, { prerelease: true }, { tag_name: 'bad' }]) {
    global.fetch = async () => Response.json({ ...release, ...invalid });
    resetVersionCheckCache();
    assert.deepEqual(await checkGuangmingVersion(), unavailable);
  }
  global.fetch = async () => new Response(null, { status: 500 });
  resetVersionCheckCache();
  assert.deepEqual(await checkGuangmingVersion(), unavailable);
  global.fetch = async () => { throw new Error('offline'); };
  resetVersionCheckCache();
  assert.deepEqual(await checkGuangmingVersion(), unavailable);
});

test('popup displays release status and rejects unsafe links', async () => {
  const source = require('node:fs').readFileSync(require.resolve('../src/popup.js'), 'utf8');
  const cases = [
    [{ available: true, comparison: 1, latest: '0.2.0', url }, '可更新至 v0.2.0。'],
    [{ comparison: 0, latest: installed, url: RELEASES_PAGE }, '目前已是最新版本（v0.1.0）。'],
    [{ comparison: -1, latest: '0.0.9', url: RELEASES_PAGE + '-other' }, '高於 GitHub 最新正式版（v0.0.9）。'],
    [{ noRelease: true, url: url + '?a=1' }, 'GitHub 尚未發佈正式版本。']
  ];
  for (const [result, message] of cases) {
    const status = {};
    const download = { href: 'original' };
    await require('node:vm').runInNewContext(source, {
      document: { getElementById: id => ({
        'guangming-version': status, 'guangming-download': download
      })[id] },
      chrome: { runtime: {
        getManifest: () => ({ version: installed }),
        sendMessage: async () => result
      } }
    });
    assert.equal(status.textContent, '已安裝 v0.1.0，' + message);
    assert.equal(download.href, result.comparison >= 0 ? result.url : 'original');
  }
});
