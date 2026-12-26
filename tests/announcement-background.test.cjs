const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');

const SITE = 'https://school.example.org/';
const ENTRY = 'https://school.example.org/modules/school/index.php?op=school_content_create&department_id=1&page_id=1&type=news';

function createElement(tag, id = '') {
  const listeners = new Map();
  const children = [];
  return {
    tagName: tag.toUpperCase(),
    id,
    value: '',
    textContent: '',
    disabled: false,
    checked: false,
    style: {},
    children,
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    async click() {
      for (const fn of listeners.get('click') || []) await fn();
    },
    async dispatch(type) {
      for (const fn of listeners.get(type) || []) await fn();
    },
    replaceChildren(...items) {
      children.length = 0;
      children.push(...items);
      if (tag === 'select') this.value = items.length ? String(items[0].value) : '';
    },
    append(...items) {
      children.push(...items);
      for (const item of items) item.parentList = children;
    },
    querySelectorAll(selector) {
      if (selector === 'label') return children.filter(c => c.tagName === 'LABEL');
      if (selector === 'input[type="checkbox"]') {
        const matched = [];
        for (const label of children) {
          for (const child of label.children || []) {
            if (child.tagName === 'INPUT' && child.type === 'checkbox') matched.push(child);
          }
        }
        return matched;
      }
      if (selector === 'input:checked') {
        const matched = [];
        for (const label of children) {
          for (const child of label.children || []) {
            if (child.tagName === 'INPUT' && child.checked) matched.push(child);
          }
        }
        return matched;
      }
      return [];
    },
    querySelector(selector) {
      if (selector === 'input:checked') {
        return children.find(c => c.tagName === 'INPUT' && c.checked) || null;
      }
      return null;
    },
    setAttribute() {},
    remove() {
      this._removed = true;
      const index = this.parentList ? this.parentList.indexOf(this) : -1;
      if (index >= 0) this.parentList.splice(index, 1);
    }
  };
}

function createParsedSchoolDoc(html) {
  if (!html.includes('content_title')) {
    return {
      body: { innerHTML: html, textContent: html.replace(/<[^>]+>/g, ''), querySelectorAll: () => [] },
      querySelector: () => null,
      querySelectorAll: () => [],
      createTreeWalker: () => ({ nextNode: () => false })
    };
  }
  const titleEl = { id: 'content_title', name: 'title', value: '', disabled: false, readOnly: false, tagName: 'INPUT', type: 'text' };
  const bodyEl = { id: 'editor_content', name: 'content', value: '', disabled: false, tagName: 'TEXTAREA', type: 'textarea' };
  const opEl = { name: 'op', value: 'school_content_store', type: 'hidden', tagName: 'INPUT', disabled: false };
  const cidEl = { name: 'content_id', value: '0', type: 'hidden', tagName: 'INPUT', disabled: false };
  const tokenEl = { name: 'XOOPS_TOKEN_REQUEST', value: 'tok123', type: 'hidden', tagName: 'INPUT', disabled: false };
  const tagEl = { name: 'tags[]', value: '94', type: 'checkbox', tagName: 'INPUT', checked: false, disabled: false, labels: [{ textContent: '研習資訊' }] };
  const groupEl = { name: 'groups[]', value: '19', type: 'checkbox', tagName: 'INPUT', checked: true, disabled: false, labels: [{ textContent: '教務處' }] };
  const fileEl = { name: 'upfile[]', value: '', type: 'file', tagName: 'INPUT', disabled: false };
  const allControls = [titleEl, bodyEl, opEl, cidEl, tokenEl, tagEl, groupEl, fileEl];
  const form = {
    getAttribute(attr) { return attr === 'action' ? 'index.php' : null; },
    querySelector(sel) {
      if (sel === '[name="nsn"]') return null;
      if (sel === '[name="content_id"]') return cidEl;
      return null;
    },
    querySelectorAll(sel) {
      if (sel === 'input[type="checkbox"], select') return [tagEl, groupEl];
      if (sel === 'input, select, textarea') return allControls;
      return [];
    }
  };
  titleEl.form = form;
  bodyEl.form = form;
  return {
    body: { innerHTML: html, textContent: 'ok', querySelectorAll: () => [] },
    querySelector(sel) {
      if (sel.includes('#content_title')) return titleEl;
      if (sel.includes('#editor_content')) return bodyEl;
      return null;
    },
    querySelectorAll: () => [],
    createTreeWalker: () => ({ nextNode: () => false })
  };
}

function createHarness(options = {}) {
  const elements = new Map();
  for (const [id, tag] of [
    ['site', 'input'], ['entry', 'input'], ['tab', 'select'],
    ['title', 'input'], ['body', 'textarea'], ['format', 'select'], ['source', 'textarea'],
    ['tags', 'fieldset'], ['groups', 'fieldset'], ['audience', 'p'],
    ['status', 'output'], ['connection-status', 'output'],
    ['login', 'button'], ['open', 'button'], ['inspect', 'button'], ['prepare', 'button'], ['fill', 'button'], ['publish', 'button'],
    ['remember-choices', 'input'], ['save-preset', 'button'], ['presets-list', 'div'],
    ['ocr-insert', 'button'], ['ocr-file-input', 'input'], ['reload-attachments', 'button'], ['attachments-hint', 'p'], ['archive-files', 'fieldset'], ['manual-files', 'input'], ['manual-files-list', 'div'],
    ['post-publish-actions', 'div'], ['sync-update', 'button'], ['post-publish-file', 'button'], ['post-publish-link', 'a'], ['preview-box', 'div']
  ]) {
    elements.set(id, createElement(tag, id));
  }
  elements.get('format').value = 'html';
  elements.get('remember-choices').checked = true;
  elements.get('archive-files').hidden = true;
  elements.get('post-publish-actions').hidden = true;

  const stored = { ...(options.storage || {}) };
  const tabs = new Map((options.tabs || []).map(tab => [tab.id, { ...tab }]));
  let nextTabId = 200;
  const createdTabs = [];
  const updatedTabs = [];
  const removedTabs = [];
  const fetchCalls = [];
  const onUpdatedListeners = new Set();
  const onRemovedListeners = new Set();
  let permissionGranted = Boolean(options.permissionGranted);
  let permissionRequests = 0;

  const chrome = {
    storage: {
      session: {
        records: {},
        async get(key) { return { [key]: this.records[key] }; }
      },
      local: {
        async get() { return { ...stored }; },
        async set(values) { Object.assign(stored, values); }
      }
    },
    permissions: {
      async contains() { return permissionGranted; },
      async request() {
        permissionRequests++;
        if (options.rejectPermissionRequest) throw new Error('Opening must not request school permission');
        permissionGranted = true;
        return true;
      }
    },
    tabs: {
      async query() { return [...tabs.values()]; },
      async get(id) {
        if (!tabs.has(id)) throw new Error('No tab with id');
        return { ...tabs.get(id) };
      },
      async create(opts) {
        createdTabs.push(opts);
        const id = nextTabId++;
        const tab = {
          id,
          url: opts.url,
          title: '新增公告',
          status: options.asyncLoad ? 'loading' : 'complete'
        };
        tabs.set(id, tab);
        if (options.asyncLoad) {
          setTimeout(() => {
            if (!tabs.has(id)) return;
            const loaded = tabs.get(id);
            loaded.status = 'complete';
            if (options.redirectUrl) loaded.url = options.redirectUrl;
            for (const listener of [...onUpdatedListeners]) listener(id, { status: 'complete' }, { ...loaded });
          }, 20);
        }
        return { ...tab };
      },
      async update(id, props) {
        updatedTabs.push({ id, props });
        return { ...(tabs.get(id) || { id }), ...props };
      },
      async remove(id) {
        removedTabs.push(id);
        tabs.delete(id);
        for (const listener of [...onRemovedListeners]) listener(id);
      },
      onUpdated: {
        addListener(fn) { onUpdatedListeners.add(fn); },
        removeListener(fn) { onUpdatedListeners.delete(fn); }
      },
      onRemoved: {
        addListener(fn) { onRemovedListeners.add(fn); },
        removeListener(fn) { onRemovedListeners.delete(fn); }
      }
    },
    scripting: {
      async executeScript({ target, args }) {
        if (options.executeScript) return options.executeScript({ target, args });
        const [action] = args;
        if (action === 'inspect') {
          return [{
            result: {
              tags: [{ value: '94', label: '研習資訊', checked: false }],
              groups: [{ value: '19', label: '教務處', checked: true }],
              title: ''
            }
          }];
        }
        return [{ result: { ok: true, tags: [], groups: [] } }];
      }
    }
  };

  const parentMessages = [];
  chrome.runtime = { sendMessage(message) {
    assert.equal(message.type, 'ANNOUNCEMENT_PARENT_BRIDGE');
    assert.ok(message.sessionToken);
    if (message.action === 'LIST_BROWSER_FILES') return { files: [] };
    return new Promise(resolve => parentMessages.push({ ...message, ...message.payload, resolve }));
  } };
  const windowListeners = new Map();
  const win = {
    addEventListener(type, fn) { windowListeners.set(type, fn); }
  };
  win.parent = options.embedded ? { postMessage(msg) { parentMessages.push(msg); } } : win;

  class MockDOMParser {
    parseFromString(html) {
      return createParsedSchoolDoc(html);
    }
  }

  const context = vm.createContext({
    window: win,
    location: { search: '?embedded=1' },
    URL,
    URLSearchParams,
    FormData,
    Blob,
    atob,
    DOMParser: MockDOMParser,
    NodeFilter: { SHOW_TEXT: 4 },
    Option: function Option(text, value) { return { text, value: String(value) }; },
    announcementAdapter: () => {},
    fetch: options.disableFetch ? undefined : async (url, init) => {
      fetchCalls.push({ url, init });
      if (options.fetchHandler) return options.fetchHandler(url, init);
      return {
        ok: true,
        status: 200,
        url: options.redirectUrl || url,
        async text() {
          if (init?.method === 'POST') return '<html><body>已儲存公告</body></html>';
          return '<form><input id="content_title"></form>';
        }
      };
    },
    document: {
      getElementById(id) { return elements.get(id); },
      querySelector() { return { textContent: '', style: {} }; },
      createElement(tag) { return createElement(tag); },
      createTextNode(text) { return { nodeType: 3, textContent: text }; }
    },
    chrome,
    setTimeout: options.fastTimers ? (fn, ms) => setTimeout(fn, ms / 100) : setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    Promise
  });

  for (const file of ['title.js', 'announcement.js']) vm.runInContext(fs.readFileSync(path.join(__dirname, '../src', file), 'utf8'), context);

  return {
    elements, stored, tabs, createdTabs, updatedTabs, removedTabs, fetchCalls, parentMessages, windowListeners,
    getPermissionRequests: () => permissionRequests,
    context
  };
}

test('auto-connects via direct fetch with ZERO tabs opened when site and entry are authorized', async () => {
  const h = createHarness({
    storage: { announcementSite: SITE, announcementEntry: ENTRY },
    permissionGranted: true
  });
  await new Promise(resolve => setTimeout(resolve, 60));
  assert.equal(h.createdTabs.length, 0);
  assert.equal(h.updatedTabs.length, 0);
  assert.equal(h.fetchCalls.length, 1);
  assert.equal(h.fetchCalls[0].url, ENTRY);
  assert.equal(h.fetchCalls[0].init.credentials, 'include');
  assert.match(h.elements.get('status').textContent, /未開新分頁/);
  assert.equal(h.elements.get('tags').querySelectorAll('label').length, 1);
  assert.equal(h.elements.get('groups').querySelectorAll('label').length, 1);
});

test('direct publish submits form via fetch without opening or switching any tab', async () => {
  const h = createHarness({
    storage: { announcementSite: SITE, announcementEntry: ENTRY },
    permissionGranted: true
  });
  await new Promise(resolve => setTimeout(resolve, 60));
  h.elements.get('title').value = '研習公告';
  h.elements.get('body').value = '<p>歡迎參加研習。</p>';
  // Check tag 94, uncheck group 19 (public)
  h.elements.get('tags').children[0].children[0].checked = true;
  h.elements.get('groups').children[0].children[0].checked = false;

  await h.elements.get('publish').click();

  assert.equal(h.createdTabs.length, 0);
  assert.equal(h.updatedTabs.length, 0);
  const postCall = h.fetchCalls.find(c => c.init?.method === 'POST');
  assert.ok(postCall, 'Expected a POST fetch call');
  assert.equal(postCall.url, 'https://school.example.org/modules/school/index.php');
  assert.equal(postCall.init.credentials, 'include');
  const fd = postCall.init.body;
  assert.equal(fd.get('title'), '研習公告');
  assert.equal(fd.get('content'), '<p>歡迎參加研習。</p>');
  assert.equal(fd.get('op'), 'school_content_store');
  assert.equal(fd.get('XOOPS_TOKEN_REQUEST'), 'tok123');
  assert.deepEqual(fd.getAll('tags[]'), ['94']);
  assert.deepEqual(fd.getAll('groups[]'), []);
  assert.match(h.elements.get('status').textContent, /已直接發佈完成（未切換分頁）/);
});

test('direct fetch reports login hint when redirected to SSO without opening tabs', async () => {
  const h = createHarness({
    permissionGranted: true,
    redirectUrl: 'https://sso.tyc.edu.tw/login'
  });
  h.elements.get('site').value = SITE;
  h.elements.get('entry').value = ENTRY;
  await h.elements.get('inspect').click();
  assert.equal(h.createdTabs.length, 0);
  assert.match(h.elements.get('status').textContent, /尚未登入/);
});

test('clicking open creates a background tab without requesting permission when unauthorized', async () => {
  const h = createHarness({
    permissionGranted: false,
    rejectPermissionRequest: true
  });
  h.elements.get('site').value = SITE;
  h.elements.get('entry').value = ENTRY;
  await h.elements.get('open').click();
  assert.equal(h.createdTabs.length, 1);
  assert.equal(h.createdTabs[0].url, ENTRY);
  assert.equal(h.createdTabs[0].active, false);
  assert.equal(h.getPermissionRequests(), 0);
  assert.match(h.elements.get('status').textContent, /未切換畫面/);
});

test('fallback to background tab when fetch is unavailable still avoids switching tabs', async () => {
  const h = createHarness({
    permissionGranted: false,
    disableFetch: true,
    asyncLoad: true
  });
  h.elements.get('site').value = SITE;
  h.elements.get('entry').value = ENTRY;
  await h.elements.get('inspect').click();
  assert.equal(h.getPermissionRequests(), 1);
  assert.equal(h.createdTabs.length, 1);
  assert.equal(h.createdTabs[0].active, false);
  assert.equal(h.stored.announcementEntry, ENTRY);
  assert.match(h.elements.get('status').textContent, /1 個標籤、1 個群組/);
});

test('fillWithRetry retries while background CKEditor finishes initializing', async () => {
  let fillAttempts = 0;
  const h = createHarness({
    permissionGranted: true,
    disableFetch: true,
    tabs: [{ id: 77, url: ENTRY, title: '新增公告', status: 'complete' }],
    executeScript({ args }) {
      const [action] = args;
      if (action === 'inspect') {
        return [{ result: { tags: [], groups: [{ value: '19', label: '教務處', checked: false }], title: '' } }];
      }
      fillAttempts++;
      if (fillAttempts < 3) throw new Error('編輯器尚未就緒，請稍後重試。');
      return [{ result: { ok: true, tags: [], groups: [] } }];
    }
  });
  h.elements.get('site').value = SITE;
  h.elements.get('entry').value = ENTRY;
  await h.elements.get('inspect').click();
  const res = await h.context.fillWithRetry(77, { title: '測試', html: '<p>內容</p>', tags: [], groups: [] });
  assert.equal(res.ok, true);
  assert.equal(fillAttempts, 3);
});

test('remembers last choices, supports presets, uploads archive attachments, and triggers post-publish filing', async () => {
  const h = createHarness({
    embedded: true,
    storage: {
      announcementSite: SITE,
      announcementEntry: ENTRY,
      archiveRootFolder: 'D:\\範例資料夾\\公文存檔',
      announcementRemember: true,
      announcementLastChoices: { 'https://school.example.org': { tags: ['94'], groups: [] } }
    },
    permissionGranted: true,
    async fetchHandler(url, init) {
      if (url.endsWith('/list-folder')) {
        return {
          ok: true, status: 200, url,
          async json() {
            return {
              ok: true,
              folder: 'D:\\範例資料夾\\公文存檔\\1150909-研習_115001',
              files: [
                { name: '115001_實施計畫.pdf', size: 2048, ext: '.pdf' },
                { name: '115001_本文原檔.pdf', size: 1024, ext: '.pdf' },
                { name: '研習公告_批核.pdf', size: 1024, ext: '.pdf' },
                { name: '王小明_範例國小.pdf', size: 1024, ext: '.pdf' }
              ]
            };
          }
        };
      }
      if (url.endsWith('/read-file-base64')) {
        return {
          ok: true, status: 200, url,
          async json() {
            return { ok: true, name: '115001_實施計畫.pdf', base64: Buffer.from('%PDF-1.4 test').toString('base64'), size: 13 };
          }
        };
      }
      return {
        ok: true, status: 200, url: init?.method === 'POST' ? 'https://school.example.org/modules/school/index.php?content_id=888' : url,
        async text() {
          if (init?.method === 'POST') return '<html><body>已儲存公告</body></html>';
          return '<form><input id="content_title"></form>';
        }
      };
    }
  });

  await new Promise(resolve => setTimeout(resolve, 60));
  // Remembered last choice applied automatically (tag 94 checked, group 19 unchecked)
  assert.equal(h.elements.get('tags').children[0].children[0].checked, true);
  assert.equal(h.elements.get('groups').children[0].children[0].checked, false);

  // Save current choice as a preset
  await h.elements.get('save-preset').click();
  assert.equal(h.stored.announcementPresets['https://school.example.org'].length, 1);

  // Simulate receiving draft with archiveFolder from parent document page
  await sendToFrame(h, {
      type: 'ANNOUNCEMENT_DRAFT', sessionToken: crypto.randomUUID(),
      draft: {
        title: '研習公告',
        html: '<p>歡迎參加。</p>',
        documentNo: '115001',
        mergedFilename: '王小明_範例國小.pdf',
        rootFolder: 'D:\\範例資料夾\\公文存檔',
        archiveFolder: 'D:\\範例資料夾\\公文存檔\\1150909-研習_115001'
      }
  }, 'https://odis.tycg.gov.tw');
  await new Promise(resolve => setTimeout(resolve, 60));
  // The incoming original and merged PDFs with 批核紀錄 must not be pre-checked
  const archiveLabels = h.elements.get('archive-files').querySelectorAll('label');
  assert.equal(archiveLabels.length, 4);
  assert.equal(archiveLabels[0].children[0].checked, true);
  for (const label of archiveLabels.slice(1)) assert.equal(label.children[0].checked, false);

  // Publish directly with attachment
  await h.elements.get('publish').click();
  const postCall = h.fetchCalls.find(c => c.url === 'https://school.example.org/modules/school/index.php' && c.init?.method === 'POST');
  assert.ok(postCall);
  const uploaded = postCall.init.body.getAll('upfile[]');
  assert.equal(uploaded.length, 1);
  assert.equal(uploaded[0].name, '115001_實施計畫.pdf');

  // Pressing publish again must not post a duplicate.
  await h.elements.get('publish').click();
  assert.equal(h.fetchCalls.filter(c => c.init?.method === 'POST' && c.url.startsWith(SITE)).length, 1);
  assert.match(h.elements.get('status').textContent, /已經發佈過/);

  // Post-publish filing action is visible and messages parent
  assert.equal(h.elements.get('post-publish-actions').hidden, false);
  assert.equal(h.elements.get('sync-update').hidden, false);
  await h.elements.get('post-publish-file').click();
  assert.equal(h.parentMessages.length, 1);
  assert.equal(h.parentMessages[0].action, 'POST_FILE');

  // Edit directly in preview-box and sync-update published announcement
  h.elements.get('preview-box').innerHTML = '<p>更新後的公告內容。</p>';
  await h.elements.get('preview-box').dispatch('input');
  assert.equal(h.elements.get('body').value, '<p>更新後的公告內容。</p>');
  await h.elements.get('sync-update').click();
  const editGet = h.fetchCalls.find(c => c.url.includes('op=school_content_edit') && c.url.includes('content_id=888'));
  assert.ok(editGet, 'Expected GET on derived edit URL');
  const postCalls = h.fetchCalls.filter(c => c.url === 'https://school.example.org/modules/school/index.php' && c.init?.method === 'POST');
  assert.equal(postCalls.length, 2);
  assert.equal(postCalls[1].init.body.get('content'), '<p>更新後的公告內容。</p>');
  assert.match(h.elements.get('status').textContent, /一鍵同步更新至學校網站/);
});

function folderHarness(state) {
  return createHarness({
    embedded: true,
    fastTimers: true,
    storage: { archiveRootFolder: 'D:\\公文', announcementSite: SITE, announcementEntry: ENTRY },
    permissionGranted: true,
    async fetchHandler(url, init) {
      const reply = data => ({ ok: true, status: 200, url, async json() { return data; } });
      if (url.endsWith('/list-folder')) return reply({ ok: true, folder: 'D:\\公文\\測試', files: state.files });
      if (url.endsWith('/read-file-base64')) {
        const { filename } = JSON.parse(init.body);
        return reply({ ok: true, name: filename, base64: Buffer.from(state.reports[filename] || 'file').toString('base64') });
      }
      return { ok: true, status: 200, url, async text() { return init?.method === 'POST' ? '<html><body>已儲存公告</body></html>' : '<form><input id="content_title"></form>'; } };
    }
  });
}
const sendToFrame = (h, data, origin = 'https://edms.tycg.gov.tw') => {
  const { type, sessionToken, draft, ...paths } = data;
  if (sessionToken) {
    h.context.chrome.storage.session.records['announcementDraft:' + sessionToken] = {
      origin, expiresAt: Date.now() + 60000, draft: draft || paths
    };
    data = { type, sessionToken };
  }
  return h.windowListeners.get('message')({ source: h.context.window.parent, origin, data });
};
const testDraft = { title: '測試公告', html: '<p>內容。</p>', documentNo: '115001', mergedFilename: '測試公告_批核.pdf', hasAttachments: true, rootFolder: 'D:\\公文', archiveFolder: 'D:\\公文\\測試' };
const listed = h => Object.fromEntries(h.elements.get('archive-files').querySelectorAll('label').map(l => [l.children[0].value, l.children[0].checked]));
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(check) {
  for (let i = 0; i < 200; i++) { if (check()) return; await pause(10); }
  assert.fail('condition not reached: ' + check);
}

test('opening the announcement downloads missing attachments, then follows conversion and keeps choices', async () => {
  const state = { files: [{ name: '測試公告_批核.pdf', size: 9, ext: '.pdf' }], reports: {} };
  const h = folderHarness(state);
  await pause(30);
  await sendToFrame(h, { type: 'ANNOUNCEMENT_DRAFT', sessionToken: crypto.randomUUID(), draft: testDraft });
  await until(() => h.parentMessages.length);
  // A merged PDF alone does not count as downloaded attachments.
  assert.equal(h.parentMessages[0].action, 'DOWNLOAD_ATTACHMENTS');
  assert.equal(h.parentMessages[0].mode, 'all');
  assert.equal(h.parentMessages[0].documentNo, '115001');

  // Publishing meanwhile explains the wait instead of silently leaving attachments out.
  await h.elements.get('publish').click();
  assert.match(h.elements.get('status').textContent, /正在下載公文附件，還沒有發佈/);
  assert.equal(h.fetchCalls.filter(c => c.init?.method === 'POST' && c.url.startsWith(SITE)).length, 0);
  await sendToFrame(h, { type: 'ANNOUNCEMENT_REOPENED', sessionToken: crypto.randomUUID(), draft: testDraft });
  assert.equal(h.parentMessages.length, 1);

  state.reports['附件1_轉檔結果.txt'] = '正在背景轉換，請稍候。';
  state.files = [
    { name: '附件1.docx', size: 50, ext: '.docx' }, { name: '附件1.odt', size: 40, ext: '.odt' },
    { name: '附件1_轉檔結果.txt', size: 5, ext: '.txt' }, { name: '附件2.pdf', size: 30, ext: '.pdf' }
  ];
  h.parentMessages[0].resolve({ ok: true, text: '' });
  await until(() => /還在轉成/.test(h.elements.get('attachments-hint').textContent));
  assert.deepEqual(listed(h), { '附件1.docx': false, '附件1.odt': true, '附件2.pdf': true });
  h.elements.get('archive-files').querySelectorAll('label')[1].children[0].checked = false;

  // Conversion finishes and renames the group; the deselected ODT stays deselected.
  state.reports['附件1_報名表_轉檔結果.txt'] = '已完成：附件1_報名表.odt\n已完成：附件1_報名表.pdf\n內容命名完成；請核對轉檔版面。';
  state.files = [
    { name: '附件1_報名表.docx', size: 50, ext: '.docx' }, { name: '附件1_報名表.odt', size: 40, ext: '.odt' },
    { name: '附件1_報名表.pdf', size: 45, ext: '.pdf' }, { name: '附件1_報名表_轉檔結果.txt', size: 9, ext: '.txt' },
    { name: '附件2.pdf', size: 30, ext: '.pdf' }
  ];
  await until(() => /已偵測到本次公文資料夾共 4 個附件/.test(h.elements.get('attachments-hint').textContent));
  assert.deepEqual(listed(h), { '附件1_報名表.docx': false, '附件1_報名表.odt': false, '附件1_報名表.pdf': true, '附件2.pdf': true });
  assert.equal(h.parentMessages.length, 1);
});

test('downloaded documents are not downloaded again and a failed download is reported', async () => {
  const ready = folderHarness({ files: [{ name: '附件1.pdf', size: 9, ext: '.pdf' }], reports: {} });
  await pause(30);
  await sendToFrame(ready, { type: 'ANNOUNCEMENT_DRAFT', sessionToken: crypto.randomUUID(), draft: testDraft });
  await until(() => listed(ready)['附件1.pdf']);
  await pause(30);
  assert.equal(ready.parentMessages.length, 0);

  // Only the original is there: fetch just the attachments.
  const partial = folderHarness({ files: [{ name: '115001_本文原檔.pdf', size: 9, ext: '.pdf' }], reports: {} });
  await pause(30);
  await sendToFrame(partial, { type: 'ANNOUNCEMENT_DRAFT', sessionToken: crypto.randomUUID(), draft: testDraft });
  await until(() => partial.parentMessages.length);
  assert.equal(partial.parentMessages[0].mode, 'attachments');
  partial.parentMessages[0].resolve({ ok: false, text: '附件：0/1。失敗：附件1.pdf' });
  await until(() => /失敗：附件1\.pdf/.test(partial.elements.get('attachments-hint').textContent));
});

test('titles drop the official-letter framing but keep the topic', () => {
  const { tidyTitle } = createHarness().context;
  for (const [subject, title] of [
    ['有關本市辦理「數位工作坊」一案，詳如說明，請查照。', '本市辦理「數位工作坊」'],
    ['有關學習平臺內容授權一案，請轉知所屬師生善加利用，詳如說明，請查照', '學習平臺內容授權'],
    ['檢送本市「資訊教育競賽」實施計畫1份，請鼓勵所屬教師踴躍報名參加，請查照。', '本市「資訊教育競賽」實施計畫'],
    ['檢送「申請實施計畫」暨相關附件各1份，請各校積極申請，請查照。', '「申請實施計畫」'],
    ['轉知某大學辦理線上課程一案，敬請轉知所屬教師踴躍報名，請查照。', '轉知某大學辦理線上課程'],
    ['函轉某部為加強網路安全一案，請查照。', '轉知某部為加強網路安全'],
    ['轉知某大學辦理管理系統（MDM）教育訓練一案，請資訊組長踴躍報名參加，並准予出席人員公（差）假登記，請查照。', '轉知某大學辦理管理系統（MDM）教育訓練'],
    ['115年度教師研習計畫', '115年度教師研習計畫'],
    ['研習一案，請查照。', '研習一案，請查照。']
  ]) assert.equal(tidyTitle(subject), title);
});

test('returning from the school login reads tags without pressing a button', async () => {
  let loggedIn = false;
  const h = createHarness({
    embedded: true,
    storage: { announcementSite: SITE, announcementEntry: ENTRY },
    permissionGranted: true,
    async fetchHandler(url) {
      return { ok: true, status: 200, url: loggedIn ? url : 'https://sso.example.org/login', async text() { return loggedIn ? '<form><input id="content_title"></form>' : '<form></form>'; } };
    }
  });
  await pause(60);
  assert.match(h.elements.get('status').textContent, /回到這裡會自動讀取標籤/);
  assert.equal(h.elements.get('tags').querySelectorAll('label').length, 0);
  loggedIn = true;
  h.windowListeners.get('focus')();
  await until(() => h.elements.get('tags').querySelectorAll('label').length === 1);
  const calls = h.fetchCalls.length;
  // Once read, coming back again must not reset the user's ticks.
  h.windowListeners.get('focus')();
  await pause(30);
  assert.equal(h.fetchCalls.length, calls);
  assert.equal(h.createdTabs.length, 0);
});

test('an announcement that quotes a login notice is not mistaken for a rejected publish', () => {
  const { context } = createHarness({ storage: { announcementSite: SITE, announcementEntry: ENTRY }, permissionGranted: true });
  const own = { title: '報名須知', html: '<p>報名前請先登入系統。</p>' };
  assert.equal(context.isRejectedBySchool('<h1>報名須知</h1><p>報名前請先登入系統。</p>', own), false);
  assert.equal(context.isRejectedBySchool('<p>請先登入</p>', { title: '報名須知', html: '<p>內容</p>' }), true);
  assert.equal(context.isRejectedBySchool('<h1>報名須知</h1><p>權限不足</p>', own), true);
  assert.equal(context.isRejectedBySchool('<h1>報名須知</h1>', own), false);
  assert.throws(() => context.isRejectedBySchool('<p>請先登入</p>', own), /不要直接重複發佈/);
});

test('sync update refuses an edit form that belongs to another announcement', async () => {
  const { context, fetchCalls } = createHarness({ storage: { announcementSite: SITE, announcementEntry: ENTRY }, permissionGranted: true });
  context.fetchAnnouncementForm = async url => ({ finalUrl: url.href, parsed: { snapshot: { title: '別人的公告' } } });
  await assert.rejects(context.updatePublishedDirectly(`${SITE}/modules/school/index.php?op=school_content_edit&content_id=1`, new URL(ENTRY),
    { title: '我的公告', html: '<p>內容</p>', tags: [], groups: [] }, [], '我的公告'), /別人的公告/);
  assert.equal(fetchCalls.filter(call => call.init?.method === 'POST').length, 0);
});

test('同步期間切換公文保留新附件及發佈狀態', async () => {
  for (const stage of ['authorize', 'updatePublishedDirectly']) {
    const { context, elements } = createHarness();
    const run = code => vm.runInContext(code, context);
    run('applyDraft({ title: "舊公告" }); lastPublished = { editUrl: "old", title: "舊公告" }');
    context.authorize = async () => {};
    context.announcementEntry = () => new URL(ENTRY);
    context.prepareHtml = () => ({ html: '', warnings: [] });
    context.updatePublishedDirectly = () => assert.fail('不可送出舊公告');
    const published = { editUrl: 'new', title: '新公告' };
    context[stage] = async () => {
      run('applyDraft({ title: "新公告" })');
      elements.get('manual-files').value = 'new.pdf';
      if (stage === 'updatePublishedDirectly') {
        context.published = published;
        run('lastPublished = published');
      }
      return {};
    };
    await elements.get('sync-update').click();
    assert.equal(elements.get('manual-files').value, 'new.pdf');
    assert.equal(run('lastPublished'), stage === 'authorize' ? null : published);
    if (stage === 'authorize') assert.match(elements.get('status').textContent, /公文已切換/);
  }
});

test('取得編輯表單期間切換公文會停止 POST POST', async () => {
  const { context, fetchCalls } = createHarness();
  context.applyDraft({ title: '舊公告' });
  const draft = vm.runInContext('currentDraftMeta', context);
  context.fetchAnnouncementForm = async url => {
    context.applyDraft({ title: '新公告' });
    return { finalUrl: url.href, parsed: { snapshot: { title: '舊公告' } } };
  };
  const unchanged = () => vm.runInContext('currentDraftMeta', context) === draft;
  await assert.rejects(context.updatePublishedDirectly(ENTRY, new URL(ENTRY), {}, [], '舊公告', unchanged), /公告已切換/);
  assert.equal(fetchCalls.some(call => call.init?.method === 'POST'), false);
});

test('替換公文後發佈表單排除舊手動附件', async () => {
  const { context, elements } = createHarness();
  context.applyDraft({ title: '舊公告' });
  const input = elements.get('manual-files');
  input.files = [new File(['test'], 'old.pdf')];
  Object.defineProperty(input, 'value', {
    set(value) { if (value === '') this.files = []; }
  });
  context.applyDraft({ title: '新公告' });
  assert.equal(input.files.length, 0);
  const parsed = context.parseAnnouncementForm(createParsedSchoolDoc('content_title'), ENTRY);
  const form = context.buildDirectPublishFormData(parsed,
    { title: '新公告', html: '內容', tags: [], groups: ['19'] }, await context.collectSelectedAttachments());
  assert.equal(form.has('upfile[]'), false);
});

test('切換無文號公告後舊下載回覆不可解除新等待', async () => {
  const state = { files: [{ name: '測試公告_批核.pdf', size: 9, ext: '.pdf' }], reports: {} };
  const h = folderHarness(state);
  const draft = { ...testDraft, documentNo: '', expectedArchiveName: '測試' };
  for (const title of ['第一份', '第二份']) {
    await sendToFrame(h, { type: 'ANNOUNCEMENT_DRAFT', sessionToken: crypto.randomUUID(), draft: { ...draft, title } });
    await until(() => h.parentMessages.length === (title === '第一份' ? 1 : 2));
  }
  const [old, current] = h.parentMessages;
  assert.notEqual(old.sessionToken, current.sessionToken);
  const hint = h.elements.get('attachments-hint');
  const waiting = hint.textContent;
  assert.match(waiting, /下載/);
  const reply = { type: 'ANNOUNCEMENT_DOWNLOAD_DONE', documentNo: '', ok: false, text: '新回覆' };
  await sendToFrame(h, { ...reply, requestId: old.requestId });
  await pause(10);
  assert.equal(hint.textContent, waiting);
  current.resolve(reply);
  await until(() => hint.textContent.includes('新回覆'));
  await sendToFrame(h, { type: 'ANNOUNCEMENT_DRAFT', sessionToken: crypto.randomUUID(), draft: { ...draft, expectedArchiveName: '' } });
  assert.match(hint.textContent, /手動選擇/);
  assert.equal(h.parentMessages.length, 2);
});

test('讀取第一份轉檔報告期間切換公告後停止讀取第二份', async () => {
  const { context } = createHarness({ storage: { archiveRootFolder: testDraft.rootFolder } });
  context.applyDraft({ rootFolder: testDraft.rootFolder, archiveFolder: testDraft.archiveFolder });
  context.folder = testDraft.archiveFolder;
  const requests = [];
  const reports = ['a_轉檔結果.txt', 'b_轉檔結果.txt'].map(name => ({ name }));
  context.loadArchiveAttachments = async () => ({ files: [], reports, folder: testDraft.archiveFolder });
  context.fetch = async (url, options) => {
    if (url.endsWith('/read-file-base64')) {
      requests.push(JSON.parse(options.body));
      context.applyDraft({ title: '新公告' });
      vm.runInContext("resolvedArchiveFolder = 'new'", context);
    }
    return { json: async () => ({ ok: false }) };
  };
  await vm.runInContext("archiveSourceMode = 'helper'; resolvedArchiveFolder = folder; followConversions(attachmentRun)", context);
  assert.deepEqual(requests, [{ folder: testDraft.archiveFolder, filename: reports[0].name }]);
});

test('same draft reopening ignores a late folder response', async () => {
  const h = folderHarness({ reports: {} });
  await pause(30);
  const requests = [];
  h.context.fetch = (url, init) => new Promise(resolve => {
    assert.match(url, /list-folder$/);
    const { folder } = JSON.parse(init.body);
    requests.push({
      folder,
      respond: files => resolve({ ok: true, json: async () => ({ folder, files }) })
    });
  });
  await sendToFrame(h, { type: 'ANNOUNCEMENT_DRAFT', sessionToken: crypto.randomUUID(), draft: testDraft });
  await until(() => requests.length === 1);
  const archiveFolder = testDraft.archiveFolder + '-new';
  await sendToFrame(h, { type: 'ANNOUNCEMENT_REOPENED', sessionToken: crypto.randomUUID(), ...testDraft, archiveFolder });
  await until(() => requests.length === 2);
  assert.deepEqual(requests.map(r => r.folder), [testDraft.archiveFolder, archiveFolder]);
  requests[1].respond([{ name: 'new.pdf', ext: '.pdf', size: 10 }]);
  await until(() => listed(h)['new.pdf']);
  requests[0].respond([{ name: 'old.pdf', ext: '.pdf', size: 20 }]);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(vm.runInContext('resolvedArchiveFolder', h.context), archiveFolder);
  assert.equal(vm.runInContext('archiveSourceMode', h.context), 'helper');
  assert.deepEqual(listed(h), { 'new.pdf': true });
});

test('reopening during the first attachment read cancels publication', async () => {
  const h = folderHarness({ files: [{ name: 'a.pdf' }, { name: 'b.pdf' }], reports: {} });
  await pause(30);
  await sendToFrame(h, { type: 'ANNOUNCEMENT_DRAFT', sessionToken: crypto.randomUUID(), draft: testDraft });
  await until(() => h.elements.get('archive-files').querySelectorAll('label').length);
  for (const label of h.elements.get('archive-files').querySelectorAll('label')) {
    label.children[0].checked = true;
  }
  const calls = [];
  const original = h.context.fetch;
  h.context.fetch = async (url, init) => {
    calls.push(url);
    if (url.endsWith('/read-file-base64')) {
      await sendToFrame(h, { type: 'ANNOUNCEMENT_REOPENED', sessionToken: crypto.randomUUID(), ...testDraft, archiveFolder: testDraft.archiveFolder + '-new' });
    }
    return original(url, init);
  };
  await h.elements.get('publish').click();
  assert.equal(calls.filter(url => url.endsWith('/read-file-base64')).length, 1);
  assert.equal(calls.some(url => url.startsWith('https://school.example.org')), false);
  assert.match(h.elements.get('status').textContent, /\u91cd\u65b0\u78ba\u8a8d\u5f8c\u518d\u767c\u4f48/);
});

for (const manual of [false, true]) {
  test('stale OCR cannot edit a new draft, manual=' + manual, async () => {
    const h = folderHarness({ files: [{ name: 'a.png' }], reports: {} });
    await pause(30);
    await sendToFrame(h, { type: 'ANNOUNCEMENT_DRAFT', sessionToken: crypto.randomUUID(), draft: testDraft });
    await until(() => h.elements.get('archive-files').querySelectorAll('label').length);
    for (const label of h.elements.get('archive-files').querySelectorAll('label')) {
      label.children[0].checked = true;
    }
    let finish;
    h.context.fileToBase64 = async () => 'YWJj';
    h.context.fetch = () => new Promise(resolve => { finish = resolve; });
    const input = h.elements.get('ocr-file-input');
    input.files = [{ name: 'a.png' }];
    if (manual) {
      h.elements.get('archive-files').hidden = true;
      await h.elements.get('ocr-insert').click();
    }
    const pending = manual ? input.dispatch('change') : h.elements.get('ocr-insert').click();
    await until(() => finish);
    h.context.applyDraft({ title: '\u65b0\u516c\u544a', html: '<p>\u65b0\u5167\u5bb9</p>' });
    const preview = h.elements.get('preview-box');
    const body = h.elements.get('body');
    const before = [preview.innerHTML, body.value];
    finish({ json: async () => ({ ok: true, text: '\u820a\u6587\u5b57' }) });
    await pending;
    assert.deepEqual([preview.innerHTML, body.value], before);
  });
}

test('missing or mismatched approval blocks local list, read and OCR', async () => {
  for (const archiveRootFolder of ['', 'E:\\\u516c\u6587', testDraft.rootFolder]) {
    const h = createHarness({ storage: { archiveRootFolder } });
    await pause(30);
    const draft = { ...testDraft, archiveFolder: 'D:\\\u516c\u6587\\..\\\u5916\u90e8' };
    h.context.applyDraft(draft);
    const calls = [];
    h.context.fetch = url => { calls.push(url); throw new Error('unexpected fetch'); };
    await pause(30);
    await h.context.loadArchiveAttachments();
    const box = h.elements.get('archive-files');
    box.hidden = false;
    box.querySelectorAll = () => [{ value: 'a.png' }];
    vm.runInContext('resolvedArchiveFolder = currentDraftMeta.archiveFolder', h.context);
    await assert.rejects(h.context.collectSelectedAttachments(), /\u672a\u7d93\u6838\u51c6/);
    await h.elements.get('ocr-insert').click();
    assert.deepEqual(calls, []);
  }
});

test('授權期間切換公文會停止發佈', async () => {
  const h = createHarness();
  let grant;
  h.context.authorize = () => new Promise(resolve => { grant = resolve; });
  h.context.announcementEntry = () => assert.fail('授權後不可繼續讀取新公告');
  const pending = h.elements.get('publish').click();
  await until(() => grant);
  h.context.applyDraft({ title: '新公告' });
  grant(new URL(SITE));
  await pending;
  assert.equal(h.fetchCalls.length, 0);
  assert.equal(h.elements.get('status').textContent, '');
});

test('下載期間重開並變更路徑會取消舊輪次並重新列檔', async () => {
  const h = folderHarness({ files: [{ name: testDraft.mergedFilename, size: 9, ext: '.pdf' }] });
  await pause(30);
  await sendToFrame(h, { type: 'ANNOUNCEMENT_DRAFT', sessionToken: crypto.randomUUID(), draft: testDraft });
  await until(() => h.parentMessages.some(m => m.action === 'DOWNLOAD_ATTACHMENTS'));
  const previous = vm.runInContext('currentDraftMeta', h.context);
  const folder = testDraft.archiveFolder + '-new';
  h.context.fetch = async () => ({ ok: true, json: async () => ({
    folder, files: [{ name: 'new.pdf', size: 10, ext: '.pdf' }]
  }) });
  assert.equal(vm.runInContext('attachmentsBusy', h.context), vm.runInContext('DOWNLOADING', h.context));
  await sendToFrame(h, { type: 'ANNOUNCEMENT_REOPENED', sessionToken: crypto.randomUUID(), ...testDraft, archiveFolder: folder });
  await until(() => listed(h)['new.pdf']);
  assert.equal(previous.archiveFolder, testDraft.archiveFolder);
  assert.equal(vm.runInContext('resolvedArchiveFolder', h.context), folder);
});

test('同根目錄其他公文的附件被拒，日期前綴可不同', async () => {
  const h = createHarness({ storage: { archiveRootFolder: testDraft.rootFolder } });
  for (const identity of [{ archiveFolder: testDraft.archiveFolder }, { expectedArchiveName: '測試' }]) {
    h.context.applyDraft({ rootFolder: testDraft.rootFolder, documentNo: '115001', ...identity });
    for (const name of ['1150123-其他', '1150123-測試']) {
      h.context.fetch = async () => ({ ok: true, json: async () => ({
        folder: testDraft.rootFolder + '\\' + name, files: [{ name: 'file.pdf', size: 10 }]
      }) });
      const result = await h.context.loadArchiveAttachments();
      assert.equal(result.files.length, name.endsWith('測試') ? 1 : 0);
    }
  }
});

test('OCR 選檔期間切換公文或附件輪次會捨棄檔案', async () => {
  for (const change of ['applyDraft({title: "新公告"})', 'attachmentRun++']) {
    const h = createHarness();
    let called = false;
    h.context.insertOcr = () => { called = true; };
    await h.elements.get('ocr-insert').click();
    vm.runInContext(change, h.context);
    const input = h.elements.get('ocr-file-input');
    input.files = [{ name: 'image.png' }];
    await input.dispatch('change');
    assert.equal(called, false);
  }
});

test('手動附件拒絕無效檔名', async () => {
  const h = createHarness();
  h.elements.get('manual-files').files = [{ name: '../bad.pdf' }];
  await assert.rejects(h.context.collectSelectedAttachments(), /附件檔名無效/);
  h.context.authorize = async () => {};
  h.context.announcementEntry = () => new URL(ENTRY);
  h.context.prepareHtml = () => ({ html: '', warnings: [] });
  h.context.updatePublishedDirectly = () => assert.fail('不可同步無效附件');
  vm.runInContext('lastPublished = { editUrl: "old" }', h.context);
  h.elements.get('title').value = '公告';
  await h.elements.get('sync-update').click();
  assert.match(h.elements.get('status').textContent, /附件檔名無效/);
});

test('missing archive identity blocks listing and switching browser folders clears choices', async () => {
  const h = folderHarness({ files: [], reports: {} });
  const draft = { ...testDraft, archiveFolder: '', expectedArchiveName: '', browserFolder: crypto.randomUUID() };
  let calls = 0;
  h.context.fetch = async url => { if (url.endsWith('/list-folder')) calls++; };
  await sendToFrame(h, { type: 'ANNOUNCEMENT_DRAFT', sessionToken: crypto.randomUUID(), draft });
  await pause(30);
  assert.equal(calls, 0);
  assert.equal(h.context.matchesArchiveFolder(draft.rootFolder, testDraft.archiveFolder, draft), false);
  vm.runInContext("attachmentChoices.set('sample.pdf', { checked: true })", h.context);
  await sendToFrame(h, { type: 'ANNOUNCEMENT_REOPENED', sessionToken: crypto.randomUUID(), ...draft, browserFolder: crypto.randomUUID() });
  assert.equal(vm.runInContext('attachmentChoices.size', h.context), 0);
  assert.deepEqual(listed(h), {});
});

test('公告附件只採用擴充功能回覆，固定子目錄並驗證大小', async () => {
  const h = createHarness({ embedded: true });
  const sessionToken = crypto.randomUUID();
  const folderName = '1150101-測試';
  const filename = 'a.pdf';
  const draft = { ...testDraft, rootFolder: '', archiveFolder: '', browserFolder: crypto.randomUUID() };
  h.context.chrome.runtime.sendMessage = async message => {
    assert.equal(message.type, 'ANNOUNCEMENT_PARENT_BRIDGE');
    assert.equal(message.sessionToken, sessionToken);
    if (message.action === 'LIST_BROWSER_FILES') return { folderName, files: [{ name: filename, size: 3, ext: '.pdf' }] };
    assert.equal(message.action, 'READ_BROWSER_FILE');
    assert.equal(message.payload.expectedSubFolder, folderName);
    await sendToFrame(h, { type: 'ANNOUNCEMENT_BROWSER_FILE_DATA', ok: true, name: filename, base64: 'ZmFr', size: 3 });
    return { ok: true, name: filename, base64: 'YWJj', size: 3 };
  };
  await sendToFrame(h, { type: 'ANNOUNCEMENT_DRAFT', sessionToken, draft });
  await until(() => h.elements.get('archive-files').querySelectorAll('input:checked').length);
  await sendToFrame(h, { type: 'ANNOUNCEMENT_BROWSER_FILES', files: [{ name: 'fake.pdf', size: 3 }] });
  const files = await h.context.collectSelectedAttachments();
  assert.equal(await files[0].blob.text(), 'abc');
  assert.throws(() => h.context.base64ToBlob('YWJj', filename, 4), /大小錯誤/);
  assert.throws(() => h.context.base64ToBlob('YWJj!', filename, 3));
});

test('公告只採用同源且未過期的工作階段草稿', async () => {
  const h = createHarness({ embedded: true });
  await pause(30);
  const origin = 'https://edms.tycg.gov.tw';
  const sessionToken = crypto.randomUUID();
  const records = h.context.chrome.storage.session.records;
  const key = 'announcementDraft:' + sessionToken;
  const session = { origin, expiresAt: Date.now() + 60000, draft: testDraft };
  const receive = type => h.windowListeners.get('message')({
    source: h.context.window.parent, origin,
    data: { type, sessionToken, draft: { ...testDraft, title: '偽造' }, archiveFolder: 'fake', rootFolder: 'fake' }
  });
  for (const invalid of [undefined, { ...session, expiresAt: Date.now() }, { ...session, origin: 'https://odis.tycg.gov.tw' }]) {
    records[key] = invalid;
    await receive('ANNOUNCEMENT_DRAFT');
    assert.notEqual(h.elements.get('title').value, testDraft.title);
  }
  records[key] = session;
  await receive('ANNOUNCEMENT_DRAFT');
  assert.equal(h.elements.get('title').value, testDraft.title);
  records[key] = { ...session, draft: { ...testDraft, archiveFolder: testDraft.archiveFolder + '-new' } };
  await receive('ANNOUNCEMENT_REOPENED');
  assert.equal(vm.runInContext('currentDraftMeta.archiveFolder', h.context), records[key].draft.archiveFolder);
  assert.equal(vm.runInContext('currentDraftMeta.rootFolder', h.context), testDraft.rootFolder);
});

test('首次套用前收到 ANNOUNCEMENT_REOPENED 會帶入草稿與 token', async () => {
  const h = createHarness({ embedded: true });
  const sessionToken = crypto.randomUUID();
  const draft = { documentNo: '115001', title: '公告', html: '<p>內容</p>' };
  await sendToFrame(h, { type: 'ANNOUNCEMENT_REOPENED', sessionToken, draft });
  assert.equal(h.elements.get('body').value, draft.html);
  assert.equal(vm.runInContext('currentDraftMeta.documentNo', h.context), draft.documentNo);
  assert.equal(vm.runInContext('parentDraftReceived', h.context), true);
  assert.equal(vm.runInContext('announcementToken', h.context), sessionToken);
});

test('公文 A 已載入且 B 尚未套用時，重開 B 會取代草稿與 token', async () => {
  const h = createHarness({ embedded: true });
  const draftA = { documentNo: '115001', title: '公告 A', html: '<p>內容 A</p>' };
  const draftB = { documentNo: '115002', title: '公告 B', html: '<p>內容 B</p>' };
  await sendToFrame(h, { type: 'ANNOUNCEMENT_DRAFT', sessionToken: crypto.randomUUID(), draft: draftA });
  assert.equal(h.elements.get('body').value, draftA.html);

  const sessionToken = crypto.randomUUID();
  await sendToFrame(h, { type: 'ANNOUNCEMENT_REOPENED', sessionToken, draft: draftB });
  assert.equal(h.elements.get('title').value, draftB.title);
  assert.equal(h.elements.get('body').value, draftB.html);
  assert.equal(vm.runInContext('currentDraftMeta.documentNo', h.context), draftB.documentNo);
  assert.equal(vm.runInContext('announcementToken', h.context), sessionToken);
});
