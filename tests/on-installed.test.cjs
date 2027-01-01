const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { readFileSync } = require('node:fs');

const source = readFileSync('src/background.js', 'utf8');
const event = { addListener() {} };

const existing = {
  askWhereToSave: true,
  downloadFolder: 'CustomFolder',
  filingLevel: '3',
  attachmentPrefix: undefined
};

async function run(input = {}) {
  const { reason = 'update', previousVersion, version = 1,
  currentVersion = '0.3.0', seen, installPending, options = existing, failure, localFailure, localGetFailures = 0, localSetFailures = 0, reject = false } = input;
  let listener;
  let localSetAttempts = 0;
  const result = { opened: 0, localGetAttempts: 0, sync: [], local: [] };
  const chrome = {
    runtime: {
      onInstalled: { addListener(fn) { listener = fn; } },
      onMessage: event,
      getManifest: () => ({ version: currentVersion }),
      async openOptionsPage() {
        result.opened++;
        if (reject) throw new Error('No window');
      }
    },
    storage: {
      sync: {
        async get(keys) {
          result.keys = [...keys];
          if (failure === 'get') throw new Error('get failed');
          return options;
        },
        async set(values) {
          result.sync.push({ ...values });
          if (failure === 'set') throw new Error('set failed');
          Object.assign(options, values);
        }
      },
      local: {
        async get(key) {
          result.localKey = [...key];
          result.localGetAttempts++;
          if (localFailure === 'get' || result.localGetAttempts <= localGetFailures) throw new Error('local get failed');
          const stored = {};
          if (seen !== undefined) stored.optionsPageVersion = seen;
          if (installPending !== undefined) stored.optionsPageInstallPending = installPending;
          return stored;
        },
        async set(values) {
          if (++localSetAttempts <= localSetFailures) throw new Error('local set failed');
          result.local.push({ ...values });
        }
      }
    },
    tabs: { onCreated: event, onUpdated: event },
    downloads: { onChanged: event, onDeterminingFilename: event },
    debugger: { onEvent: event }
  };
  const script = source.replace(/const OPTIONS_PAGE_VERSION = \d+;/, `const OPTIONS_PAGE_VERSION = ${version};`);
  const context = vm.createContext({ chrome });
  vm.runInContext(script, context);
  assert.equal(vm.runInContext('OPTIONS_PAGE_VERSION', context), version);
  const defaults = { ...vm.runInContext('DEFAULT_OPTIONS', context) };
  const original = { ...options };
  await listener({ reason, previousVersion: 'previousVersion' in input ? previousVersion : '0.2.0' });
  assert.equal(result.keys, undefined);
  assert.deepEqual(result.sync, []);
  assert.deepEqual(options, original);
  assert.deepEqual(result.localKey, ['optionsPageVersion', 'optionsPageInstallPending']);
  return { ...result, defaults, localSetAttempts };
}

for (const failure of [undefined, 'get', 'set']) {
  test(`install with sync ${failure ?? 'success'}`, async () => {
    const result = await run({ reason: 'install', options: { ...existing, crossDevice: true }, failure });
    assert.equal(result.opened, 1);
    assert.deepEqual(result.sync, []);
    assert.deepEqual(result.local, [{ optionsPageVersion: 1, optionsPageInstallPending: false }]);
  });
}

for (const version of [1, 2]) {
  for (const seen of version === 2 ? [undefined, 1, 1e30] : [undefined, 1]) {
    test(`update to page ${version} from ${seen ?? 'unrecorded'}`, async () => {
      const result = await run({ version, seen });
      assert.equal(result.opened, version === 2 ? 1 : 0);
      assert.deepEqual(result.local, seen === version ? [] : [{ optionsPageVersion: version }]);
    });
  }
}

test('install records page version 2 after two failed reads and skips reopening on update', async () => {
  const install = await run({ reason: 'install', version: 2, localGetFailures: 2 });
  assert.equal(install.opened, 1);
  assert.equal(install.localGetAttempts, 3);
  assert.deepEqual(install.local, [{ optionsPageVersion: 2, optionsPageInstallPending: false }]);

  const update = await run({
    reason: 'update', version: 2, seen: install.local[0].optionsPageVersion,
    installPending: install.local[0].optionsPageInstallPending
  });
  assert.equal(update.opened, 0);
  assert.deepEqual(update.local, []);
});

for (const localFailure of [undefined, 'get']) {
  test(`failed install retries on update with page version 1 (local get: ${localFailure ?? 'success'})`, async () => {
    const install = await run({ reason: 'install', reject: true, localFailure });
    assert.equal(install.opened, 1);
    assert.deepEqual(install.local, [{ optionsPageInstallPending: true }]);
    const update = await run({ installPending: install.local[0].optionsPageInstallPending });
    assert.equal(update.opened, 1);
    assert.deepEqual(update.local, [{ optionsPageVersion: 1, optionsPageInstallPending: false }]);
  });
}

for (const reason of ['install', 'update']) {
  test(`${reason} preserves the recorded version after a rejected opening`, async () => {
    const result = await run({ reason, version: reason === 'install' ? 1 : 2, seen: 1, reject: true });
    assert.equal(result.opened, 1);
    assert.deepEqual(result.local, reason === 'install' ? [{ optionsPageInstallPending: true }] : []);
  });
}

for (const reason of ['update']) {
  test(`${reason} at the same extension version skips opening and redundant sync writes`, async () => {
    const { defaults } = await run({ reason: 'install' });
    const result = await run({ previousVersion: '0.3.0', version: 2, options: defaults });
    assert.equal(result.opened, 0);
    assert.deepEqual(result.sync, []);
    assert.deepEqual(result.local, []);
  });
}

for (const reason of ['chrome_update', 'shared_module_update']) {
  test(`${reason} ignores a newer options page version`, async () => {
    const result = await run({ reason, previousVersion: undefined, seen: 1, version: 2 });
    assert.equal(result.opened, 0);
    assert.deepEqual(result.local, []);
  });
}

test('retries a failed local write and records the new version', async () => {
  const result = await run({ seen: 1, version: 2, localSetFailures: 1 });
  assert.equal(result.localSetAttempts, 2);
  assert.deepEqual(result.local, [{ optionsPageVersion: 2 }]);
});

test('two failed local writes resolve without another attempt', async () => {
  const result = await run({ seen: 1, version: 2, localSetFailures: 2 });
  assert.equal(result.localSetAttempts, 2);
  assert.deepEqual(result.local, []);
});

test('update retries a failed local read and opens for a newer page version', async () => {
  const result = await run({ reason: 'update', seen: 1, version: 2, localGetFailures: 1 });
  assert.equal(result.localGetAttempts, 2);
  assert.equal(result.opened, 1);
});

test('update ignores a string false install flag', async () => {
  const result = await run({ reason: 'update', seen: 1, version: 1, installPending: 'false' });
  assert.equal(result.opened, 0);
});

test('local read failure skips update but still opens on install', async () => {
  const update = await run({ version: 2, localFailure: 'get' });
  assert.equal(update.opened, 0);
  assert.deepEqual(update.local, []);
  const install = await run({ reason: 'install', localFailure: 'get' });
  assert.equal(install.opened, 1);
  assert.deepEqual(install.local, [{ optionsPageInstallPending: false }]);
});

test('downgrade preserves the newer page version', async () => {
  const result = await run({ previousVersion: '0.3.0', currentVersion: '0.2.0', version: 2, seen: 3 });
  assert.equal(result.opened, 0);
  assert.deepEqual(result.local, []);
});

test('same-version reload skips an older recorded page version', async () => {
  const result = await run({ previousVersion: '0.3.0', version: 2, seen: 1 });
  assert.equal(result.opened, 0);
  assert.deepEqual(result.local, []);
});
