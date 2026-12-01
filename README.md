# 动力站管道轻量化模型管理平台

面向工厂三维审阅场景的 Web 平台：直接加载 `tileset.json + b3dm` 轻量化模型，把结构树、EP3D 属性与焊接数据库三方挂接起来，支持构件检索定位、焊接日期查询与修改、焊接进度可视化。

`Node.js ≥ 22.13` · `Express 4` · `three.js 0.187` · `SQLite (node:sqlite)` · `Vite 6` · 原生 ES Module

![平台总览](docs/screenshots/overview.png)

## 功能特性

| 模块 | 能力 |
| --- | --- |
| 模型浏览 | 自研 3D Tiles 加载器（Draco 解码、按 REPLACE 策略只加载最高精度叶子瓦片）；左键旋转、右键平移、滚轮缩放，另有放大/缩小/复位/全屏；状态栏实时显示 FPS、瓦片数、三角面数、加载耗时 |
| 结构树 | 1,836 节点懒加载渲染，支持展开/折叠、按管线号或构件名搜索、双击分组缩放到该分组 |
| 双向联动 | 点结构树 → 构件黄框高亮 + 相机飞行定位；点模型构件 → 属性面板刷新 + 结构树自动展开并滚动到对应节点 |
| 属性挂接 | 1,791 个构件挂接 33 类 `EP3D_*` 属性（元件编号、名称规格、材料、公称直径、焊点坐标等） |
| 焊接状态 | 点击焊缝显示管线号、焊点编号、焊接日期、焊点类型、材料唯一码；焊接日期按 `管线号 + 焊点编号` 实时读库 |
| 日期维护 | 右侧面板与焊接台账均可修改焊接日期，写入 SQLite 后立即刷新着色与进度；外部改库后刷新页面即同步 |
| 进度可视化 | 已焊接焊缝及其两侧构件着绿色、未焊接着红色，可一键开关；环形进度显示 274/627（43.7%） |

## 界面

| 构件属性与焊接信息 | 焊接台账 |
| --- | --- |
| ![属性与焊接信息](docs/screenshots/inspect.png) | ![焊接台账](docs/screenshots/ledger.png) |

## 快速开始

```bash
git clone https://github.com/Maspuer/model_platform.git
cd model_platform/platform

npm install        # 安装依赖，并自动执行 scripts/prepare-data.js 生成 data/
npm run build      # 构建前端到 dist/
npm start          # 启动服务
```

启动后控制台输出可访问地址：

```
本机访问:   http://localhost:3000
局域网访问: http://192.168.x.x:3000
```

- 服务默认监听 `0.0.0.0:3000`，`PORT` / `HOST` 可用环境变量覆盖；前端请求全部使用 `/api`、`/tiles` 相对路径，换端口无需改代码。
- 局域网其他机器访问时需用服务器 IP，并在服务器防火墙放行端口（如 `sudo ufw allow 3000/tcp`）。
- 开发模式：`npm run dev`（Vite 5173 + 接口代理到 3000）。
- 重建数据（会重置虚拟焊接日期）：`npm run prepare:data -- --force`。

> 仓库已包含全部运行数据（约 19 MB），并且数据文件都放在仓库根、同一层级：
>
> ```
> 动力站管道模型和属性文件/    52 个 b3dm、tileset.json、structure.json、全部对象属性.csv
> 动力站焊接数据库.xlsx        83,860 条焊接记录
> ```
>
> **clone 后按上面三步即可运行，无需额外准备数据。**
>
> 如需换位置，脚本会**按顺序自动探测**模型目录：`<repo>/动力站管道模型和属性文件` → `<repo>/轻量化模型管理平台开发⭐⭐⭐⭐/动力站管道模型和属性文件` → `platform/` 内；焊接库优先取与模型目录同级的位置。也可以精确指定：
>
> ```bash
> MODEL_DIR=/data/动力站管道模型和属性文件 \
> WELD_XLSX=/data/动力站焊接数据库.xlsx \
> npm run prepare:data -- --force
> ```
>
> 或用 `MODEL_SRC=/data` 一次指定父目录（其下同时有 `动力站管道模型和属性文件/` 和 `动力站焊接数据库.xlsx`）。

## 目录结构

```
model_platform/
├─ platform/                     应用工程
│  ├─ scripts/prepare-data.js    数据准备：结构树 / EP3D 属性 / 焊接库入库 / 虚拟日期
│  ├─ scripts/lib/xlsx.js        零依赖 xlsx 读取器（zip + sharedStrings + 首表）
│  ├─ server/index.js            Express：REST API + 瓦片与前端静态资源
│  ├─ server/store.js            数据访问层（静态 JSON + SQLite 焊接库）
│  ├─ shared/key.js              挂接键规范化（去空白、统一大写）
│  ├─ web/src/                   前端：viewer / model / b3dm / tree / panel / ledger
│  └─ README.md                  详细技术文档（数据挂接规则、接口、性能）
├─ docs/screenshots/             界面截图
├─ 动力站管道模型和属性文件/       原始模型与属性（52 b3dm / tileset.json / structure.json / 属性 CSV）
└─ 动力站焊接数据库.xlsx          焊接库（83,860 条焊接记录）
```

## 数据管线

`npm run prepare:data` 从本地放置的原始数据目录生成 `platform/data/`（该目录不入库）：

| 产物 | 内容 |
| --- | --- |
| `tiles/` | 52 个 b3dm + tileset.json |
| `structure.json` | 9,342 个原始节点精简为 1,836 个，几何叶子节点折叠为节点上的 `cid` |
| `properties.json` | 1,791 个构件的 EP3D 属性，按 CSV 的 `tree_key` 还原到结构树 |
| `welds.json` | 627 条焊缝及其两侧构件 |
| `welds.db` | 83,860 条焊接记录（`line_key + weld_key` 唯一索引），含 274 条虚拟焊接日期 |
| `meta.json` | 统计信息 |

挂接规则要点：

- **属性**：`tree_key`（如 `动力站.nwc/02/金丹项目0728/动力站/WW-08001-80-QHA[1]/GASK[1]`）按「深度 ≥ 4 追加同名同级序号」还原到树节点，命中 1,791/1,791。
- **焊缝**：以 `EP3D_管 线 号 + EP3D_焊点编号` 匹配 xlsx 的 `管线号 + 焊点编号`，命中 627/627。
- **两侧构件**：焊缝的 `EP3D_元件1编号 / 元件2编号` 在同管线内匹配 `EP3D_元件编号`，627 条焊缝全部定位。
- **规范化**：`normalizeKey()` 去除首尾与内部空白（含全角空格）并统一大写，规避 CSV 与 Excel 两侧的空格差异；入库与查询共用同一函数，重复脏数据会被唯一索引拦下。
- **虚拟日期**：按 `FNV-1a(管线号+焊点编号)` 稳定散列，约 45% 的焊缝写入 2025-03 ~ 2026-06 的日期，重建结果逐行一致。

## 接口

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/status` | 构件数、焊缝数、已焊接数、百分比、数据库更新时间 |
| GET | `/api/structure` | 精简结构树 |
| GET | `/api/properties/:cid` | 构件 EP3D 属性 |
| GET | `/api/welds/status` | 全部焊缝焊接状态（实时读库） |
| GET | `/api/welds/component/:cid` | 按构件查焊接记录（焊缝或其两侧构件） |
| GET | `/api/welds?query=&status=&offset=&limit=` | 焊接台账 |
| POST | `/api/welds/date` | 修改焊接日期并写库 |
| GET | `/tiles/*` | 瓦片静态资源 |

## 实测数据

| 指标 | 数值 |
| --- | --- |
| 加载瓦片 / 总瓦片 | 22 / 52（仅最高精度叶子瓦片） |
| 三角面 | 1,059,687 |
| 可定位构件（有几何） | 7,154 |
| EP3D 构件 / 焊缝 | 1,791 / 627 |
| 焊接库记录 | 83,860（唯一键 83,860） |
| 已焊接 | 274（43.7%） |
| 首屏到模型显示 | 1.6 ~ 6.2 s（取决于机器与是否软件渲染） |

## 已知限制

- 结构树中有 **352 个构件在 b3dm 里没有几何**（345 个 `Pipe`、6 个 `FMTR_FL`、1 个 `EXPJ_FL`，其中 351 个不是 EP3D 元件）。点击这类节点会提示"不在当前轻量化瓦片中"。
- FPS 指标需要在带 GPU 的机器上确认；无头/软件渲染环境只有个位数帧率，不代表实机表现。
- 平台未做登录鉴权，仅适合部署在内网使用。

## 文档

更细的架构说明、挂接规则与接口约定见 [platform/README.md](platform/README.md)。
