const fs = require('node:fs');
const { extname } = require('node:path');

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

function validateZipPath(zipPath) {
  const stat = typeof zipPath === 'string' && fs.lstatSync(zipPath, { throwIfNoEntry: false });
  if (!stat?.isFile() || extname(zipPath) !== '.zip' || !stat.size)
    throw new Error('Invalid ZIP file');
}

async function request(fetchImpl, url, options, label) {
  try {
    const response = await fetchImpl(url, {
      redirect: 'error', signal: AbortSignal.timeout(60000), ...options
    });
    if (!response.ok) throw new Error();
    const data = await response.json();
    if (!data || typeof data !== 'object' || Array.isArray(data) || data.error) throw new Error();
    return data;
  } catch {
    throw new Error(label + ' failed');
  }
}

async function exchangeAccessToken(config, fetchImpl) {
  const data = await request(fetchImpl, 'https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'refresh_token', client_id: config.clientId,
      client_secret: config.clientSecret, refresh_token: config.refreshToken
    })
  }, 'OAuth');
  if (typeof data.access_token !== 'string' || !data.access_token.trim())
    throw new Error('OAuth access token missing');
  return data.access_token;
}

function endpoint(config, action) {
  const prefix = action === 'upload' ? '/upload' : '';
  return `https://chromewebstore.googleapis.com${prefix}/v2/publishers/${config.publisherId}/items/${config.extensionId}:${action}`;
}

async function uploadPackage(config, accessToken, zipBuffer, fetchImpl) {
  const data = await request(fetchImpl, endpoint(config, 'upload'), {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + accessToken, 'Content-Type': 'application/zip' },
    body: zipBuffer
  }, 'Upload');
  if (data.uploadState === 'FAILED') throw new Error('Upload failed');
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
    }, 'Upload status');
    const current = data.lastAsyncUploadState ?? data.uploadState;
    if (current === 'SUCCEEDED') return current;
    if (!['IN_PROGRESS', 'UPLOAD_IN_PROGRESS'].includes(current)) throw new Error('Upload failed');
  }
  throw new Error('Upload timeout');
}

async function publishItem(config, accessToken, fetchImpl) {
  const data = await request(fetchImpl, endpoint(config, 'publish'), {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + accessToken, 'Content-Type': 'application/json' },
    body: JSON.stringify({ publishType: config.publishType })
  }, 'Publish');
  if (!['PENDING_REVIEW', 'STAGED', 'PUBLISHED', 'PUBLISHED_TO_TESTERS'].includes(data.state)) {
    throw new Error('Publish failed');
  }
  return data.state;
}

async function publishZipToChromeWebStore({ zipPath, env, fetchImpl = fetch, pollOptions }) {
  const config = validateConfig(env);
  validateZipPath(zipPath);
  const zip = fs.readFileSync(zipPath);
  const token = await exchangeAccessToken(config, fetchImpl);
  const upload = await uploadPackage(config, token, zip, fetchImpl);
  const uploadState = await waitForUploadReady(config, token, upload, fetchImpl, pollOptions);
  const publishState = await publishItem(config, token, fetchImpl);
  return { uploadState, publishState, itemId: config.extensionId };
}

module.exports = { validateConfig, validateZipPath, exchangeAccessToken, uploadPackage,
  waitForUploadReady, publishItem, publishZipToChromeWebStore };

if (require.main === module) {
  publishZipToChromeWebStore({ zipPath: process.argv[2], env: process.env })
    .then(() => console.log('Upload succeeded. Publish request accepted.'))
    .catch(error => {
      console.error(error.message);
      process.exitCode = 1;
    });
}
