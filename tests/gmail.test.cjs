const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const vm = require('node:vm');
const helper = require('../src/gmail-helper.js');

test('圖片標題優先採用 OCR，無結果時依檔名或編號配對公文說明', async () => {
  const draft = {
    attachmentCount: 2,
    sourceText: '活動海報（sample_ATTACH1.jpg），附件2：報名簡章.PNG'
  };
  const file = { name: 'sample_ATTACH1.JPG' };
  assert.equal(helper.documentAttachmentTitle(file.name, draft), '活動海報');
  assert.equal(helper.documentAttachmentTitle('sample_ATTACH2.png', draft), '報名簡章');
  for (const ext of ['jpg', 'JPEG', 'png', 'WEBP', 'gif', 'BMP']) {
    assert.ok(helper.canIdentifyTitle('sample.' + ext));
  }
  for (const result of ['研習簡章', { text: '研習簡章', lines: [] }, { lines: ['研習簡章'] }]) {
    assert.equal(await helper.attachmentTitle(file, draft, { recognizeImage: async () => result }), '研習簡章');
  }
  assert.equal(await helper.attachmentTitle(file, draft), '活動海報');
  for (const recognizeImage of [async () => '', async () => { throw new Error('OCR'); }]) {
    assert.equal(await helper.attachmentTitle(file, draft, { recognizeImage }), '活動海報');
  }
});

test('圖片預覽只辨識已選附件，保留副檔名並忽略舊草稿結果', async () => {
  const source = readFileSync(require.resolve('../src/gmail.js'), 'utf8');
  const [first, second, internal] = ['sample.jpg', 'sample.PNG', 'sample_批核.jpg']
    .map(name => ({ name, size: 1 }));
  const manual = new File(['x'], 'manual.jpg');
  const files = [first, second, internal];
  const captions = new Map(files.map(file => [file, { caption: {}, suffix: '' }]));
  const reads = [];
  const recognized = [];
  const elements = {
    'manual-files': { files: [manual] },
    'manual-names': { replaceChildren() {} }
  };
  let release;
  let started;
  const waiting = new Promise(resolve => { started = resolve; });
  const context = vm.createContext({
    GmailHelper: helper, archive: { files, captions }, draft: {}, status: {}, maxAttachmentMb: 25,
    $: id => elements[id], document: { createElement: () => ({}) }, updateSummary() {},
    checked: () => [first.name, second.name],
    readArchiveFile: async file => { reads.push(file); return file; },
    chrome: { runtime: { getURL: path => path } },
    Tesseract: { createWorker: async () => ({
      async recognize(file) {
        recognized.push(file);
        if (recognized.length === 4) {
          started();
          await new Promise(resolve => { release = resolve; });
          return { data: { text: '過期海報' } };
        }
        return { data: { text: '研習/活動海報' } };
      }
    }) }
  });
  vm.runInContext(source.slice(source.indexOf('let titleCache'), source.indexOf('async function sendComposeChunks')), context);
  await context.refreshAttachmentNames();
  assert.deepEqual(reads, [first, second]);
  assert.deepEqual(recognized, [first, second, manual]);
  const names = vm.runInContext('previewNames', context);
  assert.equal(names.get(first), '研習_活動海報.jpg');
  assert.equal(names.get(second), '研習_活動海報.PNG');
  assert.equal(names.get(manual), '研習_活動海報_2.jpg');
  assert.equal(captions.get(internal).caption.textContent, internal.name);
  vm.runInContext('titleCache = new WeakMap()', context);
  const stale = context.refreshAttachmentNames();
  await waiting;
  context.draft = {};
  context.archive = { files: [], captions: new Map() };
  elements['manual-files'].files = [];
  await context.refreshAttachmentNames();
  release();
  await stale;
  assert.equal(vm.runInContext('previewNames.size', context), 0);
  assert.equal(recognized.length, 4);
});
function imagePreviewContext() {
  const source = readFileSync(require.resolve('../src/gmail.js'), 'utf8');
  const file = { name: 'poster.jpg', size: 1 };
  const folder = 'D:\\公文\\範例';
  const context = vm.createContext({
    GmailHelper: { ...helper }, draft: {}, status: {}, maxAttachmentMb: 25,
    archive: { folder, captions: new Map([[file, { caption: {}, suffix: '' }]]) },
    $: () => ({ files: [], replaceChildren() {} }), updateSummary() {},
    checked: () => [file.name], readArchiveFile: async () => file,
    chrome: { runtime: { getURL: path => path } }
  });
  vm.runInContext(source.slice(source.indexOf('let titleCache'), source.indexOf('async function sendComposeChunks')), context);
  return { context, file, folder };
}

test('僅勾選的歸檔圖片呼叫本機 OCR，異常回應改用離線辨識', async () => {
  const { context, file, folder } = imagePreviewContext();
  const calls = [];
  let response = { ok: true, text: '活動海報' };
  context.approvedFolder = draft => {
    assert.equal(draft, context.draft);
    calls.push('approved');
    return folder;
  };
  context.GmailHelper.normalizeAndCheckFolderPath = (path, name) => {
    assert.equal(path, folder);
    assert.equal(name, file.name);
    calls.push('checked');
    return helper.normalizeAndCheckFolderPath(path, name);
  };
  context.helperRequest = (path, body) => {
    assert.equal(path, 'ocr-file');
    assert.deepEqual({ ...body }, { folder, filename: file.name });
    calls.push('ocr');
    return response;
  };
  context.Tesseract = { createWorker: async () => ({
    recognize: async () => ({ data: { text: '離線海報' } })
  }) };
  context.checked = () => [];
  await context.refreshAttachmentNames();
  assert.deepEqual(calls, []);
  context.checked = () => [file.name];
  await context.refreshAttachmentNames();
  assert.deepEqual(calls, ['approved', 'checked', 'ocr']);
  assert.equal(vm.runInContext('previewNames', context).get(file), '活動海報.jpg');
  for (const invalid of [
    { ok: false }, { text: 123 }, { text: 'x'.repeat(100001) }, { lines: '文字' },
    { lines: Array(2001).fill('') }, { lines: [1] }, { lines: ['x'.repeat(2001)] },
    { filename: 'other.jpg' }, { folder: folder + '2' }
  ]) {
    response = { ok: true, text: '活動海報', ...invalid };
    assert.equal(await context.recognizeImage(file, true, () => true), '離線海報');
  }
});

test('舊草稿辨識失敗後，新草稿等候 worker 終止並可再次刷新重試', { timeout: 3000 }, async () => {
  const { context, file } = imagePreviewContext();
  context.archive.folder = '';
  const started = Promise.withResolvers();
  const failure = Promise.withResolvers();
  const terminating = Promise.withResolvers();
  const terminated = Promise.withResolvers();
  let workers = 0;
  context.Tesseract = { createWorker: async () => {
    workers++;
    if (workers === 1) return {
      recognize() {
        started.resolve();
        return failure.promise;
      },
      terminate() {
        terminating.resolve();
        return terminated.promise;
      }
    };
    return { recognize: async () => ({ data: { text: '新草稿海報' } }) };
  } };
  const old = context.refreshAttachmentNames();
  await started.promise;
  context.draft = {};
  const next = context.refreshAttachmentNames();
  failure.reject(new Error('OCR'));
  await terminating.promise;
  assert.equal(workers, 1);
  terminated.resolve();
  await Promise.all([old, next]);
  assert.equal(workers, 2);
  assert.equal(vm.runInContext('previewNames', context).get(file), '新草稿海報.jpg');
  vm.runInContext('titleCache.delete(archive.captions.keys().next().value)', context);
  context.recognizeImage = async () => { throw new Error('OCR'); };
  await context.refreshAttachmentNames();
  context.recognizeImage = async () => '重試海報';
  await context.refreshAttachmentNames();
  assert.equal(vm.runInContext('previewNames', context).get(file), '重試海報.jpg');
});

const { compose } = require('../src/gmail-compose.js');

test('無文號公文附件隔離與缺少識別時拒絕讀取', async () => {
  const context = vm.createContext({
    window: { top: 1, self: 2 }, document: { body: { innerText: '' } },
    location: { href: 'https://edms.tycg.gov.tw/document' }
  });
  vm.runInContext(readFileSync(require.resolve('../src/content.js'), 'utf8'), context);
  const first = { subject: '研習通知', text: '第一場' };
  const second = { ...first, text: '第二場' };
  const folders = new Map();
  for (const [data, name] of [[first, 'a.pdf'], [second, 'b.pdf'], [null, 'old.pdf']]) {
    const folder = data ? context.buildArchiveFolderName(data, new Date('2026-01-01T00:00:00Z')) :
      '1150101-研習通知';
    const file = { kind: 'file', getFile: async () => ({
      name, size: 1, arrayBuffer: async () => new ArrayBuffer(1)
    }) };
    folders.set(folder, {
      kind: 'directory', name: folder,
      entries: () => [[name, file]],
      async getFileHandle(filename) {
        if (filename !== name) throw new Error('NotFoundError');
        return file;
      }
    });
  }
  context.root = {
    entries: () => folders.entries(),
    getDirectoryHandle: async name => folders.get(name)
  };
  vm.runInContext('selectedDirectoryHandle = root', context);
  for (const [data, own, other] of [[first, 'a.pdf', 'b.pdf'], [second, 'b.pdf', 'a.pdf']]) {
    const { files, folderName } = await context.browserArchiveFiles(data);
    assert.equal(files.length, 1);
    assert.equal(files[0].name, own);
    assert.equal((await context.browserArchiveFiles(data, own, folderName)).name, own);
    await assert.rejects(context.browserArchiveFiles(data, own));
    await assert.rejects(context.browserArchiveFiles(data, own, '../' + folderName));
    const newer = '1160101-' + folderName.slice(8);
    folders.set(newer, { ...folders.get(folderName), name: newer, getFileHandle: () => assert.fail('wrong folder') });
    assert.equal((await context.browserArchiveFiles(data, own, folderName)).name, own);
    await assert.rejects(context.browserArchiveFiles(data, other, folderName), /NotFoundError/);
  }
  context.root.entries = context.root.getDirectoryHandle = () => assert.fail('不得查找資料夾');
  for (const text of [undefined, '  ']) {
    const data = { subject: first.subject, text };
    assert.equal(context.buildArchiveFolderName(data, new Date('2026-01-01T00:00:00Z')), '1150101-研習通知');
    assert.equal(await context.findBrowserArchiveFolder(data), null);
    assert.equal((await context.browserArchiveFiles(data)).files.length, 0);
    await assert.rejects(context.browserArchiveFiles(data, 'old.pdf'), /手動選擇/);
  }
});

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
  assert.equal(helper.normalizeAndCheckFolderPath('D:\\公文/1151201-範例_123\\', file.name), folder + '\\附件.pdf');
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
  assert.equal(helper.buildGmailComposeUrl(2), 'https://mail.google.com/mail/u/2/#inbox?compose=new');
  assert.equal(helper.validateAccountIndex(0), true);
  assert.equal(helper.validateAccountIndex('12'), true);
  for (const index of [-1, 1.5, '../1', '', null, [1]]) assert.equal(helper.validateAccountIndex(index), false);
});

test('\u78c1\u789f\u76f8\u5c0d\u8def\u5f91\u62d2\u7d55\uff0c\u6839\u76ee\u9304\u53ef\u7528', () => {
  for (const path of ['C:', 'C:foo']) {
    assert.throws(() => helper.normalizeAndCheckFolderPath(path, 'a.pdf'), /\u5b8c\u6574\u7684\u516c\u6587\u5b58\u6a94\u8def\u5f91/);
  }
  assert.equal(helper.normalizeAndCheckFolderPath('C:\\', 'a.pdf'), 'C:\\a.pdf');
});

test('核准根目錄限定直接子目錄，拒絕任意路徑與穿越', () => {
  const root = 'D:\\公文';
  const folder = root + '\\範例';
  assert.equal(helper.validateArchiveFolder(root, folder, 'D:\\公文\\', '1150101-範例'), folder);
  assert.throws(() => helper.validateArchiveFolder(root, folder, root, '1150101-其他'));
  assert.equal(helper.validateArchiveFolder(root, root + '\\1150102-範例', root, '1150101-範例'), root + '\\1150102-範例');
  for (const path of [root, root + '2\\範例', folder + '\\子目錄', root + '\\..\\範例']) {
    assert.throws(() => helper.validateArchiveFolder(root, path, root, '範例'));
  }
  for (const stored of ['', 'D:\\其他']) assert.throws(() => helper.validateArchiveFolder(root, folder, stored, '範例'));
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
  const context = vm.createContext({ URL, chrome: { tabs }, GmailHelper: helper, gmailOrigin: 'https://mail.google.com/*' });
  const source = readFileSync(require.resolve('../src/gmail.js'), 'utf8');
  vm.runInContext(source.slice(source.indexOf('async function openGmail'), source.indexOf("$('compose').onclick")), context);
  assert.equal((await context.openGmail()).newTab, false);
  tabs.query = async () => [account];
  assert.equal((await context.openGmail()).newTab, true);
  tabs.get = async () => account;
  await assert.rejects(context.checkGmailTab(preferred.id), /目標帳號/);
});

test('手選合併檔或勾選批核檔，取消確認會在要求權限與讀檔前停止', async () => {
  const source = readFileSync(require.resolve('../src/gmail.js'), 'utf8');
  for (const manual of [true, false]) {
    const file = { name: manual ? '合併.pdf' : '範例_批核.pdf', size: 1 };
    const elements = {
      'account-index': { value: '1' }, 'auto-send': { checked: true }, 'post-send-actions': {},
      rescan: {}, compose: {}, status: {}, title: { value: '範例' },
      'manual-files': { files: manual ? [file] : [] }
    };
    const warnings = [];
    const context = vm.createContext({
      $: id => elements[id], status: elements.status, GmailHelper: { ...helper, sanitizeHtml: text => text },
      maxAttachmentMb: 25, abortCompose() {}, resetPostSend() {}, lastComposeId: undefined,
      expectedAccount: '@example.com', sessionToken: crypto.randomUUID(), sessionRead: 1, appliedRead: 1, currentDraftVersion: 1,
      sessionExpiresAt: Date.now() + 60000, sessionOrigin: 'https://edms.tycg.gov.tw',
      chrome: { storage: { session: { get: async key => ({ [key]: {
        draft: context.draft, expiresAt: context.sessionExpiresAt, origin: context.sessionOrigin
      } }) } } },
      composing: false, scanning: false, scanError: '', queuedDraft: undefined, queuedReopen: undefined,
      draft: { mergedFilename: '合併.pdf' }, archive: { files: [file] },
      editor: { innerHTML: '內文', textContent: '內文' },
      selectedRecipients: () => ['a@example.com'], checked: () => manual ? [] : [file.name],
      window: { confirm: message => { warnings.push(message); return false; } }
    });
    vm.runInContext(source.slice(source.indexOf('async function sendComposeChunks'),
      source.indexOf('async function readArchiveFile')), context);
    vm.runInContext(source.slice(source.indexOf("$('compose').onclick"), source.lastIndexOf('loadRecipients()')), context);
    const composing = elements.compose.onclick();
    assert.equal(elements.rescan.disabled, true);
    await composing;
    assert.equal(elements.rescan.disabled, false);
    assert.match(warnings[0], /內部批核/);
    assert.ok(warnings[0].includes(file.name));
    assert.match(elements.status.textContent, /已取消/);
    assert.equal(elements.compose.disabled, false);
    context.window.confirm = () => true;
    context.crypto = crypto;
    context.gmailOrigin = 'https://mail.google.com/*';
    context.openGmail = async (_, fresh) => ({ tabId: fresh ? 2 : 1, newTab: fresh });
    context.checkGmailTab = async () => {};
    const pdf = Buffer.from('%PDF-1.4\n<<>>stream\nBT (研習簡章) Tj ET\nendstream');
    file.size = pdf.length;
    context.readArchiveFile = context.encodeFile = async file => ({ ...file, base64: pdf.toString('base64') });
    context.previewNames = new Map([[file, '研習簡章.pdf']]);
    context.chrome.permissions = { request: async () => true };
    context.chrome.scripting = { executeScript: async () => {} };
    const targets = [];
    context.chrome.tabs = { sendMessage: async (tabId, message) => {
      targets.push(tabId);
      assert.equal(message.payload.sendMode, 'draft');
      assert.equal(message.payload.accountIndex, '1');
      assert.equal(message.payload.attachments[0].name, '研習簡章.pdf');
      if (tabId === 1) return { ok: true, retryNewTab: true };
      return { ok: true, sent: false };
    } };
    await elements.compose.onclick();
    assert.deepEqual(targets, [1, 2]);
    assert.match(elements.status.textContent, /已改為停留撰寫視窗/);
  }
});

function mockGmailBridge(context, dialog) {
  const sessionToken = crypto.randomUUID();
  context.btoa = btoa;
  context.gmailSessions = new Map([[dialog, { sessionToken, draftVersion: 1 }]]);
  context.chrome = { runtime: { id: 'extension', onMessage: { addListener(fn) {
    const previous = context.bridge;
    context.bridge = (action, documentNo = '', payload, prefix = 'GMAIL') => new Promise(resolve => {
      const handled = fn({
        type: prefix + '_BRIDGE_REQUEST', action, sessionToken, documentNo, payload
      }, { id: 'extension' }, resolve);
      if (!handled && previous) resolve(previous(action, documentNo, payload, prefix));
    });
  } } } };
}

test('Monica HTML with no document number allows filing and browser files until source text changes', async () => {
  const origin = 'chrome-extension://example';
  const data = { documentNo: '', text: 'original', attachmentNames: ['sample.pdf'], subject: '範例' };
  const dialog = { close() {} };
  const listeners = [];
  const replies = [];
  const source = { postMessage: message => replies.push(message) };
  let filings = 0;
  const context = vm.createContext({
    crypto,
    window: { addEventListener: (_, fn) => listeners.push(fn) },
    previewDrafts: new Map(),
    selectedNativeFolder: '', selectedDirectoryHandle: null,
    document: { getElementById: () => null },
    buildArchiveFolderName: () => 'sample', buildLeavePdfFilename: () => 'merged.pdf',
    buildAccessibleFragment: page => '<p>' + page.text + '</p>',
    collectDocumentData: () => data, setStatus() {}, runOneClickFiling: () => filings++,
    browserArchiveFiles: async (_, filename) => filename ? { ok: true, name: filename, buffer: new ArrayBuffer(1) } : { files: data.attachmentNames }
  });
  const script = readFileSync(require.resolve('../src/content.js'), 'utf8');
  vm.runInContext(script.slice(script.indexOf('function hasVerifiableDocumentIdentity'), script.indexOf('function buildArchiveFolderName')) +
    script.slice(script.indexOf('const browserSources'), script.indexOf('const previewDrafts =')) +
    script.slice(script.indexOf('function bindPreviewBridge'), script.indexOf('async function openMonicaChat')), context);
  const draft = context.buildAnnouncementDraft(data, '<strong>edited</strong>');
  assert.equal(draft.sourceText, data.text);
  context.previewDrafts.set(dialog, draft);
  mockGmailBridge(context, dialog);
  for (const prefix of ['ANNOUNCEMENT', 'GMAIL']) {
    context.bindPreviewBridge(dialog, { contentWindow: source }, prefix, origin + '/');
  }
  const send = (type, documentNo = '', sender = origin) =>
    sender !== origin ? Promise.resolve() : context.bridge(type.slice(13), documentNo, {
      filename: 'a.pdf', expectedSubFolder: '1150101-test'
    }, 'ANNOUNCEMENT').then(result => { if (type.includes('BROWSER')) replies.push(result); });

  const operate = async () => {
    await send('ANNOUNCEMENT_LIST_BROWSER_FILES');
    await send('ANNOUNCEMENT_READ_BROWSER_FILE');
    await send('ANNOUNCEMENT_POST_FILE');
  };
  await operate();
  assert.deepEqual(replies[0].files, data.attachmentNames);
  assert.equal(replies[1].ok, true);
  assert.equal(filings, 1);
  assert.equal((await context.bridge('POST_FILE', '', { expectedVersion: 1 })).ok, true);
  assert.equal(filings, 2);

  data.text = 'different';
  await operate();
  assert.match(replies[2].error, /\u516c\u6587\u5df2\u8b8a\u66f4/);
  assert.match(replies[3].error, /\u516c\u6587\u5df2\u8b8a\u66f4/);
  assert.equal(filings, 2);
  data.text = draft.sourceText;
  context.selectedDirectoryHandle = {};
  const first = context.buildAnnouncementDraft(data, '');
  assert.match(first.browserFolder, /^[a-f0-9-]{36}$/);
  context.previewDrafts.set(dialog, first);
  context.browserArchiveFiles = async () => {
    context.selectedDirectoryHandle = {};
    return { files: [] };
  };
  await send('ANNOUNCEMENT_LIST_BROWSER_FILES');
  assert.match(replies.at(-1).error, /重新開啟預覽/);
  await send('ANNOUNCEMENT_READ_BROWSER_FILE');
  assert.match(replies.at(-1).error, /重新開啟預覽/);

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
    crypto,
    window: { addEventListener: (_, fn) => listeners.push(fn) },
    previewDrafts: new Map([[dialog, { ...data, title: data.subject }]]),
    collectDocumentData: () => data, setStatus() {}, runOneClickFiling: () => filings++,
    runArchiveAction: () => context.archiveDownload, attachmentDownloadRunning: false,
    archiveDownload: new Promise(resolve => { finish = resolve; }),
    browserArchiveFiles: async () => ({ files: [] })
  });
  const script = readFileSync(require.resolve('../src/content.js'), 'utf8');
  vm.runInContext(script.slice(script.indexOf('function hasVerifiableDocumentIdentity'), script.indexOf('function buildArchiveFolderName')) +
    script.slice(script.indexOf('function bindPreviewBridge'), script.indexOf('async function openMonicaChat')), context);
  mockGmailBridge(context, dialog);
  for (const prefix of ['ANNOUNCEMENT', 'GMAIL']) {
    context.bindPreviewBridge(dialog, { contentWindow: source }, prefix, origin + '/');
  }
  const send = (type, documentNo = '115001', sender = origin) =>
    sender !== origin ? Promise.resolve() : context.bridge(type.slice(13), documentNo, {
      filename: 'a.pdf', expectedSubFolder: '1150101-test'
    }, 'ANNOUNCEMENT').then(result => { if (type.includes('BROWSER')) replies.push(result); });
  assert.equal(listeners.length, 0);
  await send('ANNOUNCEMENT_POST_FILE', '115002');
  await send('ANNOUNCEMENT_READ_BROWSER_FILE', '115002');
  assert.equal(filings, 0);
  assert.match(replies[0].error, /公文已變更/);
  const downloading = send('ANNOUNCEMENT_DOWNLOAD_ATTACHMENTS');
  await send('ANNOUNCEMENT_POST_FILE');
  assert.equal(listeners.length, 0);
  assert.equal(replies.length, 1);
  context.selectedDirectoryHandle = {};
  context.browserSources = new Map();
  context.btoa = btoa;
  context.previewDrafts.get(dialog).browserFolder = '';
  context.browserArchiveFiles = async (_, name) => ({
    ok: true, name, buffer: Uint8Array.from([0, 128, 255]).buffer
  });
  const read = await context.bridge('READ_BROWSER_FILE', '115001', { filename: 'a.pdf' });
  assert.equal(read.ok, true, read.error);
  assert.equal(helper.validateHelperReadResponse(read, 'a.pdf').base64, 'AID/');
  assert.equal(read.buffer, undefined);
  Object.assign(context, { setTimeout, clearTimeout });
  const segment = payload => context.bridge('READ_BROWSER_FILE', '115001', {
    filename: 'a.pdf', chunkBytes: 1, ...payload
  });
  const first = await segment({ offset: 0 });
  assert.ok(first.readId);
  context.browserArchiveFiles = async (_, name) => ({
    ok: true, name, buffer: Uint8Array.from([1, 2, 3]).buffer
  });
  for (const readId of [undefined, crypto.randomUUID()]) {
    assert.equal((await segment({ offset: 1, readId })).ok, false);
  }
  const part = await segment({ offset: 1, readId: first.readId });
  assert.equal(part.readId, first.readId);
  const last = await segment({ offset: 2, readId: first.readId });
  assert.equal(last.base64, '/w==');
  assert.equal(last.done, true);
  assert.equal((await segment({ offset: 2, readId: first.readId })).ok, false);
  assert.equal(part.base64, 'gA==');
  assert.equal(part.chunkSize, 1);
  assert.equal(part.done, false);
  assert.equal((await context.bridge('POST_FILE', '115001', { expectedVersion: 99 })).ok, false);
  assert.equal(replies.length, 1);
  const stale = await segment({ offset: 0 });
  const originalDraft = context.previewDrafts.get(dialog);
  context.previewDrafts.set(dialog, { ...originalDraft });
  const resume = () => segment({ offset: 1, readId: stale.readId });
  assert.equal((await resume()).ok, false);
  context.previewDrafts.set(dialog, originalDraft);
  assert.equal((await resume()).ok, false);
  context.previewDrafts.set(dialog, { ...context.previewDrafts.get(dialog) });
  finish({ ok: true });
  await downloading;
  assert.equal(filings, 0);
  context.archiveDownload = new Promise(resolve => { finish = resolve; });
  const listing = context.bridge('LIST_BROWSER_FILES', '115001');
  data.documentNo = '115002';
  finish({ ok: true });
  replies.push(await listing);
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
  const globals = ['InputEvent', 'KeyboardEvent', 'Event', 'DragEvent', 'DataTransfer', 'document', 'location', 'chrome', 'MutationObserver', 'HTMLInputElement'];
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
  const sharedRows = ['shared-to', 'shared-cc-value', 'shared-cc-chip', 'shared-child-cc', 'shared-visible-cc', 'shared-visible-bcc'];
  const gmailDom = [...sharedRows, 'listbox-zh', 'listbox-en', 'gmail-text', 'gmail-div', 'gmail-cc', 'gmail-bcc', 'gmail-chip', 'gmail-no-signature'];
  const existingDraft = ['body', 'existing', 'gmail-cc', 'gmail-bcc', 'gmail-chip', 'gmail-no-signature'];
  for (const scenario of [...gmailDom, '撰寫', 'Compose', '寫信', 'new-tab', 'user-compose', 'no-compose', 'auto-send', 'auto-late-undo', 'auto-initial-other', 'manual-before-send', 'auto-other', 'auto-missing', 'auto-drive', 'auto-escape', 'manual-late-close', 'manual-delay', 'manual-dialog', 'manual-escape', 'manual-send', 'manual-click-undo', 'manual-timeout', 'manual-close-click',
    'manual-discard-click', 'manual-other', 'manual-transient', 'manual-close', 'manual-undo', 'manual-discard', 'manual-save', 'peoplekit', 'comma-label', 'collapsed', 'shared-label', 'from-only', 'from-conflict', 'drive-name', 'invalid-chip', 'title-copy', 'move-cc', 'move-bcc', 'href', 'signature', 'hidden', 'moved', 'file-out', 'shared-bcc', 'empty-fail', 'removed', 'query', 'rewrite', 'drive-text', 'cc', 'bcc', 'subject-change', 'body-change', 'residue', 'hidden-copy', 'unnamed', 'drive', 'share', 'adjacent', 'split', 'no-button', 'recipient-window', 'upload-window', 'input-detached', 'multiple', 'account', 'detached', 'missing', 'late-error', 'late-progress', 'input', 'drop', 'error', 'timeout', 'body', 'existing', 'wrong-file']) {
    globalThis.location = { href: 'https://mail.google.com/mail/u/0/' };
    const realDom = gmailDom.includes(scenario);
    const nested = scenario.startsWith('listbox-');
    const shared = sharedRows.includes(scenario);
    const peoplekit = realDom || scenario === 'peoplekit';
    const driveText = scenario === 'drive-text';
    const filenameText = driveText ? 'Google Drive link.txt' : '附件.txt';
    const link = {
      href: scenario === 'query' ? 'https://example.com/?q=drive.google.com' : 'https://example.com/',
      getAttribute() { return this.href; }
    };
    const useInput = scenario !== 'drop';
    const signature = { innerHTML: '簽名', textContent: driveText ? 'Google Drive link' : '簽名' };
    const attached = [];
    let ticks = 0;
    let checks = 0;
    const clock = t.mock.method(Date, 'now', () => {
      if (scenario === 'no-compose') return ++ticks * 8000;
      if (scenario === 'input-detached' && chips.length) return ++ticks * 16000;
      if (['shared-label', 'shared-bcc'].includes(scenario) && checks) return ++ticks * 16000;
      if (shared && expanded && scenario !== 'shared-to') return ++ticks * 16000;
      if (realDom && !attached.length) return ++ticks * 100;
      if (!attached.length) return 0;
      return ++ticks * (['adjacent', 'split', 'no-button', 'timeout', 'wrong-file', 'missing'].includes(scenario) ? 5000 : 100) + (scenario === 'late-progress' && ticks > 3 ? 16000 : 0);
    });
    const chips = [];
    let expanded = scenario !== 'collapsed' && !realDom;
    const events = [];
    const field = () => ({ value: '', focus() {}, blur() {}, dispatchEvent(event) { events.push(event.type); } });
    const row = { contains: node => chips.includes(node), matches: () => false, querySelector: () => null, querySelectorAll: selector => selector.includes('[email]') ? chips : [], getAttribute: () => 'To' };
    if (peoplekit) {
      row.tagName = 'TR';
      const buttons = ['副本', '密件副本'].map((textContent, index) => {
        const role = realDom ? 'link' : 'button';
        const ariaLabel = shared ? '新增' + textContent + '收件者 ' + (index ? '（⌘+Shift+B）' : '(Ctrl+Shift+C)') :
          realDom ? '新增' + textContent + '收件者 \u202a(Ctrl-Shift-' +
          (index ? 'B' : 'C') + ')\u202c' : textContent;
        return {
          textContent, getAttribute: key => key === 'aria-label' ? ariaLabel : key === 'role' ? role : null,
          closest(selector) { return selector.includes('[role="' + role + '"]') ? this : null; },
          querySelector: () => null, click: () => assert.fail('誤點副本切換')
        };
      });
      row.getAttribute = () => null;
      row.querySelectorAll = selector => selector.includes('[email]') ? chips : [...chips, ...buttons];
    }
    if (scenario === 'shared-label') {
      const label = {
        textContent: '密件副本', getAttribute: () => null, matches: selector => selector.includes('label'),
        closest: () => null, cloneNode() { return { ...this, querySelectorAll: () => [] }; }
      };
      row.querySelectorAll = selector => {
        checks++;
        return selector.includes('[email]') ? chips : [...chips, label];
      };
    }
    if (scenario === 'shared-bcc') {
      row.getAttribute = key => key === 'title' ? 'Bcc' : 'To';
      row.querySelectorAll = () => {
        checks++;
        return [{ getAttribute: () => 'Bcc' }];
      };
    }
    let recipient = { ...field(), querySelectorAll: () => [], isConnected: true, closest: selector => selector.includes(', tr') ? row : null, getAttribute: () => 'To', matches: () => true };
    const unnamed = { ...field(), getAttribute: () => null,
      matches: selector => scenario === 'unnamed' && selector.includes('peoplekit-id') };
    if (peoplekit) {
      class ControlledInput {
        set value(value) { this.nativeValue = value; }
      }
      globalThis.HTMLInputElement = ControlledInput;
      recipient.tagName = 'INPUT';
      Object.defineProperty(recipient, 'value', {
        get() { return this.nativeValue || ''; },
        set(value) { if (!value) this.nativeValue = ''; }
      });
      unnamed.value = '搜尋提示';
      unnamed.getAttribute = key => key === 'aria-label' ? '搜尋聯絡人' : null;
      recipient.getAttribute = key => key === 'aria-label' ? '收件者' : key === 'peoplekit-id' ? 'to' : null;
      recipient.closest = selector => selector.includes(', tr') ? row : null;
      recipient.matches = selector => selector === 'input[peoplekit-id]';
      if (realDom) recipient.getClientRects = () => expanded ? [1] : [];
    }
    const cc = { ...recipient, getAttribute: () => 'Cc' };
    const bcc = { ...recipient, getAttribute: () => '密件副本' };
    if (realDom) {
      for (const [input, name, label] of [[cc, 'cc', '副本收件者'], [bcc, 'bcc', '密件副本收件者']]) {
        input.getAttribute = key => key === 'name' ? name : key === 'aria-label' ? label : null;
        input.matches = selector => selector.includes('[name="' + name + '"]');
        input.value = scenario === 'gmail-' + name ? 'old@example.com' : '';
      }
      unnamed.value = 'hidden@example.com';
      unnamed.matches = selector => selector.includes('peoplekit-id');
      unnamed.getClientRects = () => [];
      if (scenario === 'gmail-chip') chips.push({
        closest: () => null, parentElement: bcc, getAttribute: key => key === 'email' ? 'old@example.com' : null
      });
    }
    if (shared) {
      // 同一個 tr 內的三個 div 各自管理輸入框和收件人 chip。
      const groups = [recipient, cc, bcc].map((field, index) => {
        const name = ['to', 'cc', 'bcc'][index];
        const group = {
          tagName: 'DIV', parentElement: row, getAttribute: key => key === 'name' ? name : null,
          getClientRects: () => !index || scenario === 'shared-visible-' + name ? [1] : [],
          closest: selector => selector.includes('[name="' + name + '"]') ? group : null,
          contains: node => node.parentElement === group,
          querySelector: selector => selector.includes('[email]') ? chips.find(group.contains) : null,
          querySelectorAll: selector => selector.startsWith('input, textarea') ? [field] : []
        };
        field.parentElement = group;
        field.closest = selector => group.closest(selector) || (selector.includes(', tr') ? row : null);
        if (index) field.getClientRects = scenario === 'shared-child-cc' && name === 'cc' ? () => [1] : group.getClientRects;
        return group;
      });
      recipient.getAttribute = key => key === 'peoplekit-id' ? 'to' : null;
      if (scenario === 'shared-cc-value') cc.value = 'old@example.com';
      if (scenario === 'shared-cc-chip') chips.push({
        parentElement: groups[1], closest: groups[1].closest, getAttribute: key => key === 'email' ? 'old@example.com' : null
      });
      const query = row.querySelectorAll;
      row.querySelectorAll = selector => [...query(selector), ...groups];
      row.contains = node => groups.includes(node) || groups.some(group => group.contains(node));
    }
    let listbox, suggestion, hint, trigger;
    if (nested) {
      const english = scenario === 'listbox-en';
      const label = english ? 'To' : '收件者';
      const div = (role, aria, parentElement) => ({
        tagName: 'DIV', parentElement, matches: () => false,
        getAttribute: key => key === 'role' ? role : key === 'aria-label' ? aria : null,
        closest(selector) {
          return role && selector.includes('[role="' + role + '"]') ? this : parentElement?.closest(selector);
        },
        querySelector: () => null, querySelectorAll: () => [], getClientRects: () => [1]
      });
      const container = div(null, english ? label : null, div(null, null, div(null, null, div())));
      listbox = div('listbox', english ? 'Search field' : '搜尋欄位', container);
      listbox.querySelector = selector => selector === 'input[peoplekit-id]' ? recipient : null;
      listbox.querySelectorAll = () => [recipient, ...chips];
      listbox.contains = node => node === recipient || chips.includes(node);
      recipient.parentElement = div('presentation', null, listbox);
      recipient.closest = selector => recipient.parentElement.closest(selector);
      recipient.type = 'text';
      recipient.name = '';
      recipient.getAttribute = key => ({ role: 'combobox', 'aria-label': label, 'peoplekit-id': 'to' })[key] ?? null;
      assert.equal(recipient.getClientRects().length, 0);
      trigger = english ? container : div(null, null, container);
      trigger.textContent = label;
      trigger.querySelectorAll = () => english ? [recipient, ...chips] : [];
      trigger.click = () => { expanded = true; };
      const popup = div('listbox', null, english ? listbox : container);
      suggestion = div('option', label, popup);
      suggestion.getAttribute = key => key === 'email' ? 'hint@example.com' : key === 'role' ? 'option' : null;
      suggestion.textContent = label;
      suggestion.click = () => assert.fail('誤點自動完成建議');
      hint = { ...field(), value: 'hint', closest: popup.closest, matches: () => false,
        getAttribute: key => key === 'aria-label' ? 'Cc' : null };
      hint.getClientRects = () => [1];
      popup.querySelectorAll = () => [suggestion, hint];
      if (english) {
        listbox.querySelectorAll = () => [recipient, ...chips, popup, suggestion, hint];
        trigger.querySelectorAll = listbox.querySelectorAll;
      }
    }
    if (scenario === 'input-moved') recipient.focus = () => { recipient.getAttribute = () => 'Cc'; };
    recipient.dispatchEvent = event => {
      if (event.type === 'keydown' && event.key === 'Enter') {
        if (scenario === 'account') location.href = 'https://mail.google.com/mail/u/1/';
        if (scenario === 'detached') box.isConnected = false;
        if (scenario === 'input-detached') recipient.isConnected = false;
        if (scenario === 'recipient-window') {
          subjects.push({ ...subject });
          return;
        }
        const address = recipient.value;
        recipient.value = '';
        if (peoplekit) {
          const option = { parentElement: recipient.parentElement || row, closest: selector => selector === '[role="option"]' ? option : null,
            getAttribute: key => key === 'aria-label' ? '聯絡人 <' + address + '>' : null };
          if (nested) {
            assert.ok(expanded);
            option.parentElement = listbox;
            option.getAttribute = key => key === 'role' ? 'option' : key === 'aria-label' ? '聯絡人 <' + address + '>' : null;
            option.closest = selector => selector === '[role="option"]' ? option : listbox.closest(selector);
          }
          chips.push(option, { parentElement: option, closest: option.closest,
            getAttribute: key => key === 'data-hovercard-id' ? address : null });
          recipient.isConnected = false;
          recipient = Object.defineProperties({}, Object.getOwnPropertyDescriptors(recipient));
          recipient.isConnected = true;
          return;
        }
        chips.push({ closest: () => null, parentElement: row,
          getAttribute: key => {
            if (scenario === 'comma-label') {
              const separator = address.includes('?') ? '，' : ',';
              return key === 'aria-label' ? '範例聯絡人' + separator + address : null;
            }
            if (scenario === 'invalid-chip' && key === 'aria-label') return address;
            if (key === 'email') return scenario === 'invalid-chip' ? 'invalid' : address;
            return key === 'title' && scenario === 'title-copy' ? 'Bcc' : null;
          } });
      }
    };
    const body = field();
    Object.defineProperty(body, 'innerHTML', { get() {
      const marker = peoplekit ? 'data-smartmail="gmail_signature"' : 'class="gmail_signature"';
      const signed = '<div ' + marker + '>' + signature.innerHTML + '</div>';
      return signature.moved ? signed + body.textContent : body.textContent + link.href + signed;
    } });
    body.links = [link];
    body.cloneNode = () => ({
      innerHTML: scenario === 'rewrite' ? body.textContent : body.textContent && '<a href="' + link.href + '">' + body.textContent + '</a>',
      textContent: scenario === 'body' ? '舊內容' : body.textContent || '', querySelectorAll: () => [], querySelector: () => null
    });
    if (realDom) {
      body.cloneNode = () => {
        const separator = {
          nodeType: scenario === 'gmail-div' ? 1 : 3,
          matches: selector => selector.includes('div'),
          textContent: '-- ', remove() { this.textContent = ''; }
        };
        const signed = { previousSibling: separator, remove() {} };
        return {
          get textContent() { return (body.textContent || '') + separator.textContent; },
          querySelectorAll: selector => selector.includes('data-smartmail="gmail_signature"') &&
            scenario !== 'gmail-no-signature' ? [signed] : [],
          querySelector: () => null
        };
      };
    } else if (peoplekit) {
      body.cloneNode = () => {
        const copy = {
          innerHTML: '<div><br></div><div class="gmail_signature_prefix">-- </div><div signature>簽名</div>',
          textContent: (body.textContent || '') + '\n\u200b-- 簽名',
          querySelector: selector => selector.includes('data-smartmail="gmail_signature"') ? signature : null,
          querySelectorAll: selector => selector.includes('data-smartmail="gmail_signature"') ? [
            { remove: () => { copy.textContent = copy.textContent.replace('簽名', ''); } },
            { remove: () => { if (selector.includes('.gmail_signature_prefix')) copy.textContent = copy.textContent.replace('-- ', ''); } }
          ] : []
        };
        return copy;
      };
    }
    body.querySelectorAll = selector => selector === 'a[href]' ? body.links :
      selector === '.gmail_signature' ? [signature] : [];
    body.contains = node => node === link;
    body.querySelector = selector => scenario !== 'gmail-no-signature' &&
      (!peoplekit || selector.includes('data-smartmail="gmail_signature"')) ? signature : null;
    body.prepend = content => { body.textContent = driveText ? 'Google Drive link' : content.textContent; };
    body.dispatchEvent = event => {
      events.push(event.type);
      if (event.type === 'drop') {
        body.files = event.dataTransfer.files;
        attached.push(...body.files);
      }
    };
    const input = { ...field(), isConnected: true };
    input.dispatchEvent = event => {
      events.push(event.type);
      attached.push(...input.files);
    };
    body.isConnected = true;
    const filename = {
      contains: () => false,
      getAttribute: () => scenario === 'wrong-file' ? '其他.pdf' : filenameText
    };
    const remove = scenario === 'input' ? filename : {};
    const attachmentRow = { contains: node => node === filename || (scenario !== 'adjacent' && node === remove) };
    const sibling = { contains: node => scenario === 'adjacent' && node === remove };
    const wrapper = { contains: node => attachmentRow.contains(node) || sibling.contains(node) };
    filename.parentElement = attachmentRow;
    attachmentRow.parentElement = wrapper;
    sibling.parentElement = wrapper;
    filename.closest = selector => selector.includes('[role="listitem"]') && scenario !== 'split' ? attachmentRow : null;
    const box = {
      isConnected: true,
      textContent: 'Google Drive link',
      contains: field => field === input || field === attachmentRow || field === sibling || field === subject || field === body || field === recipient,
      querySelector(selector) {
        if (selector.includes('移除附件') && scenario === 'existing') return {};
        if (selector.includes('progressbar')) return scenario === 'late-progress' && checks ? {} : null;
        if (selector.includes('g_editable')) return body;
        if (selector.includes('type="file"')) return useInput ? input : null;
        return null;
      },
      get innerText() { return (scenario === 'error' || (scenario === 'late-error' && checks)) && attached.length ? '上傳失敗' : ''; },
      querySelectorAll(selector) {
        if (selector.includes('[role="alert"]') && scenario === 'drive-text') {
          return [{ closest: () => null, cloneNode() {
            const copy = { textContent: filenameText };
            copy.querySelectorAll = selector => selector.includes('[data-filename]') ?
              [{ remove: () => { copy.textContent = ''; } }] : [];
            return copy;
          } }];
        }
        if (selector.includes('[role="alert"]') && scenario === 'share' && attached.length) {
          return [{ closest: () => null, cloneNode: () => ({ textContent: 'Google Drive Share with Schools', querySelectorAll: () => [] }) }];
        }
        if (selector.includes('[name="from"]') && scenario.startsWith('from-')) {
          return [{ value: scenario === 'from-only' ? 'alice-bob@example.com' : 'other@example.com', getAttribute: () => null }];
        }
        if (nested && selector.includes('[email]')) return [...chips, suggestion];
        if (selector.includes('[email]') && peoplekit) return [...chips,
          { closest: () => null, getClientRects: () => [], getAttribute: key => key === 'data-hovercard-id' ? 'hint@example.com' : null },
          { closest: selector => selector.includes('from') ? {} : null, getAttribute: () => 'sender@example.com' },
          { closest: selector => selector.includes('listbox') ? {} : null, getAttribute: () => 'hint@example.com' }];
        if (selector.includes('[email]')) return ['cc', 'bcc'].includes(scenario) && checks ?
          [...chips, { closest: () => null, getAttribute: () => 'extra@example.com' }] : chips;
        if (selector === 'input, textarea') return [recipient, cc, bcc, subject, unnamed, ...(nested ? [hint] : [])];
        if (selector === 'a[href]') {
          if (scenario === 'drive' && attached.length) {
            return [link, { getAttribute: () => 'https://DRIVE.GOOGLE.COM/file/1' }];
          }
          return [link];
        }
        if (selector.includes('peoplekit')) {
          if (!expanded && !realDom) return [];
          return peoplekit && !shared ? [recipient] : [cc, bcc, recipient];
        }
        if (nested && selector.includes('div, span') && !expanded) return [trigger, listbox, suggestion];
        if (realDom && selector.includes('div, span') && !expanded) {
          const span = {
            textContent: '收件者', getAttribute: () => null, matches: () => false,
            getClientRects: () => [1], click: () => { expanded = true; }
          };
          const div = { ...span, contains: node => node === span, querySelector: () => null };
          if (shared) div.querySelectorAll = () => [recipient];
          if (scenario === 'gmail-text' || shared) {
            span.closest = selector => selector === '.aoD.hl' ? div : null;
            span.click = () => assert.fail('應點擊收合列');
            const contains = box.contains;
            box.contains = node => node === div || contains(node);
          }
          return [div, span];
        }
        if (selector.startsWith('label,') && !expanded) return [{
          textContent: '收件者', getAttribute: () => null, matches: () => false,
          getClientRects: () => [1], click: () => { expanded = true; }
        }];
        if (selector.includes('移除附件')) return !attached.length || ['timeout', 'no-button'].includes(scenario) ? [] : [remove];
        if (selector.includes('data-filename') && !['missing', 'timeout'].includes(scenario) && attached.length) {
          checks++;
          if (scenario === 'move-cc') chips[0].parentElement = cc;
          if (scenario === 'move-bcc') chips[0].parentElement = bcc;
          if (scenario === 'subject-change') subject.value = '手動修改';
          if (scenario === 'body-change') body.textContent = '';
          if (scenario === 'hidden-copy') {
            unnamed.value = 'pending';
            unnamed.getClientRects = () => [];
            unnamed.getAttribute = key => key === 'aria-label' ? '副本' : null;
          }
          if (scenario === 'unnamed') unnamed.value = 'pending';
          if (scenario === 'residue') bcc.value = 'pending';
          if (scenario === 'upload-window') subjects.push({ ...subject });
          return [filename];
        }
        return [];
      }
    };
    wrapper.parentElement = box;
    const subject = { ...field(), isConnected: true, closest: selector => selector === '[role="dialog"]' ? box : null, getClientRects: () => [1] };
    const previous = { value: '舊草稿' };
    const subjects = /^(auto|manual)-/.test(scenario) && scenario !== 'auto-initial-other' ? [] : [previous];
    const modern = ['撰寫', 'Compose', '寫信'].includes(scenario);
    if (scenario === 'new-tab') subjects.splice(0, 1, subject);
    let waitingForButton = false;
    const composeControl = {
      closest: selector => selector.includes('[role="navigation"]') ? {} : null, getClientRects: () => [1],
      textContent: scenario === '撰寫' ? scenario : '',
      getAttribute: key => key === 'aria-label' && modern && scenario !== '撰寫' ? scenario :
        key === 'gh' && !modern ? 'cm' : null,
      click: () => subjects.push(subject, ...(scenario === 'multiple' ? [{ ...subject }] : []))
    };
    const decoy = { ...composeControl, click: () => assert.fail('誤點其他按鈕') };
    let notifyMutation;
    globalThis.MutationObserver = class {
      constructor(callback) { notifyMutation = callback; }
      observe(root, options) {
        assert.equal(root, page.body);
        assert.deepEqual(options, { childList: true, subtree: true });
      }
      disconnect() { notifyMutation = undefined; }
    };
    const page = {
      body: {},
      title: scenario === 'from-only' ? '' : 'alice-bob@example.com - Gmail',
      createElement: template,
      querySelectorAll: selector => {
        if (selector.includes('[gh="cm"]') && scenario === 'user-compose') {
          waitingForButton = true;
          return [];
        }
        if (selector.includes('[gh="cm"]')) return modern || scenario === 'no-compose' ? [] : [composeControl];
        if (selector === 'button, [role="button"]') return [
          { ...decoy, textContent: '撰寫', getAttribute: () => null, closest: () => null },
          { ...decoy, textContent: '撰寫', getAttribute: () => null,
            closest: selector => selector.includes('[role="main"]') ? {} : null },
          { ...decoy, getClientRects: () => [] }, { ...decoy, disabled: true },
          { ...decoy, textContent: 'Compose settings', getAttribute: () => null },
          ...(scenario === 'no-compose' ? [] : [composeControl])
        ];
        if (selector.includes('subjectbox')) {
          if (waitingForButton && !subjects.includes(subject)) subjects.push(subject);
          return subjects;
        }
        if (selector.includes('alertdialog') && scenario === 'drive-name') {
          return [{ innerText: 'Google Drive link', querySelectorAll: () => [], querySelector: () => null }];
        }
        if (selector.includes('alertdialog') && scenario === 'query') {
          return [
            { innerText: 'Google Drive link', querySelector: key => key.includes('subjectbox') },
            { innerText: 'Sent via Google Drive', querySelector: () => null }
          ];
        }
        if (selector.includes('alertdialog') && scenario === 'share' && attached.length) {
          return [{ innerText: 'Google Drive Share with Schools 共用檔案', querySelector: () => null }];
        }
        return [];
      },
      querySelector: () => null
    };
    globalThis.chrome = { runtime: { async sendMessage() {
      if (body.textContent && !attached.length) {
        if (scenario === 'empty-fail') return { ok: false, error: '驗證失敗' };
        if (scenario === 'href') link.href = 'https://example.org/';
        if (scenario === 'rewrite') link.href = 'https://DRIVE.GOOGLE.COM/file/1';
        if (scenario === 'hidden') signature.innerHTML = '<span style="display:none">簽名</span>';
        if (scenario === 'moved') signature.moved = true;
        if (scenario === 'file-out') input.isConnected = false;
        if (scenario === 'signature') signature.innerHTML = '<img>';
      }
      if (scenario === 'removed' && attached.length) attached.length = 0;
      return { ok: true };
    } } };
    const auto = scenario.startsWith('auto-');
    const manual = scenario.startsWith('manual-');
    const reports = [];
    let undoVisible = ['auto-send', 'auto-late-undo', 'manual-send', 'manual-click-undo', 'manual-timeout'].includes(scenario);
    const undo = { innerText: '復原', getAttribute: () => null, getClientRects: () => [1] };
    let notice = '';
    let poll;
    let clicks = 0;
    const listeners = new Map();
    const pageKeys = new Map();
    const eventsTarget = {
      addEventListener: (name, fn) => listeners.set(name, fn),
      removeEventListener: name => listeners.delete(name)
    };
    const button = {
      getAttribute: () => 'Send (Ctrl+Enter)', closest: selector => selector.includes('[role="navigation"]') ? {} : null, getClientRects: () => [1],
      contains: target => target === button,
      click() {
        clicks++;
        box.isConnected = false;
        notice = scenario === 'auto-drive' ? 'Google Drive Share with' : 'Message sent';
      }
    };
    if (auto || manual) {
      const query = box.querySelectorAll.bind(box);
      box.querySelectorAll = selector => selector.includes('[role="button"][data-tooltip]') ?
        (scenario === 'auto-missing' ? [] : [button]) : query(selector);
      Object.assign(box, eventsTarget, { getClientRects: () => [1] });
      const pageQuery = page.querySelectorAll;
      Object.assign(page, eventsTarget, {
        addEventListener: (name, fn, capture) => {
          if (name === 'keydown') pageKeys.set(capture, fn);
          else eventsTarget.addEventListener(name, fn);
        },
        removeEventListener: (name, fn, capture) => {
          if (name === 'keydown') {
            assert.equal(pageKeys.get(capture), fn);
            pageKeys.delete(capture);
          } else eventsTarget.removeEventListener(name);
        },
        querySelectorAll: selector => selector.startsWith('[role="alert"]') && notice &&
          (scenario !== 'manual-dialog' || selector.includes('[role="dialog"]')) ?
          [{ innerText: notice, querySelectorAll: () => undoVisible ? [undo] : [], getClientRects: () => [1], getAttribute: () => scenario === 'manual-dialog' ? 'dialog' : 'alert', querySelector: () => scenario === 'manual-dialog' ? subject : null }] : pageQuery(selector)
      });
      const verify = chrome.runtime.sendMessage;
      chrome.runtime.sendMessage = message => {
        if (message.type === 'GMAIL_SENT_CONFIRMED') reports.push(message);
        return verify(message);
      };
      t.mock.method(globalThis, 'setInterval', fn => {
        if (scenario === 'auto-initial-other') subjects.shift();
        poll = fn;
        return 0;
      });
    }
    if (scenario === 'auto-other') {
      const query = page.querySelectorAll;
      page.querySelectorAll = selector => {
        const result = query(selector);
        return poll && selector.includes('subjectbox') ? [...result, { getClientRects: () => [1] }] : result;
      };
    }
    const operation = {};
    const payload = { newTab: scenario === 'new-tab', sendMode: auto ? 'auto' : 'draft', composeId: auto || manual ? 'sample' : undefined,
      draftVersion: 1, expectedAccount: 'alice-bob@example.com', sessionToken: 'test', title: '範例', html: '<b>內文</b>', recipients: [scenario === 'comma-label' ? 'a?b@example.com' : 'a@example.com', 'b@example.com'],
      attachments: scenario === 'empty-fail' ? [] : [{ name: filenameText, base64: 'YWJj', size: 3 }] };
    const action = compose(payload, page, operation);
    if (shared && scenario !== 'shared-to') {
      await assert.rejects(action, /找不到 Gmail 收件人欄位/);
      assert.equal(expanded, true);
      assert.equal(subject.value, '');
      assert.equal(attached.length, 0);
      assert.deepEqual(events, []);
      clock.mock.restore();
      continue;
    }
    if (auto || manual) {
      if (scenario === 'auto-other' || scenario === 'auto-initial-other') {
        await assert.rejects(action, /偵測到其他撰寫視窗/);
        assert.equal(clicks, 0);
        assert.equal(reports.length, 0);
      } else if (scenario === 'auto-missing') {
        await assert.rejects(action, /傳送按鈕/);
        assert.equal(clicks, 0);
      } else {
        if (manual) {
          assert.deepEqual(await action, { sent: false });
          if (scenario === 'manual-before-send') {
            subjects.push({ ...subject });
            poll();
            subjects.pop();
          }
          if (scenario === 'manual-delay' || scenario === 'manual-escape') {
            const keydown = listeners.get('keydown');
            keydown({ key: 'Enter', ctrlKey: true });
            if (scenario === 'manual-delay') {
              ticks += 21;
              poll();
            } else {
              pageKeys.get(true)({ key: 'Escape' });
            }
            assert.equal(listeners.size, 0);
          } else if (scenario !== 'manual-close') listeners.get('click')({ target: button });
          if (scenario === 'manual-late-close') ticks += 30;
          if (scenario.endsWith('-click')) {
            const label = scenario === 'manual-close-click' ? '儲存並關閉' : '捨棄草稿';
            listeners.get('click')({ target: { closest: selector => selector.includes(label) ? {} : null } });
          }
          box.isConnected = false;
          notice = scenario === 'manual-save' ? 'Draft saved' :
            scenario === 'manual-discard' ? 'Draft discarded' : '郵件已傳送';
        } else {
          while (!poll) await new Promise(resolve => setImmediate(resolve));
          assert.equal(clicks, 1);
          if (scenario === 'auto-escape') pageKeys.get(true)({ key: 'Escape' });
        }
        if (scenario === 'manual-other') {
          const query = page.querySelectorAll;
          page.querySelectorAll = selector => selector.includes('subjectbox') ?
            [{ getClientRects: () => [] }] : query(selector);
        }
        if (scenario === 'manual-transient') {
          notifyMutation([{ addedNodes: [{
            querySelectorAll: selector => selector.includes('subjectbox') ? [{}] : []
          }] }]);
        }
        poll();
        if (undoVisible) {
          for (let i = 0; i < 25; i++) poll();
          await Promise.resolve();
          assert.equal(reports.length, 0);
          if (scenario === 'manual-click-undo') listeners.get('click')({ target: { closest: () => undo } });
          if (scenario !== 'manual-timeout') undoVisible = false;
          else for (let i = 0; i < 400; i++) poll();
        }
        if (scenario === 'auto-late-undo') {
          poll();
          poll();
          await Promise.resolve();
          assert.equal(reports.length, 0);
          notice = 'Sending undone';
          poll();
          await assert.rejects(action, /\u64a4\u92b7/);
        }
        if (scenario === 'manual-undo') notice = 'Sending undone';
        for (let i = 0; i < 160; i++) poll();
        if (scenario === 'auto-escape') await assert.rejects(action);
        else if (scenario === 'auto-drive') await assert.rejects(action, /Drive/);
        if (scenario === 'auto-send') assert.deepEqual(await action, { sent: true });
        await Promise.resolve();
        assert.equal(reports.length, ['auto-send', 'manual-send'].includes(scenario) ? 1 : 0, scenario);
        assert.equal(listeners.size, 0);
        assert.equal(notifyMutation, undefined);
      }
      globalThis.setInterval.mock.restore();
      clock.mock.restore();
      continue;
    }
    if (scenario === 'user-compose') {
      await assert.rejects(action, /偵測到其他 Gmail 撰寫視窗/);
      assert.deepEqual(subjects, [previous, subject]);
      assert.equal(subject.value, '');
      assert.equal(attached.length, 0);
      clock.mock.restore();
      continue;
    }
    if (scenario === 'no-compose') {
      assert.deepEqual(await action, { retryNewTab: true });
      assert.equal(subject.value, '');
      assert.equal(attached.length, 0);
      clock.mock.restore();
      continue;
    }
    if (scenario.startsWith('from-')) {
      await assert.rejects(action, /登入帳號/);
      clock.mock.restore();
      continue;
    }
    if (['shared-label', 'shared-bcc', 'file-out'].includes(scenario)) {
      await assert.rejects(action, /收件人欄位|附件欄位已移出/);
      assert.equal(attached.length, 0);
      assert.equal(input.files, undefined);
      clock.mock.restore();
      continue;
    }
    if (scenario === 'empty-fail') {
      await assert.rejects(action, /驗證失敗/);
      assert.equal(body.textContent, '內文');
      clock.mock.restore();
      continue;
    }
    if (['invalid-chip', 'title-copy', 'move-cc', 'move-bcc', 'href', 'signature', 'hidden', 'moved', 'rewrite', 'cc', 'bcc', 'subject-change', 'body-change', 'residue', 'hidden-copy', 'unnamed'].includes(scenario)) {
      await assert.rejects(action, /草稿內容已變更/);
      clock.mock.restore();
      continue;
    }
    if (['drive', 'query', 'share'].includes(scenario)) {
      await assert.rejects(action, /Google Drive/);
      clock.mock.restore();
      continue;
    }
    if (['input-moved', 'recipient-window', 'input-detached', 'multiple', 'account', 'detached'].includes(scenario)) {
      await assert.rejects(action, /多個|切換帳號|視窗已變更|輸入欄已移出/);
      assert.equal(subject.value, '');
      assert.equal(body.textContent, undefined);
      assert.equal(attached.length, 0);
      clock.mock.restore();
      continue;
    }
    if (existingDraft.includes(scenario)) {
      await assert.rejects(action, scenario === 'gmail-no-signature' ? /偵測到既有內文/ :
        realDom ? /偵測到既有收件人/ : /已有草稿/);
      assert.equal(operation.stage, '檢查撰寫視窗');
      assert.equal(subject.value, '');
      assert.equal(attached.length, 0);
      assert.equal(recipient.value, '');
      if (scenario === 'gmail-no-signature') {
        subjects.splice(0, subjects.length, previous);
        expanded = false;
        let listener;
        const chrome = { runtime: { id: 'test', onMessage: { addListener: fn => { listener = fn; } } } };
        const context = vm.createContext({ chrome, document: page, location, File, atob, URL, URLSearchParams, Date, setTimeout });
        for (const name of ['gmail-helper', 'gmail-compose']) {
          vm.runInContext(readFileSync(require.resolve('../src/' + name + '.js'), 'utf8'), context);
        }
        const message = { type: 'GMAIL_COMPOSE', payload: { ...payload, accountIndex: 0, attachments: [] } };
        const response = await new Promise(resolve => listener(message, { id: 'test' }, resolve));
        assert.equal(response.ok, false);
        assert.match(response.error, /^Gmail 檢查撰寫視窗失敗。.*偵測到既有內文。$/);
      }
    } else if (scenario === 'upload-window') {
      await assert.rejects(action, /視窗已變更/);
    } else if (['removed', 'adjacent', 'split', 'no-button', 'error', 'timeout', 'wrong-file', 'missing', 'late-error', 'late-progress'].includes(scenario)) {
      await assert.rejects(action, /無法確認 Gmail 是否已掛載所有附件/, scenario);
    } else {
      await action;
    }
    clock.mock.restore();
    if (existingDraft.includes(scenario)) continue;
    assert.equal(cc.value, '');
    assert.equal(bcc.value, '');
    assert.equal(body.querySelector(peoplekit ? '[data-smartmail="gmail_signature"]' : '.gmail_signature'), signature);
    assert.equal(previous.value, '舊草稿');
    assert.equal(subject.value, '範例');
    assert.equal(body.textContent, driveText ? 'Google Drive link' : '內文');
    if (scenario === 'comma-label') {
      assert.deepEqual(chips.map(chip => chip.getAttribute('aria-label')), [
        '範例聯絡人，a?b@example.com', '範例聯絡人,b@example.com'
      ]);
    }
    const addresses = chips.map(chip => chip.getAttribute('email') || chip.getAttribute('data-hovercard-id'));
    if (scenario !== 'comma-label') assert.deepEqual(addresses.filter(Boolean), ['a@example.com', 'b@example.com']);
    assert.deepEqual(events, ['input', 'input', useInput ? 'change' : 'drop']);
    const [file] = (useInput ? input : body).files;
    assert.equal(file.name, filenameText);
    assert.equal(await file.text(), 'abc');
  }
});

test('撰寫中單獨重開採用受信任目錄，拒絕覆寫及舊來源讀檔', async () => {
  const script = readFileSync(require.resolve('../src/gmail.js'), 'utf8');
  const origin = 'https://edms.tycg.gov.tw';
  const sessionToken = crypto.randomUUID();
  const parent = {};
  const file = { name: 'sample.pdf', size: 1 };
  const draft = { title: '原主旨', documentNo: '11500001', browserFolder: 'old' };
  const session = { origin, expiresAt: Date.now() + 60000, draftVersion: 2, reopen: true, draft: { ...draft, browserFolder: 'new' } };
  let cleared = false;
  const context = vm.createContext({
    status: {}, parent, draft, composing: true, currentDraftVersion: 1, appliedRead: 0, sessionRead: 0, sessionToken, queuedDraft: undefined,
    queuedReopen: undefined, parentOrigin: origin, file,
    archive: { files: [file], folder: '', sourceKey: 'browser:old', browserSubFolder: '1150101-test' },
    window: { addEventListener: (_, listener) => { context.receive = listener; } },
    chrome: { storage: { session: { get: async key => ({ [key]: session }) } } },
    $: () => ({ files: [], replaceChildren() { cleared = true; } }),
    checked: () => [], GmailHelper: helper,
    updateSummary() {}, scanAttachments() {}, loadRecipients: async () => {}
  });
  vm.runInContext(script.slice(script.indexOf('let sessionReadQueue'), script.indexOf('async function helperRequest')), context);
  vm.runInContext(script.slice(script.indexOf('function sourceKey('), script.indexOf('async function encodeFile')), context);
  const aborts = [];
  context.chrome.tabs = { sendMessage: async (id, message) => aborts.push([id, message]) };
  vm.runInContext("activeComposeTabId = 7; activeComposeId = 'sample'", context);
  for (const type of ['GMAIL_BROWSER_FILES', 'GMAIL_BROWSER_FILE_DATA', 'GMAIL_DOWNLOAD_DONE']) {
    await context.receive({ source: parent, origin, data: { type, sessionToken, requestId: 'fake' } });
    assert.equal(context.archive.sourceKey, 'browser:old');
  }
  const data = { type: 'GMAIL_REOPENED', browserFolder: 'forged' };
  await context.receive({ source: parent, origin, data });
  assert.equal(context.queuedReopen, undefined);
  await context.receive({ source: parent, origin, data: { ...data, sessionToken } });
  assert.equal(aborts[0][0], 7);
  assert.equal(aborts[0][1].type, 'GMAIL_COMPOSE_ABORT');
  assert.equal(aborts[0][1].composeId, 'sample');
  assert.equal(context.queuedReopen.draft.browserFolder, 'new');
  assert.equal(context.draft.browserFolder, 'old');
  const start = script.lastIndexOf('    const next = queuedDraft || queuedReopen;');
  context.updated = '草稿已更新';
  vm.runInContext(script.slice(start, script.indexOf('\n  }', script.indexOf('status.textContent = updated;', start))), context);
  assert.equal(context.draft.browserFolder, 'new');
  assert.equal(context.archive.sourceKey, '');
  const event = { source: parent, origin, data: { ...data, sessionToken } };
  const expired = { ...session, expiresAt: Date.now(), draftVersion: 99 };
  const storage = context.chrome.storage.session;
  storage.get = async key => ({ [key]: expired });
  let removed;
  storage.remove = async key => { removed = key; };
  await context.receive(event);
  assert.equal(removed, 'gmailDraft:' + sessionToken);
  assert.match(context.status.textContent, /逾時/);
  assert.equal(context.queuedReopen, undefined);
  storage.get = async key => ({ [key]: session });
  context.composing = false;
  let resets = 0;
  Object.assign(context, {
    tidyTitle: title => title, setBody: () => { resets++; }, status: {},
    $: () => ({ files: [], replaceChildren() {}, click() {} })
  });
  session.draftVersion = 3;
  session.draft = { ...draft, title: '新主旨' };
  await context.receive(event);
  assert.equal(resets, 1);
  let finishOld;
  context.chrome.storage.session.get = key => new Promise(resolve => {
    finishOld = () => resolve({ [key]: { ...session, draftVersion: 1, draft } });
  });
  const oldRead = context.receive(event);
  await Promise.resolve();
  session.draftVersion = 4;
  session.reopen = false;
  session.draft = { ...session.draft, browserFolder: 'latest' };
  context.chrome.storage.session.get = async key => ({ [key]: session });
  const latestRead = context.receive(event);
  assert.equal(context.appliedRead, context.sessionRead - 2);
  finishOld();
  await latestRead;
  await oldRead;
  assert.equal(context.appliedRead, context.sessionRead);
  assert.equal(resets, 2);
  assert.equal(context.draft.browserFolder, 'latest');
  context.composing = true;
  session.draftVersion = 5;
  session.draft = { ...session.draft, browserFolder: 'queued' };
  await context.receive(event);
  assert.equal(context.queuedDraft.draft.browserFolder, 'queued');
  assert.equal(context.queuedDraft.draftVersion, 5);
  assert.equal(cleared, true);
  await assert.rejects(context.readArchiveFile(file, ''), /附件來源已變更/);
});

test('Gmail 註冊限制來源、工作階段擁有者與公文目錄', async () => {
  const script = readFileSync(require.resolve('../src/background.js'), 'utf8');
  const records = {};
  const listeners = {};
  const root = 'D:\\archive';
  const context = vm.createContext({
    crypto, URL, GmailHelper: helper,
    chrome: { alarms: {
      get: (name, callback) => callback(undefined),
      create: name => { listeners.name = name; },
      onAlarm: { addListener: fn => { listeners.alarm = fn; } }
    }, runtime: { id: 'extension' }, tabs: {
      onRemoved: { addListener: fn => { listeners.removed = fn; } },
      onUpdated: { addListener: fn => { listeners.updated = fn; } }
    }, storage: {
      local: { get: async defaults => ({ ...defaults, archiveRootFolder: root }) },
      session: {
        get: async () => ({ ...records }),
        set: async values => Object.assign(records, values),
        remove: async keys => { for (const key of [keys].flat()) delete records[key]; }
      }
    } }
  });
  vm.runInContext(script.slice(script.indexOf('const GMAIL_DRAFT_TTL_MS'), script.indexOf('chrome.runtime.onMessage.addListener')), context);
  const url = 'https://odis.tycg.gov.tw/example';
  const sender = { id: 'extension', url, tab: { id: 1, url }, frameId: 0 };
  const draft = { documentNo: '11500001', title: 'sample', html: '<p>sample</p>', rootFolder: root,
    expectedArchiveName: '1150101-sample_11500001', archiveFolder: root + '\\1150102-sample_11500001',
    mergedFilename: 'sample.pdf', browserFolder: '', attachmentCount: 0, hasAttachments: false };
  const register = context.registerGmailDraft;
  await assert.rejects(register({ draft }, { ...sender, id: 'other' }));
  await assert.rejects(register({ draft }, { ...sender, tab: { id: 1, url: 'https://example.com/' } }));
  await assert.rejects(register({ draft: { ...draft, archiveFolder: root + '\\other' } }, sender));
  const { sessionToken, draftVersion } = await register({ draft }, sender);
  assert.equal(records['gmailDraft:' + sessionToken].draft, draft);
  context.chrome.runtime.getURL = path => 'chrome-extension://extension/' + path;
  const preview = { ...sender, url: context.chrome.runtime.getURL('src/gmail.html?embedded=1') };
  const request = { sessionToken, action: 'READ_BROWSER_FILE', documentNo: draft.documentNo,
    payload: { filename: 'sample.pdf' } };
  context.chrome.tabs.sendMessage = async (tabId, message, options) => {
    assert.equal(tabId, 1);
    assert.equal(options.frameId, 0);
    if (message.type === 'ANNOUNCEMENT_BRIDGE_REQUEST') {
      assert.equal(message.sessionToken, announcement.sessionToken);
      return { ok: true };
    }
    assert.equal(message.type, 'GMAIL_BRIDGE_REQUEST');
    assert.equal(message.sessionToken, sessionToken);
    return { ok: true, name: 'sample.pdf', size: 3, base64: 'YWJj' };
  };
  await assert.rejects(context.bridgeGmailParent(request, { ...preview, id: 'other' }));
  await assert.rejects(context.bridgeGmailParent(request, sender));
  await assert.rejects(context.bridgeGmailParent(request, { ...preview, tab: { id: 2 } }));
  await assert.rejects(context.bridgeGmailParent({ ...request, documentNo: 'other' }, preview));
  const announcement = { ...request, draft, sessionToken: crypto.randomUUID() };
  const announcementPage = { ...preview, url: context.chrome.runtime.getURL('src/announcement.html?embedded=1') };
  await assert.rejects(context.registerAnnouncementSession(announcement, { ...sender, id: 'other' }));
  await context.registerAnnouncementSession(announcement, sender);
  const announcementKey = 'announcementDraft:' + announcement.sessionToken;
  assert.equal(records[announcementKey].draft, draft);
  assert.equal(records[announcementKey].origin, new URL(sender.url).origin);
  await assert.rejects(context.bridgeGmailParent(announcement, preview, true));
  await assert.rejects(context.bridgeGmailParent(announcement, { ...announcementPage, tab: { id: 2 } }, true));
  await context.bridgeGmailParent(announcement, announcementPage, true);
  await context.registerAnnouncementSession({ ...announcement, sessionToken: crypto.randomUUID() }, sender);
  assert.equal(records[announcementKey], undefined);
  await assert.rejects(context.bridgeGmailParent(announcement, announcementPage, true));
  const result = await context.bridgeGmailParent(request, preview);
  assert.equal(helper.validateHelperReadResponse(result, 'sample.pdf').base64, 'YWJj');
  await assert.rejects(register({ draft, sessionToken }, { ...sender, frameId: 1 }));
  const forwarded = [];
  const verify = vm.runInContext(script.slice(script.indexOf('chrome.runtime.onMessage.addListener'),
    script.indexOf("  if (message?.type === 'REGISTER_GMAIL_DRAFT')")) + '});', vm.createContext({
      chrome: { ...context.chrome, runtime: { id: 'extension', sendMessage: async message => forwarded.push(message), onMessage: { addListener: fn => fn } } },
      GmailHelper: helper, queueGmailStorage: context.queueGmailStorage
    }));
  const gmail = 'https://mail.google.com/mail/u/0/';
  const check = (expectedVersion, url = gmail) => new Promise(resolve => verify(
    { type: 'VERIFY_GMAIL_COMPOSE', sessionToken, expectedVersion, expectedAccount: '' },
    { id: 'extension', url, tab: { id: 2, url } }, resolve));
  assert.equal((await check(1)).ok, true);
  const second = gmail.replace('/0/', '/1/');
  const relay = (fields, id = 'extension') => new Promise(resolve => verify({
    type: 'GMAIL_SENT_CONFIRMED', sessionToken, expectedVersion: 1, accountIndex: '1', composeId: 'sample', ...fields
  }, { id, url: second, tab: { id: 2, url: second } }, resolve));
  assert.equal((await relay({}, 'other')).ok, false);
  assert.equal((await relay({ accountIndex: 0 })).ok, false);
  assert.equal((await relay({ expectedVersion: 2 })).ok, false);
  assert.equal((await relay({})).ok, true);
  const post = (composeId, expectedVersion) => context.bridgeGmailParent({
    ...request, action: 'POST_FILE', payload: { composeId, expectedVersion }
  }, preview);
  await assert.rejects(post('other', 1));
  await assert.rejects(post('sample', 0));
  await assert.rejects(post(undefined, 1));
  assert.equal((await post('sample', 1)).ok, true);
  assert.equal(forwarded.length, 1);
  assert.equal(forwarded[0].draftVersion, 1);
  const settings = { type: 'VERIFY_GMAIL_COMPOSE', expectedAccount: '', maxBytes: helper.maxBytesForMb(10) };
  assert.equal((await relay(settings)).ok, false);
  assert.equal((await relay({ ...settings, maxBytes: helper.maxBytes })).ok, true);
  const getSettings = context.chrome.storage.local.get;
  context.chrome.storage.local.get = async () => ({ gmailExpectedAccount: 'EXAMPLE.COM' });
  assert.match((await check(1)).error, /預期寄件帳號設定已變更/);
  context.chrome.storage.local.get = getSettings;
  assert.equal((await check(1, gmail + '?authuser=1')).ok, false);
  const updated = { ...draft, browserFolder: 'new' };
  await register({ draft: updated, sessionToken, reopen: true, expectedVersion: 1 }, sender);
  assert.equal(records['gmailDraft:' + sessionToken].draft, updated);
  assert.equal(records['gmailDraft:' + sessionToken].draftVersion, 2);
  assert.equal((await check(1)).ok, false);
  assert.equal((await check(2)).ok, true);
  await assert.rejects(register({ draft: { ...draft, title: '不同主旨' }, sessionToken, reopen: true, expectedVersion: 2 }, sender), /失效/);
  const replacements = await Promise.all([register({ draft, sessionToken }, sender), register({ draft, sessionToken }, sender)]);
  assert.deepEqual([draftVersion, ...replacements.map(result => result.draftVersion)], [1, 3, 4]);
  assert.equal(records['gmailDraft:' + sessionToken].draftVersion, 4);
  for (const expectedVersion of [1, undefined, '3']) {
    await assert.rejects(register({ draft, sessionToken, reopen: true, expectedVersion }, sender), /\u7248\u672c\u5df2\u8b8a\u66f4/);
  }
  const now = Date.now();
  records['gmailDraft:expired'] = { expiresAt: now };
  records.other = {};
  const other = { ...sender, tab: { id: 2, url } };
  const saved = await register({ draft }, other);
  assert.equal(records['gmailDraft:expired'], undefined);
  for (let i = 0; i < 29; i++) {
    records['gmailDraft:' + i] = { tabId: 1, createdAt: now - 100 + i, expiresAt: now + 60000 };
  }
  await register({ draft }, sender);
  assert.equal(Object.keys(records).filter(key => key.startsWith('gmailDraft:')).length, 30);
  assert.equal(records['gmailDraft:0'], undefined);
  assert.equal(records['gmailDraft:1'], undefined);
  await listeners.updated(2, { url });
  assert.ok(records['gmailDraft:' + saved.sessionToken]);
  await listeners.removed(1);
  assert.equal(Object.keys(records).length, 2);
  await listeners.updated(2, { url: url + '/next' });
  assert.deepEqual(Object.keys(records), ['other']);
  const { sessionToken: token } = await register({ draft }, sender);
  const key = 'gmailDraft:' + token;
  await context.clearGmailDraft(token, { ...sender, frameId: 1 });
  assert.ok(records[key]);
  await context.clearGmailDraft(token, sender);
  assert.equal(records[key], undefined);
  await register({ draft }, sender);
  records['gmailDraft:expired'] = { expiresAt: now };
  await listeners.alarm({ name: listeners.name });
  assert.equal(records['gmailDraft:expired'], undefined);
  assert.equal(Object.keys(records).length, 2);
  await listeners.updated(1, { status: 'loading', url });
  assert.deepEqual(Object.keys(records), ['other']);
});

test('草稿清理鬧鐘僅在不存在時建立', () => {
  const script = readFileSync(require.resolve('../src/background.js'), 'utf8');
  const setup = script.slice(script.indexOf('if (chrome.alarms)'), script.indexOf('async function clearGmailDraft('));
  for (const exists of [true, false]) {
    const created = [];
    const chrome = {
      runtime: {},
      alarms: {
        get(name, callback) {
          assert.equal(name, 'cleanGmailDrafts');
          callback(exists ? { name } : undefined);
        },
        create: (name, options) => created.push([name, options.periodInMinutes]),
        onAlarm: { addListener() {} }
      }
    };
    vm.runInNewContext(setup, { chrome });
    assert.deepEqual(created, exists ? [] : [['cleanGmailDrafts', 30]]);
  }
});

test('僅有主旨時停用預覽自動附件並提示手動選檔', async () => {
  const data = { subject: '??', documentNo: '', text: '', attachmentNames: ['a.pdf'] };
  const replies = [];
  const source = { postMessage: message => replies.push(message) };
  const blocked = () => assert.fail('禁止自動存取附件');
  const context = vm.createContext({
    crypto, window: { top: 1, self: 2, addEventListener: (_, fn) => context.receive = fn },
    document: { body: { innerText: '' } },
    location: { href: 'https://edms.tycg.gov.tw/document' },
    hint: {}, scanVersion: 0, composing: false, $: () => ({}),
    helperRequest: blocked, requestParent: blocked, collectDocumentData: () => data,
    runArchiveAction: blocked, browserArchiveFiles: blocked
  });
  vm.runInContext(readFileSync(require.resolve('../src/content.js'), 'utf8'), context);
  vm.runInContext("selectedNativeFolder = 'root'; selectedDirectoryHandle = {}", context);
  context.showIntegratedPreview = (_, draft) => draft;
  const gmail = readFileSync(require.resolve('../src/gmail.js'), 'utf8');
  vm.runInContext(gmail.slice(gmail.indexOf('function hasDraftArchiveSource'), gmail.indexOf('async function openGmail')), context);
  const origin = context.location.href.split('/document')[0];
  const dialog = {};
  mockGmailBridge(context, dialog);
  vm.runInContext('gmailSessions.set(dialog, { sessionToken: token })', Object.assign(context, {
    dialog, token: context.gmailSessions.get(dialog).sessionToken
  }));
  context.bindPreviewBridge(dialog, { contentWindow: source }, 'GMAIL', origin);
  for (const text of ['', '  \n\t']) {
    data.text = text;
    const draft = context.buildAnnouncementDraft(data, '');
    assert.equal(draft.browserFolder, '');
    context.draft = context.showIntegratedGmail(draft);
    for (const key of ['rootFolder', 'archiveFolder', 'expectedArchiveName', 'browserFolder']) {
      assert.equal(context.draft[key], '');
    }
    await context.scanAttachments();
    const listing = await context.listFiles();
    assert.equal(listing.folder, '');
    assert.equal(listing.files.length, 0);
    assert.match(context.hint.textContent, /手動選擇/);
    for (const type of ['LIST_BROWSER_FILES', 'READ_BROWSER_FILE', 'DOWNLOAD_ATTACHMENTS']) {
      replies.push(await context.bridge(type));
    }
    assert.equal(replies.shift().files.length, 0);
    assert.match(replies.shift().error, /手動選擇/);
    assert.match(replies.shift().text, /手動選擇/);
  }
  for (const identity of [{ text: '??' }, { documentNo: '115001' }]) {
    const draft = context.buildAnnouncementDraft({ ...data, ...identity }, '');
    assert.ok(draft.archiveFolder && draft.browserFolder);
  }
});

test('轉檔等待期間切換空白草稿後舊掃描停止列檔', async () => {
  const calls = [];
  let wake;
  const context = vm.createContext({
    draft: { rootFolder: 'root', documentNo: '1' },
    scanVersion: 0, composing: false, hint: {}, $: () => ({}),
    TextDecoder, atob, GmailHelper: { isDefaultGmailAttachment: () => false },
    setTimeout(fn, ms) { assert.equal(ms, 3000); wake = fn; },
    helperRequest: name => calls.push(name),
    requestParent: name => calls.push(name)
  });
  const source = readFileSync(require.resolve('../src/gmail.js'), 'utf8');
  vm.runInContext(source.slice(source.indexOf('function hasDraftArchiveSource'), source.indexOf('async function openGmail')), context);
  context.renderFiles = () => {};
  context.readArchiveFile = async () => ({ base64: 'QQ==' });
  context.listFiles = async () => {
    calls.push('listFiles');
    return { folder: 'old', files: [{ name: 'a_轉檔結果.txt' }] };
  };
  const pending = context.scanAttachments();
  await new Promise(resolve => setImmediate(resolve));
  context.draft = { documentNo: '', text: '' };
  context.scanVersion++;
  wake();
  await pending;
  assert.deepEqual(calls, ['listFiles']);
});

test('Gmail 帶入檢查工作階段期限、清除、更新與撰寫中換稿', async () => {
  const source = readFileSync(require.resolve('../src/gmail.js'), 'utf8');
  for (const scenario of ['rule', 'expired', 'removed', 'updated', 'draft', 'reopen', 'removedBeforeSend', 'incomplete', 'valid']) {
    const origin = 'https://edms.tycg.gov.tw';
    const sessionToken = crypto.randomUUID();
    const parent = {};
    const draft = { title: '原稿', documentNo: '115001', html: '內文' };
    let session = { origin, draft, draftVersion: 1, expiresAt: Date.now() + 6 * 3600000 };
    const elements = { rescan: {}, compose: {}, title: { value: draft.title }, 'manual-files': { files: [] } };
    const sent = [];
    const context = vm.createContext({
      crypto, maxAttachmentMb: 25, expectedAccount: '', parent, sessionToken, draft, currentDraftVersion: 0, sessionRead: 0, appliedRead: 0,
      composing: false, queuedDraft: undefined, queuedReopen: undefined, scanning: false, scanError: '',
      status: {}, gmailOrigin: 'https://mail.google.com/*', archive: { files: [] },
      window: { addEventListener: (_, listener) => { context.receive = listener; } },
      $: id => elements[id] ??= { replaceChildren() {}, click() {} },
      GmailHelper: { ...helper, sanitizeHtml: text => text },
      editor: { innerHTML: '內文', textContent: '內文' },
      checked: () => [], selectedRecipients: () => ['a@example.com'],
      tidyTitle: title => title, setBody() {}, updateSummary() {}, scanAttachments() {}, loadRecipients: async () => {},
      refreshAttachmentNames() {}, openGmail: async () => ({ tabId: 1 }), checkGmailTab: async () => {},
      chrome: {
        runtime: { id: 'extension', onMessage: { addListener: fn => { context.notify = fn; } } },
        storage: { session: { get: async key => ({ [key]: session }) } },
        permissions: { request: async () => {
          if (scenario === 'draft' || scenario === 'reopen') {
            const reopen = scenario === 'reopen';
            session = { ...session, reopen, draftVersion: 2,
              draft: { ...draft, title: reopen ? draft.title : '新版', browserFolder: 'new' } };
            await receive(reopen ? 'GMAIL_REOPENED' : 'GMAIL_DRAFT');
          }
          return true;
        } },
        scripting: { executeScript: async () => { if (scenario === 'removedBeforeSend') session = undefined; } },
        tabs: { sendMessage: async (_, message) => {
          sent.push(message);
          if (scenario === 'rule' && message.type === 'GMAIL_COMPOSE') {
            context.changed({ gmailExpectedAccount: { newValue: '@example.org' } }, 'local');
          }
          return scenario === 'incomplete' ? { ok: true } : { ok: true, sent: false };
        } }
      }
    });
    const receive = type => context.receive({ source: parent, origin, data: { type, sessionToken } });
    vm.runInContext(source.slice(source.indexOf('async function sendComposeChunks'),
      source.indexOf('async function readArchiveFile')), context);
    vm.runInContext(source.slice(source.indexOf('let sessionReadQueue'), source.indexOf('async function helperRequest')), context);
    vm.runInContext(source.slice(source.indexOf("$('compose').onclick"), source.lastIndexOf('loadRecipients()')), context);
    context.chrome.storage.onChanged = { addListener: fn => { context.changed = fn; } };
    vm.runInContext(source.slice(source.indexOf('function showAccountNotice'), source.indexOf('chrome.storage.local.get')), context);
    await receive('GMAIL_DRAFT');
    if (scenario === 'expired') {
      context.Date = { now: () => session.expiresAt + 1 };
    }
    if (scenario === 'removed') session = undefined;
    if (scenario === 'updated') session = { ...session, draftVersion: 2 };
    const composing = elements.compose.onclick();
    assert.equal(elements.rescan.disabled, true);
    await composing;
    assert.equal(elements.rescan.disabled, false);
    if (scenario === 'incomplete') {
      assert.match(context.status.textContent, /未回傳草稿帶入結果/);
      assert.equal(sent[1].type, 'GMAIL_COMPOSE_ABORT');
      continue;
    }
    if (scenario === 'rule') {
      assert.equal(sent[1].type, 'GMAIL_COMPOSE_ABORT');
      assert.equal(sent[1].composeId, sent[0].payload.composeId);
      assert.match(context.status.textContent, /預期寄件帳號設定已變更/);
      continue;
    }
    assert.equal(sent.length, scenario === 'valid' ? 1 : 0, scenario);
    if (scenario === 'valid') {
      const confirmation = { type: 'GMAIL_SENT_CONFIRMED', sessionToken,
        draftVersion: 1, composeId: sent[0].payload.composeId };
      for (const fields of [{ draftVersion: 2 }, { composeId: 'old' }, { sessionToken: 'old' }]) {
        context.notify({ ...confirmation, ...fields }, { id: 'extension' });
      }
      context.notify(confirmation, { id: 'other' });
      assert.equal(elements['post-send-actions'].hidden, true);
      context.notify(confirmation, { id: 'extension' });
      assert.equal(elements['post-send-actions'].hidden, false);
    }
    assert.match(context.status.textContent, scenario === 'valid' ? /已帶入/ : /逾期|已更新/, scenario);
    if (scenario === 'draft' || scenario === 'reopen') assert.equal(context.draft, session.draft);
    assert.equal(elements.compose.disabled, false);
  }
});

test('Gmail runtime bridge ignores forged window replies and pins the archive folder', async () => {
  const script = readFileSync(require.resolve('../src/gmail.js'), 'utf8');
  const sessionToken = crypto.randomUUID();
  const draft = { documentNo: '115001' };
  const file = { name: 'a.pdf', size: 3 };
  const archive = { files: [file], folder: '', sourceKey: 'browser:old', browserSubFolder: '1150101-test' };
  const parent = { postMessage: () => assert.fail('postMessage') };
  const context = vm.createContext({
    maxAttachmentMb: 25, $: () => ({}), draft, sessionToken, archive, parent, GmailHelper: helper, composing: true,
    setTimeout, clearTimeout, window: { addEventListener: (_, fn) => context.receive = fn },
    chrome: { runtime: { onMessage: { addListener() {} }, sendMessage: async message => {
      assert.equal(message.type, 'GMAIL_PARENT_BRIDGE');
      assert.equal(message.action, 'READ_BROWSER_FILE');
      assert.equal(message.sessionToken, sessionToken);
      assert.equal(message.documentNo, draft.documentNo);
      assert.equal(message.payload.filename, file.name);
      assert.equal(message.payload.expectedSubFolder, archive.browserSubFolder);
      await context.receive({ source: parent, origin: 'https://edms.tycg.gov.tw',
        data: { type: 'GMAIL_BROWSER_FILE_DATA', ok: true, base64: 'ZmFr' } });
      return { ok: true, name: file.name, size: 3, base64: 'YWJj' };
    } } }
  });
  vm.runInContext(script.slice(script.indexOf('function requestParent'), script.indexOf('function abortCompose')) +
    script.slice(script.indexOf("window.addEventListener('message'"), script.indexOf('function applyDraftMessage')) +
    script.slice(script.indexOf('async function readArchiveFile'), script.indexOf('async function openGmail')), context);
  context.sourceKey = () => archive.sourceKey;
  await context.scanAttachments();
  assert.equal((await context.readArchiveFile(file, archive.folder)).base64, 'YWJj');
  assert.match(script, /readArchiveFile\(file, selectedFolder, selectedSubFolder\)/);
  assert.match(script, /archive.folder !== selectedFolder \|\| archive.sourceKey !== selectedSourceKey/);
});

test('Gmail URL and expected account rules reject alternate identities', () => {
  for (const [check, path] of [[helper.isDefaultGmailTab, 'u/0/'], [helper.isDefaultInboxAlias, '']]) {
    const base = 'https://mail.google.com/mail/' + path;
    assert.equal(check(base + '?authuser=0#inbox?U=0'), true);
    for (const suffix of ['?authuser=1', '#inbox?authuser=1', '?AUTHUSER=0&authuser=1',
      '?u=2', '?email=', '?user=0', '#inbox?ACCOUNT=0', '?delegated=false']) {
      assert.equal(check(base + suffix), false, suffix);
    }
  }
  const normalize = helper.normalizeExpectedGmailAccount;
  assert.equal(normalize('  '), '');
  assert.equal(normalize('User@Example.edu.tw'), 'user@example.edu.tw');
  for (const domain of ['Example.edu.tw', '@example.edu.tw']) {
    assert.equal(normalize(domain), '@example.edu.tw');
  }
  for (const invalid of ['@example', 'a..test', 'user @example.org', 'a@example.org,b@example.org', 'a.org\\n']) {
    assert.throws(() => normalize(invalid));
  }
  const match = helper.matchesExpectedGmailAccount;
  assert.ok(match('USER@example.org', 'user@example.org'));
  assert.ok(match('USER@example.org', '@example.org'));
  assert.ok(!match('user@sub.example.org', '@example.org'));
  assert.ok(!match('invalid', '@example.org'));
  assert.ok(match('', ''));
});

test('Gmail refuses writes on ambiguous account, failed verification or matching abort', async () => {
  const url = 'https://mail.google.com/mail/u/0/';
  const payload = { title: 'Sample', recipients: ['user@example.org'], html: '<p>Test</p>',
    attachments: [], expectedAccount: '@example.org', sessionToken: crypto.randomUUID(),
    draftVersion: 2, composeId: crypto.randomUUID() };
  let listener;
  let resolveVerify;
  const page = { title: '', querySelectorAll: () => [], createElement: () => assert.fail('unexpected write') };
  const context = vm.createContext({
    URL, URLSearchParams, location: { href: url }, document: page,
    chrome: { runtime: { id: 'extension', onMessage: { addListener: fn => { listener = fn; } },
      sendMessage: message => {
        assert.equal(message.type, 'VERIFY_GMAIL_COMPOSE');
        assert.equal(message.expectedAccount, '@example.org');
        assert.equal(message.expectedVersion, 2);
        return new Promise(resolve => { resolveVerify = resolve; });
      } } }
  });
  for (const name of ['gmail-helper', 'gmail-compose']) {
    vm.runInContext(readFileSync(require.resolve('../src/' + name + '.js'), 'utf8'), context);
  }
  const send = message => new Promise(resolve => listener(message, { id: 'extension' }, resolve));
  const start = () => send({ type: 'GMAIL_COMPOSE', payload });
  for (const title of ['', 'user@example.com', 'user@example.org other@example.org']) {
    page.title = title;
    assert.equal((await start()).ok, false);
  }
  page.title = '主旨 - expected@example.edu.tw - Gmail - other@example.org - Gmail';
  const wrongAccount = await send({ type: 'GMAIL_COMPOSE', payload: {
    ...payload, expectedAccount: 'expected@example.edu.tw'
  } });
  assert.equal(wrongAccount.ok, false);
  page.title = '主旨 user@example.org - Gmail';
  page.querySelectorAll = selector => selector.includes('a[aria-label') ? [{ getAttribute: () => 'user@example.org' }] : [];
  assert.equal((await start()).ok, false);
  page.title = '主旨 other@example.com - user@example.org - Gmail';
  const rejected = start();
  resolveVerify({ ok: false, error: 'stale' });
  assert.equal((await rejected).error, 'stale');
  const aborted = start();
  await send({ type: 'GMAIL_COMPOSE_ABORT', composeId: payload.composeId });
  resolveVerify({ ok: true });
  assert.equal((await aborted).ok, false);
});

function announcementPreview(sendMessage) {
  const dialogs = [];
  const messages = [];
  const frame = { contentWindow: { postMessage: message => messages.push(message) } };
  const document = {
    getElementById: id => dialogs.find(dialog => dialog.id === id),
    documentElement: { append: dialog => dialogs.push(dialog) },
    createElement: tag => ({
      ...(tag === 'iframe' ? frame : {}),
      append() {}, setAttribute() {}, addEventListener() {}, showModal() {},
      querySelector: () => frame
    })
  };
  const context = vm.createContext({
    window: { addEventListener() {} },
    document, sendMessage, crypto: require('node:crypto'),
    chrome: { runtime: { getURL: path => path } },
    bindPreviewBridge() {}
  });
  const script = readFileSync(require.resolve('../src/content.js'), 'utf8');
  vm.runInContext(script.slice(script.indexOf('const previewDrafts ='), script.indexOf('async function browserArchiveFiles')), context);
  return { open: context.showIntegratedAnnouncement, preview: context.showIntegratedPreview, dialogs, messages };
}

test('公告開啟回傳 Promise，註冊失敗後下一次仍可開啟', async () => {
  let attempts = 0;
  const { open, dialogs } = announcementPreview(async () =>
    ++attempts === 1 ? { ok: false, error: 'registration failed' } : { ok: true });
  const first = open({});
  assert.equal(typeof first.then, 'function');
  const retry = open({});
  await assert.rejects(first, /registration failed/);
  await retry;
  assert.equal(dialogs.length, 1);
});

test('首次並發開啟只建立一個公告視窗，同來源重開保留內容並更新 token', async () => {
  const registrations = [];
  const { open, dialogs, messages } = announcementPreview(async request => {
    registrations.push(request);
    return { ok: true };
  });
  const draft = { documentNo: '123', html: 'edited', rootFolder: 'root' };
  await Promise.all([open(draft), open({ ...draft, html: 'new' })]);
  assert.equal(dialogs.length, 1);
  assert.equal(dialogs[0].id, 'tycg-announcement-dialog');
  assert.equal(registrations.length, 2);
  const [first, second] = registrations;
  assert.equal(second.type, 'REGISTER_ANNOUNCEMENT_SESSION');
  assert.equal(second.draft.html, 'edited');
  assert.notEqual(second.sessionToken, first.sessionToken);
  assert.equal(messages[0].type, 'ANNOUNCEMENT_REOPENED');
  assert.equal(messages[0].sessionToken, second.sessionToken);
});

test('Gmail 工作階段失效後移除舊視窗並以新 token 重建', async () => {
  const requests = [];
  const h = announcementPreview(request => {
    requests.push(request);
    if (request.sessionToken) return { ok: false, error: 'Gmail 工作階段已失效。' };
    return { ok: true, sessionToken: 'token-' + requests.length, draftVersion: 1 };
  });
  const draft = { documentNo: '115001', html: '<p>內容</p>' };
  const open = () => h.preview('gmail', draft);
  await open();
  const old = h.dialogs[0];
  let closed = false;
  old.close = () => { closed = true; };
  old.remove = () => h.dialogs.shift();
  await open();
  assert.equal(closed, true);
  assert.equal(h.dialogs.length, 1);
  assert.notEqual(h.dialogs[0], old);
  assert.equal(requests[2].sessionToken, undefined);
  assert.equal(requests[2].draft.html, draft.html);
  await open();
  assert.equal(requests[3].sessionToken, 'token-3');
});

test('Gmail Phase 2 normalization, account URLs and attachment gates', () => {
  assert.equal(helper.normalizeAccountIndex(' '), '0');
  assert.equal(helper.normalizeAccountIndex('099'), '99');
  for (const value of [-1, 100, '1.5', '1e1', [1]]) assert.throws(() => helper.normalizeAccountIndex(value));
  assert.equal(helper.normalizeSendMode(), 'draft');
  assert.equal(helper.normalizeSendMode('auto'), 'auto');
  assert.throws(() => helper.normalizeSendMode('send'));
  assert.equal(helper.normalizeMaxAttachmentMb(''), 25);
  assert.equal(helper.normalizeMaxAttachmentMb(50), 50);
  for (const value of [0, 51, '1.5', '-1']) assert.throws(() => helper.normalizeMaxAttachmentMb(value));
  assert.equal(helper.estimateMimeBytes(4), 8);
  const url = 'https://mail.google.com/mail/u/1/';
  assert.equal(helper.buildGmailComposeUrl(1), url + '#inbox?compose=new');
  for (const suffix of ['', '?authuser=1', '#inbox?u=1']) assert.ok(helper.isGmailTabForAccount(url + suffix, 1));
  for (const suffix of ['?authuser=0', '#inbox?u=0', '?email=', '?user=', '?account=', '#inbox?delegated=1']) {
    assert.equal(helper.isGmailTabForAccount(url + suffix, 1), false);
  }
  const limit = helper.maxBytesForMb(1);
  assert.throws(() => helper.checkSendSize([], limit, 'auto', ''), /預期寄件帳號/);
  assert.throws(() => helper.checkSendSize([{ size: limit }], limit, 'auto', '@example.com'), /MIME/);
  helper.checkSendSize([{ size: limit }], limit, 'draft', '');
  for (const mode of ['draft', 'auto']) {
    assert.throws(() => helper.checkSendSize([{ size: limit + 1 }], limit, mode, '@example.com'), /1 MB/);
  }
});

test('公文 PDF 與手選附件預覽依內容命名，保留副檔名、消毒及去重', async () => {
  const source = readFileSync(require.resolve('../src/gmail.js'), 'utf8');
  const pdf = Buffer.from('%PDF-1.4\n<<>>stream\nBT (研習/活動?簡章) Tj ET\nendstream');
  const cjk = Buffer.from('%PDF-1.4\n<<>>stream\n1 beginbfrange\n<0001> <0004> [<7814><7FD2><7C21><7AE0>]\nendbfrange\nendstream\n' +
    '<<>>stream\nBT <0001000200030004> Tj ET\nendstream');
  const files = ['sample_ATTACH1.pdf', 'sample_ATTACH2.pdf', 'sample_ATTACH3.pdf']
    .map(name => ({ name, size: pdf.length }));
  files[0].size = cjk.length;
  const manual = new File([pdf], '手選.PDF');
  const captions = new Map(files.map(file => [file, { caption: {}, suffix: '' }]));
  const internal = { name: '內部批核.pdf', size: pdf.length };
  captions.set(internal, { caption: {}, suffix: '' });
  const reads = [];
  const names = [];
  const elements = {
    'manual-files': { files: [manual] },
    'manual-names': { replaceChildren: (...lines) => names.splice(0, names.length, ...lines.map(line => line.textContent)) }
  };
  const context = vm.createContext({
    GmailHelper: helper, maxAttachmentMb: 25, archive: { files, captions }, status: {},
    draft: { attachmentCount: 3, sourceText: '附件：研習報名表（sample_ATTACH3.pdf）' },
    $: id => elements[id], document: { createElement: () => ({}) }, updateSummary() {},
    checked: () => files.map(file => file.name),
    readArchiveFile: async file => {
      reads.push(file);
      const bytes = file === files[0] ? cjk : file === files[2] ? Buffer.alloc(file.size) : pdf;
      return { ...file, base64: bytes.toString('base64') };
    }
  });
  vm.runInContext(source.slice(source.indexOf('let titleCache'), source.indexOf('async function sendComposeChunks')), context);
  await context.refreshAttachmentNames();
  assert.deepEqual([...captions.values()].map(item => item.caption.textContent),
    ['研習簡章.pdf', '研習_活動_簡章.pdf', '研習報名表.pdf', internal.name]);
  assert.deepEqual(reads, files);
  const scanned = { ...files[2], base64: Buffer.alloc(files[2].size).toString('base64') };
  assert.equal(await helper.attachmentTitle(scanned, context.draft), '研習報名表');
  assert.equal(await helper.attachmentTitle(scanned), '');
  assert.equal(helper.documentAttachmentTitle('ATTACH3.pdf', {
    attachmentCount: 2, sourceText: '附件：一、系統操作說明 二、帳號開通流程'
  }), '');
  assert.equal(helper.documentAttachmentTitle(files[1].name, {
    attachmentCount: 2, sourceText: '附件：研習簡章（sample_ATTACH1.pdf）、報名表單（sample_ATTACH2.pdf）'
  }), '報名表單');
  assert.equal(helper.documentAttachmentTitle(files[0].name, {
    attachmentCount: 2, html: '<p>附件１：研習簡章</p><p>附件２：報名表</p>'
  }), '研習簡章');
  assert.equal(helper.documentAttachmentTitle(files[0].name, {
    attachmentCount: 1, sourceText: '說明：研習報名表如附件。'
  }), '研習報名表');
  assert.equal(helper.documentAttachmentTitle(files[0].name, {
    attachmentCount: 2, sourceText: '說明：研習報名表如附件。'
  }), '');
  assert.deepEqual(names, ['研習_活動_簡章_2.PDF']);
  assert.equal(files[0].name, 'sample_ATTACH1.pdf');
  assert.equal(manual.name, '手選.PDF');
  const readFile = context.readArchiveFile;
  context.readArchiveFile = async () => { throw new Error('讀取失敗'); };
  vm.runInContext('titleCache = new WeakMap()', context);
  await context.refreshAttachmentNames();
  assert.match(context.status.textContent, /讀取或標題辨識失敗/);
  context.readArchiveFile = readFile;
  await context.refreshAttachmentNames();
  assert.equal(captions.get(files[0]).caption.textContent, '研習簡章.pdf');
  assert.deepEqual(helper.attachmentNames(files.slice(0, 1), ['../研習\\活動:*?簡章']), ['__研習_活動___簡章.pdf']);
  assert.throws(() => helper.attachmentNames([{ name: '../bad.pdf' }], ['研習簡章']), /檔名不安全/);
});

test('附件名稱截斷保留完整 Unicode 碼點並避開 Windows 裝置名稱', () => {
  const file = { name: 'sample.pdf' };
  const prefix = '甲'.repeat(69);
  assert.deepEqual(helper.attachmentNames([file, file], [prefix + '😀', 'CON.']),
    [prefix + '.pdf', '_CON.pdf']);
  assert.deepEqual(helper.attachmentNames([file, file], ['CON .資料', 'COM¹']),
    ['_CON .資料.pdf', '_COM¹.pdf']);
  const long = { name: '甲'.repeat(248) + '😀乙.pdf' };
  assert.deepEqual(helper.attachmentNames([long, long], ['', '']), [long.name, '甲'.repeat(248) + '_2.pdf']);
});

test('超過 12 MiB 的瀏覽器附件分段讀取、傳送與還原', async () => {
  const { storeChunk, restoreAttachments } = require('../src/gmail-compose.js');
  const source = readFileSync(require.resolve('../src/gmail.js'), 'utf8');
  const limit = 12 * 1024 * 1024;
  const file = { name: 'large.pdf', size: limit + 1 };
  const bytes = Buffer.alloc(file.size, 42);
  const offsets = [];
  const context = vm.createContext({
    GmailHelper: helper, draft: {}, maxAttachmentMb: 25,
    archive: { sourceKey: 'key', files: [file], folder: '', browserSubFolder: 'test' },
    sourceKey: () => 'key', checkGmailTab: async () => {},
    requestParent: async (_, { offset, chunkBytes, readId }) => {
      assert.equal(readId, offset ? 'snapshot' : undefined);
      offsets.push(offset);
      const data = bytes.subarray(offset, offset + chunkBytes);
      return { ...file, ok: true, readId: 'snapshot', offset, chunkSize: data.length, done: offset + data.length === file.size,
        base64: data.toString('base64') };
    },
    chrome: { tabs: { sendMessage: async (_, message) => {
      assert.equal(message.type, 'GMAIL_COMPOSE_CHUNK');
      assert.ok(message.data.length <= 16 * 1024 * 1024);
      storeChunk(message);
      return { ok: true };
    } } }
  });
  vm.runInContext(source.slice(source.indexOf('async function sendComposeChunks'),
    source.indexOf('async function encodeFile')), context);
  const attachments = [await context.readArchiveFile(file, '')];
  assert.deepEqual(offsets, [0, limit]);
  await context.sendComposeChunks(attachments, 1, 'large', '0', () => {});
  assert.equal(attachments[0].totalChunks, 2);
  assert.equal(attachments[0].base64, undefined);
  const payload = { attachments, composeId: 'large', accountIndex: '0' };
  const [restored] = restoreAttachments(payload);
  assert.equal(helper.validateHelperReadResponse({ ...restored, ok: true }, file.name).size, file.size);
  assert.ok(Buffer.from(restored.base64, 'base64').equals(bytes));
  assert.throws(() => helper.validateHelperReadResponse({ ...restored, ok: true, size: limit }, file.name));
  assert.throws(() => restoreAttachments(payload));

  const maximum = 50 * 1024 * 1024;
  const large = [{ name: file.name, size: maximum, base64: Buffer.alloc(maximum).toString('base64') }];
  await context.sendComposeChunks(large, 1, 'maximum', '0', () => {});
  assert.equal(large[0].totalChunks, 5);
  const [complete] = restoreAttachments({ ...payload, composeId: 'maximum', attachments: large });
  assert.equal(helper.validateHelperReadResponse({ ...complete, ok: true }, file.name, maximum).size, maximum);
  assert.equal(helper.checkTotalAttachmentBytes([complete], maximum), maximum);
});
test('多附件備援依明確清單順序配對，純附件編號及數量不符時保留原名', () => {
  const identify = sourceText => [1, 2].map(index =>
    helper.documentAttachmentTitle('ATTACH' + index + '.pdf', { sourceText, attachmentCount: 2 }));
  for (const source of ['檢附系統操作說明及帳號開通流程各1份。',
    '附件：一、系統操作說明 二、帳號開通流程', '附件：系統操作說明、帳號開通流程',
    '附件：\n系統操作說明\n帳號開通流程', '系統操作說明、帳號開通流程如附件1、附件2',
    '系統操作說明如附件1，帳號開通流程如附件2']) {
    assert.deepEqual(identify(source), ['系統操作說明', '帳號開通流程'], source);
  }
  for (const source of ['如附件1、附件2', '附件：系統操作說明', '附件：一、系統操作說明 三、帳號開通流程']) {
    assert.deepEqual(identify(source), ['', ''], source);
  }
});
