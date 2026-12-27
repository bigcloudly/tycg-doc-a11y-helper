const { test } = require('node:test');
const assert = require('node:assert/strict');
const zlib = require('node:zlib');
const api = require('../src/attachment-title.js');

function buildStoreZip(files) {
  const localParts = [];
  const cdParts = [];
  let offset = 0;
  for (const [name, content] of Object.entries(files)) {
    const nameBuf = Buffer.from(name, 'utf8');
    const dataBuf = Buffer.from(content, 'utf8');
    const compBuf = zlib.deflateRawSync(dataBuf);
    const local = Buffer.alloc(30 + nameBuf.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(compBuf.length, 18);
    local.writeUInt32LE(dataBuf.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    nameBuf.copy(local, 30);
    localParts.push(local, compBuf);

    const cd = Buffer.alloc(46 + nameBuf.length);
    cd.writeUInt32LE(0x02014b50, 0);
    cd.writeUInt16LE(20, 4);
    cd.writeUInt16LE(20, 6);
    cd.writeUInt16LE(8, 10);
    cd.writeUInt32LE(compBuf.length, 20);
    cd.writeUInt32LE(dataBuf.length, 24);
    cd.writeUInt16LE(nameBuf.length, 28);
    cd.writeUInt32LE(offset, 42);
    nameBuf.copy(cd, 46);
    cdParts.push(cd);

    offset += local.length + compBuf.length;
  }
  const cdSize = cdParts.reduce((s, b) => s + b.length, 0);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(cdParts.length, 8);
  eocd.writeUInt16LE(cdParts.length, 10);
  eocd.writeUInt32LE(cdSize, 12);
  eocd.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...localParts, ...cdParts, eocd]));
}

test('extracts official letter heading skipping binding margin dots', () => {
  const margin = Array(20).fill('. ').concat(['裝 ', '訂 ', '線 ', '第 1 頁，共 1 頁']).join('\n');
  assert.equal(api.extractContentHeading(margin + '\n桃園市政府 函\n地址：桃園市'), '桃園市政府函');
  assert.equal(api.extractContentHeading(margin + '\n財團法人華碩文教基金會 函\n受文者：桃園市政府'), '財團法人華碩文教基金會函');
});

test('extracts DOCX title in pure JS without Python', async () => {
  const docx = buildStoreZip({
    'word/document.xml': '<w:document><w:body><w:p><w:r><w:t>中小學校長及教師</w:t></w:r><w:r><w:t>專業學習社群實施計畫</w:t></w:r></w:p></w:body></w:document>'
  });
  const title = await api.extractAttachmentTitleFromBytes(docx, 'EXAMPLEORG01_115001_ATTACH1.docx');
  assert.equal(title, '中小學校長及教師專業學習社群實施計畫');
  assert.equal(
    api.buildRenamedAttachmentFilename('EXAMPLEORG01_115001_ATTACH1.docx', title),
    '附件1_中小學校長及教師專業學習社群實施計畫.docx'
  );
});

test('extracts XLSX title in pure JS without Python', async () => {
  const xlsx = buildStoreZip({
    'xl/workbook.xml': '<workbook/>',
    'xl/worksheets/sheet1.xml': '<worksheet><sheetData><row><c t="inlineStr"><is><t>115社群通過名單-基礎</t></is></c></row></sheetData></worksheet>'
  });
  const title = await api.extractAttachmentTitleFromBytes(xlsx, 'EXAMPLEORG01_115001_ATTACH2.xlsx');
  assert.equal(title, '115社群通過名單');
});

test('extracts ODT title in pure JS without Python', async () => {
  const odt = buildStoreZip({
    'content.xml': '<office:document-content><office:body><text:p>桃園市115年度學生資訊教育競賽實施計畫</text:p></office:body></office:document-content>'
  });
  const title = await api.extractAttachmentTitleFromBytes(odt, 'ATTACH3.odt');
  assert.equal(title, '桃園市115年度學生資訊教育競賽實施計畫');
});

test('繁中 PDF 依字型的 ToUnicode 解碼壓縮 CMap 與 TJ 陣列', async () => {
  for (const font of ['F1', "F'1", 'F"1']) await checkFont(font);
});

async function checkFont(font) {
  const { deflateSync } = require('node:zlib');
  const stream = (id, text) => {
    const data = deflateSync(text);
    return Buffer.concat([
      Buffer.from(id + ' 0 obj\n<< /Length ' + data.length + ' /Filter /FlateDecode >>\nstream\n'),
      data, Buffer.from('\nendstream\nendobj\n')
    ]);
  };
  const pdf = Buffer.concat([
    Buffer.from('%PDF-1.7\n1 0 obj\n<< /Font << /' + font + ' 2 0 R /F2 3 0 R >> >>\nendobj\n' +
      '2 0 obj\n<< /Subtype /Type0 /ToUnicode 5 0 R >>\nendobj\n' +
      '3 0 obj\n<< /Subtype /Type0 /ToUnicode 6 0 R >>\nendobj\n'),
    stream(4, 'BT /' + font + ' 16 Tf <00010002> Tj /F2 16 Tf [<0001> -30 <0002> <0003> <0004>] TJ ET'),
    stream(5, '2 beginbfchar\n<0001> <6843>\n<0002> <5712>\nendbfchar'),
    stream(6, '2 beginbfrange\n<0001> <0002> [<7814> <7FD2>]\n<0003> <0003> <7C21>\nendbfrange\n' +
      '1 beginbfchar\n<0004> <7AE0>\nendbfchar')
  ]);
  assert.equal(await api.extractAttachmentTitleFromBytes(pdf), '桃園研習簡章');
}

test('PDF 支援 UTF-16BE BOM，無文字的掃描檔保留空標題', async () => {
  const pdf = content => Buffer.from('%PDF-1.4\n<<>>stream\n' + content + '\nendstream');
  assert.equal(await api.extractAttachmentTitleFromBytes(pdf('BT <FEFF78147FD27C217AE0> Tj ET')), '研習簡章');
  assert.equal(await api.extractAttachmentTitleFromBytes(pdf('q /Image1 Do Q')), '');
});

test('PDF 重複 CMap 範圍與未閉合字串在兩秒內結束', { timeout: 2000 }, async () => {
  const started = performance.now();
  const stream = text => '<<>>stream\n' + text + '\nendstream\n';
  const read = text => api.extractAttachmentTitleFromBytes(Buffer.from('%PDF-1.7\n' + text));
  assert.equal(await read(stream('beginbfchar '.repeat(100000))), '');
  const ranges = '<0000> <FFFE> <0000>\n'.repeat(20000);
  const cmap = stream('20000 beginbfrange\n' + ranges + 'endbfrange');
  assert.equal(await read(cmap + stream('BT <0001> Tj ET')), '');
  assert.equal(await read(stream('BT ' + '('.repeat(300000) + ' Tj ET')), '');
  assert.ok(performance.now() - started < 2000);
});

test('PDF 引號運算子與巢狀字串保留標題', async () => {
  for (const content of ["(研習(簡章))'", '0 0 (研習(簡章))"']) {
    const pdf = Buffer.from('%PDF-1.7\n<<>>stream\nBT ' + content + ' ET\nendstream');
    assert.equal(await api.extractAttachmentTitleFromBytes(pdf), '研習(簡章)');
  }
});

test('PDF 解壓上限跨串流累計，超限後仍可讀取未壓縮標題', async () => {
  const compressed = text => {
    const bytes = zlib.deflateSync(text);
    return Buffer.concat([Buffer.from('<< /Filter /FlateDecode >>\nstream\n'),
      bytes, Buffer.from('\nendstream\n')]);
  };
  const padding = compressed(' '.repeat(2 * 1024 * 1024));
  const pdf = Buffer.concat([Buffer.from('%PDF-1.7\n'), padding, padding, padding,
    compressed(' '.repeat(2 * 1024 * 1024 - 1)),
    compressed('BT (研習簡章) Tj ET'), Buffer.from('<<>>stream\nBT (招生簡章) Tj ET\nendstream')]);
  assert.equal(await api.extractAttachmentTitleFromBytes(pdf), '招生簡章');
});
