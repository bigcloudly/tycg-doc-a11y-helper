// Pure-JS, zero-dependency, offline attachment title extractor for store-ready mode.
// Supports DOCX, XLSX, ODT, ODS, PPTX, TXT, and standard FlateDecode/uncompressed PDFs.
(function (root) {
  const TITLE_END = /(實施計畫|研習計畫|實施辦法|競賽辦法|簡章|課程表|時程表|日程表|流程表|議程表|報名表|申請表|調查表|檢核表|確認表|確認單|紀錄單|初驗紀錄|清冊|名冊|名單|核定表|(?:核定|配發|分配|補助)數量|名額|數量表|金額表|彙整表|概算表|結算表|明細表|一覽表|統計表|分配表|示意圖|位置圖|配置圖|平面圖|流程圖|架構圖|路線圖|交通圖|配置表|對照表|資料表|登帳資料|清單|成果報告|(?:操作|使用|教學)手冊|(?:操作|使用|啟用|開通|授權|安裝)說明|指南|指引|流程|步驟|懶人包|注意事項|計畫|辦法|要點|通知|公告|Q&A|FAQ|會議議程|採購需求規格(?:[（(]草案[）)])?|查詢方式|說明會|啟動會議|說明會簡報|培訓說明|時數管理)$/i;
  const TABLE_FIELD = /序號|項次|編號|學校名稱|單位名稱|備註|^[0-9０-９]+(?![0-9０-９]|學年度|年度|年)/;
  const MARGIN_NOISE = /^(?:[.\-－_‧·•]+|裝|訂|線|第\d+頁(?:[，,]共\d+頁)?)$/;

  function titleEnd(line) {
    return TITLE_END.test(line) || (line.endsWith('課程') && line.includes('培訓'));
  }

  function headingLine(line) {
    return line.length >= 4 && line.length <= 100
      && /[\u4e00-\u9fff]/.test(line)
      && !/[：:。；□■]|https?:\/\//.test(line)
      && !/^(?:\d+[.、]|[一二三四五六七八九十壹貳參肆伍陸柒捌玖拾]+[、.]|請|檢附|檢送|依據|序號|編號)/.test(line);
  }

  function extractTitleFromLines(text) {
    const lines = String(text || '').split(/\r?\n/)
      .map(l => l.replace(/\s+/g, ''))
      .filter(Boolean);
    const candidates = [];
    for (let index = 0; index < lines.length; index++) {
      let line = lines[index];
      if (headingLine(line) && line.endsWith('停車注意事項')) candidates.push([index, line]);
      if (index > 0 && index < 5 && /^【[^【】]{2,40}場次】$/.test(line)
          && headingLine(lines[index - 1]) && lines[index - 1].endsWith('競賽')) {
        candidates.push([index - 1, lines[index - 1] + line]);
      }
      if (!headingLine(line) || !titleEnd(line)) continue;
      if (TABLE_FIELD.test(line) && /(?:數量|名額)$/.test(line)) continue;
      if (index > 0) {
        const prior = lines[index - 1];
        if (TABLE_FIELD.test(prior) && /^(?:(?:核定|配發|分配|補助)?數量|名額)$/.test(line)) continue;
        if (headingLine(prior) && !titleEnd(prior)
            && !/(教育署|教育局|學校|大學|辦公室|基金會)$/.test(prior)
            && (/[」）)]$/.test(prior) || /(國民中小學|競賽|研習|工作坊|更新|採購|補助|建置|設備|計畫|系統|作業|開通|配發|授權)$/.test(prior)
                || /^(?:操作說明|使用指南|開通流程|使用說明|操作手冊|使用手冊|教學手冊)$/.test(line)
                || /^(?:桃園市|本市|教育部)?1\d{2}年(?:度)?/.test(prior))
            && (prior.length + line.length) <= 100) {
          line = prior + line;
        }
      }
      candidates.push([index, line]);
    }
    if (candidates.length) {
      candidates.sort((a, b) => a[0] - b[0]);
      return candidates[0][1];
    }
    if (lines.length) {
      const material = lines[0].match(/^請各校自備([^（(：:。；]{2,40})[（(]如下圖[，,]/);
      if (material) return '自備' + material[1];
    }
    return '';
  }

  function extractContentHeading(text) {
    const cleanLines = String(text || '').split(/\r?\n/)
      .filter(line => line.trim() && !MARGIN_NOISE.test(line.replace(/\s+/g, '')));
    let opening = cleanLines.slice(0, 5).map(l => l.replace(/\s+/g, ''));
    opening = opening.map(line => {
      if (line.length >= 8 && line.length % 2 === 0) {
        let doubled = true;
        for (let i = 0; i < line.length; i += 2) if (line[i] !== line[i + 1]) { doubled = false; break; }
        if (doubled) {
          let out = '';
          for (let i = 0; i < line.length; i += 2) out += line[i];
          return out;
        }
      }
      return line;
    });
    opening = opening.filter(line => !/^\d+$/.test(line) && !/^[（(]附表[一二三四五六七八九十0-9]+[）)]$/.test(line));
    const first = opening[0];
    if (first && headingLine(first) && !/[，,。.]/.test(first) && !TABLE_FIELD.test(first)) {
      const hasTableHeader = opening.slice(1).some((line, index) => {
        const next = opening[index + 2] || '';
        return /序號|項次|編號/.test(line) && /名稱|學校|單位|數量|備註/.test(line + next);
      });
      if (hasTableHeader) return first;
    }
    if (opening.length && headingLine(opening[0]) && !/[，,]|應將|應於|請|學校名稱|學校代號|姓名/.test(opening[0])) {
      if (/(要點|申請書|金額表|書函|函|開會通知單|會勘通知單)$/.test(opening[0])) return opening[0];
    }
    for (const raw of cleanLines) {
      const line = raw.replace(/\s+/g, '');
      if (headingLine(line) && /^\d{2,3}學年度第[12一二]學期國民[中小]學[^，。；：:]{4,65}補助金額表$/.test(line)) {
        return line;
      }
    }
    if (opening.length && ['Q&A', 'FAQ'].includes(opening[0].toUpperCase())) return opening[0];
    if (opening.length >= 2 && headingLine(opening[0]) && headingLine(opening[1])) {
      if (/(系統|作業)$/.test(opening[0]) && /計畫|手冊|說明/.test(opening[1])) return opening[0] + opening[1];
    }
    const merged = opening.join('\n') + '\n' + cleanLines.slice(5).join('\n');
    const title = extractTitleFromLines(merged);
    if (title) return title;
    for (const raw of merged.split(/\r?\n/).slice(0, 8)) {
      const line = raw.replace(/\s+/g, '');
      if (!line || line.length < 4) continue;
      if (/^(?:通過|合計|總計)[（(]?\d+[^）)]*[）)]?$/.test(line)) return '';
      if (TABLE_FIELD.test(line) || /\t|\S\s{2,}\S/.test(raw) || /序號|編號|學校名稱|姓名|申請金額/.test(line)) return '';
      if (/(教育局|教育署|國民小學|國民中學)$/.test(line)) continue;
      return headingLine(line) ? line : '';
    }
    return '';
  }

  const pdfInflateLimit = 8 * 1024 * 1024;

  async function inflateBytes(bytes, format, limit = Infinity, budget) {
    if (typeof DecompressionStream !== 'function') return null;
    try {
      const ds = new DecompressionStream(format);
      const writer = ds.writable.getWriter();
      const reader = ds.readable.getReader();
      let stopped = false;
      async function stop() {
        stopped = true;
        await Promise.allSettled([reader.cancel(), writer.abort()]);
        return null;
      }
      const writing = (async () => {
        for (let offset = 0; offset < bytes.length; offset += 16384) {
          if (stopped) return false;
          await writer.write(bytes.subarray(offset, offset + 16384));
        }
        if (stopped) return false;
        await writer.close();
        return true;
      })().catch(() => false);
      let total = 0;
      const chunks = [];
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          total += value.length;
          if (budget) budget.inflatedBytes += value.length;
          if (total > limit || budget?.inflatedBytes > pdfInflateLimit) return stop();
          chunks.push(value);
        }
        if (!await writing) return stop();
      } catch {
        return stop();
      }
      const out = new Uint8Array(total);
      let offset = 0;
      for (const c of chunks) { out.set(c, offset); offset += c.length; }
      return out;
    } catch {
      return null;
    }
  }

  function parseZipEntries(bytes) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let eocd = -1;
    const minPos = Math.max(0, bytes.length - 65557);
    for (let i = bytes.length - 22; i >= minPos; i--) {
      if (view.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) return new Map();
    const cdSize = view.getUint32(eocd + 12, true);
    const cdOffset = view.getUint32(eocd + 16, true);
    const entries = new Map();
    const decoder = new TextDecoder('utf-8');
    let pos = cdOffset;
    while (pos + 46 <= cdOffset + cdSize && pos + 46 <= bytes.length) {
      if (view.getUint32(pos, true) !== 0x02014b50) break;
      const method = view.getUint16(pos + 10, true);
      const compSize = view.getUint32(pos + 20, true);
      const nameLen = view.getUint16(pos + 28, true);
      const extraLen = view.getUint16(pos + 30, true);
      const commentLen = view.getUint16(pos + 32, true);
      const localOffset = view.getUint32(pos + 42, true);
      const name = decoder.decode(bytes.subarray(pos + 46, pos + 46 + nameLen));
      entries.set(name, { method, compSize, localOffset });
      pos += 46 + nameLen + extraLen + commentLen;
    }
    return entries;
  }

  async function readZipEntryText(bytes, entries, name) {
    const entry = entries.get(name);
    if (!entry) return '';
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const lo = entry.localOffset;
    if (lo + 30 > bytes.length || view.getUint32(lo, true) !== 0x04034b50) return '';
    const nameLen = view.getUint16(lo + 26, true);
    const extraLen = view.getUint16(lo + 28, true);
    const dataStart = lo + 30 + nameLen + extraLen;
    const raw = bytes.subarray(dataStart, dataStart + entry.compSize);
    let plain = null;
    if (entry.method === 0) plain = raw;
    else if (entry.method === 8) plain = await inflateBytes(raw, 'deflate-raw');
    if (!plain) return '';
    return new TextDecoder('utf-8').decode(plain);
  }

  function stripXmlTags(xml) {
    return xml.replace(/<[^>]+>/g, '')
      .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"').replace(/&apos;/g, "'");
  }

  async function extractZipDocumentTitle(bytes) {
    const entries = parseZipEntries(bytes);
    if (!entries.size) return '';
    if (entries.has('word/document.xml')) {
      const xml = await readZipEntryText(bytes, entries, 'word/document.xml');
      const paras = [...xml.matchAll(/<w:p\b[^>]*>([\s\S]*?)<\/w:p>/g)].slice(0, 30)
        .map(m => [...m[1].matchAll(/<w:t\b[^>]*>([\s\S]*?)<\/w:t>/g)].map(t => stripXmlTags(t[1])).join(''));
      return extractContentHeading(paras.join('\n'));
    }
    const sheets = [...entries.keys()].filter(n => /^xl\/worksheets\/sheet\d+\.xml$/.test(n)).sort();
    if (entries.has('xl/workbook.xml') || sheets.length) {
      const sharedXml = await readZipEntryText(bytes, entries, 'xl/sharedStrings.xml');
      const shared = [...sharedXml.matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g)]
        .map(m => [...m[1].matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)].map(t => stripXmlTags(t[1])).join(''));
      const titles = [];
      for (const sheet of sheets) {
        const xml = await readZipEntryText(bytes, entries, sheet);
        const rows = [...xml.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)].slice(0, 3);
        let title = '';
        for (const row of rows) {
          const values = [];
          for (const cell of row[1].matchAll(/<c\b([^>]*)>([\s\S]*?)<\/c>/g)) {
            const attrs = cell[1];
            const inner = cell[2];
            let val = '';
            if (/t="s"/.test(attrs)) {
              const idx = inner.match(/<v>(\d+)<\/v>/);
              if (idx) val = shared[Number(idx[1])] || '';
            } else if (/t="inlineStr"/.test(attrs)) {
              val = [...inner.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)].map(t => stripXmlTags(t[1])).join('');
            } else {
              const v = inner.match(/<v>([\s\S]*?)<\/v>/);
              if (v) val = stripXmlTags(v[1]);
            }
            if (val.trim()) values.push(val.replace(/\s+/g, ''));
          }
          if (values.length === 1) {
            const cand = values[0].replace(/[-－](?:基礎|初階|進階)$/, '');
            title = extractContentHeading(cand);
            if (title) break;
          }
        }
        if (!title) return '';
        titles.push(title);
      }
      return titles.length && new Set(titles).size === 1 ? titles[0] : '';
    }
    if (entries.has('content.xml')) {
      const xml = await readZipEntryText(bytes, entries, 'content.xml');
      const paras = [...xml.matchAll(/<text:[ph]\b[^>]*>([\s\S]*?)<\/text:[ph]>/g)].slice(0, 40)
        .map(m => stripXmlTags(m[1]));
      return extractContentHeading(paras.join('\n'));
    }
    return '';
  }

  function unicodeHex(hex) {
    return hex.replace(/[0-9a-f]{4}/gi, unit => String.fromCharCode(parseInt(unit, 16)));
  }

  function parseCMap(text, budget) {
    if (budget.cmapSteps > 100000) return new Map();
    const map = new Map();
    let offset = 0;
    while (offset < text.length) {
      const begin = text.indexOf('beginbf', offset);
      if (begin < 0) break;
      offset = begin + 'beginbf'.length;
      const type = /^(char|range)\b/.exec(text.slice(offset, offset + 6));
      if (!type) continue;
      const range = type[1] === 'range';
      const marker = 'endbf' + type[1];
      const start = offset + type[1].length;
      let end = text.indexOf(marker, start);
      while (end >= 0 && /\w/.test(text[end + marker.length] || '')) {
        end = text.indexOf(marker, end + marker.length);
      }
      if (end < 0) break;
      const block = text.slice(start, end);
      offset = end + marker.length;
      const entries = range
        ? /<([\da-f]+)>\s*<([\da-f]+)>\s*(?:<([\da-f]+)>|\[([^\]]*)\])/gi
        : /<([\da-f]+)>\s*<([\da-f]+)>/gi;
      for (const entry of block.matchAll(entries)) {
        const start = parseInt(entry[1], 16);
        const end = range ? parseInt(entry[2], 16) : start;
        const base = entry[range ? 3 : 2];
        if (entry[1].length > 8 || end - start > 65535 || end < start || base?.length > 64) {
          if (++budget.cmapSteps > 100000) return map;
          continue;
        }
        const list = entry[4]?.match(/[\da-f]+/gi);
        for (let code = start; code <= end; code++) {
          if (++budget.cmapSteps > 100000) return map;
          if (map.size >= 65536) return map;
          const offset = code - start;
          const hex = list ? list[offset] : offset
            ? (BigInt('0x' + base) + BigInt(offset)).toString(16).padStart(base.length, '0')
            : base;
          if (!hex || hex.length % 4 || hex.length > 64) continue;
          map.set(code.toString(16).padStart(entry[1].length, '0'), unicodeHex(hex));
        }
      }
    }
    return map;
  }

  const glyphWidths = new WeakMap();

  function decodeGlyphs(hex, map) {
    hex = hex.replace(/\s/g, '').toLowerCase();
    if (hex.startsWith('feff') && !map?.has('feff')) return unicodeHex(hex.slice(4));
    if (!map) return '';
    let result = '';
    for (let offset = 0; offset < hex.length;) {
      const key = [8, 6, 4, 2].find(width => offset + width <= hex.length &&
        map.has(hex.slice(offset, offset + width)));
      if (!key) {
        let width = glyphWidths.get(map);
        if (!width) {
          const counts = new Map();
          width = 2;
          for (const code of map.keys()) {
            const size = code.length;
            if (![2, 4, 6, 8].includes(size)) continue;
            counts.set(size, (counts.get(size) ?? 0) + 1);
            if (counts.get(size) > (counts.get(width) ?? 0)) width = size;
          }
          glyphWidths.set(map, width);
        }
        offset += width;
        continue;
      }
      result += map.get(hex.slice(offset, offset + key));
      offset += key;
    }
    return result;
  }

  function decodePdfTextOperators(stream, fonts, defaultMap) {
    const lines = [];
    let line = '';
    let map = defaultMap;
    let pending = '';
    let inside = false;
    let arrayDepth = 0;
    let fontName = '';
    const operands = [];
    let lineY;
    let tmY = 0;
    let blockStarted = false;
    const delimiter = /[\s\0()[\]<>/{}%]/;
    let i = 0;
    while (i < stream.length && lines.length < 100) {
      const ch = stream[i++];
      if (/[\s\0]/.test(ch)) continue;
      if (ch === '%') {
        while (i < stream.length && !/[\r\n]/.test(stream[i])) i++;
        continue;
      }
      if (ch === '(') {
        const start = i;
        let depth = 1;
        while (i < stream.length && depth) {
          const next = stream[i++];
          if (next === '\\') i++;
          else if (next === '(') depth++;
          else if (next === ')') depth--;
        }
        if (depth) break;
        if (inside) {
          const literal = stream.slice(start, i - 1).replace(/\\([0-7]{1,3}|[()\\nrtbf]|\r\n?|\n)/g, (_, value) => {
            if (/^[0-7]/.test(value)) return String.fromCharCode(parseInt(value, 8) & 255);
            return ({ n: '\n', r: '\r', t: '\t', b: '\b', f: '\f' })[value] ?? value.replace(/[\r\n]/g, '');
          });
          // Literal CID strings carry raw bytes, including sequences that look like UTF-8.
          if (map || literal.startsWith('\xfe\xff')) {
            const hex = Array.from(literal, char => char.charCodeAt(0).toString(16).padStart(2, '0')).join('');
            const decoded = decodeGlyphs(hex, map);
            pending += decoded || (/^[ -~]+$/.test(literal) ? literal : '');
          } else {
            pending += literal;
          }
        }
        continue;
      }
      if (ch === '<' && stream[i] !== '<') {
        const end = stream.indexOf('>', i);
        if (end < 0) break;
        if (inside) pending += decodeGlyphs(stream.slice(i, end), map);
        i = end + 1;
        continue;
      }
      if (ch === '<' || ch === '>') {
        if (stream[i] === ch) i++;
        continue;
      }
      if (ch === '[' || ch === ']') {
        arrayDepth = ch === '[' ? arrayDepth + 1 : Math.max(0, arrayDepth - 1);
        continue;
      }
      const start = i - 1;
      if (ch !== "'" && ch !== '"') {
        while (i < stream.length && !delimiter.test(stream[i])) i++;
      }
      if (arrayDepth) continue;
      const op = stream.slice(start, i);
      if (op === 'BT') {
        inside = true;
        tmY = 0;
        blockStarted = true;
      }
      if (!inside) continue;
      if (ch === '/') {
        fontName = op.slice(1);
        continue;
      }
      if (/^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(op)) {
        operands.push(Number(op));
        if (operands.length > 6) operands.shift();
        continue;
      }
      if (op === 'Tf') {
        map = fonts.has(fontName) ? fonts.get(fontName) : defaultMap;
      } else if (op === 'Tj' || op === 'TJ') {
        if (blockStarted && line && lineY === undefined) {
          lines.push(line);
          line = '';
        }
        blockStarted = false;
        line += pending;
      } else if (op === 'ET') {
        inside = false;
      } else if (op === 'Tm' || op === 'Td' || op === 'TD') {
        blockStarted = false;
        const y = operands.at(-1);
        tmY = op === 'Tm' ? y : tmY + y;
        const offset = lineY !== undefined ? tmY - lineY : op === 'Tm' ? 0 : y;
        if (line && Math.abs(offset) > 3) {
          lines.push(line);
          line = '';
        }
        if (!line) lineY = tmY;
      } else if (op === 'T*' || op === "'" || op === '"') {
        if (line) lines.push(line);
        line = op === 'T*' ? '' : pending;
        lineY = undefined;
        blockStarted = false;
      }
      operands.length = 0;
      pending = '';
      fontName = '';
    }
    if (line) lines.push(line);
    return lines.join('\n');
  }

  function expandObjectStream(dict, data, dictionaries, budget) {
    const count = Number(dict.match(/\/N\s+(\d+)\b/)?.[1]);
    const first = Number(dict.match(/\/First\s+(\d+)\b/)?.[1]);
    if (!count || count > 10000 || count > budget.objects || !first || first > Math.min(data.length, 65536) || first === data.length) return;
    // PDF offsets count bytes. Latin-1 keeps one code unit per byte even in binary strings.
    const raw = new TextDecoder('latin1').decode(data);
    const header = [];
    let cursor = 0;
    while (cursor < first) {
      if (/\s/.test(raw[cursor])) {
        cursor++;
        continue;
      }
      if (header.length === count * 2) return;
      const start = cursor;
      while (cursor < first && /[0-9]/.test(raw[cursor])) {
        if (++cursor - start > 10) return;
      }
      if (cursor === start || (cursor < first && !/\s/.test(raw[cursor]))) return;
      header.push(raw.slice(start, cursor));
    }
    if (header.length !== count * 2) return;
    const offsets = [];
    for (let index = 0; index < count; index++) {
      const offset = first + Number(header[index * 2 + 1]);
      if (offset >= data.length || offset <= offsets.at(-1)) return;
      offsets.push(offset);
    }
    budget.objects -= count;
    for (let index = 0; index < count; index++) {
      const object = raw.slice(offsets[index], offsets[index + 1]);
      if (object.includes('/')) dictionaries.push(header[index * 2] + ' 0 obj\n' + object);
    }
  }

  async function extractPdfTitle(bytes) {
    const latin = new TextDecoder('latin1').decode(bytes);
    const budget = { cmapSteps: 0, inflatedBytes: 0, objects: 20000 };
    const streams = [];
    const maps = new Map();
    const dictionaries = [];
    const objects = /(?:^|[\r\n])(\d+\s+\d+)\s+obj\b|stream(?:\r\n|\r|\n)/g;
    let id;
    let start = 0;
    let match;
    let inspected = 0;
    while ((match = objects.exec(latin)) && inspected < 80) {
      if (match[1]) {
        dictionaries.push(latin.slice(start, match.index));
        id = match[1].replace(/\s+/g, ' ');
        start = match.index;
        continue;
      }
      const dict = latin.slice(start, match.index);
      dictionaries.push(dict);
      const end = latin.indexOf('endstream', objects.lastIndex);
      if (end < 0) break;
      const length = dict.match(/\/Length\s+(\d+)\b(?!\s+\d+\s+R)/);
      const declaredEnd = objects.lastIndex + Number(length?.[1]);
      const dataEnd = declaredEnd <= end && end - declaredEnd <= 2
        ? declaredEnd : end - (latin.slice(end - 2, end).match(/(?:\r\n|\n|\r)$/)?.[0].length || 0);
      let data = bytes.subarray(objects.lastIndex, dataEnd);
      objects.lastIndex = start = end + 9;
      const streamId = id;
      id = undefined;
      if (data.length > 1024 * 1024 || /\/Subtype\s*\/Image\b|\/Length1\b/.test(dict)) continue;
      inspected++;
      const compressed = /\/FlateDecode\b/.test(dict);
      if (compressed) {
        if (budget.inflatedBytes >= pdfInflateLimit) continue;
        data = await inflateBytes(data, 'deflate', 2 * 1024 * 1024, budget);
      }
      if (!data) continue;
      if (/\/Type\s*\/ObjStm\b/.test(dict)) {
        if (!compressed) {
          if (budget.inflatedBytes + data.length > pdfInflateLimit) continue;
          budget.inflatedBytes += data.length;
        }
        expandObjectStream(dict, data, dictionaries, budget);
        continue;
      }
      const raw = new TextDecoder().decode(data);
      if (/beginbf(?:char|range)\b/.test(raw)) {
        maps.set(streamId, parseCMap(raw, budget));
      } else if (/\bBT\b/.test(raw)) {
        streams.push({ raw, data });
      }
    }
    dictionaries.push(latin.slice(start));
    const resources = dictionaries.join('\n');
    const fontObjects = new Map();
    for (const dict of dictionaries) {
      const object = dict.match(/(\d+\s+\d+)\s+obj\b/);
      const unicode = dict.match(/\/ToUnicode\s+(\d+\s+\d+)\s+R/);
      if (object && unicode) {
        fontObjects.set(object[1].replace(/\s+/g, ' '), maps.get(unicode[1].replace(/\s+/g, ' ')));
      }
    }
    const fonts = new Map();
    for (const resource of resources.matchAll(/\/Font\s*<<([^<>]*)>>/g)) {
      for (const entry of resource[1].matchAll(/\/([^\s/<>]+)\s+\d+\s+\d+\s+R/g)) {
        fonts.set(entry[1], null);
      }
    }
    for (const entry of resources.matchAll(/\/([^\s/<>]+)\s+(\d+\s+\d+)\s+R/g)) {
      const ref = entry[2].replace(/\s+/g, ' ');
      if (fontObjects.has(ref)) fonts.set(entry[1], fontObjects.get(ref));
    }
    const defaultMap = maps.size === 1 ? maps.values().next().value : null;
    for (const { raw, data } of streams) {
      let stream = raw;
      if (maps.size || raw.includes('\ufffd')) {
        // ISO-8859-1 in TextDecoder aliases Windows-1252, which changes bytes 0x80–0x9f.
        const chunks = [];
        for (let start = 0; start < data.length; start += 8192) {
          chunks.push(String.fromCharCode(...data.subarray(start, start + 8192)));
        }
        stream = chunks.join('');
      }
      const text = decodePdfTextOperators(stream, fonts, defaultMap);
      if (/[\u4e00-\u9fff]/.test(text)) {
        const title = extractContentHeading(text);
        if (title) return title;
      }
    }
    return '';
  }

  async function extractAttachmentTitleFromBytes(bytes, filename = '') {
    if (!bytes || bytes.length < 4) return '';
    // ZIP-based Office / ODF (PK..)
    if (bytes[0] === 0x50 && bytes[1] === 0x4b) {
      return extractZipDocumentTitle(bytes);
    }
    // PDF (%PDF-)
    if (bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46) {
      return extractPdfTitle(bytes);
    }
    // Plain text fallback (skip binary)
    let hasNull = false;
    const sampleLen = Math.min(bytes.length, 1024);
    for (let i = 0; i < sampleLen; i++) if (bytes[i] === 0) { hasNull = true; break; }
    if (!hasNull) {
      const text = new TextDecoder('utf-8', { fatal: false }).decode(bytes.subarray(0, Math.min(bytes.length, 200000)));
      if (!text.trimStart().startsWith('<')) return extractContentHeading(text);
    }
    return '';
  }

  function buildRenamedAttachmentFilename(originalName, extractedTitle) {
    const title = String(extractedTitle || '').replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').replace(/[. ]+$/g, '').trim();
    if (!title) return originalName;
    const extMatch = String(originalName).match(/(\.[A-Za-z0-9]+)$/);
    const ext = extMatch ? extMatch[1] : '';
    const numMatch = String(originalName).match(/(?:ATT(?:A)?CH|附件)[_\-\s]*(\d+)/i);
    const prefix = numMatch ? `附件${numMatch[1]}_` : '';
    return `${prefix}${title.slice(0, 70)}${ext}`;
  }

  const api = {
    extractContentHeading,
    extractAttachmentTitleFromBytes,
    buildRenamedAttachmentFilename
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.GuangmingAttachmentTitle = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
