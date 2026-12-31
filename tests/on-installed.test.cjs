const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { readFileSync } = require('node:fs');

const source = readFileSync('src/background.js', 'utf8');
const event = { addListener() {} };

for (const [reason, previousVersion, expected, reject, failure] of [
  ['install', undefined, 1, false, 'get'],
  ['update', '0.2.0', 1, false, 'get'],
  ['install', undefined, 1, false, 'set'],
  ['update', '0.2.0', 1, false, 'set'],
  ['install', undefined, 1],
  ['update', '0.2.0', 1],
  ['update', '0.3.0', 0],
  ['chrome_update', undefined, 0],
  ['shared_module_update', undefined, 0],
  ['install', undefined, 1, true]
]) {
  test(`${reason} ${previousVersion ?? ''} ${failure ?? (reject ? 'reject' : '')}`, async () => {
    let failed = false;
    let listener;
    let saved;
    let calls = 0;
    const chrome = {
      runtime: {
        onInstalled: { addListener(fn) { listener = fn; } },
        onMessage: event,
        getManifest: () => ({ version: '0.3.0' }),
        async openOptionsPage() {
          assert.ok(failure ? failed : saved);
          calls++;
          if (reject) throw new Error('No window');
        }
      },
      storage: { sync: {
        async get() {
          if (failure === 'get') {
            failed = true;
            throw new Error('get failed');
          }
          return reason === 'install' ? {} : { askWhereToSave: true };
        },
        async set(options) {
          if (failure === 'set') {
            failed = true;
            throw new Error('set failed');
          }
          saved = options;
        }
      } },
      tabs: { onCreated: event, onUpdated: event },
      downloads: { onChanged: event, onDeterminingFilename: event },
      debugger: { onEvent: event }
    };
    vm.runInNewContext(source, { chrome });
    await listener({ reason, previousVersion });
    assert.equal(calls, expected);
    if (failure) return;
    assert.equal(saved.filingLevel, '2');
    if (reason === 'install' || reason === 'update') assert.equal(saved.askWhereToSave, false);
  });
}
