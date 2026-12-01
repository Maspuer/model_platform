/**
 * 字段规范化（数据挂接要求：规范化两侧多余空格）
 * - 去首尾空白、去内部连续空白（含全角空格 U+3000）
 * - 统一大写，避免大小写差异导致挂接失败
 */
export function normalizeKey(value) {
  return String(value ?? '')
    .replace(/[\s\u3000]+/g, '')
    .toUpperCase();
}

/** 焊接记录主键：管线号 + 焊点编号 */
export function weldKeyOf(line, no) {
  return `${normalizeKey(line)}|${normalizeKey(no)}`;
}
