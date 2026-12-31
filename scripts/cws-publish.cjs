const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

function validateConfig(env) {
  const config = {};
  for (const [key, name] of Object.entries({
    CWS_PUBLISHER_ID: 'publisherId',
    CWS_EXTENSION_ID: 'extensionId',
    CWS_CLIENT_ID: 'clientId',
    CWS_CLIENT_SECRET: 'clientSecret',
    CWS_REFRESH_TOKEN: 'refreshToken'
  })) {
    const value = env[key];
    if (typeof value !== 'string' || !value.trim()) throw new Error(key);
    config[name] = value;
  }
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(config.publisherId))
    throw new Error('CWS_PUBLISHER_ID');
  if (!/^[a-p]{32}$/.test(config.extensionId)) throw new Error('CWS_EXTENSION_ID');
  config.publishType = env.CWS_PUBLISH_TYPE ?? 'DEFAULT_PUBLISH';
  if (!['DEFAULT_PUBLISH', 'STAGED_PUBLISH'].includes(config.publishType))
    throw new Error('CWS_PUBLISH_TYPE');
  return config;
}

const zipName = /^tycg-doc-a11y-helper-v(\d+\.\d+\.\d+)\.zip$/;

function readValidatedZip(zipPath, { releaseDir = path.resolve(__dirname, '..', 'release'),
  expectedVersion, expectedSha256 } = {}) {
  const invalid = () => new Error('Invalid ZIP file');
  if (typeof zipPath !== 'string' || zipPath.split(/[\\/]/).includes('..')) throw invalid();
  const resolvedPath = path.resolve(zipPath);
  const name = path.basename(resolvedPath);
  if (!zipName.test(name) || (expectedVersion !== undefined &&
      name !== 'tycg-doc-a11y-helper-v' + expectedVersion + '.zip')) throw invalid();
  const root = fs.realpathSync(releaseDir);
  const relative = path.relative(root, resolvedPath);
  if (!relative || path.isAbsolute(relative) || relative.split(path.sep).includes('..'))
    throw invalid();
  for (let current = resolvedPath; ; current = path.dirname(current)) {
    if (fs.lstatSync(current).isSymbolicLink()) throw invalid();
    if (current === path.dirname(current)) break;
  }
  if (fs.realpathSync(resolvedPath) !== resolvedPath) throw invalid();
  const fd = fs.openSync(resolvedPath, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0));
  try {
    const stat = fs.fstatSync(fd);
    if (!stat.isFile() || stat.nlink > 1 || stat.size <= 0) throw invalid();
    const buffer = fs.readFileSync(fd);
    if (expectedSha256 !== undefined && expectedSha256 !== '' &&
        (typeof expectedSha256 !== 'string' || !/^[a-f0-9]{64}$/.test(expectedSha256) ||
         crypto.createHash('sha256').update(buffer).digest('hex') !== expectedSha256)) throw invalid();
    return buffer;
  } finally {
    fs.closeSync(fd);
  }
}

function validateZipPath(zipPath, options) {
  readValidatedZip(zipPath, options);
}

function formatApiError(label, response, data, secrets) {
  const parts = [label + ' failed'];
  if (!response.ok && Number.isInteger(response.status)) parts.push('HTTP ' + response.status);
  const error = data?.error;
  const credentials = new Set(secrets.filter(Boolean));
  if (label === 'OAuth') {
    if (['invalid_grant', 'invalid_client', 'invalid_request', 'unauthorized_client',
      'unsupported_grant_type', 'invalid_scope'].includes(error) && !credentials.has(error))
      parts.push(error);
  } else if (error && typeof error === 'object') {
    const allowedStatuses = [
      'INVALID_ARGUMENT', 'FAILED_PRECONDITION', 'OUT_OF_RANGE', 'UNAUTHENTICATED',
      'PERMISSION_DENIED', 'NOT_FOUND', 'ABORTED', 'ALREADY_EXISTS', 'RESOURCE_EXHAUSTED',
      'CANCELLED', 'DATA_LOSS', 'UNKNOWN', 'INTERNAL', 'UNAVAILABLE', 'DEADLINE_EXCEEDED',
      'UNIMPLEMENTED'
    ];
    if (allowedStatuses.includes(error.status) && !credentials.has(error.status))
      parts.push(error.status);
    if (typeof error.message === 'string') {
      const original = error.message;
      const ranges = [];
      const literals = new Set(credentials);
      for (const value of credentials) literals.add(encodeURIComponent(value));
      for (const value of literals) {
        let start = original.indexOf(value);
        while (start !== -1) {
          ranges.push([start, start + value.length]);
          start = original.indexOf(value, start + 1);
        }
      }
      const tokens = /[Bb][Ee][Aa][Rr][Ee][Rr]\s+\S+|(?:ya29\.|1\/\/)\S+/g;
      for (const match of original.matchAll(tokens)) {
        ranges.push([match.index, match.index + match[0].length]);
      }
      ranges.sort((a, b) => a[0] - b[0]);
      let redacted = '';
      let end = -1;
      for (const [start, stop] of ranges) {
        if (start > end) {
          redacted += original.slice(Math.max(0, end), start) + '[REDACTED]';
        }
        end = Math.max(end, stop);
      }
      const message = (redacted + original.slice(Math.max(0, end)))
        .replace(/[\p{Cc}\p{Cf}\u2028\u2029]+/gu, ' ').trim();
      if (message) parts.push(Array.from(message).slice(0, 200).join(''));
    }
  }
  return new Error(parts.join(': '));
}

async function request(fetchImpl, url, options, label, config, accessToken) {
  const secrets = [config.clientId, config.clientSecret, config.refreshToken,
    config.publisherId, config.extensionId, accessToken];
  let response;
  let data;
  try {
    response = await fetchImpl(url, {
      redirect: 'error', signal: AbortSignal.timeout(60000), ...options
    });
    data = await response.json();
  } catch (error) {
    if (response && !response.ok) throw formatApiError(label, response, null, secrets);
    const timeout = ['TimeoutError', 'AbortError'].includes(error?.name);
    throw new Error(label + ' failed' + (timeout ? ': timeout' : ''));
  }
  if (!response.ok || !data || typeof data !== 'object' || Array.isArray(data) || data.error)
    throw formatApiError(label, response, data, secrets);
  return data;
}

async function exchangeAccessToken(config, fetchImpl) {
  const data = await request(fetchImpl, 'https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'refresh_token', client_id: config.clientId,
      client_secret: config.clientSecret, refresh_token: config.refreshToken
    })
  }, 'OAuth', config);
  if (typeof data.access_token !== 'string' || !data.access_token.trim())
    throw new Error('OAuth access token missing');
  return data.access_token;
}

function endpoint(config, action) {
  const prefix = action === 'upload' ? '/upload' : '';
  return `https://chromewebstore.googleapis.com${prefix}/v2/publishers/${config.publisherId}/items/${config.extensionId}:${action}`;
}

async function uploadPackage(config, accessToken, zipBuffer, fetchImpl, expectedVersion) {
  const data = await request(fetchImpl, endpoint(config, 'upload'), {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + accessToken, 'Content-Type': 'application/zip' },
    body: zipBuffer
  }, 'Upload', config, accessToken);
  if (data.uploadState === 'FAILED' ||
      (data.itemId !== config.extensionId) ||
      (expectedVersion !== undefined && data.crxVersion !== expectedVersion))
    throw new Error('Upload failed');
  return data;
}

async function waitForUploadReady(config, accessToken, initialUpload, fetchImpl, {
  intervalMs = 5000, maxAttempts = 12,
  sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
} = {}) {
  const state = initialUpload.uploadState;
  if (state === 'FAILED' || initialUpload.error) throw new Error('Upload failed');
  if (state === 'SUCCEEDED') return state;
  if (!['IN_PROGRESS', 'UPLOAD_IN_PROGRESS'].includes(state)) throw new Error('Upload failed');
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    await sleep(intervalMs);
    const data = await request(fetchImpl, endpoint(config, 'fetchStatus'), {
      method: 'GET', headers: { Authorization: 'Bearer ' + accessToken }
    }, 'Upload', config, accessToken);
    if (data.itemId !== config.extensionId) throw new Error('Upload failed');
    const current = data.lastAsyncUploadState;
    if (current === 'SUCCEEDED') return current;
    if (current !== 'IN_PROGRESS') throw new Error('Upload failed');
  }
  throw new Error('Upload timeout');
}

async function publishItem(config, accessToken, fetchImpl) {
  const data = await request(fetchImpl, endpoint(config, 'publish'), {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + accessToken, 'Content-Type': 'application/json' },
    body: JSON.stringify({ publishType: config.publishType })
  }, 'Publish', config, accessToken);
  if (!['PENDING_REVIEW', 'STAGED', 'PUBLISHED', 'PUBLISHED_TO_TESTERS'].includes(data.state)) {
    throw new Error('Publish failed');
  }
  return data.state;
}

async function publishZipToChromeWebStore({ zipPath, env, fetchImpl = fetch, pollOptions,
  releaseDir = env.CWS_RELEASE_DIR || undefined, expectedVersion = env.CWS_EXPECTED_VERSION,
  expectedSha256 = env.CWS_EXPECTED_SHA256 }) {
  const config = validateConfig(env);
  const zip = readValidatedZip(zipPath, { releaseDir, expectedVersion, expectedSha256 });
  const version = expectedVersion ?? zipName.exec(path.basename(zipPath))[1];
  const token = await exchangeAccessToken(config, fetchImpl);
  const upload = await uploadPackage(config, token, zip, fetchImpl, version);
  const uploadState = await waitForUploadReady(config, token, upload, fetchImpl, pollOptions);
  const publishState = await publishItem(config, token, fetchImpl);
  return { uploadState, publishState, itemId: config.extensionId };
}

module.exports = { validateConfig, validateZipPath, readValidatedZip, exchangeAccessToken, uploadPackage,
  waitForUploadReady, publishItem, publishZipToChromeWebStore };

if (require.main === module) {
  publishZipToChromeWebStore({ zipPath: process.argv[2], env: process.env })
    .then(() => console.log('Upload succeeded. Publish request accepted.'))
    .catch(error => {
      console.error(error.message);
      process.exitCode = 1;
    });
}
