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
