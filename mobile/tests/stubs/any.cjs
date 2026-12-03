// Universal stand-in for native/UI packages when loading module definitions under Node (never rendered).
const handler = {
  get(_t, k) {
    if (k === '__esModule') return false;
    if (typeof k === 'symbol') return undefined;
    return proxy;
  },
  apply() { return proxy; },
  construct() { return proxy; },
};
const proxy = new Proxy(function stub() {}, handler);
module.exports = proxy;
