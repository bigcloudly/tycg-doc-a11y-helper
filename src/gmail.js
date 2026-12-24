const $ = id => document.getElementById(id);
const editor = $('preview-box');
const status = $('status');
const hint = $('attachments-hint');
const gmailOrigin = 'https://mail.google.com/*';
const pending = new Map();
let parentOrigin = '';
let draft;
let archive = { files: [], folder: '' };
let scanning = false;
let scanError = '';
let composing = false;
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
  const attachments = checked('archive-files').length + $('manual-files').files.length;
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
  label.append(input, document.createTextNode(text));
  container.append(label);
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
  const requestId = crypto.randomUUID();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(requestId);
      reject(new Error('公文頁面回應逾時，請重新掃描附件。'));
    }, type === 'DOWNLOAD_ATTACHMENTS' ? 360000 : 15000);
    pending.set(requestId, result => {
      clearTimeout(timer);
      resolve(result);
    });
    parent.postMessage({ type: 'GMAIL_' + type, requestId, documentNo: draft.documentNo, ...payload }, parentOrigin);
  });
}

window.addEventListener('message', event => {
  if (event.source !== parent || parent === window || !/^https:\/\/(edms|odis)\.tycg\.gov\.tw$/.test(event.origin)) return;
  const data = event.data;
  if (!data || typeof data !== 'object') return;
  if (['GMAIL_BROWSER_FILES', 'GMAIL_BROWSER_FILE_DATA', 'GMAIL_DOWNLOAD_DONE'].includes(data.type)) {
    pending.get(data.requestId)?.(data);
    pending.delete(data.requestId);
    return;
  }
  if (composing) return;
  if (data.type === 'GMAIL_DRAFT') {
    const next = data.draft;
    if (!next || !['title', 'html', 'documentNo', 'rootFolder', 'archiveFolder', 'mergedFilename'].every(key =>
      typeof next[key] === 'string') || typeof next.hasAttachments !== 'boolean') return;
    parentOrigin = event.origin;
    draft = next;
    $('title').value = tidyTitle(draft.title);
    $('title-choice').hidden = draft.title === $('title').value;
    $('original-title').textContent = draft.title;
    setBody(draft.html);
    $('adhoc').value = '';
    $('manual-files').value = '';
    $('none').click();
    status.textContent = '';
    $('archive-files').replaceChildren();
  } else if (data.type === 'GMAIL_REOPENED' && draft && data.documentNo === draft.documentNo) {
    if (typeof data.rootFolder !== 'string' || typeof data.archiveFolder !== 'string') return;
    if (draft.archiveFolder !== data.archiveFolder) $('archive-files').replaceChildren();
    draft = { ...draft, rootFolder: data.rootFolder, archiveFolder: data.archiveFolder };
  } else return;
  loadRecipients().catch(error => { status.textContent = error.message; });
  scanAttachments();
});

async function helperRequest(path, body) {
  const response = await fetch('http://127.0.0.1:17630/' + path, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body), signal: AbortSignal.timeout(15000)
  });
  if (!response.ok) throw new Error('本機助手無法讀取公文附件。');
  return response.json();
}

async function listFiles() {
  if (/^(?:[a-z]:[\\/]|\\\\)/i.test(draft.archiveFolder)) {
    const folder = draft.archiveFolder;
    GmailHelper.normalizeAndCheckFolderPath(folder, 'check.txt');
    if (folder.slice(0, folder.lastIndexOf('\\')) !== draft.rootFolder) {
      throw new Error('公文存檔路徑與根目錄不符。');
    }
    const data = await helperRequest('list-folder', {
      folder, rootFolder: draft.rootFolder, documentNo: draft.documentNo,
      folderTail: folder.split('\\').pop().replace(/^\d{7}-/, '')
    }).catch(error => {
      if (error instanceof TypeError || error.name === 'TimeoutError') return undefined;
      throw error;
    });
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
  return { folder: '', files: response.files };
}

function renderFiles(result) {
  const previous = new Map([...$('archive-files').querySelectorAll('input')].map(input => [input.value, input.checked]));
  $('archive-files').replaceChildren();
  archive = result;
  const converted = new Set(archive.files.filter(file => /_轉檔結果\.txt$/i.test(file.name))
    .map(file => file.name.replace(/_轉檔結果\.txt$/i, '').toLowerCase()));
  for (const file of archive.files) {
    if (/\.html?$|轉檔報告|_轉檔結果\.txt$/i.test(file.name)) continue;
    const generated = /\.(?:pdf|odt|ods)$/i.test(file.name) &&
      converted.has(file.name.replace(/(?:_轉換\d+)?\.[^.]+$/, '').toLowerCase());
    const selected = previous.get(file.name) ?? (!generated && GmailHelper.isDefaultGmailAttachment(file, draft.mergedFilename));
    addCheckbox($('archive-files'), file.name, file.name + '（' + file.size.toLocaleString() + ' 位元組）', selected);
  }
  updateSummary();
}

async function readArchiveFile(file, folder) {
  if (file.size > GmailHelper.maxBytes) throw new Error('單一附件不可超過 25 MB。');
  if (folder) {
    GmailHelper.normalizeAndCheckFolderPath(folder, file.name);
    const data = await helperRequest('read-file-base64', { folder, filename: file.name });
    const result = GmailHelper.validateHelperReadResponse(data, file.name);
    if (result.size !== file.size) throw new Error('附件已變更，請重新掃描。');
    return result;
  }
  const data = await requestParent('READ_BROWSER_FILE', { filename: GmailHelper.checkFilename(file.name) });
  if (data.ok !== true || data.name !== file.name || !(data.buffer instanceof ArrayBuffer) || data.buffer.byteLength !== file.size) {
    throw new Error('無法讀取附件 ' + file.name + '，請重新掃描。');
  }
  return encodeFile(new File([data.buffer], file.name));
}

async function encodeFile(file) {
  GmailHelper.checkFilename(file.name);
  if (file.size > GmailHelper.maxBytes) throw new Error('單一附件不可超過 25 MB。');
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
    let result = await listFiles();
    if (version !== scanVersion) return;
    const originals = result.files.filter(file => GmailHelper.isDefaultGmailAttachment(file, draft.mergedFilename));
    let warning = '';
    if (draft.rootFolder && draft.hasAttachments && originals.length < (draft.attachmentCount || 1)) {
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
        const data = await readArchiveFile(report, result.folder);
        const text = new TextDecoder().decode(Uint8Array.from(atob(data.base64), char => char.charCodeAt(0)));
        if (!/轉檔(?:啟動)?失敗/.test(text) && (text.match(/已完成：|轉換失敗：/g) || []).length < 2) waiting = true;
      }
      if (version !== scanVersion) return;
      if (!waiting) break;
      if (Date.now() > deadline) throw new Error('轉檔尚未完成，請稍後重新掃描。');
      hint.textContent = 'Word／Excel 附件轉檔中，完成後會更新清單。';
      await new Promise(resolve => setTimeout(resolve, 3000));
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

async function openGmail() {
  const [existing] = await chrome.tabs.query({ url: gmailOrigin });
  const tab = existing ? await chrome.tabs.update(existing.id, { active: true }) :
    await chrome.tabs.create({ url: GmailHelper.buildGmailComposeUrl(), active: true });
  if (existing && chrome.windows) await chrome.windows.update(tab.windowId, { focused: true });
  const deadline = Date.now() + 20000;
  let current = tab;
  while (current.status !== 'complete') {
    if (Date.now() > deadline) throw new Error('Gmail 載入逾時，請確認已登入。');
    await new Promise(resolve => setTimeout(resolve, 200));
    current = await chrome.tabs.get(tab.id);
  }
  if (!current.url?.startsWith('https://mail.google.com/')) throw new Error('請先登入 Gmail 再重新帶入。');
  return { tabId: tab.id, newTab: !existing };
}

$('compose').onclick = async () => {
  if (composing) return;
  composing = true;
  $('compose').disabled = true;
  try {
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
    status.textContent = '正在準備 Gmail 撰寫視窗…';
    if (!await chrome.permissions.request({ origins: [gmailOrigin] })) throw new Error('請允許存取 Gmail 網頁。');
    const { tabId, newTab } = await openGmail();
    const attachments = [];
    for (const file of files) attachments.push(await readArchiveFile(file, archive.folder));
    for (const file of manual) attachments.push(await encodeFile(file));
    await chrome.scripting.executeScript({ target: { tabId }, files: ['src/gmail-helper.js', 'src/gmail-compose.js'] });
    const result = await chrome.tabs.sendMessage(tabId, {
      type: 'GMAIL_COMPOSE', payload: { title, recipients, html, attachments, newTab }
    });
    if (!result?.ok) throw new Error(result?.error || '無法帶入 Gmail 撰寫視窗。');
    status.textContent = '已帶入 Gmail 撰寫視窗，請確認收件人、內容與附件後手動點擊傳送';
  } catch (error) {
    status.textContent = error.message;
  } finally {
    composing = false;
    $('compose').disabled = false;
  }
};

loadRecipients().catch(error => { status.textContent = error.message; });
updateSummary();
