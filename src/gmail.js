const $ = id => document.getElementById(id);
const editor = $('preview-box');
const status = $('status');
const hint = $('attachments-hint');
const gmailOrigin = 'https://mail.google.com/*';
let draft;
let archive = { files: [], folder: '', sourceKey: '' };
let scanning = false;
let scanError = '';
let composing = false;
let expectedAccount;
let maxAttachmentMb = 25;
function showAccountNotice(rule = expectedAccount) {
  expectedAccount = rule;
  const auto = $('auto-send').checked;
  $('compose').textContent = auto ? '直接自動寄出至 Gmail' : '帶入 Gmail 網頁（確認後手動寄出）';
  const notice = $('account-notice');
  try {
    const index = GmailHelper.normalizeAccountIndex($('account-index').value);
    notice.textContent = '/mail/u/' + index + '/ · 預期寄件帳號／網域 ' + (rule || '未設定') +
      ' · ' + (auto ? '直接自動寄出' : '停留撰寫視窗') + '。Gmail 會自動儲存草稿。';
  } catch (error) {
    notice.textContent = error.message;
  }
}

function applySettings(settings) {
  if ('gmailAccountIndex' in settings) $('account-index').value = GmailHelper.normalizeAccountIndex(settings.gmailAccountIndex);
  if ('gmailSendMode' in settings) $('auto-send').checked = GmailHelper.normalizeSendMode(settings.gmailSendMode) === 'auto';
  if ('gmailMaxAttachmentMb' in settings) maxAttachmentMb = GmailHelper.normalizeMaxAttachmentMb(settings.gmailMaxAttachmentMb);
  if ('gmailExpectedAccount' in settings) expectedAccount = GmailHelper.normalizeExpectedGmailAccount(settings.gmailExpectedAccount);
  showAccountNotice();
  if ('gmailMaxAttachmentMb' in settings && draft) refreshAttachmentNames();
  else updateSummary();
}

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local') return;
  const settings = {};
  for (const key of ['gmailExpectedAccount', 'gmailAccountIndex', 'gmailSendMode', 'gmailMaxAttachmentMb']) {
    if (changes[key]) settings[key] = changes[key].newValue ?? '';
  }
  if (!Object.keys(settings).length) return;
  if (composing) {
    accountChanged = true;
    abortCompose();
  }
  try {
    applySettings(settings);
  } catch (error) {
    expectedAccount = undefined;
    status.textContent = error.message;
  }
});
chrome.storage.local.get({ gmailExpectedAccount: '', gmailAccountIndex: '0', gmailSendMode: 'draft', gmailMaxAttachmentMb: 25 })
  .then(applySettings).catch(error => { status.textContent = error.message; });

$('account-index').oninput = $('auto-send').onchange = () => {
  if (composing) {
    accountChanged = true;
    abortCompose();
  }
  showAccountNotice();
};
$('manual-files').onchange = refreshAttachmentNames;
$('archive-files').onchange = refreshAttachmentNames;

let queuedDraft;
let queuedReopen;
let sessionToken;
let sessionExpiresAt;
let sessionOrigin;
let currentDraftVersion = 0;
let sessionRead = 0;
let appliedRead = 0;
let scanVersion = 0;

function checked(id) {
  return [...$(id).querySelectorAll('input:checked')].map(input => input.value);
}

function selectedRecipients() {
  return [...new Set([...checked('recipients'), ...GmailHelper.parseAdhocEmails($('adhoc').value)])];
}

function updateSummary() {
  if (draft) $('title-toggle').textContent = $('title').value === draft.title ? '改用整理後標題' : '改用原主旨';
  let count = checked('recipients').length;
  try {
    count = selectedRecipients().length;
    $('email-error').textContent = '';
  } catch (error) {
    $('email-error').textContent = error.message;
  }
  const names = checked('archive-files');
  const files = [...archive.files.filter(file => names.includes(file.name)), ...$('manual-files').files];
  const total = files.reduce((sum, file) => sum + file.size, 0);
  const mime = GmailHelper.estimateMimeBytes(total);
  const limit = GmailHelper.maxBytesForMb(maxAttachmentMb);
  const size = $('attachment-size');
  const mb = bytes => (bytes / 1024 ** 2).toFixed(2);
  size.textContent = '原始 ' + mb(total) + ' MB · 預估 MIME ' + mb(mime) + ' MB · 上限 ' + maxAttachmentMb + ' MB';
  size.style.color = total > limit ? '#b00020' : mime > limit ? '#883b00' : '';
  size.style.fontWeight = mime > limit ? 'bold' : '';
  if (total > limit) size.textContent += '。附件超限，無法帶入或寄出。';
  else if (mime > limit) size.textContent += '。MIME 膨脹可能觸發 Google Drive 連結，請改用停留撰寫視窗。';
  const attachments = files.length;
  $('summary').textContent = ($('title').value.trim() || '尚未填寫主旨') + ' · 收件人 ' + count + ' 位 · 附件 ' + attachments + ' 件';
}

async function loadRecipients() {
  const { gmailRecipients } = await chrome.storage.local.get({ gmailRecipients: [] });
  const list = GmailHelper.parseRecipientsJson(JSON.stringify({ version: 1, recipients: gmailRecipients }));
  const groups = new Map();
  const selected = new Set(checked('recipients'));
  $('recipients').replaceChildren();
  $('select-all').hidden = !list.length;
  if (!list.length) $('recipients').textContent = '請至「面板與系統設定」匯入或新增常用收件人，也可直接輸入臨時收件人。';
  for (const item of GmailHelper.mergeRecipients([], list)) {
    const group = item.group || '未分組';
    if (!groups.has(group)) {
      const fieldset = document.createElement('fieldset');
      const legend = document.createElement('legend');
      legend.textContent = group;
      fieldset.append(legend);
      groups.set(group, fieldset);
      $('recipients').append(fieldset);
    }
    addCheckbox(groups.get(group), item.email, [item.name, item.email].filter(Boolean).join(' · '), selected.has(item.email));
  }
  updateSummary();
}

function addCheckbox(container, value, text, selected) {
  const label = document.createElement('label');
  label.className = 'checkbox';
  const input = document.createElement('input');
  input.type = 'checkbox';
  input.value = value;
  input.checked = selected;
  const caption = document.createTextNode(text);
  label.append(input, caption);
  container.append(label);
  return caption;
}

for (const id of ['all', 'none']) {
  $(id).onclick = () => {
    for (const input of $('recipients').querySelectorAll('input')) input.checked = id === 'all';
    updateSummary();
  };
}
document.addEventListener('input', updateSummary);
$('title-toggle').onclick = () => {
  $('title').value = $('title').value === draft.title ? tidyTitle(draft.title) : draft.title;
  updateSummary();
};

function setBody(html) {
  editor.innerHTML = GmailHelper.sanitizeHtml(html);
  $('source').value = editor.innerHTML;
}
editor.oninput = () => { $('source').value = editor.innerHTML; };
$('source').oninput = () => { editor.innerHTML = GmailHelper.sanitizeHtml($('source').value); };
$('source').onblur = () => { $('source').value = editor.innerHTML; };
editor.onpaste = event => {
  event.preventDefault();
  document.execCommand('insertText', false, event.clipboardData.getData('text/plain'));
};
editor.ondrop = event => event.preventDefault();
$('tools').onmousedown = event => event.preventDefault();
for (const button of $('tools').querySelectorAll('[data-command]')) {
  button.onclick = () => {
    editor.focus();
    document.execCommand(button.dataset.command);
    editor.oninput();
  };
}
$('fix-urls').onclick = () => {
  const walker = document.createTreeWalker(editor, NodeFilter.SHOW_TEXT);
  const nodes = [];
  while (walker.nextNode()) {
    if (!walker.currentNode.parentElement.closest('a')) nodes.push(walker.currentNode);
  }
  for (const node of nodes) {
    const result = document.createDocumentFragment();
    let start = 0;
    for (const match of node.data.matchAll(/https?:\/\/[^\s<>"，。；、）]+/gi)) {
      const text = match[0].replace(/[.,;!?)]*$/, '');
      try {
        const url = new URL(text);
        const link = document.createElement('a');
        link.href = url.href;
        link.textContent = text;
        result.append(node.data.slice(start, match.index), link);
        start = match.index + text.length;
      } catch {}
    }
    if (start) {
      result.append(node.data.slice(start));
      node.replaceWith(result);
    }
  }
  editor.oninput();
};

function requestParent(type, payload = {}) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('公文頁面回應逾時，請重新掃描附件。')),
      type === 'READ_BROWSER_FILE' ? 15000 : 360000);
    chrome.runtime.sendMessage({
      type: 'GMAIL_PARENT_BRIDGE', sessionToken, action: type, documentNo: draft.documentNo, payload
    }).then(resolve, reject).finally(() => clearTimeout(timer));
  });
}

let sessionReadQueue = Promise.resolve();
let activeComposeTabId;
let activeComposeId;
let lastComposeId;
let confirmedComposeId;
function resetPostSend() {
  confirmedComposeId = lastComposeId = undefined;
  $('post-send-actions').hidden = true;
}
chrome.runtime?.onMessage.addListener((message, sender) => {
  if (sender.id === chrome.runtime.id && message?.type === 'GMAIL_SENT_CONFIRMED' &&
      lastComposeId && message.composeId === lastComposeId && message.sessionToken === sessionToken &&
      message.draftVersion === currentDraftVersion) {
    confirmedComposeId = message.composeId;
    $('post-send-actions').hidden = false;
  }
});
$('post-send-file').onclick = async () => {
  if ($('post-send-actions').hidden) return;
  try {
    const result = await requestParent('POST_FILE', { composeId: confirmedComposeId, expectedVersion: currentDraftVersion });
    if (!result?.ok) throw new Error('公文已變更，請重新核對。');
  } catch (error) {
    status.textContent = error.message;
  }
};
let accountChanged = false;

function abortCompose() {
  if (activeComposeTabId != null && activeComposeId) {
    chrome.tabs.sendMessage(activeComposeTabId, {
      type: 'GMAIL_COMPOSE_ABORT', composeId: activeComposeId
    }).catch(() => {});
    activeComposeTabId = activeComposeId = undefined;
  }
}
window.addEventListener('message', async event => {
  if (event.source !== parent || parent === window || !/^https:\/\/(edms|odis)\.tycg\.gov\.tw$/.test(event.origin)) return;
  const data = event.data;
  if (!data || typeof data !== 'object') return;
  if (!['GMAIL_DRAFT', 'GMAIL_REOPENED'].includes(data.type) ||
      typeof data.sessionToken !== 'string' || !/^[a-f0-9-]{36}$/.test(data.sessionToken) ||
      (sessionToken && sessionToken !== data.sessionToken)) return;
  const key = 'gmailDraft:' + data.sessionToken;
  const version = ++sessionRead;
  sessionReadQueue = sessionReadQueue.then(async () => {
    const session = (await chrome.storage.session.get(key))[key];
    if (!session || !(typeof session.expiresAt === 'number' && session.expiresAt > Date.now())) {
      if (session) chrome.storage.session.remove(key).catch(() => {});
      status.textContent = 'Gmail 草稿已逾時，請重新從公文頁面開啟。';
      return;
    }
    if (session.origin !== event.origin || !session.draft ||
        (sessionToken && sessionToken !== data.sessionToken)) return;
    const draftVersion = session.draftVersion ?? 1;
    const pending = queuedDraft || queuedReopen;
    const latestVersion = pending?.draftVersion ?? currentDraftVersion;
    if (draftVersion <= latestVersion) return;
    resetPostSend();
    abortCompose();
    sessionToken = data.sessionToken;
    sessionExpiresAt = session.expiresAt;
    sessionOrigin = session.origin;
    const current = pending?.draft ?? draft;
    const reopen = session.reopen === true &&
      current?.documentNo === session.draft.documentNo && current?.title === session.draft.title;
    if (composing) {
      const next = { draft: session.draft, draftVersion };
      if (reopen && !queuedDraft) {
        queuedReopen = next;
      } else {
        queuedDraft = next;
        queuedReopen = undefined;
      }
      return;
    }
    applyDraftMessage(session.draft, reopen, draftVersion);
  }).catch(error => { status.textContent = error.message; })
    .finally(() => { appliedRead = Math.max(appliedRead, version); });
  return sessionReadQueue;
});

function applyDraftMessage(next, reopen, nextVersion) {
  reopen = reopen &&
    draft?.documentNo === next.documentNo && draft?.title === next.title;
  draft = next;
  titleCache = new WeakMap();
  currentDraftVersion = nextVersion;
  archive = { files: [], folder: '', sourceKey: '' };
  $('archive-files').replaceChildren();
  $('manual-names').replaceChildren();
  updateSummary();
  if (!reopen) {
    $('title').value = tidyTitle(draft.title);
    $('title-choice').hidden = draft.title === $('title').value;
    $('original-title').textContent = draft.title;
    setBody(draft.html);
    $('adhoc').value = '';
    $('manual-files').value = '';
    updateSummary();
    $('none').click();
    status.textContent = '';
  }
  loadRecipients().catch(error => { status.textContent = error.message; });
  refreshAttachmentNames();
  scanAttachments();
}

async function helperRequest(path, body) {
  const response = await fetch('http://127.0.0.1:17630/' + path, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body), signal: AbortSignal.timeout(15000)
  });
  if (!response.ok) throw new Error('本機助手無法讀取公文附件。', { cause: response.status });
  return response.json();
}

async function approvedFolder(current) {
  const { archiveRootFolder } = await chrome.storage.local.get({ archiveRootFolder: '' });
  if (!current.rootFolder && !current.archiveFolder) return '';
  return GmailHelper.validateArchiveFolder(current.rootFolder, current.archiveFolder, archiveRootFolder, current.expectedArchiveName);
}

function hasDraftArchiveSource(target) {
  return Boolean((target?.archiveFolder || target?.rootFolder || target?.browserFolder) &&
    (target?.expectedArchiveName || target?.documentNo));
}

async function listFiles() {
  const current = draft;
  if (!hasDraftArchiveSource(current)) return { folder: '', files: [] };
  const folder = await approvedFolder(current);
  if (current !== draft) throw new Error('公文已變更，請重新掃描。');
  if (folder) {
    const data = await helperRequest('list-folder', {
      folder, rootFolder: draft.rootFolder, documentNo: draft.documentNo,
      folderTail: folder.split('\\').pop().replace(/^\d{7}-/, '')
    }).catch(error => {
      if (error instanceof TypeError || error.name === 'TimeoutError') return undefined;
      throw error;
    });
    if (current !== draft) throw new Error('公文已變更，請重新掃描。');
    if (data !== undefined) {
      const result = GmailHelper.validateHelperListResponse(data, folder);
      if (result.files.length) return result;
    }
  }
  const response = await requestParent('LIST_BROWSER_FILES');
  if (response.error) throw new Error(response.error);
  if (!Array.isArray(response.files)) throw new Error('無法取得瀏覽器附件清單。');
  const names = new Set();
  for (const file of response.files) {
    GmailHelper.checkFilename(file?.name);
    if (!Number.isSafeInteger(file.size) || file.size < 0 || names.has(file.name.toLowerCase())) {
      throw new Error('瀏覽器附件清單格式錯誤。');
    }
    names.add(file.name.toLowerCase());
  }
  if (current !== draft) throw new Error('公文已變更，請重新掃描。');
  const browserSubFolder = response.files.length ? GmailHelper.checkFilename(response.folderName) : '';
  return { folder: '', files: response.files, browserSubFolder };
}

function sourceKey(folder, browserSubFolder = '') {
  return folder || 'browser:' + JSON.stringify([draft.browserFolder, browserSubFolder]);
}

function renderFiles(result) {
  const key = sourceKey(result.folder, result.browserSubFolder);
  const previous = new Map([...$('archive-files').querySelectorAll('input')].map(input => [input.value, input.checked]));
  $('archive-files').replaceChildren();
  if (archive.sourceKey !== key) previous.clear();
  archive = { ...result, sourceKey: key, captions: new Map() };
  const converted = new Set(archive.files.filter(file => /_轉檔結果\.txt$/i.test(file.name))
    .map(file => file.name.replace(/_轉檔結果\.txt$/i, '').toLowerCase()));
  for (const file of archive.files) {
    if (/\.html?$|轉檔報告|_轉檔結果\.txt$/i.test(file.name)) continue;
    const generated = /\.(?:pdf|odt|ods)$/i.test(file.name) &&
      converted.has(file.name.replace(/(?:_轉換\d+)?\.[^.]+$/, '').toLowerCase());
    const selected = previous.get(file.name) ?? (!generated && GmailHelper.isDefaultGmailAttachment(file, draft.mergedFilename));
    const label = GmailHelper.isInternalApprovalFile(file.name, draft.mergedFilename)
      ? '（內部批核檔，預設不寄出）' : '';
    const suffix = label + '（' + file.size.toLocaleString() + ' 位元組）';
    const caption = addCheckbox($('archive-files'), file.name, file.name + suffix, selected);
    archive.captions.set(file, { caption, suffix });
  }
  refreshAttachmentNames();
}

let titleCache = new WeakMap();
let previewVersion = 0;
let previewNames;
let tesseractWorkerPromise;
let tesseractQueue = Promise.resolve();

function validOcrResponse(data, filename, folder) {
  return data && typeof data === 'object' && data.ok === true &&
    (!('filename' in data) || data.filename === filename) &&
    (!('folder' in data) || data.folder === folder) &&
    (!('text' in data) || (typeof data.text === 'string' && data.text.length <= 100000)) &&
    (!('lines' in data) || (Array.isArray(data.lines) && data.lines.length <= 2000 &&
      data.lines.every(line => typeof line === 'string' && line.length <= 2000)));
}

async function recognizeImage(file, archived, current, encoded) {
  const folder = archived && archive.folder;
  const message = '正在辨識圖片附件標題…';
  if (!current()) return;
  status.textContent = message;
  try {
    if (folder) {
      const expected = await approvedFolder(draft);
      if (!current()) return;
      GmailHelper.validateHelperListResponse({ ok: true, folder, files: [] }, expected);
      GmailHelper.normalizeAndCheckFolderPath(folder, file.name);
      try {
        const data = await helperRequest('ocr-file', { folder, filename: file.name });
        if (validOcrResponse(data, file.name, folder)) return data;
      } catch {
        // 本機辨識服務暫時無法使用，改用離線辨識。
      }
    }
    if (!current()) return;
    const source = encoded || (archived ? await readArchiveFile(file, folder) : file);
    if (!current()) return;
    const image = source.base64 === undefined ? source :
      new Blob([Uint8Array.from(atob(source.base64), char => char.charCodeAt(0))]);
    const task = tesseractQueue.then(() => recognizeOffline(image, current));
    tesseractQueue = task.catch(() => {});
    return await task;
  } finally {
    if (current() && status.textContent === message) status.textContent = '';
  }
}

async function recognizeOffline(image, current) {
  if (!current()) return;
  if (!tesseractWorkerPromise) {
    const base = chrome.runtime.getURL('src/vendor/tesseract');
    tesseractWorkerPromise = Tesseract.createWorker('chi_tra', 1, {
      workerBlobURL: false,
      workerPath: base + '/worker.min.js',
      corePath: base + '/tesseract-core-lstm.wasm.js',
      langPath: base,
      gzip: true
    });
  }
  const pending = tesseractWorkerPromise;
  try {
    const worker = await pending;
    if (!current()) return;
    const result = await worker.recognize(image);
    return result.data.text;
  } catch (error) {
    if (pending === tesseractWorkerPromise) {
      tesseractWorkerPromise = undefined;
      await pending.then(worker => worker.terminate()).catch(() => {});
    }
    throw error;
  }
}

async function refreshAttachmentNames() {
  const version = ++previewVersion;
  const previewDraft = draft;
  const previewArchive = archive;
  const current = () => version === previewVersion && draft === previewDraft && archive === previewArchive;
  if (status.textContent === '正在辨識圖片附件標題…') status.textContent = '';
  previewNames = undefined;
  updateSummary();
  const manual = [...$('manual-files').files];
  const selected = checked('archive-files');
  const originals = [...(archive.captions?.keys() || [])];
  const files = [...originals.filter(file => selected.includes(file.name)), ...manual];
  const titles = new Map();
  let failed = false;
  const cache = titleCache;
  for (const file of files) {
    if (version !== previewVersion) return;
    if (file.size > GmailHelper.maxBytesForMb(maxAttachmentMb) || !GmailHelper.canIdentifyTitle(file.name)) {
      titles.set(file, '');
      continue;
    }
    if (GmailHelper.isImageAttachment(file.name) && !cache.has(file)) {
      const archived = archive.captions?.has(file);
      let recognized = false;
      const title = await GmailHelper.attachmentTitle(file, archived ? draft : undefined, {
        recognizeImage: async () => {
          const result = await recognizeImage(file, archived, current);
          const text = typeof result === 'string' ? result : result?.text || result?.lines?.join('\n');
          recognized = Boolean(text?.trim());
          return result;
        }
      });
      if (!current()) return;
      if (recognized) cache.set(file, title);
      titles.set(file, title);
      continue;
    }
    if (!cache.has(file)) {
      const identify = async () => {
        const archived = archive.captions?.has(file);
        const source = archived ? await readArchiveFile(file, archive.folder) : file;
        return GmailHelper.attachmentTitle(source, archived ? draft : undefined);
      };
      cache.set(file, identify());
    }
    try {
      titles.set(file, await cache.get(file));
    } catch {
      cache.delete(file);
      failed = true;
    }
  }
  if (version !== previewVersion) return;
  try {
    if (failed) status.textContent = '部分附件讀取或標題辨識失敗，請重新掃描。';
    const names = GmailHelper.attachmentNames(files, files.map(file => titles.get(file)));
    previewNames = new Map(files.map((file, index) => [file, names[index]]));
    for (const [file, { caption, suffix }] of archive.captions || []) {
      const name = previewNames.get(file) || file.name;
      caption.textContent = name + suffix;
    }
    $('manual-names').replaceChildren(...manual.map(file => {
      const line = document.createElement('div');
      line.textContent = previewNames.get(file);
      return line;
    }));
  } catch (error) {
    status.textContent = error.message;
  }
}

async function sendComposeChunks(attachments, tabId, composeId, accountIndex, checkDraft) {
  const limit = 16 * 1024 * 1024;
  if (attachments.reduce((sum, item) => sum + item.base64.length, 0) <= limit) return;
  for (const [index, item] of attachments.entries()) {
    const totalChunks = Math.max(1, Math.ceil(item.base64.length / limit));
    for (let chunkIndex = 0; chunkIndex < totalChunks; chunkIndex++) {
      await checkGmailTab(tabId, accountIndex);
      checkDraft();
      const result = await chrome.tabs.sendMessage(tabId, {
        type: 'GMAIL_COMPOSE_CHUNK', composeId, index, chunkIndex, totalChunks, accountIndex,
        data: item.base64.slice(chunkIndex * limit, (chunkIndex + 1) * limit)
      });
      checkDraft();
      await checkGmailTab(tabId, accountIndex);
      checkDraft();
      if (!result?.ok) throw new Error(result?.error || 'Gmail 附件分段傳送失敗。');
    }
    attachments[index] = { name: item.name, size: item.size, chunked: true, totalChunks };
  }
}

async function readArchiveFile(file, folder, browserSubFolder = archive.browserSubFolder) {
  const current = draft;
  if (archive.sourceKey !== sourceKey(folder, browserSubFolder) || archive.browserSubFolder !== browserSubFolder || archive.folder !== folder || !archive.files.includes(file)) {
    throw new Error('附件來源已變更，請重新掃描。');
  }
  if (file.size > GmailHelper.maxBytesForMb(maxAttachmentMb)) throw new Error('單一附件不可超過設定上限。');
  if (folder) {
    const expected = await approvedFolder(current);
    if (current !== draft) throw new Error('公文已變更，請重新掃描。');
    GmailHelper.validateHelperListResponse({ ok: true, folder, files: [] }, expected);
    GmailHelper.normalizeAndCheckFolderPath(folder, file.name);
    const data = await helperRequest('read-file-base64', { folder, filename: file.name });
    if (current !== draft) throw new Error('公文已變更，請重新掃描。');
    const result = GmailHelper.validateHelperReadResponse(data, file.name, GmailHelper.maxBytesForMb(maxAttachmentMb));
    if (result.size !== file.size) throw new Error('附件已變更，請重新掃描。');
    return result;
  }
  const CHUNK_RAW_BYTES = 12 * 1024 * 1024;
  const chunks = [];
  let offset = 0;
  let readId;
  do {
    const data = await requestParent('READ_BROWSER_FILE', {
      filename: GmailHelper.checkFilename(file.name),
      expectedSubFolder: GmailHelper.checkFilename(browserSubFolder),
      ...(file.size > CHUNK_RAW_BYTES && { offset, chunkBytes: CHUNK_RAW_BYTES }),
      ...(offset > 0 && { readId })
    });
    if (offset === 0) readId = data.readId;
    const length = Math.min(CHUNK_RAW_BYTES, file.size - offset);
    if (current !== draft || data.ok !== true || data.name !== file.name || data.size !== file.size ||
        (file.size > CHUNK_RAW_BYTES && (typeof readId !== 'string' || !readId || data.readId !== readId ||
          data.offset !== offset || data.chunkSize !== length ||
          data.done !== (offset + length === file.size) || data.base64?.length !== Math.ceil(length / 3) * 4))) {
      throw new Error('無法讀取附件 ' + file.name + '，請重新掃描。');
    }
    chunks.push(data.base64);
    offset += length;
  } while (offset < file.size);
  return GmailHelper.validateHelperReadResponse({ ...file, ok: true, base64: chunks.join('') },
    file.name, GmailHelper.maxBytesForMb(maxAttachmentMb));
}

async function encodeFile(file) {
  GmailHelper.checkFilename(file.name);
  if (file.size > GmailHelper.maxBytesForMb(maxAttachmentMb)) throw new Error('單一附件不可超過設定上限。');
  const reader = new FileReader();
  return new Promise((resolve, reject) => {
    reader.onerror = () => reject(new Error('無法讀取 ' + file.name));
    reader.onload = () => resolve({ name: file.name, size: file.size, base64: reader.result.split(',')[1] });
    reader.readAsDataURL(file);
  });
}

async function scanAttachments() {
  if (!draft || composing) return;
  const version = ++scanVersion;
  scanning = true;
  scanError = '';
  $('rescan').disabled = true;
  hint.textContent = '正在掃描公文附件…';
  try {
    if (!hasDraftArchiveSource(draft)) {
      hint.textContent = '請由下方手動選擇電腦檔案。';
      return;
    }
    let result = await listFiles();
    if (version !== scanVersion) return;
    const originals = result.files.filter(file => !/_轉換\d+\.[^.]+$/i.test(file.name) &&
      GmailHelper.isDefaultGmailAttachment(file, draft.mergedFilename));
    let warning = '';
    if ((draft.rootFolder || draft.browserFolder) && draft.hasAttachments && originals.length < (draft.attachmentCount || 1)) {
      hint.textContent = '正在下載公文附件，請稍候。';
      const downloaded = await requestParent('DOWNLOAD_ATTACHMENTS', { mode: 'attachments' });
      if (version !== scanVersion) return;
      if (!downloaded.ok) warning = downloaded.text || '公文附件下載未完成。';
      result = await listFiles();
    }
    const deadline = Date.now() + 360000;
    while (version === scanVersion) {
      renderFiles(result);
      const reports = result.files.filter(file => /_轉檔結果\.txt$/i.test(file.name));
      let waiting = false;
      for (const report of reports) {
        if (version !== scanVersion) return;
        const data = await readArchiveFile(report, result.folder);
        const text = new TextDecoder().decode(Uint8Array.from(atob(data.base64), char => char.charCodeAt(0)));
        if (!/轉檔(?:啟動)?失敗/.test(text) && (text.match(/已完成：|轉換失敗：/g) || []).length < 2) waiting = true;
      }
      if (version !== scanVersion) return;
      if (!waiting) break;
      if (Date.now() > deadline) throw new Error('轉檔尚未完成，請稍後重新掃描。');
      hint.textContent = 'Word／Excel 附件轉檔中，完成後會更新清單。';
      await new Promise(resolve => setTimeout(resolve, 3000));
      if (version !== scanVersion) return;
      result = await listFiles();
    }
    if (version === scanVersion) {
      hint.textContent = warning || ($('archive-files').childElementCount ? '請確認要寄出的附件。' : '目前沒有公文附件，可手動選擇檔案。');
    }
  } catch (error) {
    if (version === scanVersion) {
      scanError = error.message;
      hint.textContent = error.message;
      renderFiles({ files: [], folder: '' });
    }
  } finally {
    if (version === scanVersion) {
      scanning = false;
      $('rescan').disabled = false;
    }
  }
}
$('rescan').onclick = scanAttachments;

async function openGmail(accountIndex = '0', fresh = false) {
  const tabs = fresh ? [] : await chrome.tabs.query({ url: gmailOrigin });
  const matching = tabs.filter(tab => GmailHelper.isGmailTabForAccount(tab.url, accountIndex));
  const existing = matching.find(tab => new URL(tab.url).hash === '#inbox') || matching[0] ||
    (accountIndex === '0' && tabs.find(tab => GmailHelper.isDefaultInboxAlias(tab.url)));
  const tab = existing ? await chrome.tabs.update(existing.id, { active: true }) :
    await chrome.tabs.create({ url: GmailHelper.buildGmailComposeUrl(accountIndex), active: true });
  if (existing && chrome.windows) await chrome.windows.update(tab.windowId, { focused: true });
  const deadline = Date.now() + 20000;
  let current = tab;
  while (current.status !== 'complete' || GmailHelper.isDefaultInboxAlias(current.url)) {
    if (Date.now() > deadline) throw new Error('Gmail 載入逾時，請確認已登入。');
    await new Promise(resolve => setTimeout(resolve, 200));
    current = await chrome.tabs.get(tab.id);
  }
  await checkGmailTab(tab.id, accountIndex);
  return { tabId: tab.id, newTab: !existing };
}

async function checkGmailTab(tabId, accountIndex) {
  const tab = await chrome.tabs.get(tabId);
  if (!GmailHelper.isGmailTabForAccount(tab.url, accountIndex) || tab.pendingUrl && !GmailHelper.isGmailTabForAccount(tab.pendingUrl, accountIndex)) {
    throw new Error('Gmail 分頁已離開目標帳號或尚未登入，請重新帶入。');
  }
}

$('compose').onclick = async () => {
  if (composing) return;
  abortCompose();
  resetPostSend();
  const selectedFolder = archive.folder;
  const selectedSubFolder = archive.browserSubFolder;
  const selectedSourceKey = archive.sourceKey;
  composing = true;
  $('rescan').disabled = true;
  accountChanged = false;
  $('compose').disabled = true;
  const read = sessionRead;
  const expired = '草稿已逾期或清除，請重新開啟公文。';
  const updated = '草稿已更新，請重新確認後再帶入 Gmail。';
  function checkDraft() {
    if (archive.folder !== selectedFolder || archive.sourceKey !== selectedSourceKey ||
        archive.browserSubFolder !== selectedSubFolder) {
      throw new Error('附件來源已變更，請重新掃描。');
    }
    if (accountChanged) throw new Error('預期寄件帳號設定已變更，請重新確認後再帶入。');
    if (expectedAccount === undefined) throw new Error('尚未載入 Gmail 帳號設定。');
    if (!sessionToken || !(sessionExpiresAt > Date.now())) throw new Error(expired);
    if (queuedDraft || queuedReopen || read !== sessionRead || appliedRead !== sessionRead) {
      throw new Error(updated);
    }
  }
  async function verifySession() {
    checkDraft();
    const key = 'gmailDraft:' + sessionToken;
    const session = (await chrome.storage.session.get(key))[key];
    checkDraft();
    if (!session?.draft || !(session.expiresAt > Date.now())) throw new Error(expired);
    if (session.origin !== sessionOrigin || session.expiresAt !== sessionExpiresAt ||
        (session.draftVersion ?? 1) !== currentDraftVersion) throw new Error(updated);
  }
  try {
    await verifySession();
    checkDraft();
    const title = $('title').value.trim();
    if (!title || /[\x00-\x1f\x7f]/.test(title)) throw new Error('請填寫有效的郵件主旨。');
    const recipients = selectedRecipients();
    if (!recipients.length) throw new Error('請先勾選或輸入至少一位收件人。');
    const html = GmailHelper.sanitizeHtml(editor.innerHTML);
    if (!editor.textContent.replace(/[\u200b-\u200d]/g, '').trim()) throw new Error('請填寫郵件內文。');
    if (scanning) throw new Error('公文附件仍在掃描、下載或轉檔中，請稍候再帶入。');
    if (scanError) throw new Error('請先重新掃描公文附件。' + scanError);
    const names = checked('archive-files');
    const files = archive.files.filter(file => names.includes(file.name));
    const manual = [...$('manual-files').files];
    if (files.length !== names.length) throw new Error('附件清單已變更，請重新掃描。');
    const selected = [...files, ...manual];
    const accountIndex = GmailHelper.normalizeAccountIndex($('account-index').value);
    const maxBytes = GmailHelper.maxBytesForMb(maxAttachmentMb);
    let sendMode = $('auto-send').checked ? 'auto' : 'draft';
    GmailHelper.checkSendSize(selected, maxBytes, sendMode, expectedAccount);
    const internal = selected.filter(file => GmailHelper.isInternalApprovalFile(file.name, draft.mergedFilename));
    if (internal.length && !window.confirm('以下為內部批核或公假檔案，確定要帶入 Gmail 並供收件人閱覽嗎？\n' +
      internal.map(file => file.name).join('\n'))) {
      status.textContent = '已取消帶入 Gmail。';
      return;
    }
    const downgraded = internal.length > 0 && sendMode === 'auto';
    if (downgraded) sendMode = 'draft';
    status.textContent = '正在準備 Gmail 撰寫視窗…';
    const allowed = await chrome.permissions.request({ origins: [gmailOrigin] });
    checkDraft();
    if (!allowed) throw new Error('請允許存取 Gmail 網頁。');
    const attachments = [];
    for (const file of files) {
      attachments.push(await readArchiveFile(file, selectedFolder, selectedSubFolder));
      checkDraft();
    }
    for (const file of manual) {
      attachments.push(await encodeFile(file));
      checkDraft();
    }
    if (attachments.length) {
      const titles = [];
      for (const [index, item] of attachments.entries()) {
        const archived = index < files.length;
        const file = selected[index];
        const current = () => {
          if (read !== sessionRead || queuedDraft || queuedReopen) return false;
          return archived ? checked('archive-files').includes(file.name) :
            [...$('manual-files').files].includes(file);
        };
        titles.push(await GmailHelper.attachmentTitle(item, archived ? draft : undefined, {
          recognizeImage: () => recognizeImage(file, archived, current, item)
        }));
        checkDraft();
        if (GmailHelper.isImageAttachment(item.name) && !current()) throw new Error(updated);
      }
      const outgoing = GmailHelper.attachmentNames(attachments, titles);
      if (!previewNames || selected.some((file, index) => previewNames.get(file) !== outgoing[index])) {
        selected.forEach(file => titleCache.delete(file));
        await refreshAttachmentNames();
        throw new Error('附件檔名仍在辨識或已變更，請確認預覽後再帶入。');
      }
      attachments.forEach((item, index) => { item.name = outgoing[index]; });
    }
    async function deliver({ tabId, newTab }) {
      await checkGmailTab(tabId, accountIndex);
      checkDraft();
      await chrome.scripting.executeScript({ target: { tabId }, files: ['src/gmail-helper.js', 'src/gmail-compose.js'] });
      await checkGmailTab(tabId, accountIndex);
      await verifySession();
      const composeId = crypto.randomUUID();
      lastComposeId = activeComposeId = composeId;
      activeComposeTabId = tabId;
      const outgoing = attachments.slice();
      await sendComposeChunks(outgoing, tabId, composeId, accountIndex, checkDraft);
      checkDraft();
      const response = await chrome.tabs.sendMessage(tabId, {
        type: 'GMAIL_COMPOSE', payload: { title, recipients, html, attachments: outgoing, newTab,
          sessionToken, draftVersion: currentDraftVersion, composeId, expectedAccount, accountIndex, maxBytes, sendMode }
      });
      if (!response) throw new Error('Gmail 撰寫視窗未回應，請確認分頁仍開啟。');
      if (response.ok && !response.retryNewTab && typeof response.sent !== 'boolean') {
        throw new Error('Gmail 未回傳草稿帶入結果，請確認撰寫視窗。');
      }
      return response;
    }
    let target = await openGmail(accountIndex);
    checkDraft();
    let result = await deliver(target);
    if (result?.ok && result.retryNewTab && !target.newTab) {
      await verifySession();
      target = await openGmail(accountIndex, true);
      result = await deliver(target);
    }
    checkDraft();
    if (!result?.ok || result.retryNewTab) throw new Error(result?.error || '無法帶入 Gmail 撰寫視窗。');
    if (result.sent === true) {
      confirmedComposeId = activeComposeId;
      $('post-send-actions').hidden = false;
      status.textContent = 'Gmail 已寄出。';
    } else {
      status.textContent = downgraded ? '因含內部批核檔，已改為停留撰寫視窗供人工確認。' :
        '已帶入 Gmail 撰寫視窗，請確認收件人、內容與附件後手動點擊傳送';
    }
  } catch (error) {
    abortCompose();
    resetPostSend();
    status.textContent = error?.message || 'Gmail 草稿帶入失敗，請確認撰寫視窗。';
  } finally {
    if (!lastComposeId) activeComposeTabId = activeComposeId = undefined;
    composing = false;
    $('rescan').disabled = scanning;
    $('compose').disabled = false;
    const next = queuedDraft || queuedReopen;
    const reopen = !queuedDraft;
    queuedDraft = queuedReopen = undefined;
    if (next) {
      applyDraftMessage(next.draft, reopen, next.draftVersion);
      status.textContent = updated;
    }
  }
};

loadRecipients().catch(error => { status.textContent = error.message; });
updateSummary();
      checkDraft();
