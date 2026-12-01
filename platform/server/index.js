/**
 * 轻量化模型管理平台 - 后端服务
 * 静态资源：/tiles（3D Tiles 瓦片）、/（前端构建产物）
 * 业务接口：/api/*
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import compression from 'compression';
import { fileURLToPath } from 'node:url';
import * as store from './store.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const DIST_DIR = path.join(ROOT, 'dist');
const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '0.0.0.0';

const app = express();
app.disable('x-powered-by');
app.use(compression({ threshold: 1024 }));
app.use(express.json({ limit: '512kb' }));

app.use('/api', (req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});

const wrap = (fn) => (req, res, next) => {
  try {
    fn(req, res, next);
  } catch (err) {
    next(err);
  }
};

/* ---------------------------------------------------------------- 基础信息 */

app.get('/api/health', (req, res) => {
  res.json({ ok: true, dataReady: store.dataReady(), time: new Date().toISOString() });
});

app.get(
  '/api/status',
  wrap((req, res) => {
    res.json({
      ...store.stats(),
      tilesetUrl: '/tiles/tileset.json',
      dataSource: process.env.WELD_DB_URL ? 'remote' : 'sqlite:data/welds.db',
    });
  }),
);

app.get(
  '/api/structure',
  wrap((req, res) => {
    res.json(store.getStructure());
  }),
);

app.get(
  '/api/properties/:cid',
  wrap((req, res) => {
    const all = store.getProperties();
    const item = all[req.params.cid];
    if (!item) {
      res.json({ found: false, props: {} });
      return;
    }
    res.json({ found: true, ...item });
  }),
);

/* ---------------------------------------------------------------- 焊接状态 */

app.get(
  '/api/welds/status',
  wrap((req, res) => {
    res.json({ items: store.weldStatusList(), stats: store.stats() });
  }),
);

app.get(
  '/api/welds/component/:cid',
  wrap((req, res) => {
    const record = store.findWeldByComponent(req.params.cid);
    if (!record) {
      res.json({ found: false });
      return;
    }
    res.json({ found: true, ...record });
  }),
);

app.get(
  '/api/welds',
  wrap((req, res) => {
    res.json(
      store.listModelWelds({
        query: req.query.query ?? req.query.q ?? '',
        status: req.query.status ?? 'all',
        offset: req.query.offset ?? 0,
        limit: req.query.limit ?? 50,
      }),
    );
  }),
);

// 更新焊接日期：模拟“云端数据库”被修改，平台刷新后即可同步
app.post(
  '/api/welds/date',
  wrap((req, res) => {
    const { line, no, date } = req.body ?? {};
    if (line === undefined || no === undefined) {
      res.status(400).json({ ok: false, message: '缺少参数 line / no' });
      return;
    }
    const updated = store.updateWeldDate(line, no, date ?? '');
    res.json({ ok: true, weld: updated });
  }),
);

/* ------------------------------------------------------------------ 静态资源 */

const TILES_DIR = path.join(ROOT, 'data', 'tiles');
app.use(
  '/tiles',
  express.static(TILES_DIR, {
    maxAge: '1h',
    setHeaders(res, filePath) {
      if (filePath.endsWith('.b3dm')) res.setHeader('Content-Type', 'application/octet-stream');
    },
  }),
);

if (fs.existsSync(DIST_DIR)) {
  app.use(
    express.static(DIST_DIR, {
      maxAge: '1h',
      index: 'index.html',
      setHeaders(res, filePath) {
        // index.html 引用带哈希的构建产物，必须每次校验，避免发版后仍加载旧入口
        if (filePath.endsWith('index.html')) res.setHeader('Cache-Control', 'no-cache');
      },
    }),
  );
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api')) return next();
    res.sendFile(path.join(DIST_DIR, 'index.html'), { headers: { 'Cache-Control': 'no-cache' } });
  });
} else {
  app.get('/', (req, res) => {
    res
      .status(200)
      .type('html')
      .send(
        '<meta charset="utf-8"><body style="font-family:system-ui;background:#0f172a;color:#cbd5e1;padding:40px">' +
          '<h2>前端尚未构建</h2>' +
          '<p>请先执行 <code style="color:#38bdf8">npm run build</code>，或使用 <code style="color:#38bdf8">npm run dev</code> 启动开发模式。</p>' +
          '<p>数据接口已可用：<a style="color:#38bdf8" href="/api/status">/api/status</a></p>' +
          '</body>',
      );
  });
}

/* ------------------------------------------------------------------ 错误处理 */

app.use((err, req, res, next) => {
  const status = err.status || 500;
  if (status >= 500) console.error('[server]', err);
  res.status(status).json({ ok: false, message: err.message || '服务器内部错误' });
});

/* -------------------------------------------------------------------- 启动 */

if (!store.dataReady()) {
  console.error('[server] 数据未准备完成，请先执行：npm run prepare:data');
}

app.listen(PORT, HOST, () => {
  const nets = os.networkInterfaces();
  const lan = [];
  for (const list of Object.values(nets)) {
    for (const net of list || []) {
      if (net.family === 'IPv4' && !net.internal) lan.push(net.address);
    }
  }
  console.log('');
  console.log('  动力站管道轻量化模型管理平台');
  console.log(`  本机访问:   http://localhost:${PORT}`);
  for (const ip of lan) console.log(`  局域网访问: http://${ip}:${PORT}`);
  console.log(`  数据状态:   ${store.dataReady() ? '正常' : '缺失（请执行 npm run prepare:data）'}`);
  if (!fs.existsSync(DIST_DIR)) console.log('  前端构建:   未构建（可用 npm run dev 或 npm run build）');
  console.log('');
});
