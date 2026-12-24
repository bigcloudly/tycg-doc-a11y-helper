const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const vm = require('node:vm');
const helper = require('../src/gmail-helper.js');
const { compose } = require('../src/gmail-compose.js');

test('Email 格式、長度、分隔符號及大小寫去重', () => {
  assert.equal(helper.validateEmail('a.b+tag@sub.example.com'), true);
  for (const email of [null, 'a..b@example.com', 'a@-example.com', 'a@localhost', 'a@example.com\n',
    'a@example.com\0', 'a@exam_ple.com', 'a'.repeat(65) + '@example.com', 'a@' + 'b'.repeat(64) + '.com',
    'a@' + ('b'.repeat(63) + '.').repeat(4) + 'com']) {
    assert.equal(helper.validateEmail(email), false);
  }
  assert.deepEqual(helper.parseAdhocEmails(' A@example.com,b@example.com;C@example.com\r\nd@example.com '),
    ['a@example.com', 'b@example.com', 'c@example.com', 'd@example.com']);
  assert.deepEqual(helper.parseAdhocEmails(''), []);
  assert.throws(() => helper.parseAdhocEmails('a@example.com;A@example.com'), /重複/);
  assert.throws(() => helper.parseAdhocEmails('a@example.com\t'), /控制/);
  assert.throws(() => helper.parseAdhocEmails('invalid'), /格式/);
});

test('名單驗證與合併保留原順序及未更新欄位', () => {
  const parse = recipients => helper.parseRecipientsJson(JSON.stringify({ version: 1, recipients }));
  const email = 'a@example.com';
  const list = parse([{ email, name: '<範例>', group: '第一組' }]);
  const next = parse([{ email: 'A@example.com', group: '第二組' }, { email: 'b@example.com' }]);
  assert.deepEqual(helper.mergeRecipients(list, next), [
    { email, name: '範例', group: '第二組' }, { email: 'b@example.com' }
  ]);
  assert.throws(() => helper.parseRecipientsJson('{'), /JSON/);
  assert.throws(() => helper.parseRecipientsJson('{"version":2,"recipients":[]}'), /version/);
  assert.throws(() => parse({}), /陣列/);
  assert.throws(() => parse(Array(501).fill({ email })), /500/);
  assert.throws(() => parse([{}]), /Email/);
  assert.throws(() => parse([{ email, group: 1 }]), /群組/);
  assert.throws(() => parse([{ email, name: 'a'.repeat(81) }]), /稱呼/);
  assert.throws(() => parse([{ email, name: 'a\n' }]), /控制/);
});

test('一般原始附件預選，內部檔與轉檔紀錄排除', () => {
  const selected = name => helper.isDefaultGmailAttachment({ name }, '合併.pdf');
  for (const ext of 'PDF odt ods odp doc docx xls xlsx ppt pptx txt csv jpg jpeg png webp gif zip'.split(' ')) {
    assert.equal(selected('附件1_範例.' + ext), true);
  }
  for (const name of ['合併.pdf', '範例_批核.PDF', '範例_公假.pdf', '本文原檔.pdf', '附件_舊版2.docx',
    '無障礙.html', '範例.htm', '轉檔報告.pdf', '附件_轉檔結果.txt', '程式.exe']) {
    assert.equal(selected(name), false);
  }
});

test('本機助手回應須匹配公文目錄、檔名、大小與編碼', () => {
  const folder = 'D:\\公文\\1151201-範例_123';
  const file = { name: '附件.pdf', size: 3, ext: '.pdf' };
  const listing = { ok: true, folder, files: [file] };
  assert.deepEqual(helper.validateHelperListResponse(listing, folder), { folder, files: [file] });
  assert.equal(helper.normalizeAndCheckFolderPath('D:/公文/1151201-範例_123/', file.name), folder + '\\附件.pdf');
  assert.equal(helper.validateHelperListResponse({ ...listing, folder: 'D:\\公文\\1151130-範例_123' }, folder).files.length, 1);
  for (const name of ['.', '..', 'a..pdf', 'a/b', 'a\\b', 'a\0.pdf', 'D:abc', 'a.pdf ', 'NUL.pdf']) {
    assert.throws(() => helper.normalizeAndCheckFolderPath(folder, name));
    assert.throws(() => helper.validateHelperListResponse({ ...listing, files: [{ ...file, name }] }, folder));
  }
  for (const invalid of ['D:\\公文\\..\\範例', folder + '2', folder + '\\其他', 'D:\\別處\\1151201-範例_123', 'relative', '']) {
    assert.throws(() => helper.validateHelperListResponse({ ...listing, folder: invalid }, folder));
  }
  for (const data of [{ ...listing, ok: 1 }, { ...listing, files: {} }, { ...listing, files: [file, file] },
    { ...listing, files: [{ ...file, size: -1 }] }, { ...listing, files: [{ ...file, ext: '.exe' }] }]) {
    assert.throws(() => helper.validateHelperListResponse(data, folder));
  }
  const read = { ok: true, name: file.name, base64: 'YWJj', size: 3 };
  assert.deepEqual(helper.validateHelperReadResponse(read, file.name), { name: file.name, size: 3, base64: 'YWJj' });
  for (const change of [{ ok: false }, { name: '../附件.pdf' }, { base64: '!!!!' }, { size: 4 }, { size: '3' }]) {
    assert.throws(() => helper.validateHelperReadResponse({ ...read, ...change }, file.name));
  }
});

test('固定 Gmail 網址及帳號索引驗證', () => {
  assert.equal(helper.buildGmailComposeUrl(2), 'https://mail.google.com/mail/u/0/#inbox?compose=new');
  assert.equal(helper.validateAccountIndex(0), true);
  assert.equal(helper.validateAccountIndex('12'), true);
  for (const index of [-1, 1.5, '../1', '', null, [1]]) assert.equal(helper.validateAccountIndex(index), false);
});

test('核准根目錄限定直接子目錄，拒絕任意路徑與穿越', () => {
  const root = 'D:\\公文';
  const folder = root + '\\範例';
  assert.equal(helper.validateArchiveFolder(root, folder, 'D:/公文/'), folder);
  for (const path of [root, root + '2\\範例', folder + '\\子目錄', root + '\\..\\範例']) {
    assert.throws(() => helper.validateArchiveFolder(root, path, root));
  }
  for (const stored of ['', 'D:\\其他']) assert.throws(() => helper.validateArchiveFolder(root, folder, stored));
});

test('批核檔、同名手選檔與其他 Gmail 帳號辨識', () => {
  for (const name of ['合併.PDF', '範例_批核.pdf', '範例_公假.PDF']) {
    assert.equal(helper.isInternalApprovalFile(name, '合併.pdf'), true);
  }
  assert.equal(helper.isInternalApprovalFile('附件.pdf', '合併.pdf'), false);
  assert.equal(helper.isDefaultGmailTab(helper.buildGmailComposeUrl()), true);
  for (const url of ['https://mail.google.com/mail/u/1/#inbox', 'https://mail.google.com/mail/u/01/',
    'https://mail.google.com/mail/', 'https://mail.google.com.example.com/mail/u/0/']) {
    assert.equal(helper.isDefaultGmailTab(url), false);
  }
});

test('公文與手選附件合計恰好 25 MB、超過一位元組及撰寫端複驗', async () => {
  const limit = 25 * 1024 * 1024;
  const archive = [{ size: limit - 1 }];
  const manual = [{ size: 1 }];
  assert.equal(helper.checkTotalAttachmentBytes([{ size: limit }]), limit);
  assert.equal(helper.checkTotalAttachmentBytes([...archive, ...manual]), limit);
  assert.throws(() => helper.checkTotalAttachmentBytes([{ size: limit + 1 }]), /25 MB/);
  const attachments = [...archive, ...manual, { size: 1 }];
  assert.throws(() => helper.checkTotalAttachmentBytes(attachments), /25 MB/);
  await assert.rejects(compose({ title: '範例', recipients: ['a@example.com'], html: '內文', attachments }, {}), /25 MB/);
});

test('只複用預設帳號，切換帳號後拒絕繼續帶入', async () => {
  assert.equal(helper.isDefaultGmailTab('https://mail.google.com/mail/u/0/#inbox'), true);
  assert.equal(helper.isDefaultGmailTab('https://mail.google.com/mail/u/0/?tab=rm&ogbl#inbox'), true);
  assert.equal(helper.isDefaultGmailTab('https://mail.google.com/mail/u/1/#inbox'), false);
  assert.equal(helper.isDefaultInboxAlias('https://mail.google.com/mail/?tab=rm#inbox'), true);
  const account = { id: 1, url: 'https://mail.google.com/mail/u/1/#inbox', status: 'complete' };
  const preferred = { id: 2, url: helper.buildGmailComposeUrl(), status: 'complete' };
  const tabs = {
    query: async () => [account, preferred],
    update: async id => id === preferred.id ? preferred : account,
    create: async ({ url }) => ({ ...preferred, url }),
    get: async () => preferred
  };
  const context = vm.createContext({ chrome: { tabs }, GmailHelper: helper, gmailOrigin: 'https://mail.google.com/*' });
  const source = readFileSync(require.resolve('../src/gmail.js'), 'utf8');
  vm.runInContext(source.slice(source.indexOf('async function openGmail'), source.indexOf("$('compose').onclick")), context);
  assert.equal((await context.openGmail()).newTab, false);
  tabs.query = async () => [account];
  assert.equal((await context.openGmail()).newTab, true);
  tabs.get = async () => account;
  await assert.rejects(context.checkGmailTab(preferred.id), /預設帳號/);
});

test('手選合併檔或勾選批核檔，取消確認會在要求權限與讀檔前停止', async () => {
  const source = readFileSync(require.resolve('../src/gmail.js'), 'utf8');
  for (const manual of [true, false]) {
    const file = { name: manual ? '合併.pdf' : '範例_批核.pdf', size: 1 };
    const elements = {
      compose: {}, status: {}, title: { value: '範例' },
      'manual-files': { files: manual ? [file] : [] }
    };
    const warnings = [];
    const context = vm.createContext({
      $: id => elements[id], status: elements.status, GmailHelper: { ...helper, sanitizeHtml: text => text },
      composing: false, scanning: false, scanError: '', queuedDraft: undefined,
      draft: { mergedFilename: '合併.pdf' }, archive: { files: [file] },
      editor: { innerHTML: '內文', textContent: '內文' },
      selectedRecipients: () => ['a@example.com'], checked: () => manual ? [] : [file.name],
      window: { confirm: message => { warnings.push(message); return false; } }
    });
    vm.runInContext(source.slice(source.indexOf("$('compose').onclick"), source.lastIndexOf('loadRecipients()')), context);
    await elements.compose.onclick();
    assert.match(warnings[0], /內部批核/);
    assert.ok(warnings[0].includes(file.name));
    assert.match(elements.status.textContent, /已取消/);
    assert.equal(elements.compose.disabled, false);
  }
});

test('公告拒絕錯誤來源及跨公文操作，Gmail 等待下載完成後列檔', async () => {
  const origin = 'chrome-extension://example';
  const data = { documentNo: '115001', subject: '範例' };
  const dialog = { close() {} };
  const listeners = [];
  const replies = [];
  const source = { postMessage: message => replies.push(message) };
  let finish;
  let filings = 0;
  const context = vm.createContext({
    window: { addEventListener: (_, fn) => listeners.push(fn) },
    previewDrafts: new Map([[dialog, { ...data, title: data.subject }]]),
    collectDocumentData: () => data, setStatus() {}, runOneClickFiling: () => filings++,
    runArchiveAction: () => context.archiveDownload, attachmentDownloadRunning: false,
    archiveDownload: new Promise(resolve => { finish = resolve; }),
    browserArchiveFiles: async () => ({ files: [] })
  });
  const script = readFileSync(require.resolve('../src/content.js'), 'utf8');
  vm.runInContext(script.slice(script.indexOf('function bindPreviewBridge'), script.indexOf('async function openMonicaChat')), context);
  for (const prefix of ['ANNOUNCEMENT', 'GMAIL']) {
    context.bindPreviewBridge(dialog, { contentWindow: source }, prefix, origin + '/');
  }
  const send = (type, documentNo = '115001', sender = origin) =>
    listeners[type.startsWith('GMAIL') ? 1 : 0]({ source, origin: sender, data: { type, documentNo, filename: '附件.pdf' } });
  await send('ANNOUNCEMENT_POST_FILE', '115001', 'https://example.org');
  await send('ANNOUNCEMENT_POST_FILE', '115002');
  await send('ANNOUNCEMENT_READ_BROWSER_FILE', '115002');
  assert.equal(filings, 0);
  assert.match(replies[0].error, /公文已變更/);
  await send('ANNOUNCEMENT_DOWNLOAD_ATTACHMENTS');
  await send('ANNOUNCEMENT_POST_FILE');
  const listing = send('GMAIL_LIST_BROWSER_FILES');
  assert.equal(replies.length, 1);
  data.documentNo = '115002';
  finish({ ok: true });
  await listing;
  assert.equal(filings, 0);
  assert.match(replies.at(-1).error, /公文已變更/);
});

test('重複注入只註冊一次 Gmail listener', () => {
  const listeners = [];
  const context = vm.createContext({ chrome: { runtime: { onMessage: { addListener: fn => listeners.push(fn) } } } });
  for (const name of ['gmail-helper', 'gmail-compose', 'gmail-helper', 'gmail-compose']) {
    vm.runInContext(readFileSync(require.resolve('../src/' + name + '.js'), 'utf8'), context);
  }
  assert.equal(listeners.length, 1);
});

test('Gmail 模擬撰寫視窗逐筆建立收件人，格式化填入並掛載檔案', async t => {
  class SimulatedEvent {
    constructor(type, options) { Object.assign(this, options, { type }); }
  }
  const globals = ['InputEvent', 'KeyboardEvent', 'Event', 'DragEvent', 'DataTransfer', 'document'];
  const originals = globals.map(key => Object.getOwnPropertyDescriptor(globalThis, key));
  t.after(() => {
    globals.forEach((key, index) => {
      if (originals[index]) Object.defineProperty(globalThis, key, originals[index]);
      else delete globalThis[key];
    });
  });
  for (const type of globals.slice(0, 4)) globalThis[type] = SimulatedEvent;
  globalThis.DataTransfer = class {
    files = [];
    items = { add: file => this.files.push(file) };
  };
  const template = () => ({
    innerHTML: '',
    content: { textContent: '內文', querySelectorAll: () => [] }
  });
  globalThis.document = { createElement: template };
  for (const scenario of ['input', 'drop', 'error', 'timeout', 'body', 'existing', 'wrong-file']) {
    const useInput = scenario !== 'drop';
    const signature = { textContent: '簽名' };
    const attached = [];
    let ticks = 0;
    const clock = t.mock.method(Date, 'now', () => ['timeout', 'wrong-file'].includes(scenario) && attached.length ? ++ticks * 20000 : 0);
    const chips = [];
    const events = [];
    const field = () => ({ value: '', focus() {}, blur() {}, dispatchEvent(event) { events.push(event.type); } });
    const row = { querySelector: () => null, querySelectorAll: () => chips, getAttribute: () => 'To' };
    const recipient = { ...field(), closest: () => row, getAttribute: () => 'To', matches: () => true };
    const cc = { ...recipient, getAttribute: () => 'Cc' };
    const bcc = { ...recipient, getAttribute: () => '密件副本' };
    recipient.dispatchEvent = event => {
      if (event.type === 'keydown' && event.key === 'Enter') {
        const address = recipient.value;
        chips.push({ getAttribute: key => key === 'email' ? address : null });
      }
    };
    const body = field();
    body.cloneNode = () => ({
      textContent: scenario === 'body' ? '舊內容' : '', querySelectorAll: () => [], querySelector: () => null
    });
    body.querySelector = () => signature;
    body.prepend = content => { body.textContent = content.textContent; };
    body.dispatchEvent = event => {
      events.push(event.type);
      if (event.type === 'drop') {
        body.files = event.dataTransfer.files;
        attached.push(...body.files);
      }
    };
    const input = field();
    input.dispatchEvent = event => {
      events.push(event.type);
      attached.push(...input.files);
    };
    const box = {
      querySelector(selector) {
        if (selector.includes('移除附件') && scenario === 'existing') return {};
        if (selector.includes('progressbar')) return null;
        if (selector.includes('g_editable')) return body;
        if (selector.includes('type="file"')) return useInput ? input : null;
        return null;
      },
      get innerText() { return scenario === 'error' && attached.length ? '上傳失敗' : ''; },
      querySelectorAll(selector) {
        if (selector.includes('peoplekit')) return [cc, bcc, recipient];
        if (selector.includes('移除附件')) return scenario === 'timeout' ? [] : attached;
        if (selector.includes('data-filename') && scenario === 'wrong-file' && attached.length) {
          return [{ getAttribute: () => '其他.pdf' }];
        }
        return [];
      }
    };
    const subject = { ...field(), closest: () => box, getClientRects: () => [1] };
    const previous = { value: '舊草稿' };
    const subjects = [previous];
    const page = {
      createElement: template,
      querySelectorAll: () => subjects,
      querySelector: selector => selector === '[gh="cm"]' ? { click: () => subjects.push(subject) } : null
    };
    const action = compose({ title: '範例', html: '<b>內文</b>', recipients: ['a@example.com', 'b@example.com'],
      attachments: [{ name: '附件.txt', base64: 'YWJj', size: 3 }] }, page);
    if (['body', 'existing'].includes(scenario)) {
      await assert.rejects(action, /已有草稿/);
      assert.equal(subject.value, '');
    } else if (['error', 'timeout', 'wrong-file'].includes(scenario)) {
      await assert.rejects(action, /無法確認 Gmail 是否已掛載所有附件/);
    } else {
      await action;
    }
    clock.mock.restore();
    assert.equal(cc.value, '');
    assert.equal(bcc.value, '');
    if (['body', 'existing'].includes(scenario)) continue;
    assert.equal(body.querySelector('.gmail_signature'), signature);
    assert.equal(previous.value, '舊草稿');
    assert.equal(subject.value, '範例');
    assert.equal(body.textContent, '內文');
    assert.deepEqual(chips.map(chip => chip.getAttribute('email')), ['a@example.com', 'b@example.com']);
    assert.deepEqual(events, ['input', 'input', useInput ? 'change' : 'drop']);
    const [file] = (useInput ? input : body).files;
    assert.equal(file.name, '附件.txt');
    assert.equal(await file.text(), 'abc');
  }
});
