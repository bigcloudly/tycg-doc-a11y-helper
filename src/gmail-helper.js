var GmailHelper = (() => {
  const controls = /[\x00-\x1f\x7f-\x9f]/;
  const maxBytes = 25 * 1024 * 1024;

  function validateEmail(email) {
    if (typeof email !== 'string' || email.length > 254 || controls.test(email)) return false;
    const [local, domain, extra] = email.split('@');
    if (!domain || extra !== undefined || local.length > 64 ||
        !/^[a-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[a-z0-9!#$%&'*+/=?^_`{|}~-]+)*$/i.test(local)) return false;
    const labels = domain.split('.');
    return labels.length > 1 && !/^\d+$/.test(labels.at(-1)) &&
      labels.every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label));
  }

  function normalizeExpectedGmailAccount(raw) {
    if (typeof raw === 'string' && !raw.trim()) return '';
    if (typeof raw === 'string' && !/[\s\x00-\x1f\x7f]/.test(raw)) {
      if (validateEmail(raw)) return raw.toLowerCase();
      const domain = raw.replace(/^@/, '');
      if (validateEmail('x@' + domain)) return '@' + domain.toLowerCase();
    }
    throw new Error('請輸入有效的預期 Gmail 信箱或網域。');
  }

  function matchesExpectedGmailAccount(actualEmail, expectedRule) {
    if (!expectedRule) return true;
    if (!validateEmail(actualEmail)) return false;
    const actual = actualEmail.toLowerCase();
    return expectedRule.startsWith('@') ? actual.split('@')[1] === expectedRule.slice(1) : actual === expectedRule;
  }

  function parseAdhocEmails(input) {
    if (typeof input !== 'string' || input.length > 128000) throw new Error('臨時收件人資料過長或格式錯誤。');
    const emails = new Set();
    for (const part of input.split(/[,;\r\n]/)) {
      if (controls.test(part)) throw new Error('Email 含有控制字元。');
      const email = part.trim().toLowerCase();
      if (!email) continue;
      if (!validateEmail(email)) throw new Error('請檢查臨時收件人 Email 格式。');
      if (emails.has(email)) throw new Error('臨時收件人 Email 重複。');
      emails.add(email);
    }
    return [...emails];
  }

  function cleanLabel(value, field) {
    if (typeof value !== 'string' || value.length > 80 || controls.test(value)) {
      throw new Error(field + '須為最多 80 字的文字，且不可含控制字元。');
    }
    return value.replace(/[<>\u202a-\u202e\u2066-\u2069]/g, '').trim();
  }

  function parseRecipientsJson(rawText) {
    if (typeof rawText !== 'string' || rawText.length > 1048576) throw new Error('名單 JSON 格式錯誤或過長。');
    let data;
    try { data = JSON.parse(rawText); } catch { throw new Error('無法解析名單 JSON。'); }
    if (data?.version !== 1 || !Array.isArray(data.recipients)) throw new Error('名單須有 version 1 與 recipients 陣列。');
    if (data.recipients.length > 500) throw new Error('名單最多 500 筆。');
    return data.recipients.map((item, index) => {
      if (!validateEmail(item?.email)) throw new Error('第 ' + (index + 1) + ' 筆 Email 格式錯誤。');
      const recipient = { email: item.email.toLowerCase() };
      for (const field of ['name', 'group']) {
        if (item[field] !== undefined) recipient[field] = cleanLabel(item[field], field === 'name' ? '稱呼' : '群組');
      }
      return recipient;
    });
  }

  function mergeRecipients(existingList, incomingList) {
    const merged = new Map();
    for (const item of [...existingList, ...incomingList]) {
      const email = item.email.toLowerCase();
      const recipient = merged.get(email) || { email };
      for (const field of ['name', 'group']) if (item[field]) recipient[field] = item[field];
      merged.set(email, recipient);
    }
    if (merged.size > 500) throw new Error('合併後名單超過 500 筆。');
    return [...merged.values()];
  }

  function isInternalApprovalFile(name, mergedFilename) {
    return typeof name === 'string' && (name.toLowerCase() === mergedFilename?.toLowerCase() ||
      /_(?:批核|公假)\.pdf$/i.test(name));
  }

  function checkTotalAttachmentBytes(files, limit = maxBytes) {
    let total = 0;
    for (const file of files) {
      if (!Number.isSafeInteger(file?.size) || file.size < 0) throw new Error('附件大小格式錯誤。');
      total += file.size;
      if (total > limit) throw new Error('附件合計不可超過 ' + limit / 1024 ** 2 + ' MB。');
    }
    return total;
  }

  function isDefaultGmailAttachment(file, mergedFilename) {
    const name = file?.name;
    return typeof name === 'string' && !isInternalApprovalFile(name, mergedFilename) &&
      !/_舊版\d|本文原檔|無障礙\.html$|轉檔報告|_轉檔結果\.txt$|\.html?$/i.test(name) &&
      /\.(?:pdf|od[stp]|docx?|xlsx?|pptx?|txt|csv|jpe?g|png|webp|gif|zip|rar|7z|rtf|bmp|tiff?|svg|mp[34]|wav|mov|xml)$/i.test(name);
  }

  function checkFilename(name) {
    if (typeof name !== 'string' || !name || name.length > 255 || controls.test(name) ||
        /[<>:"/\\|?*]|\.\.|[. ]$|^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name)) {
      throw new Error('檔名不安全。');
    }
    return name;
  }

  function isImageAttachment(name) {
    return /\.(?:jpe?g|png|webp|gif|bmp)$/i.test(name);
  }

  function canIdentifyTitle(name) {
    return isImageAttachment(name) || /\.(?:pdf|docx|xlsx|odt|ods|pptx|txt)$/i.test(name);
  }

  async function attachmentTitle(file, draft, options = {}) {
    if (!canIdentifyTitle(file.name)) return '';
    const extractor = typeof module !== 'undefined' && module.exports
      ? require('./attachment-title.js') : GuangmingAttachmentTitle;
    if (isImageAttachment(file.name)) {
      if (typeof options.recognizeImage === 'function') {
        try {
          const result = await options.recognizeImage(file);
          const text = typeof result === 'string' ? result : result?.text || result?.lines?.join('\n');
          const title = extractor.extractContentHeading(text);
          if (title) return title;
        } catch {
          // OCR 失敗時改用公文說明配對附件標題。
        }
      }
      return documentAttachmentTitle(file.name, draft);
    }
    const bytes = file.base64 === undefined ? new Uint8Array(await file.arrayBuffer())
      : Uint8Array.from(atob(file.base64), char => char.charCodeAt(0));
    const title = await extractor.extractAttachmentTitleFromBytes(bytes, file.name);
    return title || documentAttachmentTitle(file.name, draft);
  }

  function documentAttachmentTitle(name, draft) {
    const extension = name.match(/\.(?:pdf|docx?|xlsx?|pptx?|odt|ods|odp|txt|csv|jpe?g|png|webp|gif|bmp)$/i);
    if (!extension) return '';
    const number = name.slice(0, -extension[0].length).match(/(?:^|_)(?:ATTACH|附件)(\d+)$/i);
    if (!number || !draft || !Number.isSafeInteger(draft.attachmentCount)) return '';
    const count = draft.attachmentCount;
    const index = Number(number[1]) - 1;
    if (!Number.isInteger(index) || index < 0 || index >= count) return '';
    const text = typeof draft.sourceText === 'string' ? draft.sourceText : '';
    const body = text.trim() || (draft.html || '').replace(/<(?:br|\/p|\/div)\b[^>]*>/gi, '\n')
      .replace(/<[^>]*>/g, '').replace(/&nbsp;/gi, ' ');
    const descriptions = new Set();
    const add = value => {
      const label = value.trim().replace(/^(?:檢附|檢送|附上|附件\s*[0-9０-９]*\s*[：:])\s*/, '');
      const title = label.toLowerCase().endsWith(extension[0].toLowerCase())
        ? label.slice(0, -extension[0].length).trim() : label;
      if (title.length >= 4 && title.length <= 100 && /[\u4e00-\u9fff]/.test(title) &&
          !/[：:。；@]|如主旨|如說明|詳主旨|詳說明|如附件|^請|^詳|^相關資料$/.test(title)) {
        descriptions.add(title);
      }
    };
    for (const part of body.split(/[\n；;。]/)) {
      for (const pair of part.matchAll(/(?:^|[，,、])\s*([^，,、；;()（）]{1,140})[（(]\s*([^()（）]{1,255})\s*[）)]/gi)) {
        if (pair[2].replace(/\s/g, '').toLowerCase() === name.toLowerCase()) add(pair[1]);
      }
      for (const numbered of part.matchAll(/(?:^|[，,、])\s*附件\s*([0-9０-９]+)\s*[：:、.．]\s*([^，,、（(]+)/g)) {
        if (numbered[1].normalize('NFKC') === number[1]) add(numbered[2]);
      }
    }
    if (!descriptions.size && draft.attachmentCount > 1) {
      const normalized = body.replace(/\r\n?/g, '\n').replace(/[０-９]/g, digit => digit.normalize('NFKC'));
      const lists = normalized.matchAll(/(?:附件\s*[：:]|檢附|檢送|附上)\s*([^。；;]+)/g);
      for (const list of lists) {
        const section = list[1].split(/\n\s*(?:主旨|說明|正本|副本|辦法|備註)\s*[：:]/)[0];
        const clean = section.replace(/(?:各\s*)?[1一]\s*份\s*$/, '').trim();
        const numbered = [...clean.matchAll(/(?:^|[\s，,、])([1-9]\d*|[一二三四五六七八九十])[.．、]\s*/g)];
        if (numbered.length) {
          if (numbered.length !== count || !numbered.every((entry, position) =>
            Number(entry[1]) === position + 1 || entry[1] === '一二三四五六七八九十'[position])) continue;
          const entry = numbered[index];
          add(clean.slice(entry.index + entry[0].length, numbered[index + 1]?.index).replace(/[，,、]\s*$/, ''));
        } else {
          const parts = clean.split(/[、，,\n]/).map(value => value.trim()).filter(Boolean);
          const names = parts.length === 1 ? clean.split(/\s*及\s*/) : parts;
          if (names.length === count && names.every(value => value && !/附件|如主旨|如說明/.test(value))) {
            add(names[index]);
          }
        }
      }
      for (const part of normalized.split(/[\n；;。]/)) {
        if (!/、\s*附件\s*\d+/.test(part)) {
          for (const reference of part.matchAll(/([^，,、：:]+?)\s*如附件\s*(\d+)(?=$|[，,、])/g)) {
            if (Number(reference[2]) === index + 1) add(reference[1]);
          }
        }
        const paired = part.match(/(?:^|[：:])([^：:]+?)\s*如附件\s*(\d+(?:\s*、\s*附件\s*\d+)+)$/);
        if (!paired) continue;
        const labels = paired[1].split(/\s*[、，,及]\s*/);
        const ids = paired[2].match(/\d+/g).map(Number);
        if (labels.length === count && ids.length === count && ids.every((id, position) => id === position + 1)) {
          add(labels[index]);
        }
      }
    }
    if (!descriptions.size && draft.attachmentCount === 1 && Number(number[1]) === 1) {
      for (const part of body.split(/[\n；;。]/)) {
        const single = part.match(/^\s*附件\s*[：:]\s*([^，,、（(]+)$/) ||
          part.match(/(?:^|[：:、])\s*([^，,、：:]+?)\s*如附件\s*$/);
        if (single) add(single[1]);
      }
    }
    return descriptions.size === 1 ? descriptions.values().next().value : '';
  }

  function attachmentNames(files, titles) {
    const truncate = (stem, limit) => stem.slice(0, limit).replace(/[\uD800-\uDBFF]$/, '');
    const used = new Set(files.filter((file, index) => !titles[index]).map(file => file.name.toLowerCase()));
    const assigned = new Set();
    return files.map((file, index) => {
      const original = checkFilename(file.name);
      const cleaned = titles[index]?.replace(/[<>:"/\\|?*\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g, '_')
        .replace(/\.{2,}/g, '_');
      let title = truncate(cleaned || '', 70).trim().replace(/[. ]+$/g, '');
      const deviceName = title.split('.')[0].trimEnd();
      if (/^(?:CON|PRN|AUX|NUL|COM[1-9\u00b9\u00b2\u00b3]|LPT[1-9\u00b9\u00b2\u00b3])$/i.test(deviceName)) {
        title = '_' + truncate(title, 69);
      }
      const ext = original.match(/\.[^.]+$/)?.[0] || '';
      const stem = title || original.slice(0, original.length - ext.length);
      let name = title ? stem + ext : original;
      for (let number = 2; assigned.has(name.toLowerCase()) || (title && used.has(name.toLowerCase())); number++) {
        const suffix = '_' + number;
        const limit = 255 - ext.length - suffix.length;
        if (limit < 1) throw new Error('附件副檔名過長，無法加上序號。');
        name = truncate(stem, limit) + suffix + ext;
      }
      assigned.add(name.toLowerCase());
      return checkFilename(name);
    });
  }

  function normalizeFolder(path) {
    if (typeof path !== 'string' || controls.test(path)) throw new Error('存檔路徑格式錯誤。');
    const absolute = path.replace(/\//g, '\\');
    if (!/^[a-z]:\\/i.test(absolute) && !/^\\\\[^\\]+\\[^\\]+/.test(absolute)) {
      throw new Error('請使用完整的公文存檔路徑。');
    }
    const folder = absolute.replace(/\\+$/, '');
    const drive = /^[a-z]:\\/i.test(folder);
    if (/^[a-z]:$/i.test(folder)) return folder;
    if (!drive && !/^\\\\[^\\]+\\[^\\]+(?:\\|$)/.test(folder)) throw new Error('請使用完整的公文存檔路徑。');
    const parts = folder.slice(drive ? 3 : 2).split(/\\+/);
    parts.forEach(checkFilename);
    return (drive ? folder.slice(0, 3) : '\\\\') + parts.join('\\');
  }

  function validateArchiveFolder(rootFolder, archiveFolder, approvedRoot, expectedArchiveName) {
    const root = normalizeFolder(rootFolder);
    const folder = normalizeFolder(archiveFolder);
    if (root !== normalizeFolder(approvedRoot) || folder.slice(0, folder.lastIndexOf('\\')) !== root) {
      throw new Error('公文存檔路徑與核准的根目錄不符。');
    }
    const tail = name => checkFilename(name).replace(/^\d{7}-/, '');
    if (!tail(expectedArchiveName) || tail(folder.split('\\').pop()) !== tail(expectedArchiveName)) {
      throw new Error('公文資料夾名稱不符。');
    }
    return folder;
  }

  function normalizeAndCheckFolderPath(folderPath, fileName) {
    return normalizeFolder(folderPath) + '\\' + checkFilename(fileName);
  }

  function validateHelperListResponse(data, expectedArchiveFolder) {
    if (data?.ok !== true || typeof data.folder !== 'string' || !Array.isArray(data.files)) {
      throw new Error('本機助手資料夾回應格式錯誤。');
    }
    const expected = normalizeFolder(expectedArchiveFolder);
    if (!data.folder && !data.files.length) return { folder: '', files: [] };
    const folder = normalizeFolder(data.folder);
    // The helper can reuse an older folder only for the same root, subject and document number.
    const tail = value => value.replace(/\\\d{7}-([^\\]+)$/, '\\$1');
    if (folder !== expected && !(/\\\d{7}-[^\\]+$/.test(folder) &&
        /\\\d{7}-[^\\]+$/.test(expected) && tail(folder) === tail(expected))) {
      throw new Error('本機助手回傳的資料夾與本次公文不符。');
    }
    const names = new Set();
    for (const file of data.files) {
      normalizeAndCheckFolderPath(folder, file?.name);
      const ext = file.name.match(/\.[^.]+$/)?.[0].toLowerCase() || '';
      if (!Number.isSafeInteger(file.size) || file.size < 0 || file.ext !== ext || names.has(file.name.toLowerCase())) {
        throw new Error('本機助手附件清單格式錯誤。');
      }
      names.add(file.name.toLowerCase());
    }
    return { folder, files: data.files };
  }

  function validateHelperReadResponse(data, expectedFilename, limit = maxBytes) {
    const encoded = data?.base64;
    if (data?.ok !== true || data.name !== checkFilename(expectedFilename) ||
        !Number.isSafeInteger(data.size) || data.size < 0 || data.size > limit ||
        typeof encoded !== 'string' || encoded.length !== Math.ceil(data.size / 3) * 4 ||
        /[^A-Za-z0-9+/=]/.test(encoded)) throw new Error('本機助手檔案回應格式錯誤。');
    try {
      const bytes = atob(encoded);
      if (bytes.length !== data.size || btoa(bytes) !== encoded) throw new Error();
    } catch { throw new Error('附件 Base64 資料錯誤。'); }
    return { name: data.name, base64: encoded, size: data.size };
  }

  function validateAccountIndex(index) {
    return ['number', 'string'].includes(typeof index) && /^\d+$/.test(String(index)) && Number.isSafeInteger(Number(index));
  }

  function normalizeNumber(raw, fallback, min, max) {
    if (raw != null && !['string', 'number'].includes(typeof raw)) throw new Error('整數格式錯誤。');
    const value = String(raw ?? '').trim() || String(fallback);
    if (!/^\d+$/.test(value) || Number(value) < min || Number(value) > max) {
      throw new Error('\u8acb\u8f38\u5165 ' + min + '\u2013' + max + ' \u7684\u6574\u6578\u3002');
    }
    return Number(value);
  }

  function normalizeAccountIndex(raw) {
    return String(normalizeNumber(raw, 0, 0, 99));
  }

  function normalizeMaxAttachmentMb(raw) {
    return normalizeNumber(raw, 25, 1, 50);
  }

  function normalizeSendMode(raw) {
    if (raw != null && typeof raw !== 'string') throw new Error('Gmail 寄送模式錯誤。');
    const mode = String(raw ?? '').trim() || 'draft';
    if (!['draft', 'auto'].includes(mode)) throw new Error('Gmail \u5bc4\u9001\u6a21\u5f0f\u932f\u8aa4\u3002');
    return mode;
  }

  function maxBytesForMb(mb) {
    return normalizeMaxAttachmentMb(mb) * 1024 ** 2;
  }

  function estimateMimeBytes(rawBytes) {
    return Math.ceil(rawBytes / 3) * 4;
  }

  function checkSendSize(files, limit, mode, rule) {
    const total = checkTotalAttachmentBytes(files, limit);
    if (mode !== 'auto') return;
    if (!rule) throw new Error('\u8acb\u5148\u81f3\u8a2d\u5b9a\u9801\u586b\u5beb\u9810\u671f\u5bc4\u4ef6\u5e33\u865f\uff0f\u7db2\u57df\u6216\u53d6\u6d88\u52fe\u9078\u81ea\u52d5\u5bc4\u51fa\u3002');
    if (estimateMimeBytes(total) > limit) throw new Error('MIME \u4f30\u7b97\u8d85\u9650\uff0c\u8acb\u6539\u7528\u505c\u7559\u64b0\u5beb\u8996\u7a97\u6216\u7cbe\u7c21\u9644\u4ef6\u3002');
  }

  function defaultGmailUrl(url, path, index = '0') {
    if (typeof url !== 'string') return false;
    try {
      const parsed = new URL(url);
      if (parsed.origin !== 'https://mail.google.com' || parsed.pathname !== path ||
          parsed.username || parsed.password) return false;
      const query = parsed.hash.indexOf('?');
      for (const params of [parsed.searchParams, new URLSearchParams(query < 0 ? '' : parsed.hash.slice(query + 1))]) {
        for (const [key, value] of params) {
          const name = key.toLowerCase();
          if (['email', 'user', 'account', 'delegated'].includes(name) ||
              (['authuser', 'u'].includes(name) && value !== index)) return false;
        }
      }
      return true;
    } catch {
      return false;
    }
  }

  function isGmailTabForAccount(url, accountIndex = 0) {
    try {
      const index = normalizeAccountIndex(accountIndex);
      return defaultGmailUrl(url, '/mail/u/' + index + '/', index);
    } catch {
      return false;
    }
  }

  function isDefaultGmailTab(url) {
    return isGmailTabForAccount(url, 0);
  }

  function isDefaultInboxAlias(url) {
    return defaultGmailUrl(url, '/mail/');
  }

  function buildGmailComposeUrl(accountIndex = 0) {
    return 'https://mail.google.com/mail/u/' + normalizeAccountIndex(accountIndex) + '/#inbox?compose=new';
  }

  function sanitizeHtml(html) {
    const template = document.createElement('template');
    template.innerHTML = html;
    const allowed = new Set('P BR H1 H2 H3 H4 H5 H6 UL OL LI STRONG B EM I U A TABLE CAPTION THEAD TBODY TFOOT TR TH TD BLOCKQUOTE DIV SPAN'.split(' '));
    for (const el of template.content.querySelectorAll('*')) {
      if (!allowed.has(el.tagName)) {
        if (/^(SCRIPT|STYLE|IFRAME|OBJECT|SVG|MATH|TEMPLATE|FORM)$/.test(el.tagName)) el.remove();
        else el.replaceWith(...el.childNodes);
        continue;
      }
      const href = el.getAttribute('href');
      for (const attr of [...el.attributes]) el.removeAttribute(attr.name);
      if (el.tagName === 'A' && href) {
        try {
          const url = new URL(href);
          if (['http:', 'https:', 'mailto:', 'tel:'].includes(url.protocol)) el.setAttribute('href', url.href);
        } catch {}
      }
    }
    return template.innerHTML;
  }

  return { validateEmail, normalizeExpectedGmailAccount, matchesExpectedGmailAccount, parseAdhocEmails, parseRecipientsJson, mergeRecipients, isDefaultGmailAttachment,
    isInternalApprovalFile, checkTotalAttachmentBytes, validateArchiveFolder, isDefaultGmailTab, isDefaultInboxAlias,
    checkFilename, isImageAttachment, canIdentifyTitle, attachmentTitle, documentAttachmentTitle, attachmentNames, normalizeAndCheckFolderPath, validateHelperListResponse, validateHelperReadResponse,
    normalizeAccountIndex, normalizeSendMode, normalizeMaxAttachmentMb, maxBytesForMb, estimateMimeBytes,
    isGmailTabForAccount, checkSendSize, validateAccountIndex, buildGmailComposeUrl, sanitizeHtml, maxBytes };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = GmailHelper;
