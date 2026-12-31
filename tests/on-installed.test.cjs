const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { readFileSync } = require('node:fs');

const source = readFileSync('src/background.js', 'utf8');
const event = { addListener() {} };

for (const [reason, previousVersion, expected, reject] of [
  ['install', undefined, 1],
  ['update', '0.2.0', 1],
  ['update', '0.3.0', 0],
  ['chrome_update', undefined, 0],
  ['shared_module_update', undefined, 0],
  ['install', undefined, 1, true]
]) {
  test(`${reason} ${previousVersion ?? ''} ${reject ? 'reject' : ''}`, async () => {
    let listener;
    let saved;
    let calls = 0;
    const chrome = {
      runtime: {
        onInstalled: { addListener(fn) { listener = fn; } },
        onMessage: event,
        getManifest: () => ({ version: '0.3.0' }),
        async openOptionsPage() {
          assert.ok(saved);
          calls++;
          if (reject) throw new Error('No window');
        }
      },
      storage: { sync: {
        get: async () => reason === 'install' ? {} : { askWhereToSave: true },
        async set(options) { saved = options; }
      } },
      tabs: { onCreated: event, onUpdated: event },
      downloads: { onChanged: event, onDeterminingFilename: event },
      debugger: { onEvent: event }
    };
    vm.runInNewContext(source, { chrome });
    await listener({ reason, previousVersion });
    assert.equal(saved.filingLevel, '2');
    if (reason === 'install' || reason === 'update') assert.equal(saved.askWhereToSave, false);
    assert.equal(calls, expected);
  });
}
