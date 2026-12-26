(() => {
  const helper = typeof module !== 'undefined' && module.exports ? require('./gmail-helper.js') : GmailHelper;
  const subjectSelector = 'input[name="subjectbox"]';
  const recipientSelector = 'textarea[name="to"], input[aria-label*="收件者"], input[aria-label*="To" i], input[peoplekit-id], input[aria-label*="Cc" i], input[aria-label*="副本"], input[name="to"], input[name="cc"], input[name="bcc"], textarea[name="cc"], textarea[name="bcc"], ' +
    'input[aria-label*="Bcc" i], input[aria-label*="密件副本"], textarea[aria-label*="Bcc" i], textarea[aria-label*="密件副本"], ' +
    'textarea[aria-label*="Cc" i], textarea[aria-label*="副本"], textarea[aria-label*="To" i], textarea[aria-label*="收件者"]';
  const rowSelector = '[role="row"], tr, [data-recipient-type], [role="group"]';
  const chipSelector = '[email], [data-hovercard-id], [data-email]';
  const removeSelector = '[aria-label*="移除附件"], [aria-label*="Remove attachment" i], [data-tooltip*="移除附件"], [data-tooltip*="Remove attachment" i]';
  const fileSelector = '[download], [data-attachment-id], [data-filename]';
  const attachmentSelector = removeSelector + ', ' + fileSelector;
  const attachmentError = '無法確認 Gmail 是否已掛載所有附件，請至 Gmail 撰寫視窗核對後再手動傳送';
  const bodySelector = 'div[role="textbox"][g_editable="true"], div[aria-label*="郵件內文"], div[aria-label*="Message Body"]';

  async function waitFor(find, message) {
    const deadline = Date.now() + 15000;
    while (Date.now() < deadline) {
      const result = find();
      if (result) return result;
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    throw new Error(message);
  }

  function setValue(field, value, check) {
    field.focus();
    check();
    field.value = value;
    check(true);
    field.dispatchEvent(new InputEvent('input', { bubbles: true, data: value }));
  }

  const copy = /\bbcc\b|\bcc\b|\u526f\u672c|\u5bc6\u4ef6\u526f\u672c/i;
  function hasCopyAttribute(node) {
    return ['name', 'aria-label', 'title', 'data-recipient-type'].some(key =>
      copy.test(node.getAttribute(key) || ''));
  }

  function hasCopyField(row) {
    const labels = 'label, [role="rowheader"], td, [role="button"], button';
    const fields = '[name], [aria-label], [data-recipient-type], [title]';
    return [row, ...row.querySelectorAll(fields + ', ' + labels)]
      .some(node => hasCopyAttribute(node) ||
        (node.matches(labels) && !node.closest(chipSelector) &&
          !node.querySelector(chipSelector) && copy.test(node.textContent)));
  }

  function toField(box) {
    const fields = [];
    for (const input of box.querySelectorAll(recipientSelector)) {
      let row = input.closest(rowSelector) || input.parentElement;
      if (!row || row === box || hasCopyField(row)) continue;
      const labels = [input, row].flatMap(el => ['name', 'aria-label', 'data-recipient-type', 'title']
        .map(key => el.getAttribute(key) || ''));
      const label = row.querySelector('label, [role="rowheader"], td:first-child')?.textContent || '';
      const description = [...labels, label].join(' ');
      if (/bcc|cc|\bfrom\b|副本|寄件者/i.test(description)) continue;
      if (!/收件者|\bto\b/i.test(description)) continue;
      fields.push({ input, row });
    }
    return fields.find(({ input }) => input.matches('input[peoplekit-id]')) || fields[0];
  }

  function rejectCopyChip(chip, box) {
    for (let node = chip; node; node = node.parentElement) {
      if (hasCopyAttribute(node)) {
        throw new Error('Gmail 草稿內容已變更，請確認副本及密件副本收件人。');
      }
      if (node === box) break;
    }
    const group = chip.closest(rowSelector) || chip.parentElement;
    if (group && group !== box && hasCopyField(group)) {
      throw new Error('Gmail 收件人與副本欄位混用。');
    }
  }

  function toAddresses(row) {
    return [...row.querySelectorAll(chipSelector)].map(chip =>
      ['email', 'data-email', 'data-hovercard-id'].map(key => chip.getAttribute(key)?.toLowerCase())
        .find(helper.validateEmail)).filter(Boolean);
  }

  function bodyContent(body) {
    const copy = body.cloneNode(true);
    for (const signature of copy.querySelectorAll('.gmail_signature')) signature.remove();
    return copy;
  }

  function hasBodyContent(body) {
    const copy = bodyContent(body);
    return copy.textContent.replace(/[\u200b-\u200d]/g, '').trim() || copy.querySelector('img, table, hr, a');
  }

  function checkAccount(page, box, rule) {
    if (!helper.isDefaultGmailTab(location.href) ||
        [page, box].some(root => root && [...root.querySelectorAll('input[name="authuser"]')]
          .some(input => input.value && input.value !== '0'))) {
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
    const excluded = [bodySelector, subjectSelector, '.gmail_signature', fileSelector, chipSelector].join(', ');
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

  async function compose(payload, page = document, operation = {}) {
    const { sessionToken, draftVersion } = payload;
    const rule = helper.normalizeExpectedGmailAccount(payload.expectedAccount ?? '');
    const checkActive = () => {
      if (operation.aborted) throw new Error('Gmail 草稿已更新，已中止帶入。');
    };
    async function ensureActive(check = checkDraftState) {
      checkActive();
      check();
      if (sessionToken && globalThis.chrome?.runtime?.sendMessage) {
        const result = await chrome.runtime.sendMessage({
          type: 'VERIFY_GMAIL_COMPOSE', sessionToken, expectedVersion: draftVersion, expectedAccount: rule
        });
        if (!result?.ok) throw new Error(result?.error || 'Gmail 工作階段已失效。');
      }
      checkActive();
      check();
    }
    const checkPage = () => checkAccount(page, null, rule);
    const { recipients, title, html, attachments, newTab } = payload;
    if (!Array.isArray(recipients) || !recipients.length || !recipients.every(helper.validateEmail) ||
        typeof title !== 'string' || !title.trim() || /[\x00-\x1f\x7f]/.test(title) ||
        typeof html !== 'string' || !Array.isArray(attachments)) throw new Error('Gmail 草稿資料格式錯誤。');
    helper.checkTotalAttachmentBytes(attachments);
    await ensureActive(checkPage);
    const template = page.createElement('template');
    template.innerHTML = helper.sanitizeHtml(html);
    if (!template.content.textContent.replace(/[\u200b-\u200d]/g, '').trim()) throw new Error('請輸入郵件內文。');
    const files = attachments.map(item => {
      const { name, base64 } = helper.validateHelperReadResponse({ ...item, ok: true }, item.name);
      return new File([Uint8Array.from(atob(base64), char => char.charCodeAt(0))], name);
    });

    const subjects = () => [...page.querySelectorAll(subjectSelector)];
    const previous = new Set(subjects());
    // The compose URL normally opens a blank window. Some inboxes ignore the hash.
    if (newTab && !previous.size) {
      const deadline = Date.now() + 2500;
      while (!subjects().length && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 100));
    }
    const useOpened = newTab && subjects().length > 0;
    if (!useOpened) {
      const button = await waitFor(() => page.querySelector('[gh="cm"]'), '找不到 Gmail 撰寫按鈕，請確認已登入。');
      await ensureActive(checkPage);
      button.click();
    }
    const candidateSubjects = () => subjects().filter(field =>
      (useOpened || !previous.has(field)) && field.getClientRects().length);
    const subject = await waitFor(() => {
      const candidates = candidateSubjects();
      if (candidates.length > 1) throw new Error('偵測到多個 Gmail 撰寫視窗。');
      return candidates[0];
    }, 'Gmail 撰寫視窗尚未開啟，請確認已登入。');
    const box = subject.closest('[role="dialog"]');
    if (!box) throw new Error('無法辨識 Gmail 撰寫視窗。');
    const body = await waitFor(() => box.querySelector(bodySelector), '找不到 Gmail 郵件內文欄位。');
    function checkTarget() {
      checkActive();
      checkAccount(page, box, rule);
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
    const initial = await waitFor(findTo, missingTo);
    const hasResidue = pending => [...box.querySelectorAll('input, textarea')].some(input =>
      input !== subject && input !== pending && !['hidden', 'file'].includes(input.type) &&
      input.name !== 'from' && input.getAttribute('data-recipient-type') !== 'from' && input.value);
    if (subject.value || initial.input.value || hasBodyContent(body) || box.querySelector(attachmentSelector) ||
        box.querySelector('input[name="attach"]')?.files?.length ||
        hasResidue() ||
        [...box.querySelectorAll(chipSelector)].some(chip => !chip.closest('[data-recipient-type="from"], [name="from"], .gmail_signature'))) {
      throw new Error('撰寫視窗已有草稿，請重新帶入。');
    }
    const expected = new Set();
    let subjectWritten = false;
    let writtenBodyHtml;
    function checkDraftState(pendingInput, waiting = false) {
      checkTarget();
      const target = toField(box);
      const actual = target ? toAddresses(target.row) : [];
      const chips = [...box.querySelectorAll(chipSelector)].filter(chip =>
        !chip.closest('[data-recipient-type="from"], [name="from"], .gmail_signature'));
      for (const chip of chips) rejectCopyChip(chip, box);
      if (chips.length !== actual.length || actual.length > expected.size ||
          new Set(actual).size !== actual.length || actual.some(address => !expected.has(address)) ||
          (!waiting && actual.length !== expected.size) ||
          hasResidue(pendingInput) ||
          subject.value !== (subjectWritten ? title : '') ||
          (writtenBodyHtml === undefined ? hasBodyContent(body) :
            !hasBodyContent(body) || body.innerHTML !== writtenBodyHtml)) {
        throw new Error('Gmail 草稿內容已變更，已中止帶入。');
      }
      return actual.length === expected.size;
    }
    for (const email of recipients) {
      const { input } = await waitFor(findTo, missingTo);
      const checkInput = () => {
        checkTarget();
        if (!input.isConnected || !box.contains(input) || toField(box)?.input !== input) throw new Error('Gmail 收件輸入欄已移出撰寫視窗。');
      };
      await ensureActive(() => { checkInput(); checkDraftState(); });
      setValue(input, email, () => { checkInput(); checkDraftState(input); });
      checkInput();
      for (const type of ['keydown', 'keypress', 'keyup']) {
        input.dispatchEvent(new KeyboardEvent(type, { key: 'Enter', code: 'Enter', keyCode: 13,
          which: 13, bubbles: true, cancelable: true }));
        checkInput();
      }
      input.blur();
      checkInput();
      expected.add(email.toLowerCase());
      await waitFor(() => {
        checkInput();
        const ready = checkDraftState(input, true);
        return ready && !input.value;
      }, 'Gmail 未確認收件人，請檢查撰寫視窗。');
    }
    await ensureActive();
    setValue(subject, title, written => {
      subjectWritten = written === true;
      checkDraftState();
    });
    await ensureActive();
    body.focus();
    checkDraftState();
    const signature = body.querySelector('.gmail_signature');
    if (signature) body.prepend(template.content);
    else body.replaceChildren(template.content);
    writtenBodyHtml = body.innerHTML;
    const originalLinks = driveLinks(body);
    body.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText' }));
    checkDraftState();
    if (!files.length) {
      await ensureActive();
      checkTarget();
      return;
    }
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
    await ensureActive();
    checkTarget();
    if (!attachmentsReady(box, files, page, body, originalLinks)) throw new Error(attachmentError);
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { compose };
  } else if (!globalThis.gmailComposeListener) {
    globalThis.gmailComposeListener = true;
    let active;
    chrome.runtime.onMessage.addListener((message, sender, respond) => {
      if (sender.id !== chrome.runtime.id) return;
      if (message?.type === 'GMAIL_COMPOSE_ABORT') {
        if (active && message.composeId && active.id === message.composeId) active.aborted = true;
        respond({ ok: true });
        return;
      }
      if (message?.type !== 'GMAIL_COMPOSE') return;
      if (!helper.isDefaultGmailTab(location.href)) {
        respond({ ok: false, error: 'Gmail 已切換帳號，請重新帶入。' });
        return;
      }
      if (active) {
        respond({ ok: false, error: 'Gmail 正在帶入另一封郵件。' });
        return;
      }
      active = { id: message.payload?.composeId };
      compose(message.payload, document, active)
        .then(() => ({ ok: true }), error => ({ ok: false, error: error.message }))
        .finally(() => { active = undefined; })
        .then(respond);
      return true;
    });
  }
})();
