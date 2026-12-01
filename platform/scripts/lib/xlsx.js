import fs from 'node:fs';
import zlib from 'node:zlib';

/**
 * 极简 XLSX 读取器（无第三方依赖）
 * - 解析 zip 中央目录，读取 sharedStrings.xml 与第一个工作表
 * - 仅支持 cell 的 <v>/<is> 两种取值方式，够用于本项目的焊接数据库
 */

const EOCD_SIG = 0x06054b50;
const CEN_SIG = 0x02014b50;
const LOC_SIG = 0x04034b50;

function readZipEntries(file) {
  const buf = fs.readFileSync(file);
  let eocd = -1;
  const minPos = Math.max(0, buf.length - 66000);
  for (let i = buf.length - 22; i >= minPos; i--) {
    if (buf.readUInt32LE(i) === EOCD_SIG) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error(`不是合法的 xlsx/zip 文件: ${file}`);

  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  const entries = new Map();

  for (let i = 0; i < count; i++) {
    if (buf.readUInt32LE(p) !== CEN_SIG) break;
    const method = buf.readUInt16LE(p + 10);
    const compSize = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const localOffset = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nameLen);
    entries.set(name, { method, compSize, localOffset });
    p += 46 + nameLen + extraLen + commentLen;
  }

  return {
    names: () => [...entries.keys()],
    read(name) {
      const e = entries.get(name);
      if (!e) return null;
      const lo = e.localOffset;
      if (buf.readUInt32LE(lo) !== LOC_SIG) throw new Error(`损坏的 zip 条目: ${name}`);
      const nameLen = buf.readUInt16LE(lo + 26);
      const extraLen = buf.readUInt16LE(lo + 28);
      const start = lo + 30 + nameLen + extraLen;
      const raw = buf.subarray(start, start + e.compSize);
      return e.method === 0 ? raw : zlib.inflateRawSync(raw);
    },
  };
}

function unescapeXml(s) {
  return s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(parseInt(d, 10)))
    .replace(/&amp;/g, '&');
}

function textOf(xml) {
  let out = '';
  const re = /<t[^>]*>([\s\S]*?)<\/t>/g;
  let m;
  while ((m = re.exec(xml))) out += unescapeXml(m[1]);
  return out;
}

function colIndex(ref) {
  const letters = /^[A-Z]+/.exec(ref);
  if (!letters) return -1;
  let n = 0;
  for (const ch of letters[0]) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

/**
 * 读取工作簿第一个工作表
 * @returns {{headers: string[], rows: string[][]}}
 */
export function readWorksheet(file) {
  const zip = readZipEntries(file);

  const sharedRaw = zip.read('xl/sharedStrings.xml');
  const shared = [];
  if (sharedRaw) {
    const xml = sharedRaw.toString('utf8');
    const re = /<si>([\s\S]*?)<\/si>/g;
    let m;
    while ((m = re.exec(xml))) shared.push(textOf(m[1]));
  }

  const sheetName = zip.names().find((n) => /^xl\/worksheets\/sheet\d+\.xml$/.test(n));
  if (!sheetName) throw new Error('xlsx 中未找到工作表');
  const xml = zip.read(sheetName).toString('utf8');

  const rows = [];
  const rowRe = /<row[^>]*>([\s\S]*?)<\/row>/g;
  const cellRe = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g;

  let rm;
  while ((rm = rowRe.exec(xml))) {
    const body = rm[1];
    const cells = [];
    cellRe.lastIndex = 0;
    let cm;
    while ((cm = cellRe.exec(body))) {
      const attrs = cm[1] || '';
      const inner = cm[2] || '';
      const refMatch = /r="([A-Z]+\d+)"/.exec(attrs);
      if (!refMatch) continue;
      const idx = colIndex(refMatch[1]);
      if (idx < 0) continue;
      const isShared = /t="s"/.test(attrs);
      const isInline = /t="inlineStr"/.test(attrs);
      let value = '';
      if (isInline) {
        const isMatch = /<is>([\s\S]*?)<\/is>/.exec(inner);
        value = isMatch ? textOf(isMatch[1]) : '';
      } else {
        const vMatch = /<v>([\s\S]*?)<\/v>/.exec(inner);
        if (vMatch) {
          const raw = unescapeXml(vMatch[1]);
          value = isShared ? shared[Number(raw)] ?? '' : raw;
        }
      }
      cells[idx] = value;
    }
    rows.push(cells);
  }

  const headers = (rows.shift() || []).map((h) => (h ?? '').trim());
  return { headers, rows: rows.map((r) => headers.map((_, i) => (r[i] ?? '').trim())) };
}
