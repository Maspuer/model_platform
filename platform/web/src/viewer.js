import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { parseB3dm } from './b3dm.js';
import { loadTileset } from './model.js';

const COLOR_WELDED = new THREE.Color(0x22c55e);
const COLOR_UNWELDED = new THREE.Color(0xef4444);
const COLOR_SELECTED = new THREE.Color(0xffd24a);

const DEFAULT_DIR = new THREE.Vector3(0.92, 0.66, 1).normalize();

function findBatchAttribute(geometry) {
  const names = Object.keys(geometry.attributes);
  const key = names.find((n) => n.replace(/[^a-zA-Z]/g, '').toLowerCase() === 'batchid');
  return key ? geometry.getAttribute(key) : null;
}

export class Viewer {
  constructor(host) {
    this.host = host;
    this.scene = new THREE.Scene();
    this.scene.background = null;

    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.NoToneMapping;
    host.appendChild(this.renderer.domElement);

    this.camera = new THREE.PerspectiveCamera(48, 1, 0.05, 4000);
    this.camera.position.set(40, 30, 40);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.rotateSpeed = 0.85;
    this.controls.panSpeed = 0.9;
    this.controls.zoomSpeed = 0.9;
    this.controls.screenSpacePanning = true;
    this.controls.maxPolarAngle = Math.PI;

    // glTF 为 Z 轴向上，统一绕 X 轴 -90° 转为 Y 轴向上
    this.contentRoot = new THREE.Group();
    this.contentRoot.rotation.x = -Math.PI / 2;
    this.scene.add(this.contentRoot);

    // 选中高亮：用共享顶点缓冲的“描边”网格叠加，避免被光照洗白
    this.highlightGroup = new THREE.Group();
    this.scene.add(this.highlightGroup);
    this.highlightMeshes = [];
    this.highlightMaterial = new THREE.MeshBasicMaterial({
      color: 0xffc53d,
      toneMapped: false,
      transparent: true,
      opacity: 0.92,
      depthTest: false,
      depthWrite: false,
      side: THREE.DoubleSide,
    });

    this.setupLights();

    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.05).texture;
    pmrem.dispose();

    this.pickables = [];
    this.meshRecords = [];
    this.cidPaint = new Map(); // cid -> [{ attr, current, base, ranges }]
    this.cidBoxes = new Map(); // cid -> Box3(world)
    this.paintedKey = new Map(); // cid -> 'welded' | 'unwelded' | 'selected'

    this.status = new Map(); // cid -> 'welded' | 'unwelded'
    this.selection = new Set();
    this.weldColorsOn = true;

    this.modelBox = null;
    this.anim = null;
    this.loadedTiles = 0;
    this.totalTiles = 0;
    this.triangles = 0;

    this.raycaster = new THREE.Raycaster();
    this.pointer = new THREE.Vector2();

    this.fps = 0;
    this._frames = 0;
    this._fpsTime = performance.now();

    this.gltfLoader = new GLTFLoader();
    this.dracoLoader = new DRACOLoader();
    this.dracoLoader.setDecoderPath('/draco/');
    this.dracoLoader.preload();
    this.gltfLoader.setDRACOLoader(this.dracoLoader);

    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(host);
    this.resize();

    this.renderer.setAnimationLoop(() => this.renderFrame());
  }

  setupLights() {
    const hemi = new THREE.HemisphereLight(0xdceaff, 0x141c28, 0.8);
    this.scene.add(hemi);

    const key = new THREE.DirectionalLight(0xffffff, 1.25);
    key.position.set(1, 1.6, 1.1);
    this.scene.add(key);

    const fill = new THREE.DirectionalLight(0x9dc7ff, 0.32);
    fill.position.set(-1.2, 0.6, -0.9);
    this.scene.add(fill);

    const rim = new THREE.DirectionalLight(0x7dd3fc, 0.26);
    rim.position.set(-0.4, 1.2, -1.4);
    this.scene.add(rim);

    this.scene.add(new THREE.AmbientLight(0xb9cdea, 0.18));
  }

  resize() {
    const w = this.host.clientWidth || 1;
    const h = this.host.clientHeight || 1;
    // 必须同步更新 canvas 的 style（第三个参数默认 true）：
    // 高像素比屏幕下 drawingBuffer 是 容器×dpr，若不同步 style，canvas 会按属性像素
    // 尺寸排布，向右溢出并盖住右侧面板。
    this.renderer.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  /* ------------------------------------------------------------ 模型加载 */

  async load(tilesetUrl, { onProgress } = {}) {
    const tileset = await loadTileset(tilesetUrl);
    this.totalTiles = tileset.leaves.length;
    this.baseTileset = tileset;

    if (tileset.rootBox) {
      this.modelBox = this.boxToWorld(tileset.rootBox);
      this.frameBounds(this.modelBox, { animate: false });
      this.buildGrid(this.modelBox);
    }

    const queue = [...tileset.leaves];
    let done = 0;
    const workers = new Array(6).fill(0).map(async () => {
      while (queue.length) {
        const tile = queue.shift();
        try {
          const res = await fetch(tile.uri);
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          const buffer = await res.arrayBuffer();
          await this.addB3dm(buffer, tile);
        } catch (err) {
          console.error('[viewer] 瓦片加载失败', tile.uri, err);
        } finally {
          done++;
          onProgress?.({ done, total: this.totalTiles, uri: tile.uri });
        }
      }
    });
    await Promise.all(workers);

    this.refreshColors();
    this.updateHighlight();
    return tileset;
  }

  boxToWorld({ center, half }) {
    const box = new THREE.Box3(
      new THREE.Vector3(center[0] - half[0], center[1] - half[1], center[2] - half[2]),
      new THREE.Vector3(center[0] + half[0], center[1] + half[1], center[2] + half[2]),
    );
    return box.applyMatrix4(this.contentRoot.matrixWorld.clone().makeRotationX(-Math.PI / 2));
  }

  async addB3dm(buffer, tile) {
    const { batchTable, glb } = parseB3dm(buffer);
    const componentIds = batchTable.componentId || [];
    const gltf = await new Promise((resolve, reject) => this.gltfLoader.parse(glb, '', resolve, reject));

    const meshes = [];
    gltf.scene.traverse((obj) => {
      if (obj.isMesh) meshes.push(obj);
    });
    gltf.scene.matrixAutoUpdate = false;
    this.contentRoot.add(gltf.scene);
    gltf.scene.updateMatrixWorld(true);

    for (const mesh of meshes) this.registerMesh(mesh, componentIds);
    this.pickables.push(...meshes);
    this.loadedTiles++;
  }

  makeMaterial() {
    return new THREE.MeshStandardMaterial({
      vertexColors: true,
      metalness: 0.1,
      roughness: 0.72,
      side: THREE.DoubleSide,
      envMapIntensity: 0.55,
    });
  }

  registerMesh(mesh, componentIds) {
    const geometry = mesh.geometry;
    const position = geometry.getAttribute('position');
    if (!position) return;

    const index = geometry.getIndex();
    this.triangles += (index ? index.count : position.count) / 3;

    const batchAttr = findBatchAttribute(geometry);
    const count = position.count;

    // 顶点颜色基准：保留模型原有的构件配色
    const srcColor = geometry.getAttribute('color');
    const base = new Float32Array(count * 3);
    if (srcColor) {
      for (let i = 0; i < count; i++) {
        base[i * 3] = srcColor.getX(i);
        base[i * 3 + 1] = srcColor.getY(i);
        base[i * 3 + 2] = srcColor.getZ(i);
      }
    } else {
      base.fill(0.72);
    }
    const current = base.slice();
    const attr = new THREE.BufferAttribute(current, 3);
    geometry.setAttribute('color', attr);
    mesh.material = this.makeMaterial();
    mesh.castShadow = false;
    mesh.receiveShadow = false;

    if (!batchAttr) return;

    const ids = new Float64Array(count);
    for (let i = 0; i < count; i++) ids[i] = Math.round(batchAttr.getX(i));

    // 顶点区间用于顶点色批量涂抹；索引区间用于叠加高亮（索引几何的 drawRange 以索引为单位）
    const rangesByCid = new Map();
    let start = 0;
    for (let i = 1; i <= count; i++) {
      if (i === count || ids[i] !== ids[start]) {
        const cid = componentIds[Math.round(ids[start])];
        if (cid) {
          let ranges = rangesByCid.get(cid);
          if (!ranges) rangesByCid.set(cid, (ranges = []));
          ranges.push([start, i]);
        }
        start = i;
      }
    }

    const indexAttr = geometry.getIndex();
    let indexRangesByCid = null;
    if (indexAttr) {
      indexRangesByCid = new Map();
      const pushRun = (cid, s, e) => {
        let ranges = indexRangesByCid.get(cid);
        if (!ranges) indexRangesByCid.set(cid, (ranges = []));
        ranges.push([s, e]);
      };
      const triCount = Math.floor(indexAttr.count / 3);
      let runStart = 0;
      let runCid = null;
      for (let t = 0; t < triCount; t++) {
        const vi = indexAttr.getX(t * 3);
        const cid = componentIds[Math.round(ids[vi])] || null;
        if (t === 0) {
          runCid = cid;
        } else if (cid !== runCid) {
          if (runCid) pushRun(runCid, runStart, t * 3);
          runCid = cid;
          runStart = t * 3;
        }
      }
      if (runCid) pushRun(runCid, runStart, triCount * 3);
    }

    const record = { mesh, ids, rangesByCid, indexRangesByCid, base, current, attr, componentIds };
    this.meshRecords.push(record);

    const tmp = new THREE.Vector3();

    for (const [cid, ranges] of rangesByCid) {
      let targets = this.cidPaint.get(cid);
      if (!targets) this.cidPaint.set(cid, (targets = []));
      targets.push({
        attr,
        current,
        base,
        ranges,
        indexRanges: indexRangesByCid?.get(cid) || [],
        geometry,
        mesh,
      });

      // 包围盒必须直接按顶点区间取顶点，不能把顶点下标当成索引缓冲下标
      const local = new THREE.Box3();
      for (const [s, e] of ranges) {
        for (let i = s; i < e; i++) {
          local.expandByPoint(tmp.set(position.getX(i), position.getY(i), position.getZ(i)));
        }
      }
      const world = local.clone().applyMatrix4(mesh.matrixWorld);
      const exist = this.cidBoxes.get(cid);
      if (exist) exist.union(world);
      else this.cidBoxes.set(cid, world);

      // 瓦片可能晚于焊接状态返回，注册时立即补色
      if (this.status.has(cid) || this.selection.has(cid) || this.paintedKey.has(cid)) {
        this.syncCidColor(cid, true);
      }
    }
  }

  buildGrid(box) {
    const size = Math.max(box.max.x - box.min.x, box.max.z - box.min.z, 10) * 2;
    const divisions = Math.min(120, Math.max(20, Math.round(size / 2)));
    const grid = new THREE.GridHelper(size, divisions, 0x2b4a72, 0x172a42);
    grid.position.set((box.min.x + box.max.x) / 2, box.min.y - (box.max.y - box.min.y) * 0.02, (box.min.z + box.max.z) / 2);
    grid.material.transparent = true;
    grid.material.opacity = 0.5;
    grid.material.depthWrite = false;
    this.scene.add(grid);
  }

  /* ------------------------------------------------------------ 状态着色 */

  applyColor(cid, color) {
    const targets = this.cidPaint.get(cid);
    if (!targets) return false;
    for (const t of targets) {
      const arr = t.current;
      const k = t.attr.itemSize;
      const src = t.base;
      for (const [s, e] of t.ranges) {
        for (let i = s; i < e; i++) {
          const o = i * k;
          if (color) {
            arr[o] = color.r;
            arr[o + 1] = color.g;
            arr[o + 2] = color.b;
          } else {
            arr[o] = src[o];
            arr[o + 1] = src[o + 1];
            arr[o + 2] = src[o + 2];
          }
        }
      }
      t.attr.needsUpdate = true;
    }
    return true;
  }

  colorKeyFor(cid) {
    if (this.selection.has(cid)) return 'selected';
    if (this.weldColorsOn) {
      const s = this.status.get(cid);
      if (s === 'welded') return 'welded';
      if (s === 'unwelded') return 'unwelded';
    }
    return 'base';
  }

  colorOf(key) {
    if (key === 'welded') return COLOR_WELDED;
    if (key === 'unwelded') return COLOR_UNWELDED;
    if (key === 'selected') return COLOR_SELECTED;
    return null;
  }

  syncCidColor(cid, force = false) {
    const key = this.colorKeyFor(cid);
    if (!force && this.paintedKey.get(cid) === key) return;
    if (key === 'base') this.paintedKey.delete(cid);
    else this.paintedKey.set(cid, key);
    this.applyColor(cid, this.colorOf(key));
  }

  refreshColors() {
    const cids = new Set([...this.paintedKey.keys(), ...this.selection, ...this.status.keys()]);
    for (const cid of cids) this.syncCidColor(cid);
  }

  setWeldStatus(statusMap) {
    this.status = statusMap;
    this.refreshColors();
  }

  setSelection(cids) {
    this.selection = new Set(cids || []);
    this.refreshColors();
    this.updateHighlight();
  }

  /** 为选中构件叠加高亮层（共享顶点数据，仅改变绘制区间） */
  updateHighlight() {
    for (const mesh of this.highlightMeshes) this.highlightGroup.remove(mesh);
    this.highlightMeshes = [];

    let budget = 1500;
    for (const cid of this.selection) {
      const targets = this.cidPaint.get(cid);
      if (!targets) continue;
      for (const t of targets) {
        const geometry = t.geometry;
        const position = geometry.getAttribute('position');
        if (!position) continue;
        const index = geometry.getIndex();
        const ranges = index ? t.indexRanges : t.ranges;
        for (const [start, end] of ranges) {
          if (budget-- <= 0) return;
          const geo = new THREE.BufferGeometry();
          geo.setAttribute('position', position);
          if (index) geo.setIndex(index);
          geo.setDrawRange(start, end - start);
          const mesh = new THREE.Mesh(geo, this.highlightMaterial);
          mesh.matrixAutoUpdate = false;
          mesh.matrix.copy(t.mesh.matrixWorld);
          mesh.renderOrder = 999;
          mesh.frustumCulled = false;
          this.highlightGroup.add(mesh);
          this.highlightMeshes.push(mesh);
        }
      }
    }
  }

  setWeldColorsEnabled(enabled) {
    this.weldColorsOn = !!enabled;
    this.refreshColors();
  }

  /* --------------------------------------------------------------- 拾取 */

  pick(clientX, clientY) {
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    this.pointer.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(this.pointer, this.camera);
    const hits = this.raycaster.intersectObjects(this.pickables, false);
    for (const hit of hits) {
      const record = this.meshRecords.find((r) => r.mesh === hit.object);
      if (!record || !hit.face) continue;
      const cid = record.componentIds[Math.round(record.ids[hit.face.a])];
      if (cid) return { cid, point: hit.point.clone() };
    }
    return null;
  }

  /* --------------------------------------------------------------- 相机 */

  animateTo(position, target, duration = 620) {
    this.anim = {
      fromPos: this.camera.position.clone(),
      toPos: position.clone(),
      fromTarget: this.controls.target.clone(),
      toTarget: target.clone(),
      start: performance.now(),
      duration,
    };
  }

  frameBounds(box, { animate = true, duration = 620, padding = 1.05 } = {}) {
    if (!box || box.isEmpty()) return;
    const sphere = box.getBoundingSphere(new THREE.Sphere());
    const radius = Math.max(sphere.radius, 0.05);
    const fov = THREE.MathUtils.degToRad(this.camera.fov);
    const dist = (radius / Math.sin(fov / 2)) * padding;

    let dir = this.camera.position.clone().sub(this.controls.target);
    if (dir.lengthSq() < 1e-6) dir = DEFAULT_DIR.clone();
    dir.normalize();

    const pos = sphere.center.clone().add(dir.multiplyScalar(dist));
    if (animate) this.animateTo(pos, sphere.center, duration);
    else {
      this.camera.position.copy(pos);
      this.controls.target.copy(sphere.center);
      this.camera.lookAt(sphere.center);
      this.controls.update();
    }
    this.controls.minDistance = Math.max(0.4, radius * 0.05);
    this.controls.maxDistance = Math.max(500, radius * 60);
  }

  boxOfCids(cids) {
    const box = new THREE.Box3();
    for (const cid of cids) {
      const b = this.cidBoxes.get(cid);
      if (b) box.union(b);
    }
    return box;
  }

  flyTo(cids, { duration = 620 } = {}) {
    const box = this.boxOfCids(cids);
    if (box.isEmpty()) return false;
    this.frameBounds(box, { animate: true, duration, padding: 1.35 });
    return true;
  }

  frameAll(animate = true) {
    if (!this.modelBox) return;
    this.frameBounds(this.modelBox, { animate, duration: 700 });
  }

  zoomBy(factor) {
    const target = this.controls.target;
    const dir = this.camera.position.clone().sub(target);
    const length = Math.max(0.6, Math.min(dir.length() * factor, this.controls.maxDistance));
    const pos = target.clone().add(dir.normalize().multiplyScalar(length));
    this.animateTo(pos, target, 260);
  }

  /* --------------------------------------------------------------- 渲染 */

  renderFrame() {
    const now = performance.now();

    if (this.anim) {
      const t = Math.min(1, (now - this.anim.start) / this.anim.duration);
      const e = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
      this.camera.position.lerpVectors(this.anim.fromPos, this.anim.toPos, e);
      this.controls.target.lerpVectors(this.anim.fromTarget, this.anim.toTarget, e);
      if (t >= 1) this.anim = null;
    }

    this.controls.update();
    this.renderer.render(this.scene, this.camera);

    this._frames++;
    if (now - this._fpsTime >= 500) {
      this.fps = Math.round((this._frames * 1000) / (now - this._fpsTime));
      this._frames = 0;
      this._fpsTime = now;
      if (this.onStats) {
        this.onStats({
          fps: this.fps,
          tiles: `${this.loadedTiles}/${this.totalTiles}`,
          triangles: this.triangles,
        });
      }
    }
  }

  dispose() {
    this.renderer.setAnimationLoop(null);
    this.resizeObserver.disconnect();
    this.renderer.dispose();
    this.host.innerHTML = '';
  }
}
