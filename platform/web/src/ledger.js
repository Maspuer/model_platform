import { api } from './api.js';

/**
 * 焊接台账：读取焊接数据库（模型中存在的焊缝），支持检索、筛选、就地修改焊接日期
 */
export class Ledger {
  constructor({ onUpdate, onLocate } = {}) {
    this.onUpdate = onUpdate || (() => {});
    this.onLocate = onLocate || (() => {});
    this.dialog = document.getElementById('ledger-dialog');
    this.body = document.getElementById('ledger-body');
    this.count = document.getElementById('ledger-count');
    this.search = document.getElementById('ledger-search');
    this.status = document.getElementById('ledger-status');
    this.limit = 1000;
    this.items = [];
    this.timer = null;

    document.getElementById('ledger-close').addEventListener('click', () => this.dialog.close());
    this.search.addEventListener('input', () => {
      clearTimeout(this.timer);
      this.timer = setTimeout(() => this.refresh(), 220);
    });
    this.status.addEventListener('change', () => this.refresh());
  }

  open() {
    if (!this.dialog.open) this.dialog.showModal();
    this.refresh();
  }

  async refresh() {
    const params = {
      query: this.search.value.trim(),
      status: this.status.value,
      offset: 0,
      limit: this.limit,
    };
    try {
      const data = await api.ledger(params);
      this.items = data.items;
      this.render(data);
    } catch (err) {
      this.count.textContent = `读取失败：${err.message}`;
    }
  }

  render(data) {
    this.body.innerHTML = '';
    for (const item of data.items) {
      const tr = document.createElement('tr');

      const tdLine = document.createElement('td');
      const link = document.createElement('a');
      link.href = '#';
      link.textContent = item.line;
      link.style.color = '#7dd3fc';
      link.style.textDecoration = 'none';
      link.addEventListener('click', (ev) => {
        ev.preventDefault();
        this.dialog.close();
        this.onLocate(item.cid);
      });
      tdLine.appendChild(link);

      const tdNo = document.createElement('td');
      tdNo.textContent = item.no;

      const tdState = document.createElement('td');
      const badge = document.createElement('span');
      badge.className = `badge show ${item.welded ? 'welded' : 'unwelded'}`;
      badge.textContent = item.welded ? '已焊接' : '未焊接';
      tdState.appendChild(badge);

      const tdDate = document.createElement('td');
      const input = document.createElement('input');
      input.type = 'date';
      input.value = item.weldDate || '';
      tdDate.appendChild(input);

      const tdOp = document.createElement('td');
      const save = document.createElement('button');
      save.textContent = '保存';
      save.addEventListener('click', async () => {
        save.disabled = true;
        try {
          await this.onUpdate({ line: item.line, no: item.no, date: input.value });
          await this.refresh();
        } finally {
          save.disabled = false;
        }
      });
      tdOp.appendChild(save);

      tr.append(tdLine, tdNo, tdState, tdDate, tdOp);
      this.body.appendChild(tr);
    }

    const shown = data.items.length;
    this.count.textContent = `共 ${data.total} 条 · 当前显示 ${shown} 条${
      data.total > shown ? '（缩小检索范围查看更多）' : ''
    }`;
  }
}
