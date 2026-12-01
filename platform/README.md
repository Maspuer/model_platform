# 动力站管道轻量化模型管理平台

基于 `tileset.json + b3dm`（3D Tiles 1.0）的网页端轻量化模型平台，实现模型审阅、结构树/属性挂接、焊缝焊接日期云端同步与焊接进度可视化。

| 试题 | 实现要点 | 代码位置 |
| --- | --- | --- |
| 试题一 平台搭建 | Node + Express 提供局域网服务；three.js 自研 3D Tiles 加载器（Draco 解码、LOD 叶子瓦片选取、按需上色）；鼠标左键旋转 / 右键平移 / 滚轮缩放，附放大、缩小、复位按钮 | `server/`、`web/src/viewer.js`、`web/src/model.js` |
| 试题二 交互与属性挂接 | 结构树与模型双向联动（点树高亮+飞行定位，点构件高亮+展开定位结构树）；属性面板展示 EP3D 属性 | `web/src/tree.js`、`web/src/panel.js` |
| 试题三 焊接状态同步 | `动力站焊接数据库.xlsx` 导入 SQLite（`data/welds.db`）；焊接日期按接口实时读库，刷新页面即同步；平台内可直接修改焊接日期（写库） | `scripts/prepare-data.js`、`server/store.js`、`web/src/ledger.js` |
| 加试 焊接进度可视化 | 已焊接焊缝及其两侧构件着色为绿色，未焊接为红色，可开关；面板显示焊接进度百分比 | `web/src/viewer.js`（`colorKeyFor` / `applyColor`）、`web/src/main.js`（`refreshWeldState`） |

## 1. 环境要求

- Node.js **>= 22.13**（使用了内置 `node:sqlite`；22.13 起无需实验标志；本项目在 Node 24 上验证）
- 浏览器：Chrome / Edge 等支持 WebGL2 的现代浏览器

## 2. 快速开始

```bash
cd platform
npm install          # 安装依赖，并自动执行 scripts/prepare-data.js 生成数据
npm run build        # 构建前端到 dist/
npm start            # 启动服务，默认 3000 端口，监听 0.0.0.0
```

启动后控制台会打印本机与局域网访问地址，例如：

```
本机访问:   http://localhost:3000
局域网访问: http://192.168.11.9:3000
```

局域网内其他机器用「局域网访问」地址即可打开平台（如被防火墙拦截，需放行 3000 端口）。

开发模式（前端热更新 + 接口代理）：

```bash
npm run dev          # vite:5173 代理 /api、/tiles 到 3000
```

重建数据（会重新生成结构树/属性/焊接库，并重置虚拟焊接日期）：

```bash
npm run prepare:data -- --force
```

## 3. 目录结构

```
platform/
├─ scripts/
│  ├─ prepare-data.js        # 数据准备：结构树、EP3D 属性、焊缝挂接、焊接库入库 + 虚拟日期
│  └─ lib/xlsx.js            # 零依赖 xlsx 读取器（解析 zip + sharedStrings + sheet1）
├─ server/
│  ├─ index.js               # Express 服务：REST API + 瓦片静态资源 + 前端静态资源
│  └─ store.js               # 数据访问层（静态 JSON + SQLite 焊接库）
├─ shared/key.js             # 挂接键规范化（去多余空格、统一大小写）
├─ web/
│  ├─ index.html
│  ├─ vite.config.js
│  └─ src/
│     ├─ main.js             # 启动与交互编排
│     ├─ viewer.js           # three.js 场景、着色、拾取、高亮、飞行动画、FPS 统计
│     ├─ model.js            # tileset.json 解析与叶子瓦片选取
│     ├─ b3dm.js             # b3dm 头/FeatureTable/BatchTable/glb 解析
│     ├─ tree.js             # 结构树（懒渲染、搜索、定位、焊接状态圆点）
│     ├─ panel.js            # 属性面板、焊接信息、进度卡片
│     └─ ledger.js           # 焊接台账（检索、筛选、就地改日期）
└─ data/                     # 由 prepare-data.js 生成
   ├─ tiles/  ├─ structure.json  ├─ properties.json  ├─ welds.json  ├─ welds.db  └─ meta.json
```

## 4. 数据挂接规则

1. **结构树 ↔ 模型构件**：`structure.json` 中 `hasGeometry` 节点的 `componentId`（如 `cmp_hash_662540288_192`）与 b3dm `BatchTable.componentId` 一一对应。
2. **构件 ↔ EP3D 属性**：`全部对象属性.csv` 的 `tree_key`（形如 `动力站.nwc/02/金丹项目0728/动力站/WW-08001-80-QHA[1]/GASK[1]`）按「深度 ≥ 4 追加同名同级序号」的规则还原到结构树节点，从而把属性挂到 `componentId` 上。共匹配 1791 个构件（100%）。
3. **焊缝 ↔ 焊接库**：以 `焊缝构件的 EP3D_管 线 号 + EP3D_焊点编号` 为主键，匹配 `动力站焊接数据库.xlsx` 的 `管线号 + 焊点编号`（627/627 全部命中）。
   - **键值规范化**：`shared/key.js` 的 `normalizeKey()` 会去除两侧与内部多余空格（含全角空格）并统一大写，避免 CSV/Excel 两边的空格差异导致挂接失败。
4. **焊缝 ↔ 两侧构件**：焊缝记录的 `EP3D_元件1编号 / EP3D_元件2编号` 在同一管线内与构件的 `EP3D_元件编号` 匹配，得到焊缝两侧构件（627 条焊缝全部定位到两侧构件）。
5. **虚拟焊接日期**：按 `FNV-1a(管线号+焊点编号)` 稳定散列，约 45% 的焊缝写入 2025-03 ~ 2026-06 之间的虚拟日期（当前 274/627），其余保持为空表示未焊接。
6. **管线幂等性**：`npm run prepare:data -- --force` 可重复重建，产物逐行一致（同一份原始数据生成的两份 `welds.db` 中 83,860 行 `line_key|weld_key|weld_date` 完全相同），虚拟日期不随重建变化；数据已存在时 `postinstall` 会自动跳过，避免覆盖平台上修改过的焊接日期。

### 数据完整性核对（基于当前数据实测）

| 项 | 数量 | 说明 |
| --- | --- | --- |
| 结构树节点 | 1,836 | 由原始 `structure.json` 的 9,342 个节点精简而来（剔除几何叶子） |
| 结构树中的几何 id | 7,506 | 含多几何节点的 `cids` |
| 瓦片 BatchTable 中出现的 id | 7,154 | 全部能在结构树中找到（无"有几何无节点"的情况） |
| 仅有节点、无几何的 id | 352 | 345 个 `Pipe`、6 个 `FMTR_FL`、1 个 `EXPJ_FL`；其中 351 个不是 EP3D 元件。点击这类节点时前端提示"不在当前轻量化瓦片中" |
| 带 EP3D 属性的构件 | 1,791 | 33 类 `EP3D_*` 字段，全部命中结构树 |
| 焊缝 / 两侧构件 | 627 | 627 条焊缝全部有几何，623 条定位到两侧构件，平均 1.99 个/条 |
| 焊接库记录 | 83,860 | 唯一键 83,860 条（`line_key + weld_key` 唯一索引，无重复） |

## 5. 接口

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/status` | 构件数、焊缝数、已焊接数、百分比、数据库更新时间 |
| GET | `/api/structure` | 精简结构树（已剥离几何叶子节点） |
| GET | `/api/properties/:cid` | 构件 EP3D 属性 |
| GET | `/api/welds/status` | 全部焊缝焊接状态（实时读库，用于着色与进度） |
| GET | `/api/welds/component/:cid` | 按构件查焊接记录（焊缝或其两侧构件） |
| GET | `/api/welds?query=&status=&offset=&limit=` | 焊接台账 |
| POST | `/api/welds/date` | `{ line, no, date }` 修改焊接日期并写库 |
| GET | `/tiles/*` | b3dm / tileset.json 静态资源 |

## 6. 关于「云端数据库」

题面允许使用 SQL 数据库、WPS 云文档、腾讯文档等。本项目选择**数据库方案**：焊接数据落在 `data/welds.db`（SQLite），服务端每次请求实时查询，因此

- 在平台「焊接台账 / 焊接信息」里改日期 → 立即写库；
- 直接在库里改数据（如 `sqlite3 data/welds.db "update welds set weld_date='2026-05-01' where ..."`）→ 浏览器刷新页面（或点击「同步焊接数据」）即生效。

如需换成云端 MySQL/PostgreSQL，只需替换 `server/store.js` 中的 `queryWeld / updateWeldDate / weldStatusList` 三个函数，其余代码无需改动。

## 7. 性能说明

- 数据总量：52 个 b3dm（约 11 MB），按 REPLACE 细化策略只加载 22 个叶子瓦片（最高精度），共约 106 万三角面。
- 状态栏实时显示 FPS、瓦片数、三角面数、加载耗时；模型自访问到显示在本机约 1.5–3 s。
- 着色采用顶点色批量写入（按构件连续区间），切换焊接着色仅重写受影响区间，不重建几何。
- 选中高亮使用共享顶点缓冲的叠加网格（`depthTest = false`），被遮挡构件同样可见。

## 8. 操作说明

- 左键拖动旋转、右键拖动平移、滚轮缩放；左上角按钮可放大/缩小/缩放至当前选择/全屏。
- 点击结构树节点：构件高亮 + 相机飞行定位；点击模型构件：属性面板刷新 + 结构树自动展开定位。
- 双击结构树分组节点：缩放到该分组全部构件。
- 结构树搜索框支持按管线号/构件名过滤。
- 右侧「焊接信息」可修改焊接日期；顶部「焊接台账」可批量检索与维护；「同步焊接数据」重新拉取数据库状态。
