import './style.css';
import { api } from './api.js';
import { Viewer } from './viewer.js';
import { StructureTree } from './tree.js';
import { Panel } from './panel.js';
import { Ledger } from './ledger.js';

const startedAt = performance.now();
const el = (id) => document.getElementById(id);

const ui = {
  loading: el('loading'),
  loadBar: el('load-bar'),
  loadText: el('load-text'),
  toast: el('toast'),
  fps: el('stat-fps'),
  components: el('stat-components'),
  tiles: el('stat-tiles'),
  triangles: el('stat-triangles'),
  loadtime: el('stat-loadtime'),
  source: el('stat-source'),
  dataTime: el('data-time'),
  lanChip: el('lan-chip'),
  search: el('tree-search'),
  searchCount: el('search-count'),
  toggleWeld: el('toggle-weld-color'),
};

const viewer = new Viewer(el('canvas-host'));
let currentSelectionToken = 0;

const panel = new Panel({
  onSaveDate: async (payload) => {
    try {
      await api.updateWeldDate(payload);
      showToast(payload.date ? '焊接日期已写入焊接数据库' : '焊接日期已清空', 'ok');
      await refreshWeldState();
      if (tree.activeId) {
        const node = tree.nodesById.get(tree.activeId);
        if (node) await selectNode(node, { fly: false });
      }
      if (ledger.dialog.open) ledger.refresh();
    } catch (err) {
      showToast(`保存失败：${err.message}`, 'error');
    }
  },
});

const tree = new StructureTree(el('tree'), {
  onSelect: (node) => selectNode(node, { fly: true }),
  onFocus: (node) => focusGroup(node),
});

const ledger = new Ledger({
  onUpdate: async (payload) => {
    try {
      await api.updateWeldDate(payload);
      showToast(`${payload.line} / 焊点${payload.no} 已更新`, 'ok');
      await refreshWeldState();
      if (tree.activeId) {
        const node = tree.nodesById.get(tree.activeId);
        if (node) await selectNode(node, { fly: false });
      }
    } catch (err) {
      showToast(`保存失败：${err.message}`, 'error');
    }
  },
  onLocate: (cid) => {
    const node = tree.selectByCid(cid, { fly: false });
    if (node) selectNode(node, { fly: true });
  },
});

/* ------------------------------------------------------------------ 工具 */

let toastTimer = null;
function showToast(message, type = '') {
  ui.toast.textContent = message;
  ui.toast.className = `toast show ${type}`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    ui.toast.className = 'toast';
  }, 2600);
}

function collectCids(node, out = []) {
  if (node.cids) out.push(...node.cids);
  else if (node.cid) out.push(node.cid);
  for (const c of node.children || []) collectCids(c, out);
  return out;
}

viewer.onStats = (stats) => {
  ui.fps.textContent = stats.fps;
  ui.fps.className = stats.fps >= 30 ? 'good' : stats.fps >= 20 ? '' : 'low';
  ui.tiles.textContent = stats.tiles;
  ui.triangles.textContent = Math.round(stats.triangles).toLocaleString();
};

/* ------------------------------------------------------------- 构件选择 */

async function selectNode(node, { fly = false } = {}) {
  if (!node) return;
  const token = ++currentSelectionToken;
  const cids = tree.cidsOf(node);

  if (cids.length) {
    viewer.setSelection(cids.length <= 400 ? cids : []);
    if (fly) {
      const ok = viewer.flyTo(cids);
      if (!ok) showToast('该构件不在当前轻量化瓦片中', 'error');
    }
  } else {
    viewer.setSelection([]);
    if (fly) focusGroup(node);
  }

  const [props, weld] = await Promise.all([
    node.cid ? api.properties(node.cid) : null,
    node.cid ? api.weldByComponent(node.cid) : null,
  ]);
  if (token !== currentSelectionToken) return;

  panel.showComponent({
    node,
    props: props?.found ? props : null,
    weld,
  });
}

function focusGroup(node) {
  const cids = collectCids(node);
  if (!cids.length) return;
  viewer.flyTo(cids);
}

/* ---------------------------------------------------------- 焊接状态同步 */

let weldState = new Map(); // cid -> boolean（仅焊缝构件）

async function refreshWeldState() {
  const data = await api.weldStatus();
  const statusMap = new Map();
  const treeState = new Map();

  for (const item of data.items) {
    const state = item.welded ? 'welded' : 'unwelded';
    const nodes = [item.cid, ...(item.sides || [])];
    for (const cid of nodes) {
      const node = tree.nodeOfCid(cid);
      const all = node ? tree.cidsOf(node) : [cid];
      for (const c of all) statusMap.set(c, state);
    }
    treeState.set(item.cid, item.welded);
  }

  weldState = treeState;
  viewer.setWeldStatus(statusMap);
  tree.setWeldState(treeState);

  panel.setProgress(data.stats);
  ui.components.textContent = data.stats.components ?? 0;
  if (data.stats.dataGeneratedAt) {
    ui.dataTime.textContent = `数据更新时间 ${new Date(data.stats.dataGeneratedAt).toLocaleString('zh-CN')}`;
  }
}

/* ------------------------------------------------------------- 事件绑定 */

el('btn-reset').addEventListener('click', () => viewer.frameAll(true));
el('btn-zoom-in').addEventListener('click', () => viewer.zoomBy(0.7));
el('btn-zoom-out').addEventListener('click', () => viewer.zoomBy(1.4));
el('btn-frame').addEventListener('click', () => {
  const node = tree.activeId ? tree.nodesById.get(tree.activeId) : null;
  if (node) {
    const cids = tree.cidsOf(node).length ? tree.cidsOf(node) : collectCids(node);
    viewer.flyTo(cids);
  } else viewer.frameAll(true);
});
el('btn-fullscreen').addEventListener('click', () => {
  const target = document.querySelector('.viewport');
  if (!document.fullscreenElement) target.requestFullscreen?.();
  else document.exitFullscreen?.();
});
el('btn-sync').addEventListener('click', async () => {
  try {
    await refreshWeldState();
    showToast('已从焊接数据库同步最新焊接状态', 'ok');
  } catch (err) {
    showToast(`同步失败：${err.message}`, 'error');
  }
});
el('btn-ledger').addEventListener('click', () => ledger.open());
el('btn-expand').addEventListener('click', () => tree.expandAll());
el('btn-collapse').addEventListener('click', () => tree.collapseAll());

ui.toggleWeld.addEventListener('change', () => viewer.setWeldColorsEnabled(ui.toggleWeld.checked));

ui.search.addEventListener('input', () => {
  const { count } = tree.search(ui.search.value);
  ui.searchCount.textContent = ui.search.value.trim() ? `${count} 项` : '';
});

const canvas = viewer.renderer.domElement;
let pointerDown = null;
canvas.addEventListener('pointerdown', (e) => {
  if (e.button !== 0) return;
  pointerDown = { x: e.clientX, y: e.clientY, t: performance.now() };
});
canvas.addEventListener('pointerup', (e) => {
  if (!pointerDown) return;
  const dist = Math.hypot(e.clientX - pointerDown.x, e.clientY - pointerDown.y);
  const elapsed = performance.now() - pointerDown.t;
  pointerDown = null;
  if (dist > 5 || elapsed > 700) return;

  const hit = viewer.pick(e.clientX, e.clientY);
  if (!hit) return;
  const node = tree.selectByCid(hit.cid, { fly: false });
  if (node) selectNode(node, { fly: false });
  else showToast('该构件暂无结构树节点', 'error');
});

window.addEventListener('keydown', (e) => {
  if (e.target instanceof HTMLInputElement) return;
  if (e.key === 'f' || e.key === 'F') viewer.frameAll(true);
  if (e.key === 'Escape') {
    viewer.setSelection([]);
    panel.clear();
  }
});

/* --------------------------------------------------------------- 启动 */

async function bootstrap() {
  try {
    const [status, structure] = await Promise.all([api.status(), api.structure()]);

    ui.source.textContent = status.dataSource || 'SQLite · welds.db';
    ui.components.textContent = status.components ?? 0;
    if (status.dataGeneratedAt) {
      ui.dataTime.textContent = `数据更新时间 ${new Date(status.dataGeneratedAt).toLocaleString('zh-CN')}`;
    }
    panel.setProgress(status);

    tree.setData(structure.root);

    const host = location.hostname;
    ui.lanChip.textContent =
      host && host !== 'localhost' && host !== '127.0.0.1' ? `http://${location.host}` : '局域网可访问';

    // 焊接状态与模型并行加载，先出模型后上色
    refreshWeldState().catch((err) => console.error('[weld]', err));

    const tileset = await viewer.load(status.tilesetUrl, {
      onProgress: ({ done, total }) => {
        const percent = Math.round((done / Math.max(1, total)) * 100);
        ui.loadBar.style.width = `${percent}%`;
        ui.loadText.textContent = `已加载瓦片 ${done}/${total} · ${percent}%`;
      },
    });

    ui.loadBar.style.width = '100%';
    const cost = ((performance.now() - startedAt) / 1000).toFixed(1);
    ui.loadText.textContent = `加载完成 · 瓦片 ${tileset.leaves.length} 个 · 耗时 ${cost}s`;
    ui.loadtime.textContent = `${cost}s`;
    ui.tiles.textContent = `${viewer.loadedTiles}/${viewer.totalTiles}`;
    setTimeout(() => ui.loading.classList.add('hidden'), 420);

    viewer.frameAll(false);
  } catch (err) {
    console.error(err);
    ui.loadText.textContent = `加载失败：${err.message}`;
    showToast(err.message, 'error');
  }
}

// 调试钩子（便于定位问题，不影响业务）
window.__app = { viewer, tree, panel, api };

bootstrap();
