const PROP_ORDER = [
  'EP3D_焊点编号',
  'EP3D_元件编号',
  'EP3D_元件1编号',
  'EP3D_元件2编号',
  'EP3D_管 线 号',
  'EP3D_名称规格',
  'EP3D_材料',
  'EP3D_材料编码',
  'EP3D_公称直径',
  'EP3D_制造标准',
  'EP3D_等级名称',
  'EP3D_端面类型',
  'EP3D_连接焊口编号',
  'EP3D_管长',
  'EP3D_管中心标高',
  'EP3D_焊点坐标',
  'EP3D_元件坐标',
  'EP3D_元件1名称',
  'EP3D_元件2名称',
  'EP3D_阀门位号',
  'EP3D_仪表位号',
  'EP3D_管嘴编号',
];

export class Panel {
  constructor({ onSaveDate } = {}) {
    this.onSaveDate = onSaveDate || (() => {});
    this.el = {
      percent: document.getElementById('stat-percent'),
      welded: document.getElementById('stat-welded'),
      total: document.getElementById('stat-total'),
      ring: document.getElementById('progress-ring'),
      sub: document.getElementById('progress-sub'),
      title: document.getElementById('comp-title'),
      tag: document.getElementById('comp-tag'),
      path: document.getElementById('comp-path'),
      props: document.getElementById('comp-props'),
      badge: document.getElementById('weld-badge'),
      weld: document.getElementById('weld-body'),
    };
    this.current = null;
  }

  setProgress(stats) {
    if (!stats) return;
    const percent = stats.weldedPercent ?? 0;
    this.el.percent.textContent = `${percent}%`;
    this.el.welded.textContent = stats.weldedWelds ?? 0;
    this.el.total.textContent = stats.modelWelds ?? 0;
    this.el.ring.style.setProperty('--p', percent);
    const rows = stats.dbRows ? `焊接库 ${stats.dbRows.toLocaleString()} 条记录` : '';
    const last = stats.dbLastUpdate ? `最近更新 ${formatTime(stats.dbLastUpdate)}` : '';
    this.el.sub.textContent = [rows, last].filter(Boolean).join(' · ') || '数据已同步';
  }

  clear() {
    this.current = null;
    this.el.title.textContent = '构件属性';
    this.el.tag.textContent = '';
    this.el.tag.style.display = 'none';
    this.el.path.textContent = '未选择构件';
    this.el.props.innerHTML = '<div class="empty">点击模型构件或左侧结构树节点查看 EP3D 属性</div>';
    this.el.badge.className = 'badge';
    this.el.weld.innerHTML = '<div class="empty">未选择焊缝构件</div>';
  }

  showComponent({ node, props, weld }) {
    this.current = { node, props, weld };

    const name = props?.name || node.name;
    this.el.title.textContent = name;
    this.el.tag.textContent = node.cid ? '构件' : '分组';
    this.el.tag.style.display = 'inline-block';
    this.el.path.textContent = props?.path || this.pathOf(node);

    const entries = Object.entries(props?.props || {});
    if (!entries.length) {
      this.el.props.innerHTML = '<div class="empty">该构件没有挂接 EP3D 属性（可能为空间/设备构件）</div>';
    } else {
      entries.sort((a, b) => {
        const ia = PROP_ORDER.indexOf(a[0]);
        const ib = PROP_ORDER.indexOf(b[0]);
        return (ia < 0 ? 999 : ia) - (ib < 0 ? 999 : ib);
      });
      const table = document.createElement('table');
      for (const [key, value] of entries) {
        const tr = document.createElement('tr');
        const td1 = document.createElement('td');
        td1.textContent = key.replace(/^EP3D_/, '');
        td1.title = key;
        const td2 = document.createElement('td');
        td2.textContent = value;
        tr.append(td1, td2);
        table.appendChild(tr);
      }
      this.el.props.innerHTML = '';
      this.el.props.appendChild(table);
    }

    this.renderWeld(weld, node);
  }

  pathOf(node) {
    return node?.name || '';
  }

  renderWeld(weld, node) {
    const badge = this.el.badge;
    const body = this.el.weld;

    if (!weld || !weld.found) {
      badge.className = 'badge none show';
      badge.textContent = '无焊接记录';
      body.innerHTML =
        node?.name === 'Weld'
          ? '<div class="empty">未在焊接数据库中匹配到该焊缝</div>'
          : '<div class="empty">该构件不是焊缝，也非焊缝两侧构件</div>';
      return;
    }

    const welded = !!weld.weldDate;
    badge.className = `badge ${welded ? 'welded' : 'unwelded'} show`;
    badge.textContent = weld.isWeldComponent ? (welded ? '已焊接' : '未焊接') : '焊缝关联构件';

    const rows = [
      ['管线号', weld.line],
      ['焊点编号', weld.no],
      ['焊接日期', weld.weldDate || '（空 = 未焊接）'],
      ['焊点类型', [weld.weldType, weld.weldMethod].filter(Boolean).join(' / ') || '—'],
      ['材料唯一码1', weld.material1 || '—'],
      ['材料唯一码2', weld.material2 || '—'],
    ];
    if (!weld.isWeldComponent) rows.unshift(['关联构件', '焊缝两侧构件']);

    const grid = document.createElement('div');
    grid.className = 'weld-grid';
    for (const [k, v] of rows) {
      const span = document.createElement('span');
      span.textContent = k;
      const b = document.createElement('b');
      b.textContent = v;
      grid.append(span, b);
    }

    body.innerHTML = '';
    body.appendChild(grid);

    const editor = document.createElement('div');
    editor.className = 'date-editor';
    const input = document.createElement('input');
    input.type = 'date';
    input.value = weld.weldDate || '';
    input.title = '修改后立即写入焊接数据库，刷新页面即可同步到模型';
    const save = document.createElement('button');
    save.textContent = '保存日期';
    const clear = document.createElement('button');
    clear.textContent = '清空';
    clear.style.borderColor = '#475569';
    clear.style.background = 'rgba(148,163,184,0.12)';
    clear.style.color = '#cbd5e1';

    save.addEventListener('click', () => this.onSaveDate({ line: weld.line, no: weld.no, date: input.value }));
    clear.addEventListener('click', () => {
      input.value = '';
      this.onSaveDate({ line: weld.line, no: weld.no, date: '' });
    });

    editor.append(input, save, clear);
    body.appendChild(editor);
  }
}

function formatTime(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
