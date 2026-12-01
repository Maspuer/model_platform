/**
 * 3D Tiles 1.0 Batched 3D Model (b3dm) 解析
 * 结构：28 字节头 + FeatureTable(JSON/BIN) + BatchTable(JSON/BIN) + glb
 */
export function parseB3dm(buffer) {
  const view = new DataView(buffer);
  const magic = String.fromCharCode(
    view.getUint8(0),
    view.getUint8(1),
    view.getUint8(2),
    view.getUint8(3),
  );
  if (magic !== 'b3dm') throw new Error('非法的 b3dm 数据');

  // 头部：magic(0) version(4) byteLength(8) 之后依次为各表长度
  const byteLength = view.getUint32(8, true);
  const ftJsonLen = view.getUint32(12, true);
  const ftBinLen = view.getUint32(16, true);
  const btJsonLen = view.getUint32(20, true);
  const btBinLen = view.getUint32(24, true);
  const end = byteLength || buffer.byteLength;

  let offset = 28;
  const featureTable = ftJsonLen ? readJson(buffer, offset, ftJsonLen) : {};
  offset += ftJsonLen + ftBinLen;
  const batchTable = btJsonLen ? readJson(buffer, offset, btJsonLen) : {};
  offset += btJsonLen + btBinLen;

  return {
    featureTable,
    batchTable,
    batchLength: featureTable.BATCH_LENGTH || 0,
    glb: buffer.slice(offset, end),
  };
}

function readJson(buffer, offset, length) {
  const bytes = new Uint8Array(buffer, offset, length);
  let text = new TextDecoder('utf-8').decode(bytes);
  text = text.replace(/[\u0000\s]+$/, '');
  return JSON.parse(text);
}

/** 3D Tiles 的 box 包围盒 [cx,cy,cz, hx.., hy.., hz..] 转为中心/半轴 */
export function parseBox(box) {
  if (!box) return null;
  return {
    center: [box[0], box[1], box[2]],
    half: [Math.hypot(box[3], box[4], box[5]), Math.hypot(box[6], box[7], box[8]), Math.hypot(box[9], box[10], box[11])],
  };
}
