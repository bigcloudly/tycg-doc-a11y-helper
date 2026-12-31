const DEFAULT_OPTIONS = {
  downloadFolder: "公文無障礙",
  htmlSuffix: "_無障礙",
  attachmentPrefix: "附件",
  overwriteExisting: false,
  askWhereToSave: false,
  filingLevel: "2",
  filingCaseNo: "1",
  panelVisibility: {}
};

const form = document.getElementById("options-form");
const status = document.getElementById("status");
const visibilityInputs = document.querySelectorAll('#panel-visibility input');

load();

const schoolSite = document.getElementById('school-site-url');
const schoolEntry = document.getElementById('school-entry-url');
const schoolStatus = document.getElementById('school-site-status');
const schoolForm = document.getElementById('school-site-form');
schoolForm.noValidate = true;
const schoolEdited = new Set();
const schoolEditVersion = { announcementSite: 0, announcementEntry: 0 };
const schoolSyncedValue = { announcementSite: undefined, announcementEntry: undefined };
const pendingSelfEcho = { announcementSite: null, announcementEntry: null };
const schoolSyncVersion = { announcementSite: 0, announcementEntry: 0 };
const schoolSynced = new Set();
let schoolStateVersion = 0;
const schoolBaseline = { announcementSite: null, announcementEntry: null };
const schoolFields = { announcementSite: schoolSite, announcementEntry: schoolEntry };
for (const [key, field] of Object.entries(schoolFields)) {
  field.addEventListener('input', () => {
    schoolEdited.add(key);
    schoolEditVersion[key]++;
    schoolStateVersion++;
  });
}

chrome.storage.local.get(['announcementSite', 'announcementEntry']).then(data => {
  for (const [key, field] of Object.entries(schoolFields)) {
    if (schoolSynced.has(key)) continue;
    schoolBaseline[key] = data[key] ?? '';
    if (!schoolEdited.has(key)) field.value = schoolBaseline[key];
  }
});
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local') return;
  if (changes.announcementSite || changes.announcementEntry) schoolStateVersion++;
  for (const [key, field] of Object.entries(schoolFields)) {
    if (!changes[key]) continue;
    schoolSyncVersion[key]++;
    const nextVal = changes[key].newValue ?? '';
    schoolBaseline[key] = nextVal;
    const isSelfEcho = pendingSelfEcho[key] !== null && nextVal === pendingSelfEcho[key];
    pendingSelfEcho[key] = null;
    schoolSyncedValue[key] = nextVal;
    schoolSynced.add(key);
    if (schoolEdited.has(key)) {
      if (isSelfEcho) continue;
      schoolStatus.textContent = '設定已在其他分頁更新，已保留您目前未儲存的輸入內容。';
      continue;
    }
    field.value = nextVal;
  }
});

document.getElementById('school-site-login').addEventListener('click', async () => {
  try {
    const site = SchoolSiteHelper.parseSchoolSiteUrl(schoolSite.value);
    await chrome.tabs.create({ url: site.href });
    schoolStatus.textContent = '已開啟學校網站，請登入後開啟新增公告、複製完整網址貼回第二欄，再按「儲存並授權學校網站」。';
  } catch (error) {
    schoolStatus.textContent = error.message;
  }
});

schoolForm.addEventListener('submit', async event => {
  event.preventDefault();
  try {
    const { site, entry } = SchoolSiteHelper.parseAnnouncementEntryUrl(schoolSite.value, schoolEntry.value);
    const submitVersion = schoolStateVersion;
    const originPattern = `${site.origin}/*`;
    const permissions = chrome.permissions;
    const granted = permissions?.request
      ? Boolean(await permissions.request({ origins: [originPattern] }))
      : false;
    if (submitVersion !== schoolStateVersion) {
      schoolStatus.textContent = '設定已在其他分頁更新，請確認目前網址後再按一次儲存。';
      return;
    }
    const expectedBaseline = { ...schoolBaseline };
    const normalized = { announcementSite: site.href, announcementEntry: entry.href };
    const savedVersions = { ...schoolEditVersion };
    const runSchoolSave = async () => {
      const current = await chrome.storage.local.get(['announcementSite', 'announcementEntry']);
      if (submitVersion !== schoolStateVersion) return;
      const baselineMoved = Object.keys(schoolFields).some(key =>
        expectedBaseline[key] !== null && (current[key] ?? '') !== expectedBaseline[key]);
      if (baselineMoved) {
        for (const [key, field] of Object.entries(schoolFields)) {
          schoolBaseline[key] = current[key] ?? '';
          if (!schoolEdited.has(key)) field.value = schoolBaseline[key];
        }
        schoolStatus.textContent = '設定已在其他分頁更新，請確認目前網址後再按一次儲存。';
        return;
      }
      for (const key of Object.keys(schoolFields)) pendingSelfEcho[key] = normalized[key];
      await chrome.storage.local.set(normalized);
      if (current.announcementEntry && current.announcementEntry !== entry.href) {
        const clean = async () => {
          const { announcementLastChoices } = await chrome.storage.local.get({ announcementLastChoices: {} });
          if (!announcementLastChoices || !Object.hasOwn(announcementLastChoices, site.origin)) return;
          const next = { ...announcementLastChoices };
          delete next[site.origin];
          await chrome.storage.local.set({ announcementLastChoices: next });
        };
        if (typeof navigator !== 'undefined' && navigator.locks?.request) {
          await navigator.locks.request('announcementLastChoices', clean);
        } else {
          await clean();
        }
      }
      const readSyncVersions = { ...schoolSyncVersion };
      const latest = await chrome.storage.local.get(Object.keys(schoolFields));
      const resolvedValue = key => (schoolSyncVersion[key] !== readSyncVersions[key]
        ? schoolSyncedValue[key]
        : (latest[key] ?? ''));
      const conflicted = Object.keys(schoolFields).some(key => resolvedValue(key) !== normalized[key]);
      for (const [key, field] of Object.entries(schoolFields)) {
        schoolBaseline[key] = resolvedValue(key);
        if (schoolEditVersion[key] === savedVersions[key]) {
          field.value = resolvedValue(key);
          schoolEdited.delete(key);
        }
      }
      if (conflicted) {
        schoolStatus.textContent = '設定已在其他分頁更新，請確認目前網址。';
        return;
      }
      const editedDuringSave = Object.keys(schoolFields).some(key => schoolEditVersion[key] !== savedVersions[key]);
      if (editedDuringSave) {
        schoolStatus.textContent = '已儲存先前的網址，目前修改尚未儲存，請確認後再按一次儲存。';
        return;
      }
      schoolStatus.textContent = granted
        ? '已儲存並授權學校網站，之後開啟公告頁會自動背景讀取。'
        : '已儲存學校網站網址，但尚未授權網站權限；之後開啟公告頁時可再點讀取授權。';
    };
    if (typeof navigator !== 'undefined' && navigator.locks?.request) {
      await navigator.locks.request('schoolSiteSettings', runSchoolSave);
    } else {
      await runSchoolSave();
    }
  } catch (error) {
    schoolStatus.textContent = error.message;

  }
});

form.addEventListener("submit", async (event) => {
  event.preventDefault();

  const options = {
    downloadFolder: form.downloadFolder.value.trim() || DEFAULT_OPTIONS.downloadFolder,
    htmlSuffix: form.htmlSuffix.value.trim() || DEFAULT_OPTIONS.htmlSuffix,
    attachmentPrefix: form.attachmentPrefix.value.trim() || DEFAULT_OPTIONS.attachmentPrefix,
    overwriteExisting: form.overwriteExisting.checked,
    askWhereToSave: form.askWhereToSave.checked,
    filingLevel: form.filingLevel.value,
    filingCaseNo: form.filingCaseNo.value.trim() || DEFAULT_OPTIONS.filingCaseNo,
    panelVisibility: Object.fromEntries([...visibilityInputs].map(input => [input.name, input.checked]))
  };

  await chrome.storage.sync.set(options);
  status.textContent = "設定已儲存";
});

async function load() {
  const options = await chrome.storage.sync.get(DEFAULT_OPTIONS);
  form.downloadFolder.value = options.downloadFolder;
  form.htmlSuffix.value = options.htmlSuffix;
  form.attachmentPrefix.value = options.attachmentPrefix;
  form.overwriteExisting.checked = Boolean(options.overwriteExisting);
  form.askWhereToSave.checked = Boolean(options.askWhereToSave);
  form.filingLevel.value = options.filingLevel;
  form.filingCaseNo.value = options.filingCaseNo;
  visibilityInputs.forEach(input => { input.checked = options.panelVisibility?.[input.name] !== false; });
}

const recipientForm = document.getElementById('gmail-recipients');
const recipientStatus = document.getElementById('gmail-status');
const recipientList = document.getElementById('gmail-list');
const clearRecipients = document.getElementById('gmail-clear');
const example = JSON.stringify({
  version: 1,
  recipients: [{ name: '範例聯絡人', email: 'user@example.com', group: '範例群組' }]
}, null, 2);
document.getElementById('gmail-example').textContent = example;
document.getElementById('gmail-example-download').href = 'data:application/json;charset=utf-8,' + encodeURIComponent(example);

function renderRecipients(recipients) {
  recipientList.replaceChildren();
  clearRecipients.disabled = !recipients.length;
  for (const item of recipients) {
    const row = document.createElement('div');
    const label = document.createElement('span');
    label.textContent = [item.group, item.name, item.email].filter(Boolean).join(' · ');
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.textContent = '刪除';
    remove.setAttribute('aria-label', '刪除 ' + item.email);
    remove.onclick = () => changeRecipients(list => list.filter(entry => entry.email !== item.email), '已刪除');
    row.append(label, remove);
    recipientList.append(row);
  }
}

async function changeRecipients(update, message) {
  try {
    await navigator.locks.request('gmailRecipients', async () => {
      const { gmailRecipients } = await chrome.storage.local.get({ gmailRecipients: [] });
      const current = GmailHelper.parseRecipientsJson(JSON.stringify({ version: 1, recipients: gmailRecipients }));
      const next = update(current);
      if (message) {
        await chrome.storage.local.set({ gmailRecipients: next });
        recipientStatus.textContent = message + '，目前共 ' + next.length + ' 筆。';
      }
      renderRecipients(next);
    });
  } catch (error) {
    recipientStatus.textContent = error.message;
  }
}

const gmailFields = {
  gmailExpectedAccount: ['gmail-expected-account', '', GmailHelper.normalizeExpectedGmailAccount],
  gmailAccountIndex: ['gmail-account-index', '0', GmailHelper.normalizeAccountIndex],
  gmailSendMode: ['gmail-send-mode', 'draft', GmailHelper.normalizeSendMode],
  gmailMaxAttachmentMb: ['gmail-max-mb', 25, GmailHelper.normalizeMaxAttachmentMb]
};
function displayGmailSettings(settings) {
  for (const [key, [id, fallback]] of Object.entries(gmailFields)) {
    if (key in settings) document.getElementById(id).value = settings[key] ?? fallback;
  }
}
chrome.storage.local.get(Object.keys(gmailFields)).then(displayGmailSettings);
document.getElementById('gmail-account-form').onsubmit = async event => {
  event.preventDefault();
  try {
    const settings = {};
    for (const [key, [id, , normalize]] of Object.entries(gmailFields)) {
      settings[key] = normalize(document.getElementById(id).value);
    }
    await chrome.storage.local.set(settings);
    displayGmailSettings(settings);
    recipientStatus.textContent = '已儲存 Gmail 設定。';
  } catch (error) {
    recipientStatus.textContent = error.message;
  }
};

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local') {
    displayGmailSettings(Object.fromEntries(Object.entries(changes).map(([key, change]) => [key, change.newValue])));
  }
  if (area === 'local' && changes.gmailRecipients) changeRecipients(list => list);
});
changeRecipients(list => list);
recipientForm.addEventListener('submit', event => {
  event.preventDefault();
  const entry = Object.fromEntries(new FormData(recipientForm));
  changeRecipients(list => {
    const incoming = GmailHelper.parseRecipientsJson(JSON.stringify({ version: 1, recipients: [entry] }));
    const next = GmailHelper.mergeRecipients(list, incoming);
    recipientForm.reset();
    return next;
  }, '已新增或更新');
});

document.getElementById('gmail-import').addEventListener('change', async event => {
  const file = event.target.files[0];
  if (!file) return;
  event.target.value = '';
  try {
    if (file.size > 1048576) throw new Error('名單檔案不可超過 1 MB。');
    const incoming = GmailHelper.parseRecipientsJson(await file.text());
    await changeRecipients(list => GmailHelper.mergeRecipients(list, incoming), '已匯入並合併');
  } catch (error) {
    recipientStatus.textContent = error.message;
  }
});

clearRecipients.onclick = () => {
  if (confirm('確定清空全部 Gmail 常用收件名單？')) changeRecipients(() => [], '已清空');
};
