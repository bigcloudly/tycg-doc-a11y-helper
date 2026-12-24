(() => {
  const helper = typeof module !== 'undefined' && module.exports ? require('./gmail-helper.js') : GmailHelper;
  const subjectSelector = 'input[name="subjectbox"]';
  const recipientSelector = 'input[peoplekit-id], textarea[name="to"], input[aria-label*="收件者"], input[aria-label*="To"]';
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

  function setValue(field, value) {
    field.focus();
    field.value = value;
    field.dispatchEvent(new InputEvent('input', { bubbles: true, data: value }));
  }

  async function compose(payload, page = document) {
    const { recipients, title, html, attachments, newTab } = payload;
    if (!Array.isArray(recipients) || !recipients.length || !recipients.every(helper.validateEmail) ||
        typeof title !== 'string' || !title.trim() || /[\x00-\x1f\x7f]/.test(title) ||
        typeof html !== 'string' || !Array.isArray(attachments)) throw new Error('Gmail 草稿資料格式錯誤。');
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
    const subject = await waitFor(() => subjects().reverse().find(field =>
      (useOpened || !previous.has(field)) && field.getClientRects().length), 'Gmail 撰寫視窗尚未開啟，請確認已登入。');
    const box = subject.closest('[role="dialog"]');
    if (!box) throw new Error('無法辨識 Gmail 撰寫視窗。');
    const body = await waitFor(() => box.querySelector(bodySelector), '找不到 Gmail 郵件內文欄位。');
    if (subject.value || box.querySelector('[email], [data-hovercard-id], [data-email]') ||
        box.querySelector(recipientSelector)?.value) {
      throw new Error('撰寫視窗已有草稿，請重新帶入。');
    }
    for (const email of recipients) {
      const input = await waitFor(() => box.querySelector('input[peoplekit-id]') || box.querySelector(recipientSelector),
        '找不到 Gmail 收件人欄位。');
      setValue(input, email);
      for (const type of ['keydown', 'keypress', 'keyup']) {
        input.dispatchEvent(new KeyboardEvent(type, { key: 'Enter', code: 'Enter', keyCode: 13,
          which: 13, bubbles: true, cancelable: true }));
      }
      input.blur();
      await waitFor(() => [...box.querySelectorAll('[email], [data-hovercard-id], [data-email]')].some(chip =>
        ['email', 'data-hovercard-id', 'data-email'].some(key => chip.getAttribute(key)?.toLowerCase() === email.toLowerCase())),
      'Gmail 未確認收件人，請檢查撰寫視窗。');
    }
    setValue(subject, title);
    body.focus();
    body.replaceChildren(template.content);
    body.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText' }));
    if (files.length) {
      const transfer = new DataTransfer();
      for (const file of files) transfer.items.add(file);
      const input = box.querySelector('input[type="file"][name="Filedata"]') || box.querySelector('input[type="file"]');
      if (input) {
        input.files = transfer.files;
        input.dispatchEvent(new Event('change', { bubbles: true }));
      } else {
        body.dispatchEvent(new DragEvent('drop', { dataTransfer: transfer, bubbles: true, cancelable: true }));
      }
    }
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { compose };
  } else if (!globalThis.gmailComposeListener) {
    globalThis.gmailComposeListener = true;
    let busy = false;
    chrome.runtime.onMessage.addListener((message, sender, respond) => {
      if (sender.id !== chrome.runtime.id || message?.type !== 'GMAIL_COMPOSE') return;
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
