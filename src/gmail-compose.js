(() => {
  const helper = typeof module !== 'undefined' && module.exports ? require('./gmail-helper.js') : GmailHelper;
  const subjectSelector = 'input[name="subjectbox"]';
  const recipientSelector = 'textarea[name="to"], input[aria-label*="收件者"], input[aria-label*="To" i], input[peoplekit-id]';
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
    check();
    field.dispatchEvent(new InputEvent('input', { bubbles: true, data: value }));
  }

  function toField(box) {
    const fields = [];
    for (const input of box.querySelectorAll(recipientSelector)) {
      const row = input.closest(rowSelector) || input.parentElement;
      if (!row || row === box) continue;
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

  function toAddresses(row) {
    return [...row.querySelectorAll(chipSelector)].map(chip =>
      ['email', 'data-email', 'data-hovercard-id'].map(key => chip.getAttribute(key)?.toLowerCase())
        .find(helper.validateEmail)).filter(Boolean);
  }

  function hasBodyContent(body) {
    const copy = body.cloneNode(true);
    for (const signature of copy.querySelectorAll('.gmail_signature')) signature.remove();
    return copy.textContent.replace(/[\u200b-\u200d]/g, '').trim() || copy.querySelector('img, table, hr, a');
  }

  function attachmentsReady(box, files) {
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

  async function compose(payload, page = document) {
    const { recipients, title, html, attachments, newTab } = payload;
    if (!Array.isArray(recipients) || !recipients.length || !recipients.every(helper.validateEmail) ||
        typeof title !== 'string' || !title.trim() || /[\x00-\x1f\x7f]/.test(title) ||
        typeof html !== 'string' || !Array.isArray(attachments)) throw new Error('Gmail 草稿資料格式錯誤。');
    helper.checkTotalAttachmentBytes(attachments);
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
      if (!helper.isDefaultGmailTab(location.href)) throw new Error('Gmail 已切換帳號，請重新帶入。');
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
    if (subject.value || initial.input.value || hasBodyContent(body) || box.querySelector(attachmentSelector) ||
        box.querySelector('input[name="attach"]')?.files?.length ||
        [...box.querySelectorAll(recipientSelector)].some(input => input.value) ||
        [...box.querySelectorAll(chipSelector)].some(chip => !chip.closest('[data-recipient-type="from"], [name="from"], .gmail_signature'))) {
      throw new Error('撰寫視窗已有草稿，請重新帶入。');
    }
    const expected = new Set();
    for (const email of recipients) {
      const { input } = await waitFor(findTo, missingTo);
      const checkInput = () => {
        checkTarget();
        if (!input.isConnected || !box.contains(input)) throw new Error('Gmail 收件輸入欄已移出撰寫視窗。');
      };
      checkInput();
      setValue(input, email, checkInput);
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
        const target = findTo();
        if (!target) return false;
        const actual = toAddresses(target.row);
        return actual.length === expected.size && [...expected].every(address => actual.includes(address));
      }, 'Gmail 未確認收件人，請檢查撰寫視窗。');
    }
    checkTarget();
    setValue(subject, title, checkTarget);
    checkTarget();
    body.focus();
    const signature = body.querySelector('.gmail_signature');
    if (signature) body.prepend(template.content);
    else body.replaceChildren(template.content);
    body.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText' }));
    if (files.length) {
      const transfer = new DataTransfer();
      for (const file of files) transfer.items.add(file);
      const input = box.querySelector('input[type="file"][name="Filedata"]:not([accept*="image"])') ||
        box.querySelector('input[type="file"][name="attach"]:not([accept*="image"])');
      checkTarget();
      if (input) {
        input.files = transfer.files;
        input.dispatchEvent(new Event('change', { bubbles: true }));
      } else {
        body.dispatchEvent(new DragEvent('drop', { dataTransfer: transfer, bubbles: true, cancelable: true }));
      }
      let readySince;
      await waitFor(() => {
        checkTarget();
        if (!attachmentsReady(box, files)) {
          readySince = undefined;
          return false;
        }
        const now = Date.now();
        readySince ??= now;
        return now - readySince >= 300;
      }, attachmentError);
      checkTarget();
    }
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { compose };
  } else if (!globalThis.gmailComposeListener) {
    globalThis.gmailComposeListener = true;
    let busy = false;
    chrome.runtime.onMessage.addListener((message, sender, respond) => {
      if (sender.id !== chrome.runtime.id || message?.type !== 'GMAIL_COMPOSE') return;
      if (!helper.isDefaultGmailTab(location.href)) {
        respond({ ok: false, error: 'Gmail 已切換帳號，請重新帶入。' });
        return;
      }
      if (busy) {
        respond({ ok: false, error: 'Gmail 正在帶入另一封郵件。' });
        return;
      }
      busy = true;
      compose(message.payload).then(() => respond({ ok: true }), error => respond({ ok: false, error: error.message }))
        .finally(() => { busy = false; });
      return true;
    });
  }
})();
