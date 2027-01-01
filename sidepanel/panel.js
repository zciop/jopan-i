/* 조판이 (Jopan-i) — Side Panel logic (vanilla JS, no deps, no network). */
(() => {
  'use strict';

  const FREE_LIMIT = 3;       // 무료: 하루 3회 검사
  const FREE_VISIBLE = 5;     // 무료: 상위 5개 이슈
  const DEMO_KEY = 'JOPA-DEMO-2026-JOPN'; // mock(테스트) 빌드 전용 — polar 빌드에서는 쓰이지 않음
  const LICENSE_CFG = () => (window.JOPANI_LICENSE_CONFIG || {});
  const LIC = window.JopaniLicense;
  const HIST = window.JopaniHistory;
  const BRAND = window.JopaniBrand;
  const SEV_RANK = { error: 0, warn: 1, info: 2 };
  const SEV_LABEL = { error: '심각', warn: '보통', info: '참고' };

  const state = {
    report: null,
    tabId: null,
    tabTitle: '',
    busy: false,
    stepTimer: null,
    license: { key: '', pro: false },
    licenseNote: '',
    usage: { date: '', count: 0 },
    lastError: null,
    limitHit: false,
    history: [],
    trend: null,
    brand: BRAND ? BRAND.normalize({}) : { agency: '', logoText: '', contact: '', note: '', showEngine: false },
    brandMsg: '',
    historyOpen: false,
    confirmHistoryClear: false,
  };

  const $ = (id) => document.getElementById(id);
  const content = $('content');
  const scanBtn = $('scanBtn');
  const scanBtnLabel = $('scanBtnLabel');
  const scanSub = $('scanSub');
  const usageText = $('usageText');
  const usageBox = usageText ? usageText.parentElement : null;
  const planChip = $('planChip');
  const toastEl = $('toast');

  // ------------------------------------------------------------ helpers
  const esc = (s) => String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

  function todayStr() {
    const d = new Date();
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  }
  function fmtTime(iso) {
    try {
      const d = new Date(iso);
      const p = (n) => String(n).padStart(2, '0');
      return `${d.getMonth() + 1}월 ${d.getDate()}일 ${p(d.getHours())}:${p(d.getMinutes())}`;
    } catch (e) { return ''; }
  }
  let toastTimer = null;
  function toast(msg) {
    if (!toastEl) return;
    toastEl.textContent = msg;
    toastEl.classList.add('show');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove('show'), 2200);
  }

  // ------------------------------------------------------------ storage
  async function loadLicense() {
    try {
      const res = await chrome.storage.local.get('jpLicense');
      const lic = res && res.jpLicense;
      if (!lic || !lic.key) { state.license = { key: '', pro: false }; state.licenseNote = ''; return; }
      const now = Date.now();
      const touched = LIC.touch(lic, now);
      const pro = LIC.isPro(touched, now, LICENSE_CFG());
      state.license = Object.assign({}, touched, { pro });
      state.licenseNote = LIC.describe(state.license, now, LICENSE_CFG()).note || '';
    } catch (e) { state.license = { key: '', pro: false }; state.licenseNote = ''; }
  }

  // 서버 재검증(24시간에 한 번, 패널을 열거나 검사할 때). 실패해도 저장된 유예(7일) 안이면 Pro 유지.
  async function refreshLicense(force) {
    const lic = state.license;
    if (!lic || !lic.key || !LIC.needsRevalidate(lic, Date.now(), LICENSE_CFG()) && !force) return;
    const now = Date.now();
    let res;
    try { res = await LIC.validate(LICENSE_CFG(), lic, { now }); } catch (e) { return; }
    if (!res || !res.lic) return;
    try { await chrome.storage.local.set({ jpLicense: res.lic }); } catch (e) { /* ignore */ }
    state.license = Object.assign({}, res.lic, { pro: !!res.pro });
    state.licenseNote = LIC.describe(state.license, now, LICENSE_CFG()).note || '';
    if (res.kind === 'revoked') {
      toast(res.message || '라이선스를 확인하지 못했어요');
    }
    renderUsage();
  }
  // ------------------------------------------------------------ history (30일 · 최대 100건)
  async function loadHistory() {
    try {
      state.history = await HIST.createStore(chrome.storage.local).load(Date.now());
    } catch (e) {
      state.history = [];
    }
    state.trend = HIST.trend(state.history);
  }

  async function recordHistory(report, url, title) {
    if (!HIST || !report) return;
    const now = Date.now();
    const entry = HIST.makeEntry(report, { url, title }, now);
    try {
      const saved = await HIST.createStore(chrome.storage.local).record(entry, now);
      state.history = saved.entries;
    } catch (e) {
      state.history = HIST.add(state.history, entry, now).entries;
    }
    state.trend = HIST.trend(state.history);
  }

  // ------------------------------------------------------------ white-label brand (Pro 전용)
  async function loadBrand() {
    try {
      state.brand = await BRAND.createStore(chrome.storage.local).load();
    } catch (e) {
      state.brand = BRAND.normalize({});
    }
  }

  function readBrandForm() {
    const val = (id) => { const el = document.getElementById(id); return el ? el.value : ''; };
    const engine = document.getElementById('brandEngine');
    return BRAND.normalize({
      agency: val('brandAgency'),
      logoText: val('brandLogo'),
      contact: val('brandContact'),
      note: val('brandNote'),
      showEngine: engine ? !!engine.checked : !!(state.brand && state.brand.showEngine),
    });
  }

  async function saveBrand() {
    const next = readBrandForm();
    if (next.agency.length < 2) {
      state.brandMsg = '에이전시명을 2자 이상 넣어 주세요.';
      render();
      return;
    }
    try {
      state.brand = await BRAND.createStore(chrome.storage.local).save(next);
      state.brandMsg = '저장했어요 — 이제 A4 리포트가 ' + state.brand.agency + ' 이름으로 나가요.';
      toast('화이트라벨 설정을 저장했어요');
    } catch (e) {
      state.brandMsg = '저장하지 못했어요: ' + ((e && e.message) || e);
    }
    render();
  }

  async function clearBrand() {
    try {
      state.brand = await BRAND.createStore(chrome.storage.local).clear();
      state.brandMsg = '화이트라벨을 껐어요 — 리포트가 다시 조판이 이름으로 나가요.';
    } catch (e) {
      state.brandMsg = '초기화하지 못했어요.';
    }
    render();
  }

  async function loadUsage() {
    try {
      const today = todayStr();
      const res = await chrome.storage.local.get('jpUsage');
      const u = res && res.jpUsage;
      state.usage = u && u.date === today ? { date: today, count: Number(u.count) || 0 } : { date: today, count: 0 };
    } catch (e) { state.usage = { date: todayStr(), count: 0 }; }
  }
  async function bumpUsage() {
    const today = todayStr();
    const count = state.usage.date === today ? state.usage.count + 1 : 1;
    state.usage = { date: today, count };
    try { await chrome.storage.local.set({ jpUsage: state.usage }); } catch (e) { /* ignore */ }
  }
  const remainingToday = () => Math.max(0, FREE_LIMIT - (state.usage.date === todayStr() ? state.usage.count : 0));

  function renderUsage() {
    if (!usageText) return;
    if (usageBox) {
      usageBox.classList.toggle('depleted', !state.license.pro && remainingToday() === 0);
      usageBox.classList.toggle('pro', state.license.pro);
    }
    if (state.license.pro) usageText.textContent = 'Pro — 오늘 검사 무제한';
    else usageText.textContent = `오늘 무료 ${FREE_LIMIT}회 중 ${remainingToday()}회 남음`;
    if (planChip) {
      planChip.textContent = state.license.pro ? 'Pro' : '무료';
      planChip.classList.toggle('pro', !!state.license.pro);
    }
  }

  // ------------------------------------------------------------ tab targeting
  async function findTargetTab() {
    const selfPrefix = chrome.runtime.getURL('');
    let active = null;
    try {
      const arr = await chrome.tabs.query({ active: true, currentWindow: true });
      active = arr && arr[0];
    } catch (e) { /* ignore */ }

    const isWeb = (t) => t && t.url && /^(https?|file):/i.test(t.url) && !t.url.startsWith(selfPrefix);
    if (active && isWeb(active)) return active;

    try {
      const tabs = await chrome.tabs.query({ currentWindow: true });
      const cands = tabs.filter((t) => isWeb(t) && t.id !== (active && active.id));
      if (cands.length) {
        cands.sort((a, b) => (b.lastAccessed || 0) - (a.lastAccessed || 0));
        return cands[0];
      }
      // No URL info available (no activeTab grant yet) — fall back to the active non-extension tab.
      if (active && active.id != null && !(active.url || '').startsWith(selfPrefix)) return active;
    } catch (e) { /* ignore */ }
    return null;
  }

  // ------------------------------------------------------------ scanning
  const STEPS = ['페이지의 글자를 읽는 중…', '줄바꿈과 자간을 재는 중…', '390px 모바일 미리보기를 확인하는 중…', '명도 대비를 계산하는 중…'];

  function setBusy(b) {
    state.busy = b;
    scanBtn.disabled = b;
    if (b) {
      scanBtn.innerHTML = '<span class="spinner" aria-hidden="true"></span><span id="scanBtnLabel">검사하는 중…</span>';
    } else {
      scanBtn.innerHTML = '<svg class="ic-scan" viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5" fill="none" stroke="currentColor" stroke-width="2.1"/><path d="M15.5 15.5 L21 21" stroke="currentColor" stroke-width="2.1" stroke-linecap="round"/><path d="M10.5 7.6v5.8M7.6 10.5h5.8" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/></svg><span id="scanBtnLabel">현재 페이지 검사</span>';
    }
  }

  async function doScan() {
    if (state.busy) return;
    await loadLicense();
    await refreshLicense(false);
    await loadUsage();
    renderUsage();

    if (!state.license.pro && remainingToday() <= 0) {
      state.limitHit = true;
      state.report = null;
      render();
      return;
    }

    setBusy(true);
    state.lastError = null;
    state.limitHit = false;
    render();
    let stepIdx = 0;
    const stepEl = () => document.getElementById('scanStep');
    state.stepTimer = setInterval(() => {
      stepIdx = Math.min(STEPS.length - 1, stepIdx + 1);
      const el = stepEl();
      if (el) el.textContent = STEPS[stepIdx];
    }, 700);

    try {
      const tab = await findTargetTab();
      if (!tab || tab.id == null) {
        throw { kind: 'no-tab', message: '검사할 탭을 찾지 못했어요.' };
      }
      try {
        await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['content/jopani.js'] });
      } catch (e) {
        throw { kind: 'no-access', message: '이 페이지는 검사할 수 없어요.' };
      }
      let report;
      try {
        report = await chrome.tabs.sendMessage(tab.id, { type: 'JOPANI_SCAN' });
      } catch (e) {
        throw { kind: 'no-access', message: '페이지와 연결하지 못했어요. 새로고침 후 다시 시도해 주세요.' };
      }
      if (!report || report.error) {
        throw { kind: 'scan-failed', message: (report && report.error) || '검사 중 문제가 생겼어요.' };
      }
      state.report = report;
      state.tabId = tab.id;
      state.tabTitle = tab.title || report.title || '';
      if (!state.license.pro) await bumpUsage();
      await recordHistory(report, tab.url || report.url, state.tabTitle);
      try { await chrome.storage.session.set({ jpLast: { report, tabId: tab.id, tabTitle: state.tabTitle, at: Date.now() } }); } catch (e) { /* ignore */ }
    } catch (err) {
      state.lastError = err && err.kind ? err : { kind: 'unknown', message: String((err && err.message) || err) };
    } finally {
      if (state.stepTimer) { clearInterval(state.stepTimer); state.stepTimer = null; }
      setBusy(false);
      renderUsage();
      render();
    }
  }

  async function locate(id) {
    if (!state.tabId) { toast('페이지를 다시 검사한 뒤 눌러 주세요'); return; }
    try {
      const res = await chrome.tabs.sendMessage(state.tabId, { type: 'JOPANI_HIGHLIGHT', id });
      if (res && res.ok) toast('해당 위치로 이동했어요');
      else toast('390px 미리보기 기준 요소라 현재 화면에선 위치를 찾기 어려워요');
    } catch (e) {
      toast('페이지를 새로고침했다면 다시 검사해 주세요');
    }
  }

  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch (e) {
      try {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0';
        document.body.appendChild(ta);
        ta.select();
        const ok = document.execCommand('copy');
        ta.remove();
        return ok;
      } catch (e2) { return false; }
    }
  }

  async function exportReport() {
    const report = state.report;
    if (!report) { toast('먼저 페이지를 검사해 주세요'); return; }
    const pro = !!state.license.pro;
    const visible = visibleFindings(report, pro);
    const rid = 'r' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    const trend = state.trend || HIST.trend(state.history);
    const histSummary = HIST.summary(state.history, Date.now());
    const brand = BRAND ? BRAND.toReportPayload(state.brand, pro) : null;
    const data = {
      rid,
      exportedAt: new Date().toISOString(),
      pro,
      planLabel: pro ? 'Pro 리포트' : '무료 리포트',
      brand,
      previous: trend && trend.prev
        ? { score: trend.prev.score, at: trend.prev.at, delta: trend.delta, url: trend.prev.url }
        : null,
      history: { count: histSummary.count, avg: histSummary.avg, best: histSummary.best ? histSummary.best.score : null, worst: histSummary.worst ? histSummary.worst.score : null },
      report: Object.assign({}, report, { findings: pro ? visible : visible.map((f) => Object.assign({}, f, { fix: '' })) }),
      totals: {
        total: report.findings.length,
        shown: visible.length,
        counts: report.counts,
        score: report.score,
        grade: report.grade,
      },
    };
    try {
      await chrome.storage.session.set({ ['jpReport_' + rid]: data });
      await chrome.tabs.create({ url: chrome.runtime.getURL('report/report.html?rid=' + rid) });
      toast('A4 리포트를 새 탭에서 열었어요');
    } catch (e) {
      toast('리포트를 열지 못했어요: ' + ((e && e.message) || e));
    }
  }

  // ------------------------------------------------------------ license (Polar · license-core.js)
  async function registerKey(raw) {
    const key = LIC.normalizeKey(raw);
    if (!LIC.isValidFormat(key)) {
      showLicenseMsg('키 형식이 맞지 않아요. 예: JOPA-XXXX-XXXX-XXXX', false);
      return;
    }
    showLicenseMsg('키를 확인하는 중…', true);
    const cfg = LICENSE_CFG();
    const res = await LIC.activate(cfg, key, { label: cfg.activationLabel || '조판이 Chrome 확장' });
    if (!res || !res.ok || !res.lic) {
      showLicenseMsg((res && res.message) || '키를 확인하지 못했어요. 잠시 뒤 다시 시도해 주세요.', false);
      return;
    }
    try { await chrome.storage.local.set({ jpLicense: res.lic }); } catch (e) { /* ignore */ }
    state.license = res.lic;
    state.licenseNote = LIC.describe(res.lic, Date.now(), cfg).note || '';
    renderUsage();
    render();
    toast(cfg.mode === 'mock' ? 'Pro를 열었어요 — 전체 이슈와 CSS 수정안을 볼 수 있어요' : 'Pro가 열렸어요 — 이 기기가 1대 등록됐어요');
  }
  async function removeKey() {
    const lic = state.license;
    const res = await LIC.deactivate(LICENSE_CFG(), lic, {});
    state.license = { key: '', pro: false };
    state.licenseNote = '';
    try { await chrome.storage.local.remove('jpLicense'); } catch (e) { /* ignore */ }
    renderUsage();
    render();
    toast(res && res.ok ? '키를 뺐어요 — 이 기기 등록도 해제됐어요' : '키를 뺐어요 — 서버 해제는 연결되면 다시 시도해 주세요');
  }
  function showLicenseMsg(msg, ok) {
    const el = document.getElementById('licenseMsg');
    if (!el) return;
    el.textContent = msg;
    el.className = 'license-msg ' + (ok ? 'ok' : 'err');
  }

  // ------------------------------------------------------------ rendering
  function ruleNo(report, id) {
    const r = (report.rules || []).find((x) => x.id === id);
    return r ? r.no : 99;
  }
  function orderedFindings(report) {
    return [...report.findings].sort((a, b) => (SEV_RANK[a.severity] - SEV_RANK[b.severity]) || (ruleNo(report, a.rule) - ruleNo(report, b.rule)));
  }
  function visibleFindings(report, pro) {
    const all = orderedFindings(report);
    return pro ? all : all.slice(0, FREE_VISIBLE);
  }

  function scoreRingColor(score) {
    if (score >= 90) return '#5F8A63';
    if (score >= 75) return '#C9942E';
    if (score >= 60) return '#E2703A';
    return '#C24B33';
  }

  // ------------------------------------------------------------ 점수 추이 · 이력 UI
  function fmtDay(ms) {
    try {
      const d = new Date(ms);
      const p = (n) => String(n).padStart(2, '0');
      return `${d.getMonth() + 1}/${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
    } catch (e) { return ''; }
  }

  function trendHtml() {
    if (!HIST) return '';
    const t = state.trend;
    if (!t) return '';
    const delta = t.sameUrlDelta != null ? t.sameUrlDelta : t.delta;
    const base = t.sameUrlDelta != null ? t.sameUrlPrev : t.prev;
    const scope = t.sameUrlDelta != null ? '같은 페이지' : '이전 검사';
    if (delta == null || !base) {
      return `<div class="trend-line first" id="trendLine"><span class="trend-badge first">첫 검사</span> 같은 페이지를 다시 검사하면 점수 변화가 여기에 쌓여요.</div>`;
    }
    const dir = HIST.direction(delta);
    return `<div class="trend-line ${dir}" id="trendLine">
      <span class="trend-badge ${dir}">${HIST.describeDelta(delta)}</span>
      <span class="trend-text">${scope} ${base.score}점 → 지금 ${t.latest.score}점 · ${fmtDay(base.at)}</span>
    </div>`;
  }

  function sparkSvg() {
    const now = Date.now();
    const series = HIST.series(state.history, now, { days: HIST.KEEP_DAYS });
    const sp = HIST.sparkline(series, { width: 300, height: 58 });
    if (!sp.dots.length) {
      return `<div class="spark-empty">아직 점선을 그릴 만큼 이력이 없어요.</div>`;
    }
    const lines = sp.segments.map((d, i) => i === 0
      ? `<path class="spark-area" d="${sp.area}"></path><path class="spark-line" d="${d}"></path>`
      : `<path class="spark-line" d="${d}"></path>`).join('');
    const dots = sp.dots.slice(-8).map((p) => `<circle class="spark-dot" cx="${p.x}" cy="${p.y}" r="2.4"></circle>`).join('');
    const last = sp.dots[sp.dots.length - 1];
    return `<svg class="spark" viewBox="0 0 ${sp.width} ${sp.height}" preserveAspectRatio="none" role="img" aria-label="최근 30일 점수 추이, 최저 ${sp.min}점 최고 ${sp.max}점">
      ${lines}${dots}<circle class="spark-last" cx="${last.x}" cy="${last.y}" r="4"></circle>
    </svg>`;
  }

  function historyRowHtml(e, prev, idx) {
    const delta = prev ? e.score - prev.score : null;
    const dir = HIST.direction(delta);
    const badge = delta == null ? '<span class="h-delta first">처음</span>' : `<span class="h-delta ${dir}">${HIST.describeDelta(delta)}</span>`;
    return `<li class="h-row">
      <span class="h-idx">${String(idx).padStart(2, '0')}</span>
      <span class="h-when">${esc(fmtDay(e.at))}</span>
      <span class="h-title" title="${esc(e.title || e.url)}">${esc(e.title || e.url || '제목 없음')}</span>
      <span class="h-score">${e.score}</span>${badge}
    </li>`;
  }

  function historyCardHtml() {
    if (!HIST) return '';
    const now = Date.now();
    const entries = state.history || [];
    if (!entries.length) {
      return `<section class="card history-card" id="historyCard">
        <div class="h-head"><h3>점수 추이</h3><span class="h-sub">최근 30일</span></div>
        <p class="h-empty">검사할 때마다 점수가 이 기기에만 쌓여요(최근 30일 · 최대 100건). 서버로 보내지 않아요.</p>
      </section>`;
    }
    const sum = HIST.summary(entries, now);
    const ruleChanges = (() => {
      const prev = entries[1] || null;
      const rd = HIST.ruleDeltas(entries[0], prev).filter((r) => r.delta);
      rd.sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta));
      return rd.slice(0, 3);
    })();
    const ruleLine = ruleChanges.length
      ? `<div class="h-rules">룰 변화 ${ruleChanges.map((r) => `<span class="h-rule">${esc(String(r.label || r.id).slice(0, 14))}<b class="${r.delta > 0 ? 'down' : 'up'}">${r.delta > 0 ? '+' : '−'}${Math.abs(r.delta)}</b></span>`).join('')}</div>`
      : '';
    const shown = state.historyOpen ? entries.slice(0, 20) : entries.slice(0, 5);
    const rows = shown.map((e, i) => historyRowHtml(e, entries[i + 1] || null, i + 1)).join('');
    const more = entries.length > shown.length
      ? `<button class="link-btn h-more" type="button" data-act="history-toggle">이력 ${entries.length}건 모두 보기</button>`
      : (state.historyOpen && entries.length > 5 ? `<button class="link-btn h-more" type="button" data-act="history-toggle">접기</button>` : '');
    return `<section class="card history-card" id="historyCard">
      <div class="h-head">
        <h3>점수 추이</h3>
        <span class="h-sub">최근 30일 · ${sum.count}건</span>
      </div>
      <div class="h-stats">
        <span class="h-stat"><b>${sum.avg}</b> 평균</span>
        <span class="h-stat"><b>${sum.best ? sum.best.score : '-'}</b> 최고</span>
        <span class="h-stat"><b>${sum.worst ? sum.worst.score : '-'}</b> 최저</span>
        <span class="h-stat"><b>${sum.days}</b>일 검사</span>
      </div>
      ${sparkSvg()}
      ${ruleLine}
      <ul class="h-list">${rows}</ul>
      ${more}
      <div class="h-foot">
        <button class="link-btn" type="button" data-act="history-csv">CSV로 복사</button>
        <button class="link-btn danger" type="button" data-act="history-clear">이력 지우기</button>
      </div>
    </section>`;
  }

  // ------------------------------------------------------------ 화이트라벨 A4 리포트 (Pro)
  function whitelabelPreviewHtml() {
    const b = state.brand || {};
    const agency = (b.agency || '에이전시명').slice(0, 48);
    const mono = BRAND.monogram(b);
    const contact = b.contact || '담당자 연락처';
    return `<div class="wl-preview" aria-hidden="true">
      <div class="wl-paper">
        <div class="wl-paper-head">
          <span class="wl-mono">${esc(mono)}</span>
          <span class="wl-paper-name">${esc(agency)} 검수 리포트</span>
        </div>
        <div class="wl-paper-line"></div>
        <div class="wl-paper-line short"></div>
        <div class="wl-paper-foot">${esc(agency)} · ${esc(contact)}</div>
      </div>
    </div>`;
  }

  function whitelabelCardHtml() {
    if (!BRAND) return '';
    const pro = !!state.license.pro;
    const b = state.brand || BRAND.normalize({});
    if (!pro) {
      return `<section class="card wl-card" id="whitelabelCard">
        <div class="h-head"><h3>화이트라벨 A4 리포트 <span class="pro-tag">Pro</span></h3></div>
        <p class="wl-locked-note"><span aria-hidden="true">🔒</span> 에이전시명·로고 텍스트·담당자 연락처를 넣으면 고객에게 바로 보낼 수 있는 워터마크 없는 리포트가 나가요. Pro에서 열려요.</p>
        <button class="btn-soft" type="button" data-act="focus-key">Pro로 열기</button>
      </section>`;
    }
    const active = BRAND.isActive(b);
    return `<section class="card wl-card" id="whitelabelCard">
      <div class="h-head">
        <h3>화이트라벨 A4 리포트 <span class="pro-tag">Pro</span></h3>
        <span class="wl-state ${active ? 'on' : ''}">${active ? '적용 중' : '꺼짐'}</span>
      </div>
      <p class="wl-help">고객에게 보낼 리포트에 내 에이전시 이름을 올려요. 비우면 조판이 이름으로 나가요.</p>
      ${whitelabelPreviewHtml()}
      <div class="wl-fields">
        <label class="wl-field"><span>에이전시명</span>
          <input id="brandAgency" class="license-input" type="text" maxlength="48" autocomplete="off" placeholder="예: 모노폼 스튜디오" value="${esc(b.agency)}">
        </label>
        <label class="wl-field"><span>로고 텍스트 <i>선택</i></span>
          <input id="brandLogo" class="license-input" type="text" maxlength="8" autocomplete="off" placeholder="예: MF" value="${esc(b.logoText)}">
        </label>
        <label class="wl-field"><span>담당자 연락처 <i>선택</i></span>
          <input id="brandContact" class="license-input" type="text" maxlength="80" autocomplete="off" placeholder="예: 김담당 · hello@studio.kr" value="${esc(b.contact)}">
        </label>
        <label class="wl-field"><span>한 줄 메모 <i>선택</i></span>
          <input id="brandNote" class="license-input" type="text" maxlength="80" autocomplete="off" placeholder="예: 계약 전 무료 검수본입니다" value="${esc(b.note)}">
        </label>
        <label class="wl-check"><input id="brandEngine" type="checkbox" ${b.showEngine ? 'checked' : ''}> 리포트 발끝에 “조판이 엔진” 표기를 남긴다</label>
      </div>
      <div class="wl-actions">
        <button class="btn-soft primary" type="button" data-act="brand-save">저장</button>
        <button class="btn-soft" type="button" data-act="brand-clear">초기화</button>
      </div>
      ${state.brandMsg ? `<div class="license-msg ok" id="brandMsg">${esc(state.brandMsg)}</div>` : '<div id="brandMsg"></div>'}
    </section>`;
  }

  function emptyHtml() {
    return `
      <section class="card empty">
        <svg class="empty-art" viewBox="0 0 96 96" aria-hidden="true">
          <rect x="14" y="18" width="68" height="60" rx="16" fill="#FFF6EA" stroke="#EBDDC9" stroke-width="2"/>
          <rect x="26" y="32" width="30" height="7" rx="3.5" fill="#E2703A" opacity=".85"/>
          <rect x="26" y="45" width="44" height="5" rx="2.5" fill="#E7D8C3"/>
          <rect x="26" y="55" width="36" height="5" rx="2.5" fill="#E7D8C3"/>
          <rect x="26" y="65" width="14" height="5" rx="2.5" fill="#F3C9AE"/>
          <circle cx="70" cy="66" r="13" fill="#E2703A"/>
          <path d="M64.5 66.5 l3.6 3.6 l7-7.4" fill="none" stroke="#FFF9F2" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>
          <path d="M68 22 c1.2 3.4 2 4.2 5.4 5.4 c-3.4 1.2 -4.2 2 -5.4 5.4 c-1.2 -3.4 -2 -4.2 -5.4 -5.4 c3.4 -1.2 4.2 -2 5.4 -5.4z" fill="#F2B48F"/>
        </svg>
        <h2>지금 보고 있는 페이지를 검사해 볼까요?</h2>
        <p>위의 버튼을 누르면 실제 화면 그대로 한글 조판을 살펴봐요. 가입도, 로그인도 없어요.</p>
        <ul class="empty-feats">
          <li><span class="dot d1">줄</span> 단어 중간 줄바꿈 · 불필요한 &lt;br&gt; · 외톨이 줄</li>
          <li><span class="dot d2">폰</span> 웹폰트 로딩 실패 · 390px 모바일 넘침</li>
          <li><span class="dot d3">대비</span> 줄 길이·자간·글자 크기 · KWCAG 명도 대비</li>
        </ul>
      </section>`;
  }

  function scanningHtml() {
    return `
      <section class="card scanning">
        <p class="scanning-title">조판이가 페이지를 살펴보고 있어요</p>
        <p class="scanning-step" id="scanStep">${esc(STEPS[0])}</p>
        <div class="skeleton s1"></div>
        <div class="skeleton s2"></div>
        <div class="skeleton s3"></div>
      </section>`;
  }

  function errorHtml(err) {
    const title = err.kind === 'no-access' ? '이 페이지는 검사할 수 없어요' : err.kind === 'no-tab' ? '검사할 탭을 찾지 못했어요' : '검사하지 못했어요';
    const body = err.kind === 'no-access'
      ? '크롬 내부 페이지(chrome://, 새 탭, 확장 스토어)는 검사 대상이 아니에요. 일반 웹페이지를 열고 다시 시도해 주세요.'
      : esc(err.message || '잠시 뒤 다시 시도해 주세요.');
    return `
      <section class="card error-card">
        <div class="err-art" aria-hidden="true">🫧</div>
        <h3>${esc(title)}</h3>
        <p>${body}</p>
      </section>`;
  }

  function limitHtml() {
    return `
      <section class="card limit-card">
        <div class="limit-emoji" aria-hidden="true">🌙</div>
        <h3>오늘 무료 ${FREE_LIMIT}회를 다 썼어요</h3>
        <p>내일 다시 3회가 열려요. 기다리기 어렵다면 라이선스 키로 Pro를 열면 무제한으로 검사할 수 있어요.</p>
      </section>`;
  }

  function issueCardHtml(f, idx, pro) {
    const sev = f.severity;
    const fixBlock = pro
      ? `<div class="fix-row">
           <code class="fix-code">${esc(f.fix || '/* 제안할 CSS가 없어요 */')}</code>
           <button class="btn-copy" type="button" data-act="copy" data-fix="${esc(f.fix || '')}" title="CSS 한 줄 복사">
             <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="8" y="8" width="11" height="12" rx="2.5" fill="none" stroke="currentColor" stroke-width="2"/><path d="M5.5 15.5V6.5A2.5 2.5 0 0 1 8 4h8" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>
             복사
           </button>
         </div>`
      : `<div class="fix-locked"><span aria-hidden="true">🔒</span> CSS 한 줄 수정안은 Pro에서 보여 드려요</div>`;
    return `
      <article class="issue" data-act="locate" data-id="${esc(f.id)}" tabindex="0" role="button" aria-label="${esc(f.title)} — 이 위치로 이동">
        <span class="issue-index">${String(idx).padStart(2, '0')}</span>
        <div class="issue-top">
          <span class="sev sev-${esc(sev)}">${esc(SEV_LABEL[sev] || sev)}</span>
          <span class="issue-title">${esc(f.title)}</span>
        </div>
        <p class="issue-msg">${esc(f.message)}</p>
        ${f.snippet ? `<div class="issue-snippet">${esc(f.snippet)}</div>` : ''}
        ${f.detail ? `<p class="issue-detail">${esc(f.detail)}</p>` : ''}
        ${fixBlock}
        <div class="issue-foot">
          <span class="locate-hint">이 위치로 이동 →</span>
        </div>
      </article>`;
  }

  function reportHtml(report, pro, tabTitle) {
    const visible = visibleFindings(report, pro);
    const hidden = report.findings.length - visible.length;
    const ringColor = scoreRingColor(report.score);
    const title = tabTitle || report.title || report.url || '현재 페이지';
    const counts = report.counts || { error: 0, warn: 0, info: 0 };
    const zero = report.findings.length === 0;

    const groups = [];
    for (const r of report.rules || []) {
      const items = visible.filter((f) => f.rule === r.id);
      if (!items.length) continue;
      groups.push(`
        <section class="rule-group" aria-label="${esc(r.label)}">
          <div class="rule-head">
            <span class="rule-no">${r.no}</span>
            <span class="rule-name">${esc(r.label)}</span>
            <span class="rule-count">${items.length}</span>
          </div>
          ${items.map((f, i) => issueCardHtml(f, i + 1, pro)).join('')}
        </section>`);
    }

    let upsell = '';
    if (!pro) {
      upsell = `
        <section class="lock-card">
          <div class="lock-badge" aria-hidden="true">🔒</div>
          <h3>${hidden > 0 ? `남은 이슈 ${hidden}개와 CSS 한 줄 수정안은 Pro에서` : 'CSS 한 줄 수정안은 Pro에서'}</h3>
          <p>무료는 하루 ${FREE_LIMIT}회·상위 ${FREE_VISIBLE}개 이슈까지예요. Pro는 무제한 검사, 전체 이슈, CSS 한 줄 수정안, 워터마크 없는 A4 리포트를 열어 줘요.</p>
          <button class="btn-soft primary" type="button" data-act="focus-key">라이선스 키 넣기</button>
        </section>`;
    }

    return `
      <section class="card score-card">
        <div class="score-top">
          <div class="score-ring" style="--pct:${report.score}; --ring:${ringColor}">
            <div class="ring-inner">
              <span class="score-num">${report.score}</span><span class="score-of">/100</span>
            </div>
          </div>
          <div class="score-info">
            <div class="score-grade">${esc(report.grade || '')}</div>
            <div class="score-title" title="${esc(title)}">${esc(title)}</div>
            <div class="score-meta">${esc(fmtTime(report.scannedAt))} · 요소 ${report.elementsScanned}개 · ${(report.elapsedMs / 1000).toFixed(1)}초</div>
          </div>
        </div>
        <div class="chips">
          <span class="chip chip-error ${counts.error ? '' : 'chip-zero'}">심각 <b>${counts.error}</b></span>
          <span class="chip chip-warn ${counts.warn ? '' : 'chip-zero'}">보통 <b>${counts.warn}</b></span>
          <span class="chip chip-info ${counts.info ? '' : 'chip-zero'}">참고 <b>${counts.info}</b></span>
        </div>
        ${trendHtml()}
        ${zero ? `
          <div class="clean-note"><span class="clean-emoji" aria-hidden="true">🎉</span> 조판이가 깨끗해요! 낱말이 잘 끊기고, 대비와 글자 크기도 충분해요.</div>` : ''}
        <div class="score-actions">
          <button class="btn-soft primary" type="button" data-act="export">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v12m0 0l-4.5-4.5M12 15l4.5-4.5" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"/><path d="M4.5 17.5v1.5A2 2 0 0 0 6.5 21h11a2 2 0 0 0 2-2v-1.5" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round"/></svg>
            A4 리포트 내보내기
          </button>
          <button class="btn-soft" type="button" data-act="rescan">다시 검사</button>
        </div>
      </section>
      ${groups.join('')}
      ${upsell}`;
  }

  function licenseCardHtml() {
    const cfg = LICENSE_CFG();
    const isMock = cfg.mode === 'mock';
    if (state.license.pro) {
      const exp = state.license.expiresAt ? ` · 만료 ${fmtTime(new Date(state.license.expiresAt).toISOString())}까지` : '';
      return `
        <section class="card license-card" id="licenseCard">
          <h3>조판이 Pro <span class="pro-tag">사용 중</span></h3>
          <div class="pro-active" style="margin-top:10px">
            <span class="pro-check" aria-hidden="true">✓</span>
            <div style="min-width:0;flex:1">
              <div style="font-size:13px;font-weight:800">전체 이슈 · CSS 수정안 · 워터마크 없는 리포트가 열렸어요</div>
              <div class="pro-key">${esc(state.license.key)}</div>
            </div>
          </div>
          <div class="license-foot">
            <span class="license-note" style="margin:0">${esc((state.licenseNote || (isMock ? '체험용 목업 키예요.' : '이 기기에 등록된 Pro 키예요.')) + exp)}</span>
            <button class="link-btn" type="button" data-act="remove-key">키 빼기</button>
          </div>
        </section>`;
    }
    const help = isMock
      ? '<span class="license-note" style="margin:0">테스트(목업) 빌드 · 실제 결제·서버 호출 없음</span>'
      : '<span class="license-note" style="margin:0">Polar에서 발급한 키 · 최대 ' + esc(String(cfg.maxDevicesHint || 2)) + '대 기기</span>';
    const demoBtn = isMock ? '<button class="link-btn" type="button" data-act="demo-key">체험 키 넣어 보기</button> ' : '';
    return `
      <section class="card license-card" id="licenseCard">
        <h3>조판이 Pro <span class="pro-tag">₩4,900/월 · 출시 예정</span></h3>
        <p>무제한 검사 · 전체 이슈 · CSS 한 줄 수정안 · 워터마크 없는 A4 리포트</p>
        <div class="license-row">
          <input id="licenseInput" class="license-input" type="text" inputmode="text" autocomplete="off" spellcheck="false" placeholder="JOPA-XXXX-XXXX-XXXX" aria-label="라이선스 키">
          <button class="btn-key" type="button" data-act="register-key">등록</button>
        </div>
        <div class="license-foot">
          ${demoBtn}${help}
        </div>
        <div id="licenseMsg" class="license-msg" role="status"></div>
      </section>`;
  }

  function render() {
    let html = '';
    const tail = historyCardHtml() + whitelabelCardHtml() + licenseCardHtml();
    if (state.busy) {
      html = scanningHtml();
    } else if (state.limitHit) {
      html = limitHtml() + tail;
    } else if (state.lastError) {
      html = errorHtml(state.lastError) + tail;
    } else if (state.report) {
      html = reportHtml(state.report, !!state.license.pro, state.tabTitle) + tail;
    } else {
      html = emptyHtml() + tail;
    }
    content.innerHTML = html;
    scanSub.textContent = state.report && !state.busy
      ? '다른 페이지를 열었다면 다시 눌러 주세요 · 페이지 내용은 이 기기 밖으로 나가지 않아요'
      : '가입 없이 1클릭 · 페이지 내용은 이 기기 밖으로 나가지 않아요';
    renderUsage();
  }

  // ------------------------------------------------------------ events
  scanBtn.addEventListener('click', doScan);

  planChip.addEventListener('click', () => {
    const card = document.getElementById('licenseCard');
    if (card) card.scrollIntoView({ behavior: 'smooth', block: 'center' });
    const input = document.getElementById('licenseInput');
    if (input) input.focus();
  });

  content.addEventListener('click', async (ev) => {
    const copyBtn = ev.target.closest('[data-act="copy"]');
    if (copyBtn) {
      ev.stopPropagation();
      const text = copyBtn.getAttribute('data-fix') || '';
      const ok = await copyText(text);
      if (ok) {
        copyBtn.classList.add('copied');
        copyBtn.innerHTML = '복사됨 ✓';
        toast('CSS 한 줄을 복사했어요');
        setTimeout(() => { copyBtn.classList.remove('copied'); copyBtn.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="8" y="8" width="11" height="12" rx="2.5" fill="none" stroke="currentColor" stroke-width="2"/><path d="M5.5 15.5V6.5A2.5 2.5 0 0 1 8 4h8" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg> 복사'; }, 1600);
      } else {
        toast('복사하지 못했어요');
      }
      return;
    }
    const act = ev.target.closest('[data-act]');
    if (!act) return;
    const type = act.getAttribute('data-act');
    if (type === 'locate') {
      locate(act.getAttribute('data-id'));
    } else if (type === 'export') {
      exportReport();
    } else if (type === 'rescan') {
      doScan();
    } else if (type === 'focus-key') {
      const input = document.getElementById('licenseInput');
      if (input) { input.scrollIntoView({ behavior: 'smooth', block: 'center' }); input.focus(); toast('라이선스 키를 넣어 주세요'); }
    } else if (type === 'demo-key') {
      if (LICENSE_CFG().mode !== 'mock') { toast('체험 키는 테스트 빌드에만 있어요'); return; }
      const input = document.getElementById('licenseInput');
      if (input) { input.value = DEMO_KEY; input.focus(); showLicenseMsg('체험용 목업 키를 채웠어요. 등록을 눌러 보세요.', true); }
    } else if (type === 'register-key') {
      const input = document.getElementById('licenseInput');
      registerKey(input ? input.value : '');
    } else if (type === 'remove-key') {
      removeKey();
    } else if (type === 'history-toggle') {
      state.historyOpen = !state.historyOpen;
      render();
    } else if (type === 'history-csv') {
      const csv = HIST.toCsv(state.history);
      const ok = await copyText(csv);
      toast(ok ? '이력 ' + (state.history || []).length + '건을 CSV로 복사했어요' : 'CSV를 복사하지 못했어요');
    } else if (type === 'history-clear') {
      if (!state.confirmHistoryClear) {
        state.confirmHistoryClear = true;
        act.dataset.confirm = '1';
        act.textContent = '정말 지울까요? 한 번 더 누르세요';
        toast('한 번 더 누르면 이력이 지워져요');
        setTimeout(() => {
          state.confirmHistoryClear = false;
          const el = document.querySelector('[data-act="history-clear"]');
          if (el) el.textContent = '이력 지우기';
        }, 4000);
        return;
      }
      state.confirmHistoryClear = false;
      try { await HIST.createStore(chrome.storage.local).clear(); } catch (e) { /* ignore */ }
      state.history = [];
      state.trend = HIST.trend([]);
      toast('이력을 지웠어요');
      render();
    } else if (type === 'brand-save') {
      saveBrand();
    } else if (type === 'brand-clear') {
      clearBrand();
    }
  });

  content.addEventListener('keydown', (ev) => {
    if (ev.key !== 'Enter' && ev.key !== ' ') return;
    const issue = ev.target.closest && ev.target.closest('.issue');
    if (issue) {
      ev.preventDefault();
      locate(issue.getAttribute('data-id'));
    }
  });

  // ------------------------------------------------------------ boot
  (async function init() {
    await loadLicense();
    await refreshLicense(false);
    await loadUsage();
    await loadHistory();
    await loadBrand();
    try {
      const res = await chrome.storage.session.get('jpLast');
      if (res && res.jpLast && res.jpLast.report) {
        state.report = res.jpLast.report;
        state.tabId = res.jpLast.tabId || null;
        state.tabTitle = res.jpLast.tabTitle || '';
      }
    } catch (e) { /* ignore */ }
    render();
  })();
})();
