/**
 * 数据访问层
 * - structure / properties / welds 为数据准备阶段生成的静态 JSON
 * - 焊接库为 SQLite（welds.db），可替换为云端 MySQL/PostgreSQL，
 *   只要保持 findWeld / updateWeldDate / listModelWelds 三个方法的语义即可
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { normalizeKey } from '../shared/key.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(__dirname, '..');
export const DATA_DIR = path.join(ROOT, 'data');

function readJson(name, fallback) {
  const file = path.join(DATA_DIR, name);
  if (!fs.existsSync(file)) return fallback;
  return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
}

export function dataReady() {
  return fs.existsSync(path.join(DATA_DIR, 'welds.db')) && fs.existsSync(path.join(DATA_DIR, 'structure.json'));
}

let db = null;
export function getDb() {
  if (!db) {
    db = new DatabaseSync(path.join(DATA_DIR, 'welds.db'));
    db.exec('PRAGMA journal_mode = WAL;');
  }
  return db;
}

/* ------------------------------------------------------------------ 静态数据 */

let structureCache = null;
let propertiesCache = null;
let modelWeldsCache = null;
let metaCache = null;

export function getStructure() {
  if (!structureCache) structureCache = readJson('structure.json', { root: null });
  return structureCache;
}

export function getProperties() {
  if (!propertiesCache) propertiesCache = readJson('properties.json', {});
  return propertiesCache;
}

export function getModelWelds() {
  if (!modelWeldsCache) modelWeldsCache = readJson('welds.json', []);
  return modelWeldsCache;
}

export function getMeta() {
  if (!metaCache) metaCache = readJson('meta.json', {});
  return metaCache;
}

/* -------------------------------------------------------------------- 焊接库 */

function queryWeld(lineKey, weldKey) {
  const database = getDb();
  const stmt = database.prepare(
    'SELECT id, line_no, weld_no, diameter, weld_type, weld_method, material1, material2, position, weld_date, updated_at FROM welds WHERE line_key = ? AND weld_key = ?',
  );
  let row = stmt.get(lineKey, weldKey);
  if (row) return row;

  // 容错：焊点编号可能为 "01" / "1" / 1.0 等写法差异
  const alt = String(Number(weldKey));
  if (alt !== 'NaN' && alt !== weldKey) {
    row = stmt.get(lineKey, alt);
    if (row) return row;
  }
  const altLine = String(lineKey).replace(/-0+(\d)/g, '-$1');
  if (altLine !== lineKey) {
    row = stmt.get(altLine, weldKey);
    if (row) return row;
  }
  return null;
}

/** 按管线号 + 焊点编号查询焊接记录（直接读库，保证刷新后同步） */
export function findWeld(line, no) {
  return queryWeld(normalizeKey(line), normalizeKey(no));
}

/** 按构件 componentId 查询其挂接的焊接记录 */
export function findWeldByComponent(cid) {
  const record = getModelWelds().find((w) => w.cid === cid || (w.sides || []).includes(cid));
  if (!record) return null;
  const row = queryWeld(normalizeKey(record.line), normalizeKey(record.no));
  return {
    ...record,
    isWeldComponent: record.cid === cid,
    diameter: row?.diameter ?? '',
    weldType: row?.weld_type ?? '',
    weldMethod: row?.weld_method ?? '',
    material1: row?.material1 ?? '',
    material2: row?.material2 ?? '',
    position: row?.position ?? '',
    weldDate: row?.weld_date ?? '',
    updatedAt: row?.updated_at ?? '',
    exists: !!row,
  };
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** 严格校验 YYYY-MM-DD（避免 Date.parse 把 2026-02-31 顺延为 3 月 3 日） */
function isValidDate(value) {
  if (!DATE_RE.test(value)) return false;
  const [year, month, day] = value.split('-').map(Number);
  const dt = new Date(Date.UTC(2000, month - 1, day));
  dt.setUTCFullYear(year);
  return dt.getUTCFullYear() === year && dt.getUTCMonth() === month - 1 && dt.getUTCDate() === day;
}

export function updateWeldDate(line, no, date) {
  const value = (date ?? '').trim();
  if (value && !isValidDate(value)) {
    const err = new Error('焊接日期格式应为 YYYY-MM-DD 或留空');
    err.status = 400;
    throw err;
  }
  const row = queryWeld(normalizeKey(line), normalizeKey(no));
  if (!row) {
    const err = new Error('焊接数据库中不存在该焊口');
    err.status = 404;
    throw err;
  }
  const now = new Date().toISOString();
  getDb()
    .prepare('UPDATE welds SET weld_date = ?, updated_at = ? WHERE id = ?')
    .run(value, now, row.id);
  return { ...row, weld_date: value, updated_at: now };
}

/** 模型中所有焊缝的焊接状态（每次请求实时读库） */
export function weldStatusList() {
  const database = getDb();
  const stmt = database.prepare('SELECT weld_date FROM welds WHERE line_key = ? AND weld_key = ?');
  return getModelWelds().map((w) => {
    const row = stmt.get(normalizeKey(w.line), normalizeKey(w.no));
    const date = row?.weld_date ?? '';
    return {
      cid: w.cid,
      line: w.line,
      no: w.no,
      sides: w.sides || [],
      weldDate: date,
      welded: !!date,
    };
  });
}

export function stats() {
  const list = weldStatusList();
  const database = getDb();
  const total = database.prepare('SELECT COUNT(*) AS c FROM welds').get().c;
  const weldedRows = database.prepare("SELECT COUNT(*) AS c FROM welds WHERE weld_date IS NOT NULL AND weld_date <> ''").get().c;
  const lastUpdate = database.prepare('SELECT MAX(updated_at) AS t FROM welds').get().t;
  const welded = list.filter((w) => w.welded).length;
  const meta = getMeta();
  return {
    dataGeneratedAt: meta.generatedAt ?? null,
    components: meta.counts?.components ?? 0,
    treeNodes: meta.counts?.treeNodes ?? 0,
    modelWelds: list.length,
    weldedWelds: welded,
    weldedPercent: list.length ? Math.round((welded / list.length) * 1000) / 10 : 0,
    dbRows: total,
    dbWeldedRows: weldedRows,
    dbLastUpdate: lastUpdate || null,
  };
}

/** 焊接台账（仅模型中存在的焊缝，支持检索/筛选/分页） */
export function listModelWelds({ query = '', status = 'all', offset = 0, limit = 50 } = {}) {
  const q = String(query || '').trim().toLowerCase();
  let rows = weldStatusList();
  if (q) {
    rows = rows.filter((r) => r.line.toLowerCase().includes(q) || String(r.no).toLowerCase().includes(q));
  }
  if (status === 'welded') rows = rows.filter((r) => r.welded);
  else if (status === 'unwelded') rows = rows.filter((r) => !r.welded);
  const total = rows.length;
  const start = Math.max(0, Number(offset) || 0);
  const size = Math.min(1000, Math.max(1, Number(limit) || 50));
  return { total, offset: start, limit: size, items: rows.slice(start, start + size) };
}
