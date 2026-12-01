/**
 * 数据准备脚本
 *
 * 输入（自动探测，见下方 MODEL_DIR_CANDIDATES / XLSX_CANDIDATES）：
 *   动力站管道模型和属性文件/{tileset.json, *.b3dm, structure.json, 全部对象属性.csv}
 *   动力站焊接数据库.xlsx
 * 默认放在仓库根或 轻量化模型管理平台开发⭐⭐⭐⭐/ 下，也可用 MODEL_DIR / WELD_XLSX / MODEL_SRC 指定。
 *
 * 输出：data/
 *   ├─ tiles/            模型瓦片（tileset.json + b3dm）
 *   ├─ structure.json    精简后的结构树（已剔除几何叶子节点，构件节点直接携带 componentId）
 *   ├─ properties.json   构件 componentId -> EP3D 属性
 *   ├─ welds.json        模型中焊缝构件 <-> 焊接数据库记录的挂接关系
 *   ├─ welds.db          焊接数据库（SQLite，含虚拟焊接日期）
 *   └─ meta.json         统计信息
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { readWorksheet } from './lib/xlsx.js';
import { normalizeKey } from '../shared/key.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const DATA_DIR = path.join(ROOT, 'data');

const REPO_ROOT = path.resolve(ROOT, '..');
const MODEL_DIR_NAME = '动力站管道模型和属性文件';
const XLSX_NAME = '动力站焊接数据库.xlsx';

const pickExisting = (candidates) => candidates.find((p) => p && fs.existsSync(p)) || null;

/**
 * 数据源自动探测（按优先级）：
 *   1. MODEL_DIR / WELD_XLSX 环境变量（精确到目录 / 文件）
 *   2. MODEL_SRC 环境变量（含“动力站管道模型和属性文件”与 xlsx 的父目录）
 *   3. 仓库根：      <repo>/动力站管道模型和属性文件
 *   4. 原始题目目录：<repo>/轻量化模型管理平台开发⭐⭐⭐⭐/动力站管道模型和属性文件
 *   5. platform 目录内
 */
const MODEL_DIR_CANDIDATES = [
  process.env.MODEL_DIR,
  process.env.MODEL_SRC && path.join(process.env.MODEL_SRC, MODEL_DIR_NAME),
  path.join(REPO_ROOT, MODEL_DIR_NAME),
  path.join(REPO_ROOT, '轻量化模型管理平台开发⭐⭐⭐⭐', MODEL_DIR_NAME),
  path.join(ROOT, MODEL_DIR_NAME),
].filter(Boolean);

const MODEL_DIR = pickExisting(MODEL_DIR_CANDIDATES);

const XLSX_CANDIDATES = [
  process.env.WELD_XLSX,
  process.env.MODEL_SRC && path.join(process.env.MODEL_SRC, XLSX_NAME),
  MODEL_DIR && path.join(path.dirname(MODEL_DIR), XLSX_NAME),
  path.join(REPO_ROOT, XLSX_NAME),
  path.join(REPO_ROOT, '轻量化模型管理平台开发⭐⭐⭐⭐', XLSX_NAME),
  path.join(ROOT, XLSX_NAME),
].filter(Boolean);

const XLSX_FILE = pickExisting(XLSX_CANDIDATES);

/* ---------------------------------------------------------------- 工具函数 */

function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else inQuotes = false;
      } else field += ch;
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else if (ch !== '\r') {
      field += ch;
    }
  }
  if (field.length || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

/** FNV-1a：用于生成稳定可复现的“虚拟”焊接日期 */
function hashString(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

function formatDate(baseMs, offsetDays) {
  const d = new Date(baseMs + offsetDays * 86400000);
  return d.toISOString().slice(0, 10);
}

function stripBom(text) {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

const log = (...args) => console.log('[prepare]', ...args);

/* ------------------------------------------------------------ 1. 结构树解析 */

function buildPathMap(rootNode) {
  /**
   * CSV 中的 tree_key 规则（逆向自数据）：
   *   - 从根节点开始，逐级用 "/" 连接节点名
   *   - 深度 >= 4 的节点附加同名同级序号，如 "Weld[1]"；深度 < 4 不加序号
   */
  const map = new Map();
  map.set(rootNode.name, rootNode);

  const walk = (node, prefix, depth) => {
    const total = new Map();
    for (const child of node.children || []) {
      total.set(child.name, (total.get(child.name) || 0) + 1);
    }
    const seen = new Map();
    for (const child of node.children || []) {
      const idx = (seen.get(child.name) || 0) + 1;
      seen.set(child.name, idx);
      const suffix = depth + 1 >= 4 ? `[${idx}]` : '';
      const p = `${prefix}/${child.name}${suffix}`;
      map.set(p, child);
      walk(child, p, depth + 1);
    }
  };
  walk(rootNode, rootNode.name, 0);
  return map;
}

function compactNode(node) {
  const cids = [];
  const restChildren = [];
  for (const child of node.children || []) {
    if (child.componentId) cids.push(child.componentId);
    else restChildren.push(child);
  }
  const out = { id: node.id, name: node.name };
  if (cids.length) {
    out.cid = cids[0];
    if (cids.length > 1) out.cids = cids;
  }
  if (restChildren.length) out.children = restChildren.map(compactNode);
  return out;
}

/* ------------------------------------------------------------------ 2. 主流程 */

async function main() {
  // 已生成数据时默认跳过（避免覆盖平台上修改过的焊接日期），需要重建请加 --force
  const force = process.argv.includes('--force');
  if (!force && fs.existsSync(path.join(DATA_DIR, 'welds.db')) && fs.existsSync(path.join(DATA_DIR, 'meta.json'))) {
    log('数据已存在，跳过生成（如需重建请执行：npm run prepare:data -- --force）');
    return;
  }

  if (!MODEL_DIR) {
    console.error('[prepare] 未找到“动力站管道模型和属性文件”目录，已尝试：');
    for (const p of MODEL_DIR_CANDIDATES) console.error('   -', p);
    console.error('[prepare] 可用 MODEL_DIR=/绝对路径/动力站管道模型和属性文件 指定');
    process.exit(1);
  }
  if (!XLSX_FILE) {
    console.error('[prepare] 未找到“动力站焊接数据库.xlsx”，已尝试：');
    for (const p of XLSX_CANDIDATES) console.error('   -', p);
    console.error('[prepare] 可用 WELD_XLSX=/绝对路径/动力站焊接数据库.xlsx 指定');
    process.exit(1);
  }
  log(`模型目录: ${MODEL_DIR}`);
  log(`焊接库:   ${XLSX_FILE}`);

  fs.mkdirSync(DATA_DIR, { recursive: true });
  const tilesOut = path.join(DATA_DIR, 'tiles');
  fs.mkdirSync(tilesOut, { recursive: true });

  /* 2.1 复制模型瓦片 ------------------------------------------------------ */
  log('复制模型瓦片 ...');
  const tileFiles = fs.readdirSync(MODEL_DIR).filter((f) => f.endsWith('.b3dm') || f === 'tileset.json');
  let copied = 0;
  for (const file of tileFiles) {
    const src = path.join(MODEL_DIR, file);
    const dst = path.join(tilesOut, file);
    const srcStat = fs.statSync(src);
    if (fs.existsSync(dst) && fs.statSync(dst).size === srcStat.size) continue;
    fs.copyFileSync(src, dst);
    copied++;
  }
  log(`瓦片 ${tileFiles.length} 个（本次拷贝 ${copied} 个）`);

  /* 2.2 结构树 ------------------------------------------------------------ */
  log('解析结构树 ...');
  const rawStructure = JSON.parse(stripBom(fs.readFileSync(path.join(MODEL_DIR, 'structure.json'), 'utf8')));
  const rawRoot = rawStructure.roots[0];
  const pathMap = buildPathMap(rawRoot);
  log(`结构树原始节点 ${pathMap.size} 个`);

  /* 2.3 属性 CSV ---------------------------------------------------------- */
  log('解析对象属性 CSV ...');
  const csvText = stripBom(fs.readFileSync(path.join(MODEL_DIR, '全部对象属性.csv'), 'utf8'));
  const csvRows = parseCsv(csvText);
  const csvHeader = csvRows.shift();
  const col = (name) => csvHeader.indexOf(name);
  const iTreeKey = col('tree_key');
  const iLineName = col('line_name');
  const iComponentName = col('component_name');
  const iDisplayPath = col('display_path');
  const iWeldNo = col('EP3D_焊点编号');
  const iLineNo = col('EP3D_管 线 号');
  const iPartCode = col('EP3D_元件编号');
  const iSide1 = col('EP3D_元件1编号');
  const iSide2 = col('EP3D_元件2编号');

  const properties = {}; // cid -> { name, line, path, props }
  const partIndex = new Map(); // `${lineKey}|${partKey}` -> cid
  const partIndexGlobal = new Map(); // partKey -> cid
  const weldCandidates = [];
  const cidOfNode = new Map(); // node -> [cid...]

  for (const cells of csvRows) {
    if (!cells || !cells.length) continue;
    const get = (i) => (i >= 0 ? (cells[i] ?? '').trim() : '');
    const treeKey = get(iTreeKey);
    const node = pathMap.get(treeKey);
    if (!node) continue;
    const geoKids = (node.children || []).filter((c) => c.componentId);
    if (!geoKids.length) continue;
    const cids = geoKids.map((c) => c.componentId);
    cidOfNode.set(node, cids);

    const props = {};
    csvHeader.forEach((header, idx) => {
      if (!header.startsWith('EP3D_')) return;
      const value = (cells[idx] ?? '').trim();
      if (value) props[header] = value;
    });

    const lineNo = get(iLineNo);
    const lineKey = normalizeKey(lineNo);
    const entry = {
      name: get(iComponentName),
      line: lineNo,
      path: get(iDisplayPath) || treeKey,
      props,
    };
    properties[cids[0]] = entry;

    const partCode = get(iPartCode);
    if (partCode) {
      const pk = normalizeKey(partCode);
      partIndex.set(`${lineKey}|${pk}`, cids[0]);
      if (!partIndexGlobal.has(pk)) partIndexGlobal.set(pk, cids[0]);
    }

    const weldNo = get(iWeldNo);
    if (weldNo) {
      weldCandidates.push({
        line: lineNo,
        no: weldNo,
        cid: cids[0],
        sideCodes: [get(iSide1), get(iSide2)].filter(Boolean),
        lineKey,
      });
    }
  }
  log(`属性构件 ${Object.keys(properties).length} 个，焊缝候选 ${weldCandidates.length} 个`);

  /* 2.4 焊缝 -> 两侧构件 -------------------------------------------------- */
  const weldMap = new Map();
  for (const item of weldCandidates) {
    const key = `${item.lineKey}|${normalizeKey(item.no)}`;
    if (weldMap.has(key)) continue;
    const sides = [];
    for (const code of item.sideCodes) {
      const pk = normalizeKey(code);
      const cid = partIndex.get(`${item.lineKey}|${pk}`) ?? partIndexGlobal.get(pk);
      if (cid && cid !== item.cid && !sides.includes(cid)) sides.push(cid);
    }
    weldMap.set(key, { line: item.line, no: item.no, cid: item.cid, sides });
  }
  const weldRecords = [...weldMap.values()];
  log(`模型焊缝 ${weldRecords.length} 条，其中可定位两侧构件 ${weldRecords.filter((w) => w.sides.length).length} 条`);

  /* 2.5 精简结构树 -------------------------------------------------------- */
  const compactRoot = compactNode(rawRoot);
  fs.writeFileSync(path.join(DATA_DIR, 'structure.json'), JSON.stringify({ root: compactRoot }));

  // 属性与焊缝挂接关系
  fs.writeFileSync(path.join(DATA_DIR, 'properties.json'), JSON.stringify(properties));
  fs.writeFileSync(path.join(DATA_DIR, 'welds.json'), JSON.stringify(weldRecords));

  /* 2.6 焊接数据库入库 ---------------------------------------------------- */
  log('导入焊接数据库 xlsx ...');
  const { headers, rows } = readWorksheet(XLSX_FILE);
  const hIdx = (name) => headers.indexOf(name);
  const cLine = hIdx('管线号');
  const cNo = hIdx('焊点编号');
  const cDia = hIdx('公称直径');
  const cType = hIdx('焊点类型');
  const cMethod = hIdx('焊接类型');
  const cMat1 = hIdx('材料唯一码1');
  const cMat2 = hIdx('材料唯一码2');
  const cPos = hIdx('焊点位置');
  const cDate = hIdx('焊接日期');
  if (cLine < 0 || cNo < 0) throw new Error('焊接数据库缺少“管线号”或“焊点编号”列');

  const dbFile = path.join(DATA_DIR, 'welds.db');
  fs.rmSync(dbFile, { force: true });
  const db = new DatabaseSync(dbFile);
  db.exec(`
    CREATE TABLE welds (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      line_no    TEXT NOT NULL,
      weld_no    TEXT NOT NULL,
      line_key   TEXT NOT NULL,
      weld_key   TEXT NOT NULL,
      diameter   TEXT,
      weld_type  TEXT,
      weld_method TEXT,
      material1  TEXT,
      material2  TEXT,
      position   TEXT,
      weld_date  TEXT,
      updated_at TEXT
    );
    CREATE UNIQUE INDEX idx_welds_key ON welds (line_key, weld_key);
    CREATE INDEX idx_welds_line ON welds (line_key);
  `);

  const insert = db.prepare(`
    INSERT INTO welds (line_no, weld_no, line_key, weld_key, diameter, weld_type, weld_method, material1, material2, position, weld_date)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const nowIso = new Date().toISOString();
  db.exec('BEGIN');
  let inserted = 0;
  const keySet = new Set();
  for (const r of rows) {
    const line = (r[cLine] ?? '').trim();
    const no = (r[cNo] ?? '').trim();
    if (!line && !no) continue;
    const lineKey = normalizeKey(line);
    const weldKey = normalizeKey(no);
    insert.run(
      line,
      no,
      lineKey,
      weldKey,
      cDia >= 0 ? r[cDia] ?? '' : '',
      cType >= 0 ? r[cType] ?? '' : '',
      cMethod >= 0 ? r[cMethod] ?? '' : '',
      cMat1 >= 0 ? r[cMat1] ?? '' : '',
      cMat2 >= 0 ? r[cMat2] ?? '' : '',
      cPos >= 0 ? r[cPos] ?? '' : '',
      cDate >= 0 ? (r[cDate] ?? '').trim() : '',
    );
    keySet.add(`${lineKey}|${weldKey}`);
    inserted++;
  }
  db.exec('COMMIT');
  log(`焊接数据库记录 ${inserted} 条`);

  /* 2.7 写入虚拟焊接日期（约 45% 的焊缝） -------------------------------- */
  const update = db.prepare('UPDATE welds SET weld_date = ?, updated_at = ? WHERE line_key = ? AND weld_key = ?');
  const baseMs = Date.UTC(2025, 2, 1); // 2025-03-01 起，向后铺开约 15 个月
  let seeded = 0;
  let linked = 0;
  db.exec('BEGIN');
  for (const w of weldRecords) {
    const key = `${normalizeKey(w.line)}|${normalizeKey(w.no)}`;
    if (!keySet.has(key)) continue;
    linked++;
    const h = hashString(key);
    if (h % 100 >= 45) continue;
    const dayOffset = h % 450;
    update.run(formatDate(baseMs, dayOffset), nowIso, normalizeKey(w.line), normalizeKey(w.no));
    seeded++;
  }
  db.exec('COMMIT');
  log(`模型焊缝与数据库匹配 ${linked}/${weldRecords.length} 条，写入虚拟焊接日期 ${seeded} 条`);

  /* 2.8 Draco 解码器（供前端 DRACOLoader 使用） --------------------------- */
  const dracoSrc = path.join(ROOT, 'node_modules', 'three', 'examples', 'jsm', 'libs', 'draco', 'gltf');
  const dracoDst = path.join(ROOT, 'web', 'public', 'draco');
  if (fs.existsSync(dracoSrc)) {
    fs.mkdirSync(dracoDst, { recursive: true });
    for (const f of fs.readdirSync(dracoSrc)) {
      fs.copyFileSync(path.join(dracoSrc, f), path.join(dracoDst, f));
    }
    log('已复制 Draco 解码器到 web/public/draco');
  } else {
    log('警告：未找到 three 的 Draco 解码器（请先执行 npm install）');
  }

  /* 2.9 元数据 ------------------------------------------------------------ */
  let treeNodes = 0;
  const countNodes = (n) => {
    treeNodes++;
    (n.children || []).forEach(countNodes);
  };
  countNodes(compactRoot);

  const meta = {
    generatedAt: nowIso,
    source: MODEL_DIR,
    weldDb: XLSX_FILE,
    counts: {
      treeNodes,
      components: Object.keys(properties).length,
      weldRows: inserted,
      modelWelds: weldRecords.length,
      linkedWelds: linked,
      seededWelds: seeded,
      tiles: tileFiles.length,
    },
  };
  fs.writeFileSync(path.join(DATA_DIR, 'meta.json'), JSON.stringify(meta, null, 2));
  log('完成：', JSON.stringify(meta.counts));
}

main().catch((err) => {
  console.error('[prepare] 失败：', err);
  process.exit(1);
});
