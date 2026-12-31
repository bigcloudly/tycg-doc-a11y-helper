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
  assert.equal(helper.parseSchoolSiteUrl('school.example.org/a?q=1#b').href, site + 'a/');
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

async function options(granted) {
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
        get: async () => ({ announcementSite: site, announcementEntry: entry }),
        set: async data => calls.push(['set', { ...data }])
      },
      onChanged: { addListener: fn => listeners.push(fn) }
    },
    tabs: { create: async ({ url }) => calls.push(['tab', url]) },
    permissions: { request: async ({ origins }) => {
      calls.push(['request', origins[0]]);
      return granted;
    } }
  };
  const context = vm.createContext({
    chrome, URL, encodeURIComponent, document: { getElementById: get, querySelectorAll: () => [] },
    GmailHelper: require('../src/gmail-helper.js')
  });
  for (const file of ['school-site-helper.js', 'options.js']) {
    vm.runInContext(source('../src/' + file), context);
  }
  await Promise.resolve();
  const input = get('school-site-url');
  const news = get('school-entry-url');
  assert.equal(input.value, site);
  assert.equal(news.value, entry);
  return { input, news, calls, listeners, status: get('school-site-status'),
    login: get('school-site-login').click,
    submit: () => get('school-site-form').submit({ preventDefault() {} }) };
}

test('login validates and stores the normalized address before opening a tab', async () => {
  const h = await options(true);
  h.input.value = 'http://school.example.org';
  await h.login();
  assert.deepEqual(h.calls, []);
  assert.match(h.status.textContent, /HTTPS/);
  h.input.value = 'school.example.org#login';
  await h.login();
  assert.deepEqual(h.calls, [['set', { announcementSite: site }], ['tab', site]]);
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

test('announcement without URL inputs loads, reconnects and opens options', async () => {
  const fixture = source('announcement-background.test.cjs').split('\ntest(')[0]
    .replace("['site', 'input'], ['entry', 'input']", "['school-site-summary', 'p'], ['open-school-settings', 'button']")
    .replace("['title.js', 'announcement.js']", "['title.js', 'school-site-helper.js', 'announcement.js']")
    .replace('const context = vm.createContext', 'chrome.storage.onChanged = { addListener: fn => chrome.changed = fn }; const context = vm.createContext');
  const harness = vm.runInNewContext(fixture + '\ncreateHarness', {
    require, __dirname, URL, URLSearchParams, FormData, Blob, atob, setTimeout, clearTimeout, setInterval, clearInterval, console
  });
  const html = source('../src/announcement.html');
  assert.doesNotMatch(html, /id="(?:site|entry)"/);
  const h = harness({ permissionGranted: true, storage: { announcementSite: site, announcementEntry: entry } });
  const context = h.context;
  const summary = h.elements.get('school-site-summary');
  const changed = context.chrome.changed;
  await new Promise(resolve => setTimeout(resolve, 60));
  assert.equal(summary.textContent, '目前設定：' + site);
  let message;
  context.chrome.runtime.sendMessage = data => { message = data; };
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
