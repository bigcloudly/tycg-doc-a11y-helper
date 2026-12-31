const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { validateConfig, validateZipPath, readValidatedZip, publishZipToChromeWebStore } =
  require('../scripts/cws-publish.cjs');

const env = {
  CWS_PUBLISHER_ID: '00000000-0000-0000-0000-000000000000',
  CWS_EXTENSION_ID: 'a'.repeat(32),
  CWS_CLIENT_ID: 'client',
  CWS_CLIENT_SECRET: 'private-secret',
  CWS_REFRESH_TOKEN: 'private-refresh'
};

test('configuration validates keys without exposing values', () => {
  assert.equal(validateConfig(env).publishType, 'DEFAULT_PUBLISH');
  for (const [key, value] of Object.entries({
    CWS_CLIENT_SECRET: undefined, CWS_CLIENT_ID: ' ', CWS_REFRESH_TOKEN: '',
    CWS_PUBLISHER_ID: 'private-secret', CWS_EXTENSION_ID: 'q'.repeat(32),
    CWS_PUBLISH_TYPE: 'private-refresh'
  })) {
    assert.throws(() => validateConfig({ ...env, [key]: value }), { message: key });
  }
});

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'cws-'));
  t.after(() => fs.rmSync(dir, { recursive: true }));
  const zip = path.join(dir, 'tycg-doc-a11y-helper-v1.2.3.zip');
  fs.writeFileSync(zip, 'test');
  return zip;
}

test('ZIP validation', async t => {
  const zip = fixture(t);
  const releaseDir = path.dirname(zip);
  await assert.rejects(publishZipToChromeWebStore({
    zipPath: zip, env: { ...env, CWS_RELEASE_DIR: path.dirname(__filename) },
  }), /Invalid ZIP/);

  const bytes = fs.readFileSync(zip);
  const expectedSha256 = require('node:crypto').createHash('sha256').update(bytes).digest('hex');
  assert.deepEqual(readValidatedZip(zip, { releaseDir, expectedSha256 }), bytes);
  for (const hash of ['bad', '0'.repeat(64)]) {
    assert.throws(() => readValidatedZip(zip, { releaseDir, expectedSha256: hash }), /Invalid ZIP/);
  }
  const options = { releaseDir };
  const wrong = path.join(releaseDir, 'item.zip');
  fs.copyFileSync(zip, wrong);
  for (const zipPath of [releaseDir + '/../' + path.basename(zip), wrong]) {
    assert.throws(() => readValidatedZip(zipPath, options), /Invalid ZIP/);
    await assert.rejects(publishZipToChromeWebStore({ zipPath, env, releaseDir }), /Invalid ZIP/);
  }
  assert.throws(() => readValidatedZip(zip, { releaseDir, expectedVersion: '1.2.4' }), /Invalid ZIP/);
  assert.throws(() => validateZipPath(zip + '.missing.zip'));
  assert.throws(() => validateZipPath(__filename));
  validateZipPath(zip, options);
  fs.truncateSync(zip);
  assert.throws(() => validateZipPath(zip, options));
});

const oauth = { access_token: 'private-access' };
const identity = { itemId: env.CWS_EXTENSION_ID, crxVersion: '1.2.3' };
const pending = { ...identity, uploadState: 'IN_PROGRESS' };
const done = { ...identity, uploadState: 'SUCCEEDED' };

function submit(t, replies, overrides = {}) {
  const fetchImpl = t.mock.fn(async () => {
    const reply = replies.shift();
    return reply instanceof Response ? reply : Response.json(reply);
  });
  const zipPath = fixture(t);
  const result = publishZipToChromeWebStore({
    zipPath, env: { ...env, ...overrides, CWS_RELEASE_DIR: path.dirname(zipPath) }, fetchImpl,
    pollOptions: { maxAttempts: 2, sleep: async () => {} }
  });
  return { result, fetchImpl };
}

const polling = { ...identity, lastAsyncUploadState: 'IN_PROGRESS' };
for (const uploads of [ [done], [pending, polling, { ...identity, lastAsyncUploadState: 'SUCCEEDED' }] ]) {
  test('publish after ' + uploads.length + ' upload responses', async t => {
    const { result, fetchImpl } = submit(t, [oauth, ...uploads, { state: 'PENDING_REVIEW' }]);
    assert.deepEqual(await result, {
      uploadState: 'SUCCEEDED', publishState: 'PENDING_REVIEW', itemId: env.CWS_EXTENSION_ID
    });
    const calls = fetchImpl.mock.calls;
    assert.equal(calls.length, uploads.length + 2);
    assert.equal(calls[0].arguments[1].body.get('grant_type'), 'refresh_token');
    assert.match(calls[1].arguments[0], /:upload$/);
    assert.equal(calls[1].arguments[1].headers.Authorization, 'Bearer private-access');
    for (const call of calls.slice(2, -1)) assert.match(call.arguments[0], /:fetchStatus$/);
    assert.match(calls.at(-1).arguments[0], /:publish$/);
    assert.deepEqual(JSON.parse(calls.at(-1).arguments[1].body), { publishType: 'DEFAULT_PUBLISH' });
  });
}

for (const [message, replies] of [
  ['OAuth failed', [{ error: 'private-secret' }]],
  ['Upload failed', [oauth, {}]],
  ['Upload failed', [oauth, { uploadState: 'UNKNOWN' }]],
  ['Upload failed', [oauth, pending, {}]],
  ['Upload failed', [oauth, pending, { lastAsyncUploadState: 'UNKNOWN' }]],
  ...[{}, ...['REJECTED', 'CANCELLED', 'ITEM_STATE_UNSPECIFIED', 'UNKNOWN'].map(state => ({ state }))]
    .map(reply => ['Publish failed', [oauth, done, reply]]),
  ['Upload failed', [oauth, { uploadState: 'FAILED' }]],
  ['Upload failed', [oauth, { uploadState: 'SUCCEEDED', crxVersion: '1.2.3' }]],
  ['Upload failed', [oauth, { uploadState: 'SUCCEEDED', itemId: env.CWS_EXTENSION_ID }]],
  ['Upload failed', [oauth, pending, { lastAsyncUploadState: 'SUCCEEDED' }]],
  ['Upload failed', [oauth, { ...done, crxVersion: '1.2.4' }]],
  ['Upload failed', [oauth, { ...done, itemId: 'wrong' }]],
  ['Upload failed', [oauth, pending, done]],
  ['Upload failed', [oauth, pending, { lastAsyncUploadState: 'NOT_FOUND' }]],
  ['Upload failed', [oauth, pending, { lastAsyncUploadState: 'UPLOAD_STATE_UNSPECIFIED' }]],
  ['Upload failed', [oauth, pending, { lastAsyncUploadState: 'SUCCEEDED', itemId: 'wrong' }]],
  ['Upload timeout', [oauth, pending, polling, polling]]
]) {
  test(message, async t => {
    const count = replies.length;
    const { result, fetchImpl } = submit(t, replies);
    await assert.rejects(result, { message });
    assert.equal(fetchImpl.mock.callCount(), count);
  });
}

for (const state of ['STAGED', 'PUBLISHED', 'PUBLISHED_TO_TESTERS']) {
  test(state, async t => {
    const { result } = submit(t, [oauth, done, { state }]);
    assert.equal((await result).publishState, state);
  });
}

test('publish reports safe HTTP diagnostics', async t => {
  const error = { code: 400, status: 'FAILED_PRECONDITION', message: 'Item is already pending review' };
  const { result } = submit(t, [oauth, done, Response.json({ error }, { status: 400 })]);
  await assert.rejects(result, { message: 'Publish failed: HTTP 400: FAILED_PRECONDITION: Item is already pending review' });
});

test('publish redacts URL-encoded credentials', async t => {
  const error = { message: 'secret=ab%2Bc%2Fd' };
  const { result } = submit(t, [oauth, done, { error }], { CWS_CLIENT_SECRET: 'ab+c/d' });
  await assert.rejects(result, { message: 'Publish failed: secret=[REDACTED]' });
});

test('publish redacts credentials and identifiers on HTTP success', async t => {
  const values = [env.CWS_CLIENT_ID, env.CWS_CLIENT_SECRET, env.CWS_REFRESH_TOKEN,
    oauth.access_token, env.CWS_PUBLISHER_ID, env.CWS_EXTENSION_ID, 'Bearer xxx', 'ya29.foo', '1//bar'];
  const { result } = submit(t, [oauth, done, { error: { message: values.join('\n\0') } }]);
  await assert.rejects(result, { message: 'Publish failed: ' + values.map(() => '[REDACTED]').join(' ') });
});

test('publish omits unknown statuses and statuses matching the client secret', async t => {
  for (const [status, secret] of [
    ['CUSTOM_STATUS', 'private-secret'],
    ['PRIVATE_SECRET', 'PRIVATE_SECRET'],
    ['INTERNAL', 'INTERNAL']
  ]) {
    const { result } = submit(t, [oauth, done, { error: { status } }], { CWS_CLIENT_SECRET: secret });
    await assert.rejects(result, { message: 'Publish failed' });
  }
});

test('publish merges Bearer and overlapping credential matches', async t => {
  const error = { message: 'Bearer abc def' };
  const { result } = submit(t, [oauth, done, { error }], { CWS_CLIENT_SECRET: 'abc def' });
  await assert.rejects(result, { message: 'Publish failed: [REDACTED]' });
});

test('OAuth reports only allowed codes', async t => {
  for (const error of ['invalid_grant', 'private-secret']) {
    const { result } = submit(t, [Response.json({ error }, { status: 400 })]);
    await assert.rejects(result, { message: 'OAuth failed: HTTP 400' + (error === 'invalid_grant' ? ': invalid_grant' : '') });
  }
});
