/**
 * 模型结构树：懒加载渲染 + 搜索 + 定位
 */
export class StructureTree {
  constructor(container, { onSelect, onFocus } = {}) {
    this.container = container;
    this.onSelect = onSelect || (() => {});
    this.onFocus = onFocus || (() => {});

    this.root = null;
    this.nodesById = new Map();
    this.cidToNode = new Map();
    this.parentOf = new Map();
    this.domOf = new Map();
    this.countCache = new Map();
    this.expanded = new Set();
    this.activeId = null;
    this.weldState = new Map(); // cid -> boolean
    this.searchQuery = '';

    this.treeEl = document.createElement('div');
    this.container.appendChild(this.treeEl);
  }

  setData(root) {
    this.root = root;
    this.nodesById.clear();
    this.cidToNode.clear();
    this.parentOf.clear();
    this.countCache.clear();

    const walk = (node, parent, depth) => {
      this.nodesById.set(node.id, node);
      if (parent) this.parentOf.set(node.id, parent);
      if (node.cid) this.cidToNode.set(node.cid, node);
      for (const cid of node.cids || []) this.cidToNode.set(cid, node);
      // 默认展开到“动力站”层级（深度 0~3），便于直接看到管线列表
      if (depth <= 3 && node.children?.length) this.expanded.add(node.id);
      (node.children || []).forEach((c) => walk(c, node, depth + 1));
    };
    walk(root, null, 0);

    this.render();
  }

  nodeOfCid(cid) {
    return this.cidToNode.get(cid) || null;
  }

  cidsOf(node) {
    if (!node) return [];
    if (node.cids && node.cids.length) return node.cids;
    return node.cid ? [node.cid] : [];
  }

  countComponents(node) {
    if (!node) return 0;
    if (this.countCache.has(node.id)) return this.countCache.get(node.id);
    let n = node.cid ? 1 : 0;
    for (const c of node.children || []) n += this.countComponents(c);
    this.countCache.set(node.id, n);
    return n;
  }

  /* ------------------------------------------------------------- DOM 渲染 */

  render() {
    this.treeEl.innerHTML = '';
    this.domOf.clear();
    if (!this.root) return;
    this.expanded.add(this.root.id);
    this.treeEl.appendChild(this.renderNode(this.root, 0));
  }

  renderNode(node, depth) {
    const wrap = document.createElement('div');
    wrap.className = 'tree-node';
    wrap.dataset.id = node.id;

    const row = document.createElement('div');
    row.className = 'tree-row';
    row.style.paddingLeft = `${4 + depth * 8}px`;
    row.dataset.id = node.id;

    const hasChildren = !!(node.children && node.children.length);
    const caret = document.createElement('span');
    caret.className = 'caret';
    caret.textContent = hasChildren ? '▶' : '';
    if (hasChildren && this.expanded.has(node.id)) caret.classList.add('open');
    row.appendChild(caret);

    const icon = document.createElement('span');
    icon.className = `icon ${this.iconClass(node, depth)}`;
    row.appendChild(icon);

    const label = document.createElement('span');
    label.className = 'label';
    label.textContent = node.name;
    label.title = node.name;
    row.appendChild(label);

    if (node.cid && node.name === 'Weld') {
      const dot = document.createElement('span');
      dot.className = 'weld-dot';
      dot.dataset.cid = node.cid;
      this.applyWeldDot(dot, node.cid);
      row.appendChild(dot);
    } else if (!node.cid) {
      const count = document.createElement('span');
      count.className = 'count';
      count.textContent = this.countComponents(node) || '';
      row.appendChild(count);
    }

    row.addEventListener('click', (ev) => {
      ev.stopPropagation();
      if (hasChildren) this.toggle(node);
      this.select(node, { fly: true });
    });
    row.addEventListener('dblclick', (ev) => {
      ev.stopPropagation();
      if (!node.cid) this.onFocus(node);
    });

    wrap.appendChild(row);
    this.domOf.set(node.id, { wrap, row, caret });

    if (hasChildren && this.expanded.has(node.id)) {
      const children = document.createElement('div');
      children.className = 'tree-children';
      for (const child of node.children) children.appendChild(this.renderNode(child, depth + 1));
      wrap.appendChild(children);
    }
    return wrap;
  }

  iconClass(node, depth) {
    if (node.cid) return node.name === 'Weld' ? 'weld' : 'part';
    if (depth <= 3) return 'group';
    return 'line';
  }

  applyWeldDot(dot, cid) {
    const welded = this.weldState.get(cid);
    dot.className = 'weld-dot';
    if (welded === true) dot.classList.add('welded');
    else if (welded === false) dot.classList.add('unwelded');
    dot.title = welded === true ? '已焊接' : welded === false ? '未焊接' : '无焊接记录';
  }

  toggle(node) {
    if (this.expanded.has(node.id)) this.expanded.delete(node.id);
    else this.expanded.add(node.id);
    this.rerenderNode(node);
  }

  rerenderNode(node) {
    const entry = this.domOf.get(node.id);
    if (!entry) return;
    const fresh = this.renderNode(node, this.depthOf(node.id));
    entry.wrap.replaceWith(fresh);
  }

  depthOf(nodeId) {
    let d = 0;
    let cur = this.parentOf.get(nodeId);
    while (cur) {
      d++;
      cur = this.parentOf.get(cur.id);
    }
    return d;
  }

  expandAll() {
    for (const node of this.nodesById.values()) if (node.children?.length) this.expanded.add(node.id);
    this.render();
    this.restoreActive();
  }

  collapseAll() {
    this.expanded.clear();
    if (this.root) this.expanded.add(this.root.id);
    this.render();
    this.restoreActive();
  }

  restoreActive() {
    if (this.activeId && this.domOf.has(this.activeId)) {
      this.domOf.get(this.activeId).row.classList.add('active');
    }
  }

  expandPath(node) {
    let cur = this.parentOf.get(node.id);
    let changed = false;
    while (cur) {
      if (!this.expanded.has(cur.id)) {
        this.expanded.add(cur.id);
        changed = true;
      }
      cur = this.parentOf.get(cur.id);
    }
    if (changed) this.render();
    else if (this.domOf.size && !this.domOf.has(node.id)) this.render();
  }

  select(node, { fly = false, scroll = true } = {}) {
    if (!node) return;
    this.expandPath(node);
    if (this.activeId && this.domOf.has(this.activeId)) {
      this.domOf.get(this.activeId).row.classList.remove('active');
    }
    this.activeId = node.id;
    const entry = this.domOf.get(node.id);
    if (entry) {
      entry.row.classList.add('active');
      if (scroll) entry.row.scrollIntoView({ block: 'nearest' });
    }
    if (fly) this.onSelect(node);
  }

  selectByCid(cid, opts) {
    const node = this.cidToNode.get(cid);
    if (node) this.select(node, opts);
    return node || null;
  }

  /* ------------------------------------------------------------- 搜索 */

  search(query) {
    this.searchQuery = (query || '').trim().toLowerCase();
    if (!this.searchQuery) {
      this.render();
      this.restoreActive();
      return { count: 0 };
    }

    const matches = [];
    for (const node of this.nodesById.values()) {
      const text = `${node.name}`.toLowerCase();
      if (text.includes(this.searchQuery)) matches.push(node);
    }

    this.treeEl.innerHTML = '';
    this.domOf.clear();

    if (!matches.length) {
      const empty = document.createElement('div');
      empty.className = 'tree-empty';
      empty.textContent = '未找到匹配的构件';
      this.treeEl.appendChild(empty);
      return { count: 0 };
    }

    const limited = matches.slice(0, 200);
    for (const node of limited) {
      const row = document.createElement('div');
      row.className = 'tree-row';
      row.style.paddingLeft = '10px';

      const icon = document.createElement('span');
      icon.className = `icon ${this.iconClass(node, 4)}`;
      row.appendChild(icon);

      const label = document.createElement('span');
      label.className = 'label';
      label.textContent = node.name;
      row.appendChild(label);

      const count = document.createElement('span');
      count.className = 'count';
      count.textContent = node.cid ? '' : this.countComponents(node);
      row.appendChild(count);

      if (node.cid && node.name === 'Weld') {
        const dot = document.createElement('span');
        dot.className = 'weld-dot';
        this.applyWeldDot(dot, node.cid);
        row.appendChild(dot);
      }

      row.addEventListener('click', () => {
        const input = document.getElementById('tree-search');
        if (input) input.value = '';
        this.searchQuery = '';
        this.render();
        this.select(node, { fly: true });
      });

      this.treeEl.appendChild(row);
    }

    if (matches.length > limited.length) {
      const more = document.createElement('div');
      more.className = 'tree-empty';
      more.textContent = `仅显示前 ${limited.length} 条，共 ${matches.length} 条匹配`;
      this.treeEl.appendChild(more);
    }

    return { count: matches.length };
  }

  /* ---------------------------------------------------------- 焊接状态 */

  setWeldState(stateMap) {
    this.weldState = stateMap;
    if (this.searchQuery) return;
    for (const [cid, welded] of stateMap) {
      const node = this.cidToNode.get(cid);
      if (!node || node.name !== 'Weld') continue;
      const entry = this.domOf.get(node.id);
      if (!entry) continue;
      const dot = entry.row.querySelector('.weld-dot');
      if (dot) this.applyWeldDot(dot, cid);
    }
  }
}
