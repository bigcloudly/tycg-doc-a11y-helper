const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const helper = require('../src/school-site-helper.js');
const site = 'https://school.example.org/';
const entry = site + 'modules/school/index.php?op=school_content_create&type=news';
const tadnews = site + 'modules/tadnews/post.php';
const source = file => fs.readFileSync(path.join(__dirname, file), 'utf8');

test('normalize school URLs and accept only same-origin creation pages', () => {
  assert.equal(helper.parseSchoolSiteUrl('school.example.org/a?q=1#b').href, site + 'a');
  assert.equal(helper.parseSchoolSiteUrl('school.example.org').href, site);
  assert.equal(helper.parseSchoolSiteUrl('school.example.org/index.php?q=1#b').href, site + 'index.php');
  assert.equal(helper.parseSchoolSiteUrl('school.example.org/nss/p/index').href, site + 'nss/p/index');
  for (const raw of ['', 'http://school.example.org', 'https://u:p@school.example.org']) {
    assert.throws(() => helper.parseSchoolSiteUrl(raw));
  }
  for (const raw of [entry, tadnews]) {
    assert.equal(helper.parseAnnouncementEntryUrl(site, raw).entry.href, raw);
  }
  for (const raw of ['', entry + '&content_id=1', tadnews + '?nsn=1',
    entry.replace('https:', 'http:'), entry.replace('school.', 'other.'), entry.replace('//', '//u:p@')]) {
    assert.throws(() => helper.parseAnnouncementEntryUrl(site, raw));
  }
});

const invalidEntries = [
  tadnews + '?op=edit&op=delete', tadnews + '?OP=edit',
  tadnews + '?op=edit', tadnews + '?TYPE=news',
  tadnews + '?x=1;nsn=123', entry + ';content_id=1',
  tadnews + '?nsn%00x=123', entry + '&content_id%00x=1',
  entry + '&op%00x=edit', entry + '&type%00x=other',
  tadnews + '?nsn%5B%5D=1', entry + '&content.id=1', entry + '&content%20id=1',
  entry + '&op%5B%5D=edit', entry + '&type%5B%5D=other',
  tadnews + '?nsn=&nsn=123', entry + '&content_id=&content_id=123',
  entry + '&op=school_content_create&op=edit', entry + '&type=news&type=other',
  tadnews + '?NSN=1', entry + '&OP=edit', entry + '&TYPE=news',
  entry + '&nsn=', tadnews + '?CONTENT_ID='
];
test('reject duplicate and case-variant query keys in both validators', () => {
  const h = harness({}, false);
  const valid = tadnews + '?op=tad_news_form';
  h.elements.get('site').value = site;
  h.elements.get('entry').value = valid;
  assert.equal(helper.parseAnnouncementEntryUrl(site, valid).entry.href, valid);
  assert.equal(vm.runInContext('announcementEntry().href', h.context), valid);
  for (const raw of invalidEntries) {
    assert.throws(() => helper.parseAnnouncementEntryUrl(site, raw), /既有公告/);
    h.elements.get('site').value = site;
    h.elements.get('entry').value = raw;
    assert.throws(() => vm.runInContext('announcementEntry()', h.context), /既有公告/);
  }
});

test('reject ambiguous optional keys before and after tab navigation', async () => {
  const h = harness({}, false);
  h.elements.get('site').value = site;
  const form = { querySelector: () => null };
  const title = { form, value: '' };
  const document = { querySelector: selector => selector.includes('title') ? title : { form } };
  const adapter = fs.readFileSync(path.join(__dirname, '../src/announcement-adapter.js'), 'utf8');
  for (const suffix of ['&department_id=10&department_id=20', '&department.id=20',
    '&page_id=1&page_id=2', '&page%20id=2']) {
    const url = entry + suffix;
    const expected = new URL(entry + (suffix.includes('page') ? '&page_id=1' : '&department_id=10'));
    h.elements.get('entry').value = url;
    assert.throws(() => helper.parseAnnouncementEntryUrl(site, url), /重複或異常/);
    assert.throws(() => vm.runInContext('announcementEntry()', h.context), /重複或異常/);
    const matches = vm.runInContext('isMatchingAnnouncementTab', h.context);
    const tabs = { get: async () => ({ url: expected.href }) };
    assert.ok(matches(await tabs.get(), expected));
    assert.equal(matches({ url }, expected), false);
    const fill = vm.runInNewContext(adapter + '\nannouncementAdapter', { document, URL, location: { href: url } });
    await assert.rejects(fill('fill', { expectedEntry: expected.href, title: 'draft' }), /入口不符/);
    assert.equal(title.value, '');
  }
});

test('delayed save echo preserves the next draft and success message', async () => {
  const h = await options(true);
  h.input.value = site;
  h.news.value = entry;
  h.news.input();
  await h.submit();
  const success = h.status.textContent;
  assert.match(success, /已儲存/);
  h.news.value = 'draft';
  h.news.input();
  h.listeners.forEach(fn => fn({ announcementEntry: { newValue: entry } }, 'local'));
  assert.equal(h.news.value, 'draft');
  assert.equal(h.status.textContent, success);
});

test('accept consecutive dots as separate underscores in both validators', () => {
  const raw = entry + '&content..id=1';
  assert.equal(helper.parseAnnouncementEntryUrl(site, raw).entry.href, raw);
  const h = harness({}, false);
  h.elements.get('site').value = site;
  h.elements.get('entry').value = raw;
  assert.doesNotThrow(() => vm.runInContext('announcementEntry()', h.context));
});

function deferred() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
}

async function options(granted, initial, write, permissions = {}, readBack, navigator) {
  const stored = { announcementSite: site, announcementEntry: entry };
  const fields = new Map();
  const calls = [];
  const listeners = [];
  const get = id => {
    if (!fields.has(id)) fields.set(id, {
      addEventListener(type, handler) { this[type] = handler; }
    });
    return fields.get(id);
  };
  for (const key of ['downloadFolder', 'htmlSuffix', 'attachmentPrefix', 'overwriteExisting',
    'askWhereToSave', 'filingLevel', 'filingCaseNo']) get('options-form')[key] = {};
  const chrome = {
    storage: {
      sync: { get: async defaults => defaults },
      local: {
        get: async () => calls.some(([action]) => action === "set") && readBack ? readBack(stored) : calls.some(([action]) => action === "set") ? { ...stored } : initial ?? { ...stored },
        set: async data => {
          calls.push(['set', { ...data }]);
          Object.assign(stored, data);
          await write;
        }
      },
      onChanged: { addListener: fn => listeners.push((changes, area) => {
        if (area === 'local') {
          for (const [key, change] of Object.entries(changes)) stored[key] = change.newValue;
        }
        fn(changes, area);
      }) }
    },
    tabs: { create: async ({ url }) => calls.push(['tab', url]) },
    permissions: { ...permissions, request: async ({ origins }) => {
      calls.push(['request', origins[0]]);
      return granted;
    } }
  };
  const context = vm.createContext({
    chrome, navigator, URL, encodeURIComponent, document: { getElementById: get, querySelectorAll: () => [] },
    GmailHelper: require('../src/gmail-helper.js')
  });
  for (const file of ['school-site-helper.js', 'options.js']) {
    vm.runInContext(source('../src/' + file), context);
  }
  await Promise.resolve();
  const input = get('school-site-url');
  const news = get('school-entry-url');
  if (!initial) {
    assert.equal(input.value, site);
    assert.equal(news.value, entry);
  }
  return { input, news, calls, listeners, status: get('school-site-status'),
    login: get('school-site-login').click,
    submit: () => get('school-site-form').submit({ preventDefault() {} }) };
}

test('login opens the normalized address without saving', async () => {
  const h = await options(true);
  h.input.value = 'http://school.example.org';
  await h.login();
  assert.deepEqual(h.calls, []);
  assert.match(h.status.textContent, /HTTPS/);
  h.input.value = 'school.example.org#login';
  await h.login();
  assert.deepEqual(h.calls, [['tab', site]]);
  h.input.value = 'draft';
  h.listeners.forEach(fn => fn({ announcementEntry: { newValue: tadnews } }, 'local'));
  assert.equal(h.news.value, tadnews);
  assert.equal(h.input.value, 'draft');
});

for (const granted of [true, false]) {
  test('request before saving, granted=' + granted, async () => {
    const h = await options(granted);
    h.news.value = tadnews + '?nsn=2';
    await h.submit();
    assert.deepEqual(h.calls, []);
    assert.match(h.status.textContent, /編輯網址/);
    h.news.value = entry;
    await h.submit();
    assert.deepEqual(h.calls, [['request', site + '*'], ['set', { announcementSite: site, announcementEntry: entry }]]);
    assert.match(h.status.textContent, granted ? /已儲存並授權/ : /尚未授權/);
  });
}

test('late initial read preserves edited and synced fields', async () => {
  const read = deferred();
  const h = await options(true, read.promise);
  h.input.value = 'draft';
  h.input.input();
  h.listeners.forEach(fn => fn({ announcementEntry: { newValue: tadnews } }, 'local'));
  read.resolve({ announcementSite: site, announcementEntry: entry });
  await new Promise(setImmediate);
  assert.equal(h.input.value, 'draft');
  assert.equal(h.news.value, tadnews);
});

test('external changes preserve edited school input', async () => {
  const h = await options(true);
  h.input.value = 'draft';
  h.input.input();
  h.listeners.forEach(fn => fn({ announcementSite: { newValue: site } }, 'local'));
  assert.equal(h.input.value, 'draft');
  assert.equal(h.status.textContent, '設定已在其他分頁更新，已保留您目前未儲存的輸入內容。');
});

test('editing during permission request aborts save', async () => {
  const permission = deferred();
  const removed = [];
  const h = await options(permission.promise, undefined, undefined, {
    remove: async origins => removed.push(origins)
  });
  const saving = h.submit();
  h.input.value = 'draft';
  h.input.input();
  permission.resolve(true);
  await saving;
  assert.deepEqual(h.calls, [['request', site + '*']]);
  assert.equal(h.input.value, 'draft');
  assert.deepEqual(removed, []);
});

test('permission wait aborts save after external change', async () => {
  const permission = deferred();
  const h = await options(permission.promise);
  const saving = h.submit();
  h.listeners.forEach(fn => fn({ announcementEntry: { newValue: tadnews } }, 'local'));
  permission.resolve(true);
  await saving;
  assert.deepEqual(h.calls, [['request', site + '*']]);
  assert.equal(h.status.textContent, '設定已在其他分頁更新，請確認目前網址後再按一次儲存。');
});

test('matching save echo clears edited state during readback', async () => {
  const read = deferred();
  const started = deferred();
  const h = await options(true, undefined, undefined, {}, stored => {
    if (started.done) return { ...stored };
    started.done = true;
    started.resolve();
    return read.promise;
  });
  h.news.input();
  const saving = h.submit();
  await started.promise;
  h.listeners.forEach(fn => fn({ announcementEntry: { newValue: entry } }, 'local'));
  read.resolve({ announcementSite: site, announcementEntry: entry });
  await saving;
  assert.match(h.status.textContent, /^\u5df2\u5132\u5b58\u4e26\u6388\u6b0a\u5b78\u6821\u7db2\u7ad9/);
  h.listeners.forEach(fn => fn({ announcementEntry: { newValue: tadnews } }, 'local'));
  assert.equal(h.news.value, tadnews);
});

test('readback uses the final sync value after an intermediate change', async () => {
  const read = deferred();
  const started = deferred();
  const h = await options(true, undefined, undefined, {}, stored => {
    if (started.done) return { ...stored };
    started.done = true;
    started.resolve();
    return read.promise;
  });
  h.news.input();
  const saving = h.submit();
  await started.promise;
  for (const newValue of [tadnews, entry]) {
    h.listeners.forEach(fn => fn({ announcementEntry: { newValue } }, 'local'));
  }
  read.resolve({ announcementSite: site, announcementEntry: tadnews });
  await saving;
  assert.equal(h.news.value, entry);
  assert.match(h.status.textContent, /^\u5df2\u5132\u5b58\u4e26\u6388\u6b0a\u5b78\u6821\u7db2\u7ad9/);
});

test('options removes only the legacy origin when switching departments', async () => {
  const origin = new URL(site).origin;
  const initial = { announcementSite: site, announcementEntry: entry,
    announcementLastChoices: { [origin]: { groups: ["19"] }, [entry]: {} } };
  const h = await options(true, initial);
  h.news.value = entry + '&department_id=20';
  await h.submit();
  const writes = h.calls.filter(([action]) => action === 'set');
  assert.equal(writes.length, 1);
  const payload = writes[0][1];
  assert.equal(payload.announcementEntry, h.news.value);
  assert.equal(payload.announcementSite, site);
  assert.deepEqual(Object.keys(payload.announcementLastChoices), [entry]);
  const page = harness({
    permissionGranted: true,
    storage: { ...payload, announcementRemember: true },
    tabs: [{ id: 1, url: payload.announcementEntry, status: 'complete' }],
    fetchHandler: async () => { throw new Error('offline'); },
    executeScript: () => [{ result: { tags: [], groups: [{ value: '19', label: 'Group', checked: false }] } }]
  });
  await new Promise(setImmediate);
  await vm.runInContext('connectInFlight', page.context);
  assert.equal(vm.runInContext('inspected.entry', page.context), payload.announcementEntry);
  assert.equal(vm.runInContext("selected('groups').length", page.context), 0);
});

test('external update during readback wins over stale storage values', async () => {
  const read = deferred();
  const started = deferred();
  const h = await options(true, undefined, undefined, {}, stored => {
    if (started.done) return { ...stored };
    started.done = true;
    started.resolve();
    return read.promise;
  });
  h.news.value = entry;
  h.news.input();
  const saving = h.submit();
  await started.promise;
  h.listeners.forEach(fn => fn({ announcementEntry: { newValue: tadnews } }, 'local'));
  read.resolve({ announcementSite: site, announcementEntry: entry });
  await saving;
  assert.equal(h.news.value, tadnews);
  assert.equal(h.status.textContent, '設定已在其他分頁更新，請確認目前網址。');
  h.listeners.forEach(fn => fn({ announcementEntry: { newValue: entry } }, 'local'));
  assert.equal(h.news.value, entry);
});

test('delayed old event cannot hide a storage conflict', async () => {
  const read = deferred();
  const started = deferred();
  const h = await options(true, undefined, undefined, {}, stored => {
    if (started.done) return { ...stored, announcementEntry: tadnews };
    started.done = true;
    started.resolve();
    return read.promise;
  });
  h.news.value = entry;
  h.news.input();
  const saving = h.submit();
  await started.promise;
  h.listeners.forEach(fn => fn({ announcementEntry: { newValue: entry } }, 'local'));
  read.resolve({ announcementSite: site, announcementEntry: entry });
  await saving;
  assert.equal(h.news.value, tadnews);
  assert.equal(h.status.textContent, '設定已在其他分頁更新，請確認目前網址。');
  h.listeners.forEach(fn => fn({ announcementEntry: { newValue: entry } }, 'local'));
  assert.equal(h.news.value, entry);
});

test('external update during pending set wins after submit', async () => {
  const write = deferred();
  const h = await options(true, undefined, write.promise);
  const saving = h.submit();
  await new Promise(setImmediate);
  assert.equal(h.calls.at(-1)[0], 'set');
  const next = 'https://other.example.org/';
  h.listeners.forEach(fn => fn({ announcementSite: { newValue: next } }, 'local'));
  write.resolve();
  await saving;
  assert.equal(h.input.value, next);
  assert.equal(h.status.textContent, '設定已在其他分頁更新，請確認目前網址。');
});

test('edits during storage writes survive delayed onChanged', async () => {
  const write = deferred();
  const h = await options(true, undefined, write.promise);
  h.input.value = site.slice(0, -1);
  h.input.input();
  const saving = h.submit();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(h.calls.at(-1)[0], 'set');
  h.news.value = 'draft';
  h.news.input();
  write.resolve();
  await saving;
  assert.match(h.status.textContent, /已儲存先前的網址，目前修改尚未儲存/);
  assert.equal(h.news.value, 'draft');
  assert.equal(h.input.value, site);
  h.listeners.forEach(fn => fn({
    announcementEntry: { newValue: entry },
    announcementSite: { newValue: 'https://other.example.org/' }
  }, 'local'));
  assert.equal(h.news.value, 'draft');
  assert.equal(h.input.value, 'https://other.example.org/');
});

function harness(options, realPage = true) {
  let fixture = source('announcement-background.test.cjs').split('\ntest(')[0];
  if (realPage) fixture = fixture
    .replace('const stored = { ...(options.storage || {}) };', 'const stored = options.sharedStorage ?? { ...(options.storage || {}) };')
    .replace('async get() { return { ...stored }; }', 'async get() { return options.initial ?? { ...stored }; }')
    .replace("['site', 'input'], ['entry', 'input']", "['school-site-summary', 'p'], ['open-school-settings', 'button'], ['school-settings', 'details']")
    .replace("['title.js', 'announcement.js']", "['title.js', 'school-site-helper.js', 'announcement.js']")
    .replace('const context = vm.createContext({', 'const context = vm.createContext({ AbortController,')
    .replace('const context = vm.createContext', 'chrome.permissions.onAdded = { addListener: fn => chrome.permissionAdded = fn }; chrome.storage.onChanged = { addListener: fn => chrome.changed = fn }; const context = vm.createContext');
  const createHarness = vm.runInNewContext(fixture + '\ncreateHarness', {
    require, __dirname, AbortController, URL, URLSearchParams, FormData, Blob, atob, setTimeout, clearTimeout, setInterval, clearInterval, console
  });
  return createHarness(options);
}

for (const change of ['school settings', 'selected tab']) {
  test('inspect discards stale work after changing ' + change, async () => {
    const { context } = harness({
      permissionGranted: true,
      storage: { announcementSite: site, announcementEntry: entry },
      tabs: [{ id: 1, url: entry, status: 'complete' }],
      fetchHandler: async () => { throw new Error('offline'); }
    });
    await new Promise(resolve => setTimeout(resolve, 60));
    const read = deferred();
    const script = deferred();
    const { chrome } = context;
    chrome.tabs.get = () => read.promise;
    let calls = 0;
    chrome.scripting.executeScript = async () => {
      calls++;
      return script.promise;
    };
    const pending = vm.runInContext("$('tab').value = '1'; inspect()", context);
    if (change === 'school settings') {
      vm.runInContext('schoolSettingsVersion++', context);
    }
    read.resolve({ id: 1, url: entry, status: 'complete' });
    await new Promise(setImmediate);
    if (change === 'selected tab') {
      vm.runInContext("$('tab').value = '2'", context);
    }
    script.resolve([{ result: { tags: [], groups: [] } }]);
    assert.equal(await pending, false);
    assert.equal(vm.runInContext('inspected', context), null);
    assert.equal(calls, change === 'school settings' ? 0 : 1);
  });
}

test('same-origin entry switch never inspects the old tab after fetch failure', async () => {
  const h = harness({
    permissionGranted: true,
    storage: { announcementSite: site, announcementEntry: entry },
    tabs: [{ id: 1, url: entry, status: 'complete' }],
    fetchHandler: async () => { throw new Error('offline'); }
  });
  const { chrome } = h.context;
  await new Promise(resolve => setTimeout(resolve, 60));
  let calls = 0;
  chrome.scripting.executeScript = async () => { calls++; };
  chrome.changed({ announcementEntry: { newValue: tadnews } }, 'local');
  await vm.runInContext('connectInFlight', h.context).catch(() => {});
  assert.equal(vm.runInContext('inspected', h.context), null);
  assert.equal(calls, 0);
});

test('granting permission reconnects to the open announcement tab', async () => {
  const h = harness({
    storage: { announcementSite: site, announcementEntry: entry },
    tabs: [{ id: 1, url: entry, status: 'complete' }],
    fetchHandler: async () => { throw new Error('offline'); }
  });
  const { chrome } = h.context;
  await new Promise(resolve => setTimeout(resolve, 60));
  assert.equal(vm.runInContext('inspected', h.context), null);
  chrome.permissions.contains = async () => true;
  await chrome.permissionAdded();
  await vm.runInContext('connectInFlight', h.context);
  assert.equal(vm.runInContext('inspected.site', h.context), site);
  assert.equal(vm.runInContext('inspected.entry', h.context), entry);
  assert.equal(vm.runInContext('inspected.tabId', h.context), 1);
});

test('announcement without URL inputs loads, reconnects and opens options', async () => {
  const html = source('../src/announcement.html');
  assert.doesNotMatch(html, /id="(?:site|entry)"/);
  const h = harness({ permissionGranted: true, storage: { announcementSite: site, announcementEntry: entry } });
  const context = h.context;
  const summary = h.elements.get('school-site-summary');
  const changed = context.chrome.changed;
  await new Promise(resolve => setTimeout(resolve, 60));
  assert.equal(summary.textContent, '目前設定：' + site);
  let message;
  context.chrome.runtime.sendMessage = async data => { message = data; return { ok: true }; };
  await h.elements.get('open-school-settings').click();
  assert.equal(message.type, 'OPEN_PANEL_OPTIONS');
  assert.equal(vm.runInContext('announcementEntry().href', context), entry);
  assert.equal(h.fetchCalls[0].url, entry);
  const next = 'https://other.example.org/';
  changed({ announcementSite: { newValue: next }, announcementEntry: { newValue: entry.replace(site, next) } }, 'local');
  assert.equal(summary.textContent, '目前設定：' + next);
  await new Promise(resolve => setTimeout(resolve, 60));
  assert.equal(h.fetchCalls[1].url, entry.replace(site, next));
});

test('login and open read current settings without writing', async () => {
  const h = harness({ storage: { announcementSite: site, announcementEntry: entry } });
  const writes = [];
  h.context.chrome.storage.local.set = async data => writes.push(data);
  await new Promise(setImmediate);
  const next = 'https://other.example.org/';
  h.stored.announcementSite = next;
  await h.elements.get('login').click();
  h.stored.announcementEntry = tadnews.replace(site, next);
  await h.elements.get('open').click();
  assert.deepEqual(Array.from(h.createdTabs, tab => tab.url), [next, h.stored.announcementEntry]);
  assert.deepEqual(writes, []);
});

test('login merges site when entry changes during refresh', async () => {
  const h = harness({});
  await new Promise(setImmediate);
  const read = deferred();
  h.context.chrome.storage.local.get = () => read.promise;
  const login = h.elements.get('login').click();
  h.context.chrome.changed({ announcementEntry: { newValue: tadnews } }, 'local');
  read.resolve({ announcementSite: site, announcementEntry: entry });
  await login;
  assert.equal(h.createdTabs[0].url, site);
  assert.equal(vm.runInContext('announcementEntry().href', h.context), tadnews);
});

test('late announcement settings read preserves change events', async () => {
  const read = deferred();
  const h = harness({ initial: read.promise });
  h.context.chrome.changed({ announcementEntry: { newValue: tadnews } }, 'local');
  read.resolve({ announcementSite: site, announcementEntry: entry });
  await new Promise(setImmediate);
  assert.equal(vm.runInContext('announcementEntry().href', h.context), tadnews);
});

test('school switch replaces old status and ignores expired connection errors', async () => {
  const h = harness({ storage: { announcementSite: site, announcementEntry: entry } });
  await new Promise(setImmediate);
  const status = h.elements.get('status');
  const change = url => h.context.chrome.changed({
    announcementSite: { newValue: url },
    announcementEntry: { newValue: url && entry.replace(site, url) }
  }, 'local');
  status.textContent = '舊站讀取成功';
  change('');
  assert.match(status.textContent, /^尚未完整設定/);
  change('https://other.example.org/');
  await new Promise(setImmediate);
  assert.match(status.textContent, /尚未授權/);

  const old = deferred();
  h.context.connectAndInspect = () => old.promise;
  change(site);
  assert.match(status.textContent, /正在重新連線/);
  h.context.connectAndInspect = async () => { throw new Error('讀取失敗'); };
  change('https://new.example.org/');
  await new Promise(setImmediate);
  old.resolve(false);
  await new Promise(setImmediate);
  assert.equal(status.textContent, '背景自動連線未完成：讀取失敗');
});

test('tab switch during fill query discards the old tab and status', async () => {
  const h = harness({ permissionGranted: true, storage: { announcementSite: site, announcementEntry: entry } });
  await new Promise(setImmediate);
  const get = id => h.elements.get(id);
  get('title').value = 'News';
  get('body').value = '<p>Welcome</p>';
  const pending = deferred();
  const calls = [];
  const { chrome } = h.context;
  h.context.querySchoolTabs = () => {
    calls.push('query');
    return pending.promise;
  };
  h.context.waitForTabComplete = async () => {};
  h.context.connectAndInspect = async () => false;
  chrome.scripting.executeScript = async () => calls.push('script');
  chrome.tabs.update = async () => calls.push('activate');
  h.context.inspect = async () => false;
  const filling = get('fill').click();
  get('tab').value = '99';
  await get('tab').dispatch('change');
  pending.resolve([{ id: 42, url: entry }]);
  await filling;
  assert.equal(get('tab').value, '99');
  assert.deepEqual(calls, ['query']);
});

test('school switch during fill query discards the old tab and status', async () => {
  const h = harness({ permissionGranted: true, storage: { announcementSite: site, announcementEntry: entry } });
  await new Promise(setImmediate);
  const get = id => h.elements.get(id);
  get('title').value = 'News';
  get('body').value = '<p>Welcome</p>';
  const pending = deferred();
  const calls = [];
  const { chrome } = h.context;
  h.context.querySchoolTabs = () => {
    calls.push('query');
    return pending.promise;
  };
  h.context.waitForTabComplete = async () => {};
  h.context.connectAndInspect = async () => false;
  chrome.scripting.executeScript = async () => calls.push('script');
  chrome.tabs.update = async () => calls.push('activate');
  const filling = get('fill').click();
  const next = 'https://other.example.org/';
  chrome.changed({
    announcementSite: { newValue: next },
    announcementEntry: { newValue: entry.replace(site, next) }
  }, 'local');
  await new Promise(setImmediate);
  const status = get('status').textContent;
  const selectedTab = get('tab').value;
  pending.resolve([{ id: 42, url: entry }]);
  await filling;
  assert.equal(vm.runInContext('inspected', h.context), null);
  assert.equal(get('tab').value, selectedTab);
  assert.equal(get('status').textContent, status);
  assert.deepEqual(calls, ['query']);
});

test('school switch clears old choices immediately and cancels pending publish', async () => {
  const h = harness({
    permissionGranted: true,
    storage: { announcementSite: site, announcementEntry: entry }
  });
  await new Promise(setImmediate);
  const get = id => h.elements.get(id);
  assert.ok(get('tags').children.length);
  assert.ok(get('groups').children.length);
  get('title').value = 'News';
  get('body').value = '<p>Welcome</p>';
  get('post-publish-actions').hidden = false;
  const permission = deferred();
  const { chrome } = h.context;
  chrome.permissions.request = () => permission.promise;
  chrome.permissions.contains = async () => false;
  const publishing = get('publish').click();
  const next = 'https://other.example.org/';
  chrome.changed({
    announcementSite: { newValue: next },
    announcementEntry: { newValue: entry.replace(site, next) }
  }, 'local');
  assert.equal(get('tags').children.length, 0);
  assert.equal(get('groups').children.length, 0);
  assert.equal(get('tab').children.length, 1);
  assert.equal(get('tab').children[0].text, '請先讀取分頁');
  assert.equal(get('tab').value, '');
  assert.equal(get('post-publish-actions').hidden, true);
  permission.resolve(true);
  await publishing;
  assert.equal(h.fetchCalls.some(({ init }) => init.method === 'POST'), false);
});

test('stale fetch cannot render and reconnects to the new school', async () => {
  const old = deferred();
  const current = deferred();
  const h = harness({
    permissionGranted: true,
    storage: { announcementSite: site, announcementEntry: entry },
    fetchHandler: url => url === entry ? old.promise : current.promise
  });
  const connection = () => vm.runInContext('connectInFlight', h.context);
  const response = url => ({ ok: true, url, text: async () => '<form><input id="content_title"></form>' });
  await new Promise(setImmediate);
  const first = connection();
  const next = 'https://other.example.org/';
  const nextEntry = entry.replace(site, next);
  const rendered = [];
  for (const key of ['tags', 'groups']) {
    h.elements.get(key).querySelectorAll = () => { rendered.push(key); return []; };
  }
  h.context.chrome.changed({
    announcementSite: { newValue: next }, announcementEntry: { newValue: nextEntry }
  }, 'local');
  rendered.length = 0;
  old.resolve(response(entry));
  assert.equal(await first, false);
  assert.deepEqual(rendered, []);
  assert.equal(vm.runInContext('inspected', h.context), null);
  await new Promise(setImmediate);
  assert.equal(h.fetchCalls[1].url, nextEntry);
  current.resolve(response(nextEntry));
  await connection();
  assert.equal(vm.runInContext('inspected.site', h.context), next);
});

test('switch aborts pending fetch and connects before the old response', async () => {
  const old = deferred();
  const current = deferred();
  const h = harness({
    permissionGranted: true,
    storage: { announcementSite: site, announcementEntry: entry },
    fetchHandler: url => url === entry ? old.promise : current.promise
  });
  const connection = () => vm.runInContext('connectInFlight', h.context);
  const response = url => ({ ok: true, url, text: async () => '<form><input id="content_title"></form>' });
  await new Promise(setImmediate);
  const first = connection();
  const next = 'https://other.example.org/';
  const nextEntry = entry.replace(site, next);
  const signal = h.fetchCalls[0].init.signal;
  h.context.chrome.changed({
    announcementSite: { newValue: next }, announcementEntry: { newValue: nextEntry }
  }, 'local');
  assert.equal(signal.aborted, true);
  await new Promise(setImmediate);
  assert.equal(h.fetchCalls[1].url, nextEntry);
  current.resolve(response(nextEntry));
  await connection();
  assert.equal(vm.runInContext('inspected.site', h.context), next);
  old.resolve(response(entry));
  assert.equal(await first, false);
  assert.equal(vm.runInContext('inspected.site', h.context), next);
});

test('options fallback handles missing and negative replies', async () => {
  const h = harness({});
  let opened = 0;
  const runtime = h.context.chrome.runtime;
  runtime.openOptionsPage = async () => { opened++; };
  for (const reply of [undefined, { ok: false }]) {
    runtime.sendMessage = async () => reply;
    await h.elements.get('open-school-settings').click();
  }
  assert.equal(opened, 2);
  delete runtime.openOptionsPage;
  await h.elements.get('open-school-settings').click();
  assert.match(h.elements.get('status').textContent, /無法開啟設定頁/);
});

for (const path of ['index.php', 'nss/p/index']) {
  test('login and save preserve ' + path, async () => {
    const h = await options(true);
    h.input.value = site + path;
    h.news.value = entry;
    await h.login();
    await h.submit();
    assert.deepEqual(h.calls[0], ['tab', site + path]);
    assert.equal(h.calls.at(-1)[1].announcementSite, site + path);
  });
}

test('manual inspection wins over a delayed background fetch', async () => {
  const pending = deferred();
  const h = harness({
    storage: { announcementSite: site, announcementEntry: entry },
    tabs: [{ id: 1, url: entry, status: 'complete' }]
  });
  await new Promise(setImmediate);
  const run = code => vm.runInContext(code, h.context);
  h.context.fetchAnnouncementForm = () => pending.promise;
  const old = run('inspectViaFetch(announcementEntry())');
  assert.ok(await run("$('tab').value = '1'; inspect()"));
  const inspected = run('inspected');
  const groups = h.elements.get('groups').children.slice();
  assert.ok(groups.length);
  pending.resolve({ tags: [], groups: [] });
  assert.equal(await old, false);
  assert.equal(run('inspected'), inspected);
  assert.deepEqual(h.elements.get('groups').children, groups);
});

test('manual tab selection supersedes a connection waiting for the old tab', async () => {
  const wait = deferred();
  const started = deferred();
  const manual = deferred();
  const h = harness({
    permissionGranted: true,
    storage: { announcementSite: site, announcementEntry: entry },
    tabs: [1, 2].map(id => ({ id, url: entry, status: 'complete' })),
    fetchHandler: async () => { throw new Error('offline'); },
    executeScript: () => manual.promise
  });
  const run = code => vm.runInContext(code, h.context);
  h.context.waitForTabComplete = id => {
    if (id === 1) {
      started.resolve();
      return wait.promise;
    }
  };
  await started.promise;
  const old = run('connectInFlight');
  const tab = h.elements.get('tab');
  tab.value = '2';
  const change = tab.dispatch('change');
  await new Promise(setImmediate);
  const options = tab.children.slice();
  wait.resolve();
  assert.equal(await old, false);
  assert.deepEqual(tab.children, options);
  assert.equal(tab.value, '2');
  manual.resolve([{ result: { groups: [], tags: [] } }]);
  await change;
  await new Promise(setImmediate);
  assert.equal(run('inspected.tabId'), 2);
});

test('expired reconnect preserves successful manual inspection', async () => {
  const wait = deferred();
  const started = deferred();
  const manual = deferred();
  const h = harness({
    permissionGranted: true,
    storage: { announcementSite: site, announcementEntry: entry },
    tabs: [1, 2].map(id => ({ id, url: entry, status: 'complete' })),
    fetchHandler: async () => { throw new Error('offline'); },
    executeScript: () => manual.promise
  });
  const run = code => vm.runInContext(code, h.context);
  h.context.waitForTabComplete = id => {
    if (id === 1) {
      started.resolve();
      return wait.promise;
    }
  };
  await started.promise;
  const reconnect = deferred();
  run('connectAndInspect = () => pendingReconnect');
  h.context.pendingReconnect = reconnect.promise;
  run('reconnectSchool()');
  const old = run('connectInFlight');
  const tab = h.elements.get('tab');
  tab.value = '2';
  const change = tab.dispatch('change');
  await new Promise(setImmediate);
  const options = tab.children.slice();
  manual.resolve([{ result: { groups: [], tags: [] } }]);
  await change;
  const status = h.elements.get("status").textContent;
  reconnect.resolve(false);
  wait.resolve();
  assert.equal(await old, false);
  assert.deepEqual(tab.children, options);
  assert.equal(tab.value, '2');
  await new Promise(setImmediate);
  assert.ok(!h.elements.get("school-settings").open);
  assert.equal(h.elements.get("status").textContent, status);
  assert.equal(run('inspected.tabId'), 2);
});

test('department switch skips legacy groups and saves under the new entry', async () => {
  const first = entry + '&department_id=10';
  const next = entry + '&department_id=20';
  const h = harness({
    permissionGranted: true,
    storage: { announcementSite: site, announcementEntry: first },
    tabs: [{ id: 1, url: next, status: 'complete' }],
    fetchHandler: async () => { throw new Error('offline'); },
    executeScript: () => [{ result: { tags: [], groups: [{ value: '19', label: 'Group', checked: false }] } }]
  });
  await new Promise(setImmediate);
  const run = code => vm.runInContext(code, h.context);
  h.stored.announcementLastChoices = { [new URL(site).origin]: {} };
  run("rememberChoices = true; savedLastChoices = { [currentOriginKey()]: { groups: ['19'] } }");
  h.stored.announcementEntry = next;
  h.stored.announcementRemember = true;
  h.context.chrome.changed({ announcementEntry: { newValue: next } }, 'local');
  await run('connectInFlight');
  assert.equal(run('inspected.entry'), next);
  assert.equal(run("selected('groups').length"), 0);
  await run('inspect()');
  assert.equal(run("selected('groups').length"), 0);
  assert.equal(Object.hasOwn(h.stored.announcementLastChoices, new URL(site).origin), false);
  const reopened = harness({
    sharedStorage: h.stored,
    permissionGranted: true,
    tabs: [{ id: 1, url: next, status: 'complete' }],
    fetchHandler: async () => { throw new Error('offline'); },
    executeScript: () => [{ result: { tags: [], groups: [{ value: '19', label: 'Group', checked: false }] } }]
  });
  await new Promise(setImmediate);
  assert.equal(vm.runInContext('inspected.entry', reopened.context), next);
  assert.equal(vm.runInContext("selected('groups').length", reopened.context), 0);
  run("applySelectionValues([], ['19'])");
  await run('persistLastChoice()');
  assert.equal(run('savedLastChoices[currentEntryKey()].groups[0]'), '19');
});

test('department redirect rejects before parsing', async () => {
  const h = harness({ storage: { announcementSite: site, announcementEntry: entry } });
  await new Promise(setImmediate);
  let read = false;
  h.context.fetch = async () => ({
    ok: true, url: entry + '&department_id=20',
    async text() { read = true; return '<form></form>'; }
  });
  await assert.rejects(h.context.inspectViaFetch(new URL(entry + '&department_id=10')), /\u5c1a\u672a\u767b\u5165/);
  assert.equal(read, false);
});

test('two pages preserve each entry in shared storage', async () => {
  const entries = [10, 20].map(id => entry + '&department_id=' + id);
  const pages = entries.map(announcementEntry => harness({
    storage: { announcementSite: site, announcementEntry }
  }));
  await new Promise(setImmediate);
  for (const page of pages) {
    page.context.chrome.storage.local = pages[0].context.chrome.storage.local;
    await vm.runInContext('rememberChoices = true; persistLastChoice()', page.context);
  }
  assert.deepEqual(Object.keys(pages[0].stored.announcementLastChoices), entries);
});

test('tab change during background load keeps the tab open', async () => {
  const h = harness({
    storage: { announcementSite: site, announcementEntry: entry },
    tabs: [{ id: 2, url: entry, status: 'complete' }]
  });
  await new Promise(setImmediate);
  const wait = deferred();
  const started = deferred();
  h.context.waitForTabComplete = () => {
    started.resolve();
    return wait.promise;
  };
  const pending = h.context.openBackgroundTabAndInspect(new URL(entry));
  await started.promise;
  const tab = h.elements.get('tab');
  tab.value = '2';
  tab.dispatch('change');
  wait.resolve();
  assert.equal(await pending, false);
  assert.equal(h.removedTabs.length, 0);
});

test('stale tab query and fetch preserve manual inspection', async () => {
  const h = harness({ permissionGranted: true,
    storage: { announcementSite: site, announcementEntry: entry },
    tabs: [1, 2].map(id => ({ id, url: entry, status: 'complete' })),
    fetchHandler: async () => { throw new Error('offline'); }
  });
  await new Promise(setImmediate);
  const run = code => vm.runInContext(code, h.context);
  const query = deferred();
  const started = deferred();
  h.context.querySchoolTabs = () => {
    started.resolve();
    return query.promise;
  };
  const version = run('tabSelectionVersion');
  const old = run('connectAndInspect()');
  await started.promise;
  const tab = h.elements.get('tab');
  tab.value = '2';
  await tab.dispatch('change');
  const sequence = run('inspectRequestVersion');
  query.resolve([]);
  assert.equal(await old, false);
  assert.equal(await run('inspectViaFetch(announcementEntry(), schoolSettingsVersion, undefined, ' + version + ')'), false);
  assert.equal(run('inspectRequestVersion'), sequence);
  assert.equal(run('inspected.tabId'), 2);
});

test('late initial read cannot restore removed legacy groups', async () => {
  const read = deferred();
  const h = harness({ initial: read.promise });
  h.context.chrome.changed({
    announcementEntry: { newValue: tadnews },
    announcementLastChoices: { newValue: {} }
  }, 'local');
  read.resolve({ announcementSite: site, announcementEntry: entry,
    announcementLastChoices: { [new URL(site).origin]: { groups: ['19'] } } });
  await new Promise(setImmediate);
  assert.equal(vm.runInContext('Object.keys(savedLastChoices).length', h.context), 0);
  assert.equal(vm.runInContext('applyRememberedChoiceIfEnabled()', h.context), false);
});

test('locked save preserves draft when another page writes before notification', async () => {
  const current = { announcementSite: site, announcementEntry: entry };
  const navigator = { locks: { request(name, save) {
    if (name === 'announcementLastChoices') return save();
    assert.equal(name, 'schoolSiteSettings');
    current.announcementEntry = tadnews;
    return save();
  } } };
  const h = await options(true, current, undefined, {}, undefined, navigator);
  h.input.value = site;
  h.input.input();
  await h.submit();
  assert.deepEqual(h.calls.map(([action]) => action), ['request']);
  assert.equal(current.announcementEntry, tadnews);
  assert.equal(h.news.value, tadnews);
  assert.equal(h.input.value, site);
  assert.equal(h.status.textContent, '設定已在其他分頁更新，請確認目前網址後再按一次儲存。');
});

test('expected entry rejects local files and credentials', async () => {
  const h = harness({}, false);
  const matches = vm.runInContext('isMatchingAnnouncementTab', h.context);
  const adapter = fs.readFileSync(path.join(__dirname, '../src/announcement-adapter.js'), 'utf8');
  for (const url of ['file:///draft.html', entry.replace('https://', 'https://u:p@')]) {
    const expectedEntry = new URL(entry);
    assert.equal(matches({ url }, expectedEntry), false);
    const form = { querySelector: () => null };
    const document = { querySelector: () => ({ form }) };
    const fill = vm.runInNewContext(adapter + '\nannouncementAdapter', { document, URL, location: { href: url } });
    await assert.rejects(fill('fill', { expectedEntry }), /入口不符/);
  }
});

test('first entry save removes legacy origin in the same write', async () => {
  const origin = new URL(site).origin;
  const h = await options(true, {
    announcementSite: site,
    announcementLastChoices: { [origin]: {}, [entry]: {} }
  });
  h.news.value = entry;
  await h.submit();
  const writes = h.calls.filter(([action]) => action === 'set');
  assert.equal(writes.length, 1);
  assert.equal(writes[0][1].announcementEntry, entry);
  assert.deepEqual(Object.keys(writes[0][1].announcementLastChoices), [entry]);
});

test('tab selection during open permission check wins', async () => {
  const h = harness({ storage: { announcementSite: site, announcementEntry: entry } });
  await new Promise(setImmediate);
  const pending = deferred();
  const started = deferred();
  const calls = [];
  h.context.hasPermission = () => {
    started.resolve();
    return pending.promise;
  };
  h.context.openBackgroundTabAndInspect = () => calls.push('inspect');
  const tab = h.elements.get('tab');
  const opening = h.elements.get('open').click();
  await started.promise;
  tab.value = '99';
  await tab.dispatch('change');
  tab.replaceChildren = () => calls.push('reset');
  pending.resolve(true);
  await opening;
  assert.equal(tab.value, '99');
  assert.deepEqual(calls, []);
});

test('editing while waiting for the school lock clears prior success and skips saving', async () => {
  const waiting = deferred();
  const release = deferred();
  const navigator = { locks: { async request(name, save) {
    if (name === 'schoolSiteSettings') {
      waiting.resolve();
      await release.promise;
    }
    return save();
  } } };
  const h = await options(true, { announcementSite: site, announcementEntry: entry }, undefined, {}, undefined, navigator);
  h.status.textContent = '已儲存並授權';
  const saving = h.submit();
  await waiting.promise;
  assert.equal(h.status.textContent, '');
  h.news.value = tadnews;
  h.news.input();
  release.resolve();
  await saving;
  assert.deepEqual(h.calls.map(([action]) => action), ['request']);
  assert.equal(h.status.textContent, '設定已變更，本次未儲存，請確認目前網址後再按一次儲存。');
});

for (const refresh of [true, false]) {
  test(refresh ? 'new inspection cancels waiting fill' : 'fill remembers submitted choices after edits', async () => {
    const sharedStorage = { announcementSite: site, announcementEntry: entry };
    const h = harness({ permissionGranted: true, sharedStorage });
    await new Promise(setImmediate);
    const get = id => h.elements.get(id);
    get('title').value = 'News';
    get('body').value = '<p>Welcome</p>';
    const pending = deferred();
    h.context.querySchoolTabs = () => pending.promise;
    h.context.waitForTabComplete = async () => {};
    const fills = [];
    h.context.fillWithRetry = async (id, payload) => fills.push(payload);
    const filling = get('fill').click();
    for (const kind of ['tags', 'groups']) get(kind).querySelectorAll = () => [{ value: 'edited' }];
    if (refresh) vm.runInContext('inspectRequestVersion++', h.context);
    pending.resolve([{ id: 42, url: entry }]);
    await filling;
    if (refresh) {
      assert.equal(fills.length, 0);
      assert.equal(sharedStorage.announcementLastChoices, undefined);
    } else {
      assert.equal(fills.length, 1);
      assert.deepEqual(JSON.parse(JSON.stringify(sharedStorage.announcementLastChoices)), {
        [entry]: { tags: [...fills[0].tags], groups: [...fills[0].groups] }
      });
    }
  });
}
