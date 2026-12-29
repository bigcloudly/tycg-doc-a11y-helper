const { test } = require('node:test');
const assert = require('node:assert/strict');
const {
  RELEASES_PAGE, LATEST_RELEASE_API, compareQingxiVersions, parseReleaseTag,
  sanitizeReleaseUrl, readQingxiVersion, checkQingxiVersion, resetVersionCheckCache
} = require('../src/version-check.js');

const installed = '0.1.0';
const url = RELEASES_PAGE + '/tag/v0.2.0';

test('compare versions', () => {
  assert.equal(compareQingxiVersions(installed, '0.2.0'), -1);
  assert.equal(compareQingxiVersions(installed, installed), 0);
  assert.equal(compareQingxiVersions('0.1', installed), 0);
  assert.equal(compareQingxiVersions('0.10.48', installed), 1);
  assert.equal(compareQingxiVersions('1.0.0', '0.99.99'), 1);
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

  const release = { tag_name: 'v0.2.0', html_url: url };
  const newer = { installed, latest: '0.2.0', available: true, url };
  const unavailable = { installed, unavailable: true, url: RELEASES_PAGE };
  const fetch = t.mock.fn(async () => Response.json(release));
  global.fetch = fetch;
  assert.deepEqual(await checkQingxiVersion(), newer);
  assert.deepEqual(await checkQingxiVersion(), newer);
  assert.equal(fetch.mock.callCount(), 1);
  assert.equal(fetch.mock.calls[0].arguments[0], LATEST_RELEASE_API);

  for (const tag_name of [installed, '0.0.9']) {
    global.fetch = async () => Response.json({ tag_name });
    assert.equal((await readQingxiVersion()).available, false);
  }
  global.fetch = async () => new Response(null, { status: 404 });
  resetVersionCheckCache();
  assert.deepEqual(await checkQingxiVersion(), {
    installed, available: false, noRelease: true, url: RELEASES_PAGE
  });

  for (const invalid of [{ draft: true }, { prerelease: true }, { tag_name: 'bad' }]) {
    global.fetch = async () => Response.json({ ...release, ...invalid });
    resetVersionCheckCache();
    assert.deepEqual(await checkQingxiVersion(), unavailable);
  }
  global.fetch = async () => new Response(null, { status: 500 });
  resetVersionCheckCache();
  assert.deepEqual(await checkQingxiVersion(), unavailable);
  global.fetch = async () => { throw new Error('offline'); };
  resetVersionCheckCache();
  assert.deepEqual(await checkQingxiVersion(), unavailable);
});
