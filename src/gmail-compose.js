(() => {
  const helper = typeof module !== 'undefined' && module.exports ? require('./gmail-helper.js') : GmailHelper;
  const subjectSelector = 'input[name="subjectbox"]';
  const toSelector = '[data-recipient-type="to"], [name="to"]';
  const copySelector = '[name="cc"], [name="bcc"], [data-recipient-type="cc"], [data-recipient-type="bcc"]';
  const recipientSelector = '[name="to"] input, [name="to"] textarea, [data-recipient-type="to"] input, [data-recipient-type="to"] textarea, input[role="combobox"], ' +
    'textarea[name="to"], input[aria-label*="收件者"], input[aria-label*="To" i], input[peoplekit-id], input[aria-label*="Cc" i], input[aria-label*="副本"], input[name="to"], input[name="cc"], input[name="bcc"], textarea[name="cc"], textarea[name="bcc"], ' +
    'input[aria-label*="Bcc" i], input[aria-label*="密件副本"], textarea[aria-label*="Bcc" i], textarea[aria-label*="密件副本"], ' +
    'textarea[aria-label*="Cc" i], textarea[aria-label*="副本"], textarea[aria-label*="To" i], textarea[aria-label*="收件者"]';
  const signatureSelector = '.gmail_signature, [data-smartmail="gmail_signature"], [signature], [data-signature], .gmail_signature_prefix';
  const toggleSelector = 'button, [role="button"], [role="link"], a';
  const recipientContent = 'input, textarea, [role="option"], [email], [data-email], [data-hovercard-id]';
  const rowSelector = '[role="row"], tr, [data-recipient-type], [role="group"], [name="to"]';
  const senderSelector = '[data-recipient-type="from"], [name="from"], [aria-label="寄件者"], [aria-label="From" i], ' +
    '[aria-label^="寄件者："], [aria-label^="From:" i], [data-recipient-type="sender"]';
  const auxiliarySelector = '[role="search"], [role="menu"], [role="tooltip"], [role="status"], [role="alert"]';
  const listboxSelector = '[role="listbox"]';
  const peoplekitSelector = 'input[peoplekit-id]';
  const chipSelector = '[email], [data-hovercard-id], [data-email]';
  const removeSelector = '[aria-label*="移除附件"], [aria-label*="Remove attachment" i], [data-tooltip*="移除附件"], [data-tooltip*="Remove attachment" i]';
  const fileSelector = '[download], [data-attachment-id], [data-filename]';
  const attachmentSelector = removeSelector + ', ' + fileSelector;
  const attachmentError = '無法確認 Gmail 是否已掛載所有附件，請至 Gmail 撰寫視窗核對後再手動傳送';
  const bodySelector = 'div[role="textbox"][g_editable="true"], div[aria-label*="郵件內文"], div[aria-label*="Message Body"]';

  async function waitFor(find, message, allowTimeout = false) {
    const deadline = Date.now() + 15000;
    while (Date.now() < deadline) {
      const result = find();
      if (result) return result;
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    if (!allowTimeout) throw new Error(message);
  }

  function setValue(field, value, check) {
    field.focus();
    check();
    const prototype = field.tagName === 'TEXTAREA' ? globalThis.HTMLTextAreaElement?.prototype :
      field.tagName === 'INPUT' ? globalThis.HTMLInputElement?.prototype : undefined;
    const setter = prototype && Object.getOwnPropertyDescriptor(prototype, 'value')?.set;
    if (setter) setter.call(field, value);
    else field.value = value;
    check(true);
    field.dispatchEvent(new InputEvent('input', { bubbles: true, composed: true, inputType: 'insertText', data: value }));
  }

  const copy = /\bbcc\b|\bcc\b|副本|密件副本/i;
  function hasCopyAttribute(node) {
    return ['name', 'aria-label', 'title', 'data-recipient-type'].some(key =>
      copy.test(node.getAttribute(key) || ''));
  }

  function copyToggle(node) {
    if (!node || node.matches?.(recipientContent) || node.querySelector?.(recipientContent) ||
        node.hasAttribute?.('name') || node.hasAttribute?.('data-recipient-type')) return false;
    return [node.textContent, node.getAttribute('aria-label')].some(value =>
      /^(?:新增\s*|Add\s+)?(?:副本|密件副本|Cc|Bcc)(?:\s*收件者)?(?:\s*[（(][^()（）]{1,24}[)）])?$/i
        .test(value?.replace(/[\u202a-\u202e\u2066-\u2069]/g, '').trim()));
  }

  function labelText(node) {
    if (!node || copyToggle(node.closest(toggleSelector))) return '';
    const label = node.cloneNode(true);
    for (const child of label.querySelectorAll(toggleSelector + ', ' + chipSelector + ', ' + copySelector)) {
      // 副本容器由 hasCopyField 依可見性及內容判斷，避免外層 td 重複計入隱藏標籤。
      if (child.matches(chipSelector + ', ' + copySelector) || copyToggle(child)) child.remove();
    }
    return label.textContent;
  }

  function hasVisibleRecipientContent(node) {
    return [...(node.querySelectorAll?.(recipientContent) || [])].some(child => !isAuxiliary(child) && visible(child));
  }

  function isAuxiliary(node) {
    if (node.closest?.(auxiliarySelector)) return true;
    // PeopleKit 的收件列也是 listbox，巢狀建議選單仍須排除。
    let listbox = node.closest?.(listboxSelector);
    while (listbox) {
      if (!listbox.querySelector?.(peoplekitSelector)) return true;
      listbox = listbox.parentElement?.closest?.(listboxSelector);
    }
    return false;
  }

  function hasCopyField(row) {
    const labels = 'label, [role="rowheader"], td';
    const fields = '[name], [aria-label], [data-recipient-type], [title]';
    return [row, ...row.querySelectorAll(fields + ', ' + labels)]
      .some(node => !isAuxiliary(node) && !node.closest?.(senderSelector) &&
        !node.matches?.('input[type="search"]') &&
        !copyToggle(node.closest?.(toggleSelector)) &&
        (hasCopyAttribute(node) || (node.matches?.(labels) && copy.test(labelText(node)))) &&
        (!node.getClientRects || visible(node) || hasVisibleRecipientContent(node) || node.value ||
          [...(node.querySelectorAll?.('input, textarea') || [])].some(field => field.value) ||
          node.querySelector?.(addressSelector)));
  }

  function toField(box) {
    const fields = [];
    for (const input of box.querySelectorAll(recipientSelector)) {
      const specific = input.parentElement?.closest?.(toSelector);
      const shared = input.closest('[role="row"], tr');
      const listbox = input.matches(peoplekitSelector) && input.closest(listboxSelector);
      const row = specific || listbox || (input.getAttribute('name') === 'to' && input.parentElement?.closest?.(rowSelector)) ||
        shared || input.closest(rowSelector) || input.parentElement;
      if (!row || row === box || input.type === 'hidden' || input.disabled ||
          input.readOnly || (input.getClientRects && !visible(input)) ||
          input.type === 'search' || isAuxiliary(input) || input.closest(senderSelector) ||
          input.closest(copySelector) || input.closest(bodySelector) || input === box.querySelector(subjectSelector) ||
          input.closest('input[name="attach"], [role="option"]') ||
          /自動完成|autocomplete/i.test(input.getAttribute('aria-label') || '') ||
          hasCopyField(row) || (shared && shared !== row && shared !== box && hasCopyField(shared))) continue;
      const explicitTo = listbox && /^(?:收件者|To)[:：]?$/i.test((input.getAttribute('aria-label') || '').trim());
      const labels = [input, row].flatMap(el => ['name', 'aria-label', 'data-recipient-type', 'title']
        .filter(key => !(explicitTo && el === listbox && key === 'aria-label'))
        .map(key => el.getAttribute(key) || ''));
      const label = labelText(row.querySelector('label, [role="rowheader"], td:first-child'));
      const description = [...labels, label].join(' ');
      if (/搜尋|\bsearch\b/i.test(description) || copy.test(description) || /\bfrom\b|寄件者/i.test(description)) continue;
      fields.push({ input, row, labeled: /收件者|\bto\b/i.test(description) });
    }
    const labeled = fields.filter(field => field.labeled);
    if (!labeled.length) {
      return fields.length === 1 && fields[0].input.matches(peoplekitSelector) ? fields[0] : undefined;
    }
    return labeled.find(({ input }) => input.matches(peoplekitSelector)) || labeled[0];
  }

  function rejectCopyChip(chip, box) {
    for (let node = chip; node; node = node.parentElement) {
      if (hasCopyAttribute(node)) {
        throw new Error('Gmail 草稿內容已變更，請確認副本及密件副本收件人。');
      }
      if (node === box) break;
    }
    if (chip.closest(toSelector)) return;
    const group = chip.closest(rowSelector) || chip.parentElement;
    if (group && group !== box && hasCopyField(group)) {
      throw new Error('Gmail 收件人與副本欄位混用。');
    }
  }

  const addressSelector = chipSelector + ', [role="option"], [data-name], [title*="@"], [aria-label*="@"]';
  function recipientChips(box, body, target) {
    const chips = new Map();
    const groups = new Map();
    for (const node of box.querySelectorAll(addressSelector)) {
      if (body.contains(node) || isAuxiliary(node) || node.closest('input, textarea, ' + senderSelector)) continue;
      const option = node.closest('[role="option"]');
      const chip = option || node.parentElement?.closest?.(chipSelector) || node;
      const inRow = target?.row.contains(chip);
      const explicit = node.getAttribute('email') != null ||
        node.getAttribute('data-email') != null || node.closest('[data-recipient-type], [name="to"], [name="cc"], [name="bcc"]');
      if (!inRow && !explicit && !option && node.getAttribute('data-hovercard-id') == null) continue;
      if (!explicit && !inRow && !option && node.getClientRects && !visible(node)) continue;
      if (!option && !explicit && node.closest('button, [role="button"]')) continue;
      if (!option && !explicit && copyToggle(node.closest(toggleSelector))) continue;
      if (!groups.has(chip)) groups.set(chip, new Set([chip]));
      groups.get(chip).add(node);
    }
    for (const [chip, nodes] of groups) {
      const addresses = new Set();
      let hasAddress = false;
      let invalid = false;
      for (const node of nodes) {
        for (const key of ['email', 'data-email', 'data-hovercard-id']) {
          const value = node.getAttribute(key);
          if (value == null) continue;
          hasAddress = true;
          if (!helper.validateEmail(value)) {
            invalid = true;
            break;
          }
          addresses.add(value.toLowerCase());
        }
        if (invalid || addresses.size > 1) break;
      }
      if (hasAddress) {
        chips.set(chip, invalid ? new Set() : addresses);
        continue;
      }
      for (const node of nodes) {
        for (const value of [node.getAttribute('title'), node.getAttribute('aria-label'), node.getAttribute('data-name'), node.textContent]) {
          for (const address of value?.match(/[^\s<>()，,:;"]+@[a-z0-9.-]+/gi) || []) {
            if (helper.validateEmail(address)) addresses.add(address.toLowerCase());
          }
        }
      }
      if (addresses.size || chip.closest('[role="option"]')) chips.set(chip, addresses);
    }
    return chips;
  }

  function toAddresses(row, chips) {
    return [...chips].filter(([chip, addresses]) => row.contains(chip) && addresses.size === 1)
      .map(([, addresses]) => addresses.values().next().value);
  }

  function removeSignatureSeparator(signature) {
    const blanks = [];
    let previous = signature.previousSibling;
    while (previous) {
      const text = previous.textContent.replace(/[\u200b-\u200d]/g, '').trim();
      if ((previous.nodeType !== 3 && !previous.matches?.('br, div, p')) ||
          previous.querySelector?.(':not(br)')) return;
      if (text === '--') {
        previous.remove();
        for (const blank of blanks) blank.remove();
        return;
      }
      if (text) return;
      blanks.push(previous);
      previous = previous.previousSibling;
    }
  }

  function bodyContent(body) {
    const copy = body.cloneNode(true);
    for (const node of copy.querySelectorAll(signatureSelector)) {
      if (!node.matches?.('.gmail_signature_prefix')) removeSignatureSeparator(node);
      node.remove();
    }
    return copy;
  }

  function hasBodyContent(body) {
    const copy = bodyContent(body);
    return copy.textContent.replace(/[\u200b-\u200d]/g, '').trim() || copy.querySelector('img, table, hr, a');
  }

  function checkAccount(page, box, rule, accountIndex) {
    if (!helper.isGmailTabForAccount(location.href, accountIndex) ||
        [page, box].some(root => root && [...root.querySelectorAll('input[name="authuser"]')]
          .some(input => input.value !== String(accountIndex)))) {
      throw new Error('Gmail 已切換帳號，請重新帶入。');
    }
    if (!rule) return;
    const loginAddresses = new Set();
    const fromAddresses = new Set();
    const collect = (text, addresses = loginAddresses) => {
      for (const email of String(text || '').match(/[^\s<>()，,:;"]+@[a-z0-9.-]+/gi) || []) {
        if (helper.validateEmail(email)) addresses.add(email.toLowerCase());
      }
    };
    const account = page.title?.match(/(?:^|\s[-–—]\s+)([^\s<>()，,:;"]+@[a-z0-9.-]+)\s+[-–—]\s+Gmail\s*$/i);
    if (account) collect(account[1]);
    const selector = '[aria-label*="Google Account" i], [aria-label*="Google 帳戶"], [data-ogsr-up]';
    for (const node of page.querySelectorAll(selector)) {
      collect(node.getAttribute('aria-label'));
      collect(node.getAttribute('data-ogsr-up'));
    }
    for (const node of box?.querySelectorAll('[name="from"], [data-recipient-type="from"]') || []) {
      collect(node.value, fromAddresses);
      collect(node.textContent, fromAddresses);
      collect(node.getAttribute('aria-label'), fromAddresses);
    }
    const [loginEmail] = loginAddresses;
    if (loginAddresses.size !== 1 || !helper.matchesExpectedGmailAccount(loginEmail, rule) ||
        [...fromAddresses].some(addr => !helper.matchesExpectedGmailAccount(addr, rule))) {
      throw new Error('無法確認唯一 Gmail 登入帳號或與預期設定（' + rule + '）不符，已中止建立草稿。');
    }
  }

  function driveLinksIn(root) {
    return [...root.querySelectorAll('a[href]')].filter(link => {
      try {
        const hostname = new URL(link.getAttribute('href') || link.href, location.href).hostname.toLowerCase();
        return hostname === 'drive.google.com' || hostname.endsWith('.drive.google.com');
      } catch {
        return false;
      }
    });
  }

  function driveLinks(body) {
    const counts = new Map();
    for (const link of driveLinksIn(body)) {
      const href = link.href;
      counts.set(href, (counts.get(href) ?? 0) + 1);
    }
    return counts;
  }

  function checkDrive(page, box, body, originalLinks) {
    const prompt = /超過\s*25\s*MB|exceeds?\s+(?:the\s+)?25\s*MB|透過\s*Google\s*雲端硬碟傳送|改用\s*Google\s*雲端硬碟|以\s*Google\s*雲端硬碟連結傳送|sent\s+via\s+Google\s+Drive|send\s+(?:it\s+)?via\s+Google\s+Drive|Google\s*雲端硬碟.*(?:需要存取權|共用|權限)|(?:需要存取權|共用檔案|開啟連結共用).*Google\s*雲端硬碟|Google\s*Drive.*(?:Share\s+with|Anyone\s+with\s+the\s+link|need\s+access|access\s+permission)|(?:Share\s+with|Anyone\s+with\s+the\s+link).*Google\s*Drive/i;
    const dialogs = page.querySelectorAll('[role="dialog"], [role="alertdialog"]');
    const notices = box.querySelectorAll('[role="alert"], [role="status"], [aria-live], .aT, .vI, .dL, .aQA');
    const excluded = [bodySelector, subjectSelector, signatureSelector, fileSelector, chipSelector].join(', ');
    const hasPrompt = [...notices].some(notice => {
      if (notice === body || body.contains(notice) || notice.closest(excluded)) return false;
      const copy = notice.cloneNode(true);
      for (const node of copy.querySelectorAll(excluded)) node.remove();
      return prompt.test(copy.textContent);
    });
    if ([...dialogs].some(dialog => dialog !== box &&
        !dialog.querySelector(subjectSelector) && !dialog.querySelector(bodySelector) &&
        (prompt.test(dialog.innerText || dialog.textContent) || driveLinksIn(dialog).length)) ||
        hasPrompt ||
        driveLinksIn(box).some(link => !body.contains(link)) ||
        [...driveLinks(body)].some(([href, count]) => count > (originalLinks.get(href) ?? 0))) {
      throw new Error('偵測到 Google Drive 連結或分享權限要求，已停止操作。系統不會自動開放分享權限，請於 Gmail 手動確認。');
    }
  }

  function attachmentsReady(box, files, page, body, originalLinks) {
    checkDrive(page, box, body, originalLinks);
    if (/上傳失敗|上傳錯誤|附件錯誤|附件失敗|upload error|attachment error|error (?:uploading|attaching)|無法(?:上傳|附加)|upload failed|failed to (?:upload|attach)|couldn.t attach/i.test(box.innerText)) {
      throw new Error(attachmentError);
    }
    if (box.querySelector('[role="progressbar"], [aria-busy="true"], [aria-label*="上傳中"], [aria-label*="Uploading" i]')) return false;
    const controls = box.querySelectorAll(removeSelector);
    const fileNodes = box.querySelectorAll(fileSelector);
    if (controls.length !== files.length || fileNodes.length !== files.length) return false;
    const attachmentRowSelector = '[role="listitem"], [data-attachment-id], .vI, .dL, .aQA, tr, li';
    const matched = new Set();
    for (const node of fileNodes) {
      let button = node;
      if (![...controls].includes(node)) {
        const row = node.closest?.(attachmentRowSelector);
        if (!row || row === box || !box.contains(row)) return false;
        const names = [...fileNodes].filter(other => row.contains(other));
        const buttons = [...controls].filter(control => row.contains(control));
        if (names.length !== 1 || names[0] !== node || buttons.length !== 1) return false;
        button = buttons[0];
      }
      if (matched.has(button)) return false;
      matched.add(button);
    }
    const mounted = box.querySelector('input[name="attach"]')?.files;
    if (mounted?.length && mounted.length !== files.length) return false;
    const names = [...fileNodes]
      .map(el => el.getAttribute('data-filename') || el.getAttribute('download') || el.textContent.trim());
    if (names.length !== files.length) return false;
    return files.every(file => {
      const index = names.indexOf(file.name);
      if (index < 0) return false;
      names.splice(index, 1);
      return true;
    });
  }

  const CHUNK_RAW_BYTES = 12 * 1024 * 1024;
  const chunkLimit = CHUNK_RAW_BYTES / 3 * 4;
  const pendingChunks = new Map();

  function clearChunks(id) {
    if (!pendingChunks.has(id)) return;
    clearTimeout(pendingChunks.get(id).timer);
    pendingChunks.delete(id);
  }

  function storeChunk({ composeId, index, chunkIndex, totalChunks, data, accountIndex }) {
    if (typeof composeId !== 'string' || !composeId || composeId.length > 128 ||
        !Number.isSafeInteger(index) || index < 0 || index >= 1024 ||
        !Number.isSafeInteger(totalChunks) || totalChunks < 1 || totalChunks > 5 ||
        !Number.isSafeInteger(chunkIndex) || chunkIndex < 0 || chunkIndex >= totalChunks ||
        typeof data !== 'string' || data.length > chunkLimit ||
        (chunkIndex < totalChunks - 1 && data.length !== chunkLimit)) {
      throw new Error('Gmail 附件分段格式錯誤。');
    }
    let batch = pendingChunks.get(composeId);
    if (!batch) {
      if (pendingChunks.size) throw new Error('Gmail 正在接收其他附件。');
      batch = { accountIndex, files: new Map(), length: 0 };
      pendingChunks.set(composeId, batch);
    }
    const file = batch.files.get(index) ?? { totalChunks, parts: [] };
    if (batch.accountIndex !== accountIndex || file.totalChunks !== totalChunks ||
        chunkIndex !== file.parts.length || batch.length + data.length > 70 * 1024 * 1024) {
      throw new Error('Gmail 附件分段順序或大小錯誤。');
    }
    batch.files.set(index, file);
    file.parts.push(data);
    batch.length += data.length;
    clearTimeout(batch.timer);
    batch.timer = setTimeout(() => clearChunks(composeId), 60000);
  }

  function restoreAttachments(payload) {
    const batch = pendingChunks.get(payload.composeId);
    clearChunks(payload.composeId);
    const files = payload.attachments.map((item, index) => {
      if (!item.chunked) return item;
      const file = batch?.files.get(index);
      if (!file || batch.accountIndex !== payload.accountIndex || file.totalChunks !== item.totalChunks ||
          file.parts.length !== item.totalChunks || item.base64 !== undefined) {
        throw new Error('Gmail 附件分段不完整。');
      }
      batch.files.delete(index);
      return { ...item, base64: file.parts.join('') };
    });
    if (batch?.files.size) throw new Error('Gmail 附件分段不符。');
    return files;
  }

  async function compose(payload, page = document, operation = {}) {
    const { sessionToken, draftVersion } = payload;
    const rule = helper.normalizeExpectedGmailAccount(payload.expectedAccount ?? '');
    const accountIndex = helper.normalizeAccountIndex(payload.accountIndex);
    const maxBytes = payload.maxBytes ?? helper.maxBytes;
    const sendMode = helper.normalizeSendMode(payload.sendMode);
    if (maxBytes !== helper.maxBytesForMb(maxBytes / 1024 ** 2)) throw new Error('附件上限錯誤。');
    const checkActive = () => {
      if (operation.aborted) throw new Error('Gmail 草稿已更新，已中止帶入。');
    };
    async function ensureActive(check = checkDraftState) {
      checkActive();
      check();
      if (sessionToken && globalThis.chrome?.runtime?.sendMessage) {
        const result = await chrome.runtime.sendMessage({
          type: 'VERIFY_GMAIL_COMPOSE', sessionToken, expectedVersion: draftVersion, expectedAccount: rule, accountIndex, maxBytes
        });
        if (!result?.ok) throw new Error(result?.error || 'Gmail 工作階段已失效。');
      }
      checkActive();
      check();
    }
    const checkPage = () => checkAccount(page, null, rule, accountIndex);
    const { recipients, title, html, newTab } = payload;
    if (!Array.isArray(payload.attachments)) throw new Error('Gmail 草稿資料格式錯誤。');
    const attachments = restoreAttachments(payload);
    if (!Array.isArray(recipients) || !recipients.length || !recipients.every(helper.validateEmail) ||
        typeof title !== 'string' || !title.trim() || /[\x00-\x1f\x7f]/.test(title) ||
        typeof html !== 'string') throw new Error('Gmail 草稿資料格式錯誤。');
    helper.checkSendSize(attachments, maxBytes, sendMode, rule);
    await ensureActive(checkPage);
    const template = page.createElement('template');
    template.innerHTML = helper.sanitizeHtml(html);
    if (!template.content.textContent.replace(/[\u200b-\u200d]/g, '').trim()) throw new Error('請輸入郵件內文。');
    const files = attachments.map(item => {
      const { name, base64 } = helper.validateHelperReadResponse({ ...item, ok: true }, item.name, maxBytes);
      return new File([Uint8Array.from(atob(base64), char => char.charCodeAt(0))], name);
    });

    const subjects = () => [...page.querySelectorAll(subjectSelector)];
    const previous = new Set(subjects());
    const candidateSubjects = () => subjects().filter(field =>
      (newTab === true || !previous.has(field)) && visible(field));
    const opened = () => {
      const candidates = candidateSubjects();
      if (candidates.length > 1) throw new Error('偵測到多個 Gmail 撰寫視窗。');
      return candidates[0];
    };
    const openedBeforeClick = () => {
      const field = opened();
      if (field && newTab !== true) throw new Error('偵測到其他 Gmail 撰寫視窗，已中止帶入。');
      return field;
    };
    const start = Date.now();
    const ready = await waitFor(() => {
      checkActive();
      checkPage();
      if (openedBeforeClick()) return true;
      // Give the compose URL time to open its own dialog before clicking.
      if (newTab && Date.now() - start < 2500) return false;
      return composeButton(page);
    }, '找不到 Gmail 撰寫按鈕，請確認已登入。', !newTab);
    if (!ready) {
      await ensureActive(checkPage);
      if (!openedBeforeClick() && !composeButton(page)) return { retryNewTab: true };
      throw new Error('Gmail 撰寫視窗已變更，請重試。');
    }
    if (ready !== true) {
      await ensureActive(checkPage);
      if (!openedBeforeClick()) {
        if (composeButton(page) !== ready) throw new Error('Gmail 撰寫按鈕已變更，請重試。');
        ready.click();
      }
    }
    const subject = await waitFor(opened, 'Gmail 撰寫視窗尚未開啟，請確認已登入。');
    const box = subject.closest('[role="dialog"]');
    if (!box) throw new Error('無法辨識 Gmail 撰寫視窗。');
    const body = await waitFor(() => box.querySelector(bodySelector), '找不到 Gmail 郵件內文欄位。');
    function checkTarget() {
      checkActive();
      checkAccount(page, box, rule, accountIndex);
      const candidates = candidateSubjects();
      if (candidates.length !== 1 || candidates[0] !== subject) throw new Error('Gmail 撰寫視窗已變更。');
      if (!box.isConnected || !subject.isConnected || !body.isConnected ||
          !box.contains(subject) || !box.contains(body)) throw new Error('Gmail 撰寫視窗已變更。');
    }
    const findTo = () => {
      checkTarget();
      return toField(box);
    };
    const missingTo = '找不到 Gmail 收件人欄位。';
    let expanded = false;
    operation.stage = '檢查撰寫視窗';
    const initial = await waitFor(() => {
      const target = findTo();
      if (target || expanded) return target;
      const controls = [...box.querySelectorAll('label, [role="button"], [role="rowheader"], [aria-label], div, span')]
        .filter(node => !node.matches('input, textarea') && !hasVisibleRecipientContent(node) &&
          !isAuxiliary(node) && !node.closest?.(senderSelector + ', ' + bodySelector + ', ' + chipSelector + ', a, [role="link"]') &&
          !hasCopyAttribute(node) &&
          /^(?:收件者|To)[:：]?$/i.test((node.getAttribute('aria-label') || node.textContent).trim()) &&
          visible(node));
      const innermost = controls.filter(node => !controls.some(other => other !== node && node.contains?.(other)));
      if (innermost.length === 1) {
        const control = innermost[0];
        const collapsed = control.closest?.('.aoD.hl');
        const trigger = collapsed && box.contains(collapsed) && visible(collapsed) && !hasVisibleRecipientContent(collapsed)
          ? collapsed : control;
        expanded = true;
        trigger.click();
      }
      return null;
    }, missingTo);
    const hasResidue = pending => [...box.querySelectorAll('input, textarea')].some(input => {
      if (!input.value || input === subject || input === pending || ['hidden', 'file', 'search'].includes(input.type) ||
          input.name === 'from' || input.getAttribute('data-recipient-type') === 'from' ||
          isAuxiliary(input) || input.closest?.(senderSelector)) return false;
      const label = input.getAttribute('aria-label') || '';
      if (/搜尋|\bsearch\b|自動完成|autocomplete/i.test(label)) return false;
      if (hasCopyAttribute(input) || input.closest?.(copySelector)) return true;
      const recipient = input.matches?.(recipientSelector) || input.closest?.(toSelector);
      return Boolean(recipient && (!input.getClientRects || visible(input)));
    });
    const existing = subject.value ? '主旨' :
      initial.input.value || hasResidue() || recipientChips(box, body, initial).size ? '收件人' :
      hasBodyContent(body) ? '內文' :
      box.querySelector(attachmentSelector) || box.querySelector('input[name="attach"]')?.files?.length ? '附件' : '';
    if (existing) throw new Error('撰寫視窗已有草稿，請重新帶入。偵測到既有' + existing + '。');
    const expected = new Set();
    let subjectWritten = false;
    let writtenBodyHtml;
    function checkDraftState(pendingInput, waiting = false) {
      checkTarget();
      const target = toField(box);
      const chips = recipientChips(box, body, target);
      const actual = target ? toAddresses(target.row, chips) : [];
      for (const chip of chips.keys()) rejectCopyChip(chip, box);
      if (chips.size !== actual.length || actual.length > expected.size ||
          new Set(actual).size !== actual.length || actual.some(address => !expected.has(address)) ||
          (!waiting && actual.length !== expected.size) ||
          hasResidue(pendingInput)) {
        throw new Error('Gmail 草稿內容已變更，請確認收件人欄位。');
      }
      if (subject.value !== (subjectWritten ? title : '')) {
        throw new Error('Gmail 草稿內容已變更，請確認主旨。');
      }
      if (writtenBodyHtml === undefined ? hasBodyContent(body) :
          !hasBodyContent(body) || body.innerHTML !== writtenBodyHtml) {
        throw new Error('Gmail 草稿內容已變更，請確認內文及簽名檔。');
      }
      return actual.length === expected.size;
    }
    operation.stage = '填入收件人';
    for (const email of recipients) {
      const { input } = await waitFor(findTo, missingTo);
      const checkInput = () => {
        checkTarget();
        if (!input.isConnected || !box.contains(input) || toField(box)?.input !== input) throw new Error('Gmail 收件輸入欄已移出撰寫視窗。');
      };
      await ensureActive(() => { checkInput(); checkDraftState(); });
      expected.add(email.toLowerCase());
      setValue(input, email, () => { checkInput(); checkDraftState(input, true); });
      checkTarget();
      for (const type of ['keydown', 'keypress', 'keyup']) {
        if (!input.isConnected || toField(box)?.input !== input || !input.value) break;
        if (input.value.toLowerCase() !== email.toLowerCase()) throw new Error('Gmail 收件人輸入值已變更。');
        input.dispatchEvent(new KeyboardEvent(type, { key: 'Enter', code: 'Enter', keyCode: 13,
          which: 13, bubbles: true, cancelable: true }));
        checkTarget();
      }
      if (input.isConnected && box.contains(input) && toField(box)?.input === input) input.blur();
      await waitFor(() => {
        const target = findTo();
        if (!target) return false;
        const ready = checkDraftState(target.input, true);
        return ready && !target.input.value;
      }, input.isConnected ? 'Gmail 未確認收件人，請檢查撰寫視窗。' :
        'Gmail 收件輸入欄已移出撰寫視窗，未能確認收件人。');
    }
    operation.stage = '填入主旨';
    await ensureActive();
    setValue(subject, title, written => {
      subjectWritten = written === true;
      checkDraftState();
    });
    operation.stage = '填入內文';
    await ensureActive();
    body.focus();
    checkDraftState();
    const signature = body.querySelector(signatureSelector);
    if (signature) body.prepend(template.content);
    else body.replaceChildren(template.content);
    writtenBodyHtml = body.innerHTML;
    const originalLinks = driveLinks(body);
    body.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText' }));
    checkDraftState();
    if (files.length) {
      operation.stage = '掛載附件';
      const transfer = new DataTransfer();
      for (const file of files) transfer.items.add(file);
      await ensureActive();
      checkDrive(page, box, body, originalLinks);
      const input = box.querySelector('input[type="file"][name="Filedata"]:not([accept*="image"])') ||
        box.querySelector('input[type="file"][name="attach"]:not([accept*="image"])');
      if (input) {
        if (!input.isConnected || !box.contains(input)) throw new Error('Gmail 附件欄位已移出撰寫視窗。');
        input.files = transfer.files;
        input.dispatchEvent(new Event('change', { bubbles: true }));
      } else {
        body.dispatchEvent(new DragEvent('drop', { dataTransfer: transfer, bubbles: true, cancelable: true }));
      }
      let readySince;
      await waitFor(() => {
        checkDraftState();
        if (!attachmentsReady(box, files, page, body, originalLinks)) {
          readySince = undefined;
          return false;
        }
        const now = Date.now();
        readySince ??= now;
        return now - readySince >= 300;
      }, attachmentError);
    }
    await ensureActive();
    checkTarget();
    checkDrive(page, box, body, originalLinks);
    if (files.length && !attachmentsReady(box, files, page, body, originalLinks)) throw new Error(attachmentError);
    operation.stage = '確認傳送';
    const auto = sendMode === 'auto';
    const button = auto ? sendButton(box) : null;
    if (auto && !button) throw new Error('無法確認唯一可用的傳送按鈕，請手動確認。');
    if (auto || payload.composeId) {
      const hadOtherCompose = [...previous].some(field => field !== subject);
      return watchSend(page, box, operation, payload, accountIndex, button, subject, hadOtherCompose);
    }
    return { sent: false };
  }

  function visible(node) {
    return node.isConnected !== false && node.getClientRects().length > 0 &&
      !node.closest?.('[hidden], [aria-hidden="true"], [inert]') &&
      globalThis.getComputedStyle?.(node).visibility !== 'hidden';
  }

  function composeButton(page) {
    const selector = '[gh="cm"], .T-I.T-I-KE.L3, button, [role="button"]';
    const label = /^(?:撰寫|寫信|Compose)(?:\s*[(（]c[)）])?$/i;
    const eligible = node => {
      if (!visible(node) || node.disabled ||
          node.closest('[disabled], [aria-disabled="true"], [role="dialog"], [role="menu"], [role="main"], [contenteditable="true"]')) return false;
      return true;
    };
    const matches = [...page.querySelectorAll('[gh="cm"], .T-I.T-I-KE.L3')].filter(eligible);
    if (!matches.length) {
      for (const node of page.querySelectorAll('button, [role="button"]')) {
        if (!eligible(node) || !node.closest('[role="navigation"], nav, .aeN, .aic, .z0')) continue;
        const aria = node.getAttribute('aria-label')?.trim();
        const text = (node.innerText || node.textContent || '').trim();
        if (label.test(aria || text || node.getAttribute('data-tooltip')?.trim())) matches.push(node);
      }
    }
    if (matches.length > 1) throw new Error('偵測到多個 Gmail 撰寫按鈕，請確認頁面。');
    return matches[0];
  }

  function sendButton(box) {
    const buttons = [...box.querySelectorAll('[role="button"][data-tooltip], [role="button"][aria-label]')];
    const matches = buttons.filter(button => {
      const labels = ['data-tooltip', 'aria-label'].map(key => button.getAttribute(key) || '');
      return labels.some(label => /^(?:傳送|Send)(?:\s*[（(].*[)）])?$/i.test(label.trim())) &&
        !labels.some(label => /更多|排定|more|schedule/i.test(label)) &&
        !button.disabled && !button.closest('[disabled], [aria-disabled="true"]') && visible(button);
    });
    return matches.length === 1 ? matches[0] : null;
  }

  function watchSend(page, box, operation, payload, accountIndex, button, subject, hadOtherCompose) {
    const sentSelector = '[role="alert"], [role="status"], [aria-live]';
    const selector = sentSelector + ', [role="alertdialog"], [role="dialog"]';
    const sent = /^(?:郵件已傳送|Message sent)(?:[。.!\s]|$)/i;
    const failure = /撤銷傳送|Sending undone|已捨棄草稿|Draft discarded|傳送失敗|寄送失敗|請輸入有效的收件人|invalid recipient|valid recipient|failed to send|could not send|message not sent|error|錯誤|Google Drive|雲端硬碟|分享權限|共用權限|share with|access permission/i;
    const notices = (query = selector) => [...page.querySelectorAll(query)].filter(node =>
      node !== box && !box.contains(node) && !node.contains?.(box) && visible(node));
    const text = node => (node.innerText || node.textContent || '').trim();
    const undoSelector = '#link_undo, [role="button"], [role="link"], button, a';
    const isUndo = node => node.id === 'link_undo' ||
      [text(node), node.getAttribute('aria-label'), node.getAttribute('data-tooltip')]
        .some(label => /^(?:復原|撤銷|Undo)$/i.test(label?.trim()));
    const closeSelector = '[aria-label*="儲存並關閉"], [aria-label*="Save & close" i], ' +
      '[aria-label*="捨棄草稿"], [aria-label*="Discard draft" i]';
    const previous = new Map();
    let deadline = Date.now() + 6 * 60 * 60 * 1000;
    let startedAt;
    let confirmedAt;
    let undoGoneAt;
    let disconnected = false;
    let timer;
    let observer;
    let finished = false;
    const result = new Promise((resolve, reject) => {
      function finish(error) {
        if (finished) return;
        finished = true;
        clearInterval(timer);
        observer?.disconnect();
        operation.cancel = undefined;
        box.removeEventListener('click', click, true);
        box.removeEventListener('keydown', keydown, true);
        page.removeEventListener('keydown', onEscape, true);
        page.removeEventListener('click', undo, true);
        if (error) reject(error);
        else resolve({ sent: true });
      }
      operation.cancel = () => finish(new Error('已中止 Gmail 寄送確認。'));
      function undo(event) {
        const target = event.target.closest?.(undoSelector);
        if (startedAt !== undefined && target && isUndo(target)) operation.cancel();
      }
      function start() {
        if (startedAt !== undefined) return;
        if (!box.isConnected) return operation.cancel();
        startedAt = Date.now();
        deadline = startedAt + 15000;
        for (const node of notices()) previous.set(node, text(node));
        poll();
      }
      function click(event) {
        if (event.target.closest?.(closeSelector)) return operation.cancel();
        if (sendButton(box)?.contains(event.target)) start();
      }
      function onEscape(event) {
        if (event.key === 'Escape') operation.cancel();
      }
      function keydown(event) {
        if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) start();
      }
      function poll() {
        if (finished) return;
        if (operation.aborted || !helper.isGmailTabForAccount(location.href, accountIndex)) return operation.cancel();
        if (Date.now() >= deadline) return finish(new Error('無法確認 Gmail 已寄出，請檢查寄件備份。'));
        const closed = !box.isConnected;
        if (disconnected && !closed) return operation.cancel();
        if (startedAt !== undefined && !disconnected && Date.now() - startedAt > 2000) return operation.cancel();
        disconnected = closed;
        hadOtherCompose ||= [...page.querySelectorAll(subjectSelector)].some(field => field !== subject);
        if (startedAt === undefined) {
          if (closed) operation.cancel();
          return;
        }
        if (hadOtherCompose) {
          if (!button) return operation.cancel();
          return finish(new Error('偵測到其他撰寫視窗，無法確認寄送結果，請於 Gmail 手動確認'));
        }
        const current = notices();
        if (closed && current.some(node => node.getAttribute('role') === 'dialog' && !node.querySelector?.(subjectSelector))) {
          return finish(new Error('Gmail 出現額外確認視窗，請手動檢查。'));
        }
        if (current.some(node => node.getAttribute('role') === 'alertdialog' || failure.test(text(node)))) {
          return finish(new Error('Gmail 出現錯誤、撤銷、捨棄或 Drive 分享提示，已停止寄送確認。'));
        }
        if (closed && notices(sentSelector).some(node => sent.test(text(node)) && !sent.test(previous.get(node) || ''))) {
          if (confirmedAt === undefined) {
            confirmedAt = Date.now();
            deadline = confirmedAt + 35000;
          }
        }
        if (confirmedAt === undefined) return;
        const undoLink = page.querySelector?.('#link_undo');
        if ((undoLink && visible(undoLink)) || current.some(node =>
            [...(node.querySelectorAll?.(undoSelector) ?? [])].some(control => visible(control) && isUndo(control)))) {
          undoGoneAt = undefined;
          return;
        }
        undoGoneAt ??= Date.now();
        if (Date.now() - undoGoneAt >= 1500) finish();
      }
      page.addEventListener('keydown', onEscape, true);
      page.addEventListener('click', undo, true);
      const root = page.body || page.documentElement;
      if (typeof MutationObserver === 'function' && root) {
        observer = new MutationObserver(records => {
          for (const record of records) {
            for (const node of record.addedNodes) {
              if ((node !== subject && node.matches?.(subjectSelector)) ||
                  [...(node.querySelectorAll?.(subjectSelector) || [])].some(field => field !== subject)) {
                hadOtherCompose = true;
                return;
              }
            }
          }
        });
        observer.observe(root, { childList: true, subtree: true });
      }
      timer = setInterval(poll, 100);
      box.addEventListener('click', click, true);
      if (button) {
        start();
        if (!finished) {
          try {
            button.click();
          } catch (error) {
            finish(error);
          }
        }
      } else {
        box.addEventListener('keydown', keydown, true);
        poll();
      }
    });
    const confirmation = result.then(async () => {
      const response = await chrome.runtime.sendMessage({
        type: 'GMAIL_SENT_CONFIRMED', sessionToken: payload.sessionToken, expectedVersion: payload.draftVersion,
        composeId: payload.composeId, accountIndex
      });
      if (!response?.ok) throw new Error(response?.error || 'Gmail 寄送確認失敗。');
      return { sent: true };
    });
    if (button) return confirmation;
    confirmation.catch(() => {});
    return { sent: false };
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { compose, storeChunk, restoreAttachments };
  } else if (!globalThis.gmailComposeListener) {
    globalThis.gmailComposeListener = true;
    let active;
    let watcher;
    chrome.runtime.onMessage.addListener((message, sender, respond) => {
      if (sender.id !== chrome.runtime.id) return;
      if (message?.type === 'GMAIL_COMPOSE_CHUNK') {
        try {
          if (active || !helper.isGmailTabForAccount(location.href, message.accountIndex)) {
            throw new Error('Gmail 分頁或帳號已變更。');
          }
          storeChunk(message);
          respond({ ok: true });
        } catch (error) {
          clearChunks(message.composeId);
          respond({ ok: false, error: error.message });
        }
        return;
      }
      if (message?.type === 'GMAIL_COMPOSE_ABORT') {
        clearChunks(message.composeId);
        for (const operation of [active, watcher]) {
          if (operation && message.composeId && operation.id === message.composeId) {
            operation.aborted = true;
            operation.cancel?.();
          }
        }
        respond({ ok: true });
        return;
      }
      if (message?.type !== 'GMAIL_COMPOSE') return;
      if (!helper.isGmailTabForAccount(location.href, message.payload?.accountIndex)) {
        clearChunks(message.payload?.composeId);
        respond({ ok: false, error: 'Gmail 已切換帳號，請重新帶入。' });
        return;
      }
      if (active) {
        clearChunks(message.payload?.composeId);
        respond({ ok: false, error: 'Gmail 正在帶入另一封郵件。' });
        return;
      }
      watcher?.cancel?.();
      active = { id: message.payload?.composeId };
      const current = active;
      compose(message.payload, document, current)
        .then(result => {
          if (!result.sent) watcher = active;
          return { ok: true, ...result };
        }, error => {
          const prefix = current.stage ? 'Gmail ' + current.stage + '失敗。' : '';
          const reason = (typeof error === 'string' ? error : error?.message)?.trim();
          return { ok: false, error: prefix + (reason && reason !== prefix ? reason :
            '無法取得詳細原因，請檢查 Gmail 撰寫視窗後重試。') };
        })
        .finally(() => { clearChunks(message.payload?.composeId); active = undefined; })
        .then(respond);
      return true;
    });
  }
})();
