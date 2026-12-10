/* 浏览器 API 兜底 polyfill（必须在 pdfjs-dist 等库使用前加载）。
 * pdfjs-dist v6 主构建裸用 ES2025 的 Map/WeakMap.getOrInsertComputed（库内不打包 polyfill），
 * 老浏览器上 pdfjs 栅格化会抛 `__privateGet(...).getOrInsertComputed is not a function`。
 * 语义按 spec：键已存在则直接返回，不存在才调 callback 并写入。 */

type GicMapProto = Map<unknown, unknown> & {
  getOrInsertComputed?: (key: unknown, cb: () => unknown) => unknown;
};
type GicWeakMapProto = WeakMap<object, unknown> & {
  getOrInsertComputed?: (key: object, cb: () => unknown) => unknown;
};

const mapProto = Map.prototype as GicMapProto;
if (typeof mapProto.getOrInsertComputed !== 'function') {
  mapProto.getOrInsertComputed = function (key, cb) {
    const self = this as Map<unknown, unknown>;
    if (!self.has(key)) self.set(key, cb());
    return self.get(key);
  };
}

const weakMapProto = WeakMap.prototype as GicWeakMapProto;
if (typeof weakMapProto.getOrInsertComputed !== 'function') {
  weakMapProto.getOrInsertComputed = function (key, cb) {
    const self = this as WeakMap<object, unknown>;
    if (!self.has(key)) self.set(key, cb());
    return self.get(key);
  };
}

export {};
