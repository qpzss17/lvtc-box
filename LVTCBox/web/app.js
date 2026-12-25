/* 柳职盒子 · 页面逻辑 */
(function () {
  const { kv, http, openWeb, haptic, schedule, cancelAll, listPending } = LVTC;  const $ = (id) => document.getElementById(id);
  const now = () => Date.now();

  /* ---------------- 设置 ---------------- */
  const DEFAULT_SETTINGS = {
    nickname: '',
    timetable: 'https://qpzss17.github.io/kebiao/',
    bridge: '',
    token: '',
    session: '',
    focusPush: true,
    entries: [
      { id: 'timetable', name: '课表', icon: '📅', kind: 'timetable', url: '' },
      { id: 'chaoxing', name: '学习通', icon: '📚', kind: 'url', url: 'https://i.chaoxing.com' },
      { id: 'jw', name: '教务', icon: '🎓', kind: 'url', url: '' },
      { id: 'site', name: '学校', icon: '🏫', kind: 'url', url: '' }
    ]
  };

  let settings = { ...DEFAULT_SETTINGS };
  let todos = [];
  let focus = { endAt: 0, minutes: 120, running: false, notifyId: '' };
  let focusLog = [];
  let editMode = false;
  let tickTimer = null;

  async function loadAll() {
    try {
      const saved = await kv.get('settings');
      if (saved && typeof saved === 'object') settings = { ...DEFAULT_SETTINGS, ...saved };
      const t = await kv.get('todos');
      if (Array.isArray(t)) todos = t;
      const f = await kv.get('focus');
      if (f && typeof f === 'object') focus = { ...focus, ...f };
      const log = await kv.get('focusLog');
      if (Array.isArray(log)) focusLog = log;
    } catch (e) {
      console.warn('读取本地数据失败', e);
    }
  }

  const saveSettings = () => kv.set('settings', settings);
  const saveTodos = () => kv.set('todos', todos);
  const saveFocus = () => kv.set('focus', focus);
  const saveLog = () => kv.set('focusLog', focusLog);

  /* ---------------- 通用 ---------------- */
  let toastTimer = null;
  function toast(text) {
    const el = $('toast');
    el.textContent = text;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), 1900);
  }

  function fmtClock(ms) {
    const total = Math.max(0, Math.floor(ms / 1000));
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    const s = total % 60;
    const pad = (n) => String(n).padStart(2, '0');
    return h > 0 ? `${pad(h)}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
  }

  function fmtTime(ts) {
    const d = new Date(ts);
    const pad = (n) => String(n).padStart(2, '0');
    return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  /* ---------------- 导航 ---------------- */
  document.querySelectorAll('.tab').forEach((tab) => {
    tab.addEventListener('click', () => {
      document.querySelectorAll('.tab').forEach((t) => t.classList.remove('on'));
      document.querySelectorAll('.page').forEach((p) => p.classList.remove('active'));
      tab.classList.add('on');
      $('page-' + tab.dataset.page).classList.add('active');
      haptic('light');
      if (tab.dataset.page === 'me') refreshPending();
    });
  });

  function goPage(name) {
    const tab = document.querySelector(`.tab[data-page="${name}"]`);
    if (tab) tab.click();
  }

  /* ---------------- 首页 ---------------- */
  function renderHero() {
    const d = new Date();
    const week = ['日', '一', '二', '三', '四', '五', '六'][d.getDay()];
    $('hero-date').textContent = `${d.getMonth() + 1} 月 ${d.getDate()} 日 · 周${week}`;
    const h = d.getHours();
    let greet = '晚上好';
    if (h < 5) greet = '还没睡呀';
    else if (h < 9) greet = '早上好';
    else if (h < 12) greet = '上午好';
    else if (h < 14) greet = '中午好';
    else if (h < 18) greet = '下午好';
    const name = settings.nickname ? `，${settings.nickname}` : '';
    $('hero-greet').textContent = `同学${name}，${greet}`;
    $('hero-sub').textContent = settings.bridge ? '机器人桥接已配置' : '去「我的」配置机器人桥接，提醒就能推到 QQ';
  }

  function renderEntries() {
    const grid = $('entry-grid');
    grid.innerHTML = '';
    settings.entries.forEach((entry) => {
      const btn = document.createElement('button');
      btn.className = 'entry';
      btn.innerHTML = `<div class="ico">${entry.icon || '▦'}</div><div>${entry.name}</div>`;
      if (editMode && entry.kind !== 'timetable') {
        const del = document.createElement('span');
        del.className = 'del';
        del.textContent = '删除';
        del.addEventListener('click', async (ev) => {
          ev.stopPropagation();
          settings.entries = settings.entries.filter((e) => e.id !== entry.id);
          await saveSettings();
          renderEntries();
          renderCustomList();
        });
        btn.appendChild(del);
      }
      btn.addEventListener('click', () => openEntry(entry));
      grid.appendChild(btn);
    });
    if (editMode) {
      const add = document.createElement('button');
      add.className = 'entry';
      add.innerHTML = '<div class="ico">＋</div><div>添加</div>';
      add.addEventListener('click', () => {
        editMode = false;
        renderEntries();
        goPage('me');
        toast('在「我的 → 自定义入口」里添加');
      });
      grid.appendChild(add);
    }
  }

  function openEntry(entry) {
    haptic('light');
    if (entry.kind === 'timetable') {
      if (!settings.timetable) return toast('先在「我的」里填课表地址');
      return openWeb(settings.timetable, '课表').catch(() => {});
    }
    if (!entry.url) return toast('这个入口还没填地址，去「我的」补上');
    openWeb(entry.url, entry.name).catch(() => {});
  }

  async function fetchToday() {
    const list = $('today-list');
    if (!settings.bridge) {
      list.innerHTML = '桥接还没配置，先看课表，或者去「我的」填上电脑的地址。';
      return;
    }
    list.innerHTML = '正在取…';
    try {
      const res = await bridgeFetch('/today');
      const items = (res && res.items) || [];
      if (!items.length) {
        const week = res && res.week ? `（第 ${res.week} 周）` : '';
        list.innerHTML = `今天没课${week}，去忙别的吧。`;
        return;
      }
      const t = new Date();
      const nowMin = t.getHours() * 60 + t.getMinutes();
      list.innerHTML = items.map((c) => {
        const done = toMin(c.end) && toMin(c.end) < nowMin;
        return `<div class="lesson ${done ? 'done' : ''}">
          <div class="time">${c.start || ''}${c.end ? '–' + c.end : ''}</div>
          <div class="grow"><div class="name">${c.name || '课程'}</div>
          <div class="room">${c.room || ''}</div></div>
        </div>`;
      }).join('');
    } catch (e) {
      list.innerHTML = '取课表失败：' + e.message;
    }
  }

  function toMin(hhmm) {
    if (!hhmm || hhmm.indexOf(':') < 0) return 0;
    const [h, m] = hhmm.split(':').map(Number);
    return h * 60 + (m || 0);
  }

  /* ---------------- 机器人桥 ---------------- */
  function bridgeUrl(path) {
    let base = (settings.bridge || '').trim().replace(/\/+$/, '');
    if (base && !/^https?:\/\//.test(base)) base = 'http://' + base;
    return base ? base + path : '';
  }

  async function bridgeFetch(path, options = {}) {
    const url = bridgeUrl(path);
    if (!url) throw new Error('还没配置桥接地址');
    const headers = { 'Content-Type': 'application/json', ...(options.headers || {}) };
    if (settings.token) headers['X-Bridge-Token'] = settings.token;
    const res = await http(url, { method: options.method || 'GET', headers, body: options.body || '' });
    if (!res.ok) throw new Error(res.error || '网络错误');
    if (res.status !== 200) throw new Error(`桥接返回 ${res.status}`);
    try { return JSON.parse(res.body || '{}'); } catch (e) { return {}; }
  }

  async function pushToQQ(text) {
    try {
      await bridgeFetch('/notify', { method: 'POST', body: JSON.stringify({ text }) });
      return true;
    } catch (e) {
      console.warn('推送失败', e);
      return false;
    }
  }

  async function checkBot(silent) {
    const pill = $('bot-pill');
    const text = $('bot-pill-text');
    if (!settings.bridge) {
      pill.className = 'pill';
      text.textContent = '未配置';
      if (!silent) toast('先在「我的」里填桥接地址');
      return false;
    }
    pill.className = 'pill';
    text.textContent = '检查中';
    try {
      const res = await bridgeFetch('/health');
      const ok = res && res.ok;
      pill.className = 'pill ' + (ok ? 'ok' : 'bad');
      text.textContent = ok ? '在线' : '异常';
      $('bot-summary').textContent = ok
        ? `桥接在线 · 推送通道：${(res.send_mode || '未知')}`
        : '桥接有响应但没有可用推送通道，看看电脑上的 config.json';
      if (!silent) toast(ok ? '连接正常' : '连接异常');
      return ok;
    } catch (e) {
      pill.className = 'pill bad';
      text.textContent = '连不上';
      $('bot-summary').textContent = '连不上桥接：' + e.message + '（手机和电脑要在同一个 Wi-Fi）';
      if (!silent) toast('连不上，检查 Wi-Fi 和电脑上的服务');
      return false;
    }
  }

  /* ---------------- 专注计时 ---------------- */
  function renderFocus() {
    const ring = $('ring');
    const clock = $('clock');
    const state = $('focus-state');
    if (!focus.running) {
      clock.textContent = fmtClock(focus.minutes * 60000);
      state.textContent = '未开始';
      ring.style.setProperty('--p', '0deg');
      $('btn-focus-start').textContent = '开始专注';
      return;
    }
    const left = focus.endAt - now();
    if (left <= 0) {
      finishFocus();
      return;
    }
    clock.textContent = fmtClock(left);
    const total = focus.minutes * 60000;
    const deg = ((total - left) / total) * 360;
    ring.style.setProperty('--p', deg + 'deg');
    state.textContent = `静默中 · ${focus.minutes} 分钟`;
    $('btn-focus-start').textContent = '结束计时';
    document.querySelectorAll('#presets .chip').forEach((c) => {
      c.classList.toggle('on', Number(c.dataset.min) === focus.minutes);
    });
  }

  async function startFocus() {
    const minutes = focus.minutes || 120;
    const seconds = minutes * 60;
    focus.running = true;
    focus.endAt = now() + seconds * 1000;
    await saveFocus();
    const granted = await LVTC.notifyPermission().then((r) => r.granted).catch(() => false);
    let id = '';
    if (granted) {
      const r = await schedule('专注结束', `${minutes} 分钟到了，起来走走`, seconds).catch(() => null);
      id = (r && r.id) || '';
    }
    focus.notifyId = id;
    await saveFocus();
    if (settings.focusPush && settings.bridge) {
      pushToQQ(`【专注】开始 ${minutes} 分钟，结束时间 ${fmtTime(focus.endAt)}`);
    }
    haptic('success');
    renderFocus();
    tickTimer = setInterval(renderFocus, 1000);
    toast(granted ? '开始计时，到点会弹通知' : '开始计时（通知权限没开，到点只有震动）');
  }

  async function stopFocus(manual) {
    if (tickTimer) { clearInterval(tickTimer); tickTimer = null; }
    if (focus.notifyId) await LVTC.cancel(focus.notifyId).catch(() => {});
    const used = focus.endAt ? Math.round((focus.minutes * 60000 - Math.max(0, focus.endAt - now())) / 60000) : 0;
    focus.running = false;
    focus.endAt = 0;
    focus.notifyId = '';
    await saveFocus();
    if (manual && used > 0) {
      focusLog.push({ at: now(), minutes: used });
      focusLog = focusLog.slice(-50);
      await saveLog();
    }
    renderFocus();
    renderFocusTotal();
  }

  async function finishFocus() {
    if (tickTimer) { clearInterval(tickTimer); tickTimer = null; }
    focusLog.push({ at: now(), minutes: focus.minutes });
    focusLog = focusLog.slice(-50);
    await saveLog();
    const wasPush = settings.focusPush && settings.bridge;
    focus.running = false;
    focus.endAt = 0;
    focus.notifyId = '';
    await saveFocus();
    haptic('warning');
    renderFocus();
    renderFocusTotal();
    toast('时间到，完成一次专注');
    if (wasPush) pushToQQ(`【专注结束】${focus.minutes} 分钟已完成，休息一下`);
  }

  function renderFocusTotal() {
    const d = new Date();
    const dayStart = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
    const today = focusLog.filter((x) => x.at >= dayStart);
    const minutes = today.reduce((sum, x) => sum + (x.minutes || 0), 0);
    $('focus-total').textContent = minutes
      ? `${today.length} 次，共 ${minutes} 分钟`
      : '还没有记录。';
  }

  /* ---------------- 待办 ---------------- */
  function renderTodos() {
    const list = $('todo-list');
    const open = todos.filter((t) => !t.done);
    if (!todos.length) {
      list.innerHTML = '还没有待办。';
      return;
    }
    const sorted = [...todos].sort((a, b) => (a.done - b.done) || ((a.remindAt || 9e15) - (b.remindAt || 9e15)));
    list.innerHTML = '';
    sorted.forEach((t) => {
      const el = document.createElement('div');
      el.className = 'todo' + (t.done ? ' done' : '');
      const meta = t.remindAt && !t.done ? `提醒 ${fmtTime(t.remindAt)}` : (t.done ? '已完成' : '未设提醒');
      el.innerHTML = `<div class="check">✓</div>
        <div class="grow"><div class="t-title">${escapeHtml(t.title)}</div>
        <div class="t-meta">${meta}</div></div>
        <div class="del" style="color:var(--text-3);font-size:12px;padding:4px">删除</div>`;
      el.addEventListener('click', async () => {
        t.done = !t.done;
        await saveTodos();
        renderTodos();
        haptic(t.done ? 'success' : 'light');
      });
      el.querySelector('.del').addEventListener('click', async (ev) => {
        ev.stopPropagation();
        todos = todos.filter((x) => x.id !== t.id);
        await saveTodos();
        renderTodos();
      });
      list.appendChild(el);
    });
    LVTC.Native.call('notify.setBadge', { count: open.length }).catch(() => {});
  }

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  async function addTodo() {
    const input = $('todo-input');
    const title = input.value.trim();
    if (!title) return toast('先写点内容');
    const when = $('todo-when').value;
    let remindAt = 0;
    if (when === 'tomorrow') {
      const d = new Date();
      d.setDate(d.getDate() + 1);
      d.setHours(8, 0, 0, 0);
      remindAt = d.getTime();
    } else if (Number(when) > 0) {
      remindAt = now() + Number(when) * 60000;
    }
    const item = { id: 't' + now(), title, done: false, remindAt };
    todos.push(item);
    await saveTodos();
    if (remindAt) {
      const granted = await LVTC.notifyPermission().then((r) => r.granted).catch(() => false);
      if (granted) {
        await schedule('待办提醒', title, Math.max(1, (remindAt - now()) / 1000)).catch(() => {});
      } else {
        toast('通知权限没开，这条只记录不提醒');
      }
    }
    input.value = '';
    $('todo-when').value = '0';
    renderTodos();
    refreshPending();
    haptic('success');
  }

  async function refreshPending() {
    try {
      const items = await listPending();
      $('pending-count').textContent = `${items.length} 条`;
    } catch (e) {}
  }

  /* ---------------- 自定义入口 ---------------- */
  function renderCustomList() {
    const host = $('custom-list');
    if (!host) return;
    const customs = settings.entries.filter((e) => e.kind === 'url' && e.id.startsWith('c_'));
    if (!customs.length) {
      host.innerHTML = '<div class="tiny">还没有自定义入口。加一个之后会出现在首页。</div>';
      return;
    }
    host.innerHTML = customs.map((e) => `<div class="row between" style="padding:8px 0;border-bottom:1px dashed var(--line)">
      <span class="muted">${escapeHtml(e.name)} · ${escapeHtml(e.url)}</span>
      <span class="link" data-del="${e.id}" style="color:var(--danger);font-size:13px">删除</span>
    </div>`).join('');
    host.querySelectorAll('[data-del]').forEach((el) => {
      el.addEventListener('click', async () => {
        settings.entries = settings.entries.filter((e) => e.id !== el.dataset.del);
        await saveSettings();
        renderCustomList();
        renderEntries();
      });
    });
  }

  async function addCustomEntry() {
    const name = $('custom-name').value.trim();
    let url = $('custom-url').value.trim();
    if (!name || !url) return toast('名称和地址都要填');
    if (!/^https?:\/\//.test(url)) url = 'https://' + url;
    settings.entries.push({ id: 'c_' + now(), name, icon: '🔗', kind: 'url', url });
    await saveSettings();
    $('custom-name').value = '';
    $('custom-url').value = '';
    renderCustomList();
    renderEntries();
    toast('已添加');
  }

  /* ---------------- 设置页 ---------------- */
  function fillSettingsForm() {
    $('set-nickname').value = settings.nickname || '';
    $('set-timetable').value = settings.timetable || '';
    $('set-bridge').value = settings.bridge || '';
    $('set-token').value = settings.token || '';
    $('set-session').value = settings.session || '';
    $('focus-push').checked = !!settings.focusPush;
  }

  async function saveBridgeForm() {
    settings.nickname = $('set-nickname').value.trim();
    settings.timetable = $('set-timetable').value.trim() || DEFAULT_SETTINGS.timetable;
    let bridge = $('set-bridge').value.trim().replace(/\/+$/, '');
    if (bridge && !/^https?:\/\//.test(bridge)) bridge = 'http://' + bridge;
    settings.bridge = bridge;
    settings.token = $('set-token').value.trim();
    settings.session = $('set-session').value.trim();
    await saveSettings();
    renderHero();
    toast('已保存');
    checkBot(true);
  }

  /* ---------------- 绑定事件 ---------------- */
  function bind() {
    $('btn-open-timetable').addEventListener('click', () => {
      if (!settings.timetable) return toast('先在「我的」里填课表地址');
      openWeb(settings.timetable, '课表').catch(() => {});
    });
    $('btn-sync-timetable').addEventListener('click', fetchToday);
    $('btn-today-refresh').addEventListener('click', fetchToday);

    $('btn-entry-edit').addEventListener('click', () => {
      editMode = !editMode;
      $('btn-entry-edit').textContent = editMode ? '完成' : '编辑';
      renderEntries();
      if (editMode) toast('点入口上的「删除」可移除');
    });

    $('btn-bot-check').addEventListener('click', () => checkBot(false));
    $('btn-bot-test').addEventListener('click', async () => {
      if (!settings.bridge) return toast('先配置桥接地址');
      toast('正在发送…');
      const ok = await pushToQQ(`【柳职盒子】测试消息 ${new Date().toLocaleTimeString('zh-CN')}`);
      toast(ok ? '已发送，去 QQ 看看' : '发送失败，检查桥接');
    });

    document.querySelectorAll('#presets .chip').forEach((chip) => {
      chip.addEventListener('click', () => {
        if (focus.running) return toast('先结束当前计时');
        focus.minutes = Number(chip.dataset.min);
        saveFocus();
        renderFocus();
        haptic('light');
      });
    });

    $('btn-focus-start').addEventListener('click', async () => {
      if (focus.running) {
        await stopFocus(true);
        toast('已结束，记录已保存');
        return;
      }
      startFocus();
    });
    $('btn-focus-cancel').addEventListener('click', async () => {
      if (!focus.running) return;
      await stopFocus(true);
      toast('已取消');
    });

    $('focus-push').addEventListener('change', async (e) => {
      settings.focusPush = e.target.checked;
      await saveSettings();
    });

    $('btn-todo-add').addEventListener('click', addTodo);
    $('todo-input').addEventListener('keydown', (e) => { if (e.key === 'Enter') addTodo(); });
    $('btn-todo-clear').addEventListener('click', async () => {
      todos = todos.filter((t) => !t.done);
      await saveTodos();
      renderTodos();
      toast('已清理');
    });

    $('btn-save-bridge').addEventListener('click', saveBridgeForm);
    $('btn-check-bridge').addEventListener('click', async () => {
      await saveBridgeForm();
      checkBot(false);
    });

    $('btn-notify-permission').addEventListener('click', async () => {
      const r = await LVTC.notifyPermission().catch(() => ({ granted: false }));
      toast(r.granted ? '通知已开启' : '没开成，去系统设置 → 通知 → 柳职盒子');
    });

    $('btn-reset').addEventListener('click', async () => {
      await kv.clear();
      todos = [];
      focusLog = [];
      settings = { ...DEFAULT_SETTINGS };
      focus = { endAt: 0, minutes: 120, running: false, notifyId: '' };
      await cancelAll().catch(() => {});
      fillSettingsForm();
      renderAll();
      toast('已清空');
    });

    if ($('btn-custom-add')) {
      $('btn-custom-add').addEventListener('click', addCustomEntry);
    }
  }

  /* ---------------- 启动 ---------------- */
  function renderAll() {
    renderHero();
    renderEntries();
    renderTodos();
    renderFocus();
    renderFocusTotal();
    renderCustomList();
    fillSettingsForm();
  }

  async function boot() {
    await loadAll();
    bind();
    renderAll();
    if (focus.running) {
      if (focus.endAt <= now()) finishFocus();
      else tickTimer = setInterval(renderFocus, 1000);
    }
    checkBot(true);
    if (settings.bridge) fetchToday();
    LVTC.device().then((d) => {
      $('me-version').textContent = `v${d.appVersion || '1.0.0'} · ${d.system || ''}`;
    }).catch(() => {});
    setInterval(renderHero, 60000);
  }

  document.addEventListener('DOMContentLoaded', boot);
})();
