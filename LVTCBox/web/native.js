/* 原生桥封装：App 内走 WKWebView 消息通道，浏览器里自动降级为 localStorage + fetch，方便电脑上调样式 */
(function () {
  const hasBridge = !!(window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.lvtc);

  const pending = {};
  let seq = 0;

  const Native = {
    ready: hasBridge,
    call(action, payload = {}) {
      if (!hasBridge) return fallback(action, payload);
      const id = 'c' + (++seq) + '_' + Date.now();
      return new Promise((resolve, reject) => {
        pending[id] = { resolve, reject };
        window.webkit.messageHandlers.lvtc.postMessage({ id, action, payload });
      });
    }
  };

  window.__lvtcResolve = function (id, ok, json) {
    const item = pending[id];
    if (!item) return;
    delete pending[id];
    let data = {};
    try { data = JSON.parse(json || '{}'); } catch (e) { data = {}; }
    if (ok) item.resolve(data);
    else item.reject(new Error(data.error || '原生调用失败'));
  };

  /* ---------- 浏览器降级实现 ---------- */
  async function fallback(action, payload) {
    const ls = window.localStorage;
    switch (action) {
      case 'kv.get': {
        const raw = ls.getItem('lvtc.kv.' + payload.key);
        return { value: raw === null ? null : JSON.parse(raw) };
      }
      case 'kv.set': ls.setItem('lvtc.kv.' + payload.key, JSON.stringify(payload.value)); return {};
      case 'kv.remove': ls.removeItem('lvtc.kv.' + payload.key); return {};
      case 'kv.clear':
        Object.keys(ls).filter(k => k.startsWith('lvtc.kv.')).forEach(k => ls.removeItem(k));
        return {};
      case 'http': {
        const res = await fetch(payload.url, {
          method: payload.method || 'GET',
          headers: payload.headers || {},
          body: payload.method && payload.method !== 'GET' ? payload.body : undefined,
          credentials: 'omit'
        });
        const body = await res.text();
        return { ok: true, status: res.status, body, headers: {}, url: payload.url };
      }
      case 'notify.request': return { granted: false };
      case 'notify.schedule':
        console.log('[notify]', payload.title, payload.body, payload.seconds);
        return { id: payload.id };
      case 'notify.cancel':
      case 'notify.cancelAll': return {};
      case 'notify.list': return { items: [] };
      case 'notify.setBadge': return {};
      case 'openWeb':
      case 'openURL':
      case 'openSafari': window.open(payload.url, '_blank'); return {};
      case 'clipboard.set': navigator.clipboard && navigator.clipboard.writeText(payload.text || ''); return {};
      case 'clipboard.get': return { text: '' };
      case 'device.info': return { model: 'browser', system: navigator.userAgent, appVersion: 'dev' };
      case 'haptic': return {};
      default: throw new Error('浏览器环境不支持：' + action);
    }
  }

  /* ---------- 便捷方法 ---------- */
  const API = {
    Native,
    kv: {
      get: (key) => Native.call('kv.get', { key }).then(r => r.value),
      set: (key, value) => Native.call('kv.set', { key, value }),
      remove: (key) => Native.call('kv.remove', { key }),
      clear: () => Native.call('kv.clear')
    },
    http: (url, options = {}) => Native.call('http', {
      url,
      method: options.method || 'GET',
      headers: options.headers || {},
      body: options.body || '',
      timeout: options.timeout || 20
    }),
    notifyPermission: () => Native.call('notify.request'),
    schedule: (title, body, seconds) => Native.call('notify.schedule', {
      id: 'n' + Date.now() + Math.random().toString(16).slice(2, 6),
      title, body, seconds
    }),
    cancel: (id) => Native.call('notify.cancel', { id }),
    cancelAll: () => Native.call('notify.cancelAll'),
    listPending: () => Native.call('notify.list').then(r => r.items || []),
    openWeb: (url, title) => Native.call('openWeb', { url, title }),
    openURL: (url) => Native.call('openURL', { url }),
    haptic: (style) => Native.call('haptic', { style }).catch(() => {}),
    device: () => Native.call('device.info')
  };

  window.LVTC = API;
})();
