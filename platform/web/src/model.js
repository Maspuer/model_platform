import { parseBox } from './b3dm.js';

/**
 * 读取 tileset.json 并按 REPLACE 细化策略挑选“叶子瓦片”（最高精度内容），
 * 避免同一空间位置同时渲染 LOD0/LOD1/LOD2 造成重叠。
 */
export async function loadTileset(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`tileset.json 加载失败：${res.status}`);
  const json = await res.json();

  const baseUrl = new URL('.', new URL(url, window.location.href)).href;

  const walk = (tile, depth) => {
    const node = {
      uri: tile.content?.uri ? new URL(tile.content.uri, baseUrl).href : null,
      box: parseBox(tile.boundingVolume?.box),
      sphere: tile.boundingVolume?.sphere,
      geometricError: tile.geometricError ?? 0,
      depth,
      children: [],
    };
    node.children = (tile.children || []).map((c) => walk(c, depth + 1));
    return node;
  };

  const root = walk(json.root, 0);
  const leaves = [];
  const all = [];

  const collect = (node) => {
    all.push(node);
    if (node.children.length === 0) {
      if (node.uri) leaves.push(node);
      return;
    }
    const childHasContent = node.children.some((c) => subtreeHasContent(c));
    if (node.uri && !childHasContent) leaves.push(node);
    node.children.forEach(collect);
  };
  collect(root);

  return {
    json,
    root,
    leaves,
    totalTiles: all.length,
    rootBox: parseBox(json.root.boundingVolume?.box),
  };
}

function subtreeHasContent(node) {
  if (node.uri) return true;
  return node.children.some(subtreeHasContent);
}
