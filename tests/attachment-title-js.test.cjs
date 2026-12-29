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

function mixedPdf(content, operators = 'BT /F1 12 Tf ' + content + ' ET') {
  const codes = new Set(Array.from(content.matchAll(/<([\da-f]+)>/g))
    .flatMap(match => match[1].match(/.{4}/g)));
  codes.delete('0001');
  const mappings = Array.from(codes, code => '<' + code + '> <' + code + '>').join('\n');
  const pdf = '%PDF-1.7\n1 0 obj\n<< /Font << /F1 2 0 R /F2 3 0 R >> >>\nendobj\n' +
    '2 0 obj\n<< /Subtype /Type0 /ToUnicode 4 0 R >>\nendobj\n' +
    '3 0 obj\n<< /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n' +
    '4 0 obj\n<<>>stream\n' + codes.size + ' beginbfchar\n' + mappings + '\nendbfchar\nendstream\nendobj\n' +
    '5 0 obj\n<<>>stream\n' + operators + '\nendstream\nendobj';
  return api.extractAttachmentTitleFromBytes(Buffer.from(pdf));
}

function pdfText(value) {
  const hex = Array.from(value, char => char.charCodeAt(0).toString(16).padStart(4, '0')).join('');
  return '<' + hex + '> Tj ';
}

function wordBlock(x, y, text, font = 'F1') {
  return `BT /${font} 18 Tf 1 0 0 1 ${x} ${y} Tm ${text} ET\n`;
}

test('Word PDF 同一基線的五個文字物件合併為完整示意圖標題', async () => {
  const content = wordBlock(100, 720, pdfText('全光纖')) +
    wordBlock(154, 720, pdfText('網路交換器')) +
    wordBlock(244, 720, pdfText('（')) +
    wordBlock(262, 720, '(Sample-100) Tj', 'F2') +
    wordBlock(420, 720, pdfText('）示意圖'));
  assert.equal(await mixedPdf(content, content), '全光纖網路交換器（Sample-100）示意圖');
});

test('Word PDF 兩條基線的文字物件保留完整計畫名稱與課程表標題', async () => {
  const content = wordBlock(100, 720, pdfText('範例市115年「中小學數位學習')) +
    wordBlock(320, 720, pdfText('實施計畫')) +
    wordBlock(392, 720, pdfText('」')) +
    wordBlock(100, 696, pdfText('數位內容與教學軟體-')) +
    wordBlock(280, 696, '(Sample) Tj', 'F2') +
    wordBlock(350, 696, pdfText('增能研習課程表'));
  assert.equal(await mixedPdf(content, content),
    '範例市115年「中小學數位學習實施計畫」數位內容與教學軟體-Sample增能研習課程表');
});

test('PDF 中英字型切換與微幅基線偏移保留完整示意圖標題', async () => {
  const content = '1 0 0 1 10 700 Tm ' + pdfText('全光纖網路交換器（') +
    '/F2 12 Tf 1 0 0 1 120 700.5 Tm (Sample-100) Tj ' +
    '/F1 12 Tf 80 -3 Td ' + pdfText('）示意圖');
  assert.equal(await mixedPdf(content), '全光纖網路交換器（Sample-100）示意圖');
});

test('PDF 跨行課程表保留計畫名稱與英文軟體名稱', async () => {
  const first = '範例市115年「中小學數位學習實施計畫」';
  const content = '1 0 0 1 10 700 Tm ' + pdfText(first) +
    '0 -14 TD ' + pdfText('數位內容與教學軟體-') +
    '/F2 12 Tf 1 0 0 1 120 686.5 Tm (Sample) Tj ' +
    '/F1 12 Tf 40 0.5 TD ' + pdfText('增能研習課程表');
  assert.equal(await mixedPdf(content), first + '數位內容與教學軟體-Sample增能研習課程表');
});

test('PDF 跳過單一未映射字碼並保留可讀 ASCII 字面字串', async () => {
  const content = pdfText('範例\u0001設備（') + '(Sample) Tj ' + pdfText('）配置圖');
  assert.equal(await mixedPdf(content), '範例設備（Sample）配置圖');
});

test('PDF 辨識配發數量標題並排除表頭及資料列', async () => {
  const title = '範例市智慧教學系統授權核定配發數量';
  const header = '序號 學校名稱 配發數量 備註';
  const read = (...lines) => {
    const content = lines.map(line => {
      const hex = Buffer.from(line, 'utf16le').swap16().toString('hex');
      return '<FEFF' + hex + '> Tj';
    }).join(' T* ');
    return api.extractAttachmentTitleFromBytes(Buffer.from('%PDF-1.4\n<<>>stream\nBT ' + content + ' ET\nendstream'));
  };
  assert.equal(await read(title, header), title);
  assert.equal(await read(header, '1 範例學校 5'), '');
  assert.equal(await read('1 範例學校 5', header), '');
  assert.equal(await read('範例市授權核定結果', '項次', '單位名稱 名額'), '範例市授權核定結果');
  for (const yearlyTitle of ['115年範例市授權配發數量', '１１５年度研習名額']) {
    assert.equal(await read(yearlyTitle, header), yearlyTitle);
  }
  assert.equal(await read('序號 學校名稱', '配發數量', '1 範例學校 5'), '');
  assert.equal(await read('項次 學校名稱 配發數量'), '');
});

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

test('PDF ObjStm rejects oversized headers, extra tokens and non-integers', async () => {
  for (const header of ['1 0 '.padEnd(200000), '1 0 2 ', '1 0x ']) {
    const pdf = Buffer.from('%PDF-1.7\n8 0 obj\n<< /Type /ObjStm /N 1 /First ' + header.length +
      ' >>\nstream\n' + header + '<< /Font << /F1 2 0 R >> >>\nendstream\nendobj');
    assert.equal(await api.extractAttachmentTitleFromBytes(pdf), '');
  }
});

test('PDF ObjStm 字型資源、Identity-H CID、跨 Tj 與同一基線定位', async () => {
  const resources = '<< /Font << /F1 2 0 R /F2 3 0 R >> >>';
  const font = '<< /Subtype /Type0 /Encoding /Identity-H /ToUnicode 5 0 R >>';
  const header = '1 0 2 ' + resources.length + ' 3 ' + (resources.length + font.length) + ' ';
  const compressed = zlib.deflateSync(header + resources + font + '<< /ToUnicode 6 0 R >>');
  const pdf = Buffer.concat([
    Buffer.from('%PDF-1.7\n8 0 obj\n<< /Type /ObjStm /N 3 /First ' + header.length +
      ' /Length ' + compressed.length + ' /Filter /FlateDecode >>\nstream\n'),
    compressed,
    Buffer.from('\nendstream\nendobj\n5 0 obj\n<<>>stream\n2 beginbfchar\n<0001> <7CFB>\n<0002> <7D71>\n' +
      'endbfchar\nendstream\n6 0 obj\n<<>>stream\n4 beginbfchar\n<80> <64CD>\n<02> <4F5C>\n' +
      '<000003> <8AAA>\n<00000004> <660E>\nendbfchar\nendstream\n7 0 obj\n<<>>stream\n' +
      'BT /F1 18 Tf 1 0 0 1 10 80 Tm (\\000\\001\\000\\002) Tj ' +
      '/F2 18 Tf 1 0 0 1 40 80 Tm (\\200) Tj 8 0 Td <02> Tj [<000003> -20 <00000004>] TJ ' +
      '0 -15 TD (1) Tj T* (2) Tj ET\nendstream')
  ]);
  assert.equal(await api.extractAttachmentTitleFromBytes(pdf), '系統操作說明');
});

test('公文附件標題優先於頁首，跨行保留完整名稱', async () => {
  for (const title of ['系統授權配發及開通操作說明', '系統使用指南', '帳號開通流程', '服務FAQ', '操作Q&A']) {
    assert.equal(await api.extractAttachmentTitleFromBytes(Buffer.from('頁首文字\n' + title)), title);
  }
  assert.equal(await api.extractAttachmentTitleFromBytes(Buffer.from('系統授權配發及開通\n操作說明')), '系統授權配發及開通操作說明');
});

test('合併引號結尾的計畫名稱與下一行課程表標題', () => {
  const text = [
    '範例市 115 年「中小學數位學習實施計畫」',
    '數位內容與教學軟體-Hiteach 增能研習課程表',
    '壹、活動目的：',
  ].join('\n');
  assert.equal(api.extractContentHeading(text),
    '範例市115年「中小學數位學習實施計畫」數位內容與教學軟體-Hiteach增能研習課程表');
});
