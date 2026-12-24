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
  for (const useInput of [true, false]) {
    const chips = [];
    const events = [];
    const field = () => ({ value: '', focus() {}, blur() {}, dispatchEvent(event) { events.push(event.type); } });
    const recipient = field();
    recipient.dispatchEvent = event => {
      if (event.type === 'keydown' && event.key === 'Enter') {
        const address = recipient.value;
        chips.push({ getAttribute: key => key === 'email' ? address : null });
      }
    };
    const body = field();
    body.replaceChildren = content => { body.textContent = content.textContent; };
    body.dispatchEvent = event => {
      events.push(event.type);
      if (event.type === 'drop') body.files = event.dataTransfer.files;
    };
    const input = field();
    const box = {
      querySelector(selector) {
        if (selector.includes('peoplekit')) return recipient;
        if (selector.includes('g_editable')) return body;
        if (selector.includes('type="file"')) return useInput ? input : null;
        return null;
      },
      querySelectorAll: () => chips
    };
    const subject = { ...field(), closest: () => box, getClientRects: () => [1] };
    const previous = { value: '舊草稿' };
    const subjects = [previous];
    const page = {
      createElement: template,
      querySelectorAll: () => subjects,
      querySelector: selector => selector === '[gh="cm"]' ? { click: () => subjects.push(subject) } : null
    };
    await compose({ title: '範例', html: '<b>內文</b>', recipients: ['a@example.com', 'b@example.com'],
      attachments: [{ name: '附件.txt', base64: 'YWJj', size: 3 }] }, page);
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
