/* 조판이 — Polar 라이선스 코어 (chrome API 의존 없음 · fetch 주입 가능 · 순수 상태 계산)
 *
 * panel.js 가 쓰는 최소 표면:
 *   JopaniLicense.normalizeKey(raw)                키 정규화(공백 제거·대문자)
 *   JopaniLicense.isValidFormat(key)               형식 검사 (Polar JOPA-<uuid> 및 구 4-4-4 키 모두 허용)
 *   JopaniLicense.isPro(lic, now, cfg)             저장된 라이선스가 지금 Pro 인가 (오프라인 유예·만료 포함)
 *   JopaniLicense.graceLeftMs(lic, now, cfg)       오프라인 유예 남은 시간
 *   JopaniLicense.needsRevalidate(lic, now, cfg)   서버 재검증이 필요한 시점인가
 *   JopaniLicense.activate(cfg, key, opts)         기기 활성화(최초 등록)  → {ok, pro, lic, kind, message}
 *   JopaniLicense.validate(cfg, lic, opts)         재검증(패널 열기/주기)   → {ok, pro, lic, kind, message, network}
 *   JopaniLicense.deactivate(cfg, lic, opts)       기기 해제(키 빼기)       → {ok, kind}
 *   JopaniLicense.describe(lic, now, cfg)          UI 문구용 {planLabel, note, graceLeftMs}
 *
 * 저장 스키마 (chrome.storage.local 'jpLicense'):
 *   { key, pro:true, status:'granted', activationId, customerId, benefitId,
 *     checkedAt:<ms>, lastValidatedAt:<ms>, lastSeenAt:<ms>, expiresAt:<ms|null>,
 *     mock:false, since:<ISO> }
 * - checkedAt: 마지막으로 서버가 "유효"라고 답한 시각. 오프라인 유예의 기준.
 * - lastSeenAt: 이 기기에서 마지막으로 라이선스를 본 시각(시계 되돌리기 방어용, max 로만 갱신).
 */
(function (root) {
  'use strict';

  var DAY = 86400000;

  // Polar 키: JOPA-<8hex>-<4hex>-<4hex>-<4hex>-<12hex>  /  기존 목업 키: JOPA-DEMO-2026-JOPN
  var KEY_RE = /^JOPA-[A-Z0-9]{4,}(?:-[A-Z0-9]{4,})+$/;

  function normalizeKey(raw) {
    return String(raw == null ? '' : raw).trim().toUpperCase().replace(/\s+/g, '');
  }
  function isValidFormat(key) {
    return KEY_RE.test(String(key || ''));
  }
  function parseDate(s) {
    if (!s) return null;
    var t = Date.parse(s);
    return isNaN(t) ? null : t;
  }
  function defaultCfg() {
    return root.JOPANI_LICENSE_CONFIG || {};
  }
  function graceMs(cfg) {
    var d = cfg && cfg.offlineGraceDays != null ? cfg.offlineGraceDays : 7;
    return d * DAY;
  }
  // 시계를 뒤로 돌려도 유예가 늘어나지 않게: 지금 시각과 "마지막으로 본 시각" 중 큰 값으로 판단.
  function effectiveNow(lic, now) {
    var last = (lic && lic.lastSeenAt) || 0;
    return Math.max(now, last);
  }
  function graceLeftMs(lic, now, cfg) {
    cfg = cfg || defaultCfg();
    if (!lic || !lic.checkedAt) return 0;
    var t = effectiveNow(lic, now);
    return Math.max(0, (lic.checkedAt + graceMs(cfg)) - t);
  }
  function isPro(lic, now, cfg) {
    cfg = cfg || defaultCfg();
    if (!lic || !lic.pro || !isValidFormat(String(lic.key || ''))) return false;
    if (lic.mock && cfg.mode !== 'mock') return false; // 목업 키는 출시 빌드에서 절대 통과하지 않는다
    var t = effectiveNow(lic, now);
    if (lic.expiresAt && t >= lic.expiresAt) return false;
    return graceLeftMs(lic, now, cfg) > 0;
  }
  function needsRevalidate(lic, now, cfg) {
    cfg = cfg || defaultCfg();
    if (cfg.mode === 'mock') return false;
    if (!lic || !lic.key) return false;
    var every = (cfg.revalidateAfterHours != null ? cfg.revalidateAfterHours : 24) * 3600000;
    var last = lic.lastValidatedAt || 0;
    return !last || (now - last) >= every;
  }

  function touch(lic, now) {
    var next = Object.assign({}, lic || {});
    next.lastSeenAt = Math.max(now, next.lastSeenAt || 0);
    return next;
  }

  function timeoutSignal(ms) {
    try {
      if (root.AbortSignal && root.AbortSignal.timeout) return root.AbortSignal.timeout(ms);
    } catch (e) { /* ignore */ }
    try {
      if (root.AbortController) {
        var c = new root.AbortController();
        setTimeout(function () { try { c.abort(); } catch (e) { /* ignore */ } }, ms);
        return c.signal;
      }
    } catch (e) { /* ignore */ }
    return undefined;
  }

  function post(cfg, path, body, opts) {
    opts = opts || {};
    var fetchImpl = opts.fetchImpl || (root.fetch ? root.fetch.bind(root) : null);
    if (!fetchImpl) return Promise.resolve({ ok: false, network: true, status: 0, error: 'no_fetch', detail: '' });
    var base = String(cfg.apiBase || 'https://api.polar.sh').replace(/\/+$/, '');
    var init = {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Accept': 'application/json', 'Polar-Version': '2026-10' },
      body: JSON.stringify(body),
      credentials: 'omit',
      signal: timeoutSignal(opts.timeoutMs || cfg.requestTimeoutMs || 6000)
    };
    return fetchImpl(base + path, init).then(function (res) {
      return res.text().then(function (txt) {
        var data = null;
        try { data = txt ? JSON.parse(txt) : null; } catch (e) { /* 204 no body */ }
        if (res.ok) return { ok: true, status: res.status, data: data };
        return {
          ok: false, status: res.status, data: data,
          error: (data && data.error) || ('http_' + res.status),
          detail: (data && data.detail) || ''
        };
      });
    }, function (err) {
      return { ok: false, network: true, status: 0, error: 'network', detail: String((err && err.message) || err) };
    });
  }

  // 실패 분류: 404/400 = 키 자체가 못 씀(재시도 무의미) · 403 = 활성화 거부
  //           422 = 우리가 보낸 요청 모양이 틀림(설정 오류) → 사용자 키를 해제하지 않고 캐시 유지
  //           5xx/429/네트워크/타임아웃 = 일시 장애 → 유예 유지
  function classify(r) {
    if (r.network) return 'network';
    if (r.status === 404) return 'not_found';
    if (r.status === 403) return 'forbidden';
    if (r.status === 400) return 'invalid';
    if (r.status === 422) return 'config';
    if (r.status === 429 || r.status >= 500) return 'network';
    return 'network';
  }

  function makeLic(data, fallbackKey, now, prev) {
    // activate 응답: { id(activation), license_key:{...} } · validate 응답: GrantedLicenseKey { ..., activation:{id} }
    var lk = (data && data.license_key) || data || {};
    var activationId =
      (data && data.id && data.license_key ? data.id : null) ||
      (data && data.activation && data.activation.id) ||
      (lk && lk.activation && lk.activation.id) ||
      (prev && prev.activationId) || null;
    var expiresAt = parseDate(lk.expires_at);
    return {
      key: lk.key || fallbackKey,
      pro: (lk.status || 'granted') === 'granted',
      status: lk.status || 'granted',
      activationId: activationId,
      customerId: lk.customer_id || (prev && prev.customerId) || null,
      benefitId: lk.benefit_id || (prev && prev.benefitId) || null,
      checkedAt: now,
      lastValidatedAt: now,
      lastSeenAt: Math.max(now, (prev && prev.lastSeenAt) || 0),
      expiresAt: expiresAt,
      mock: false,
      since: (prev && prev.since) || new Date(now).toISOString()
    };
  }

  // ---------------------------------------------------------------- activate (최초 등록 · 기기 슬롯 1개 사용)
  function activate(cfg, rawKey, opts) {
    opts = opts || {};
    cfg = cfg || defaultCfg();
    var now = opts.now != null ? opts.now : Date.now();
    var key = normalizeKey(rawKey);

    if (!isValidFormat(key)) {
      return Promise.resolve({ ok: false, pro: false, kind: 'format', message: '키 형식이 맞지 않아요. 예: JOPA-XXXX-XXXX-XXXX' });
    }
    if (cfg.mode === 'mock') {
      var mockLic = { key: key, pro: true, status: 'granted', activationId: null, customerId: null, benefitId: null,
        checkedAt: now, lastValidatedAt: now, lastSeenAt: now, expiresAt: null, mock: true, since: new Date(now).toISOString() };
      return Promise.resolve({ ok: true, pro: true, lic: mockLic, kind: 'mock', message: '' });
    }
    if (!cfg.organizationId) {
      return Promise.resolve({ ok: false, pro: false, kind: 'config', message: '지금은 라이선스 서버를 점검 중이에요. 잠시 뒤 다시 시도해 주세요.' });
    }

    var body = {
      key: key,
      organization_id: cfg.organizationId,
      label: opts.label || cfg.activationLabel || '조판이 Chrome 확장',
      conditions: cfg.conditions || undefined,
      meta: opts.meta || undefined
    };
    if (cfg.benefitId) body.benefit_id = cfg.benefitId;

    return post(cfg, '/v1/customer-portal/license-keys/activate', body, opts).then(function (r) {
      if (r.ok) {
        var lic = makeLic(r.data, key, now, null);
        if (!lic.pro) {
          return { ok: false, pro: false, kind: 'forbidden', message: '이 키는 지금 사용할 수 없어요(만료·비활성화 등).' };
        }
        return { ok: true, pro: true, lic: lic, kind: 'activated', message: '' };
      }
      var k = classify(r);
      if (k === 'forbidden') return { ok: false, pro: false, kind: 'forbidden', status: r.status, detail: r.detail,
        message: '이 키는 사용할 수 없어요. 만료·비활성화됐거나 기기 수 한도를 넘었어요. Polar 고객 포털에서 기기를 해제한 뒤 다시 시도해 주세요.' };
      if (k === 'not_found') return { ok: false, pro: false, kind: 'not_found', status: r.status,
        message: '등록되지 않은 키예요. 키를 다시 확인해 주세요.' };
      if (k === 'invalid') return { ok: false, pro: false, kind: 'invalid', status: r.status, detail: r.detail,
        message: '키 형식이 올바르지 않아요.' };
      if (k === 'config') return { ok: false, pro: false, kind: 'config', status: r.status, detail: r.detail,
        message: '키를 확인하지 못했어요. 잠시 뒤 다시 시도해 주세요.' };
      return { ok: false, pro: false, kind: 'network', network: true, status: r.status,
        message: '지금은 라이선스 서버에 연결하지 못했어요. 인터넷 연결을 확인한 뒤 다시 시도해 주세요.' };
    });
  }

  // ---------------------------------------------------------------- validate (재검증 · 환불/만료/구독종료 반영)
  function validate(cfg, lic, opts) {
    opts = opts || {};
    cfg = cfg || defaultCfg();
    var now = opts.now != null ? opts.now : Date.now();
    if (!lic || !lic.key) return Promise.resolve({ ok: false, pro: false, kind: 'nokey', lic: lic });
    if (cfg.mode === 'mock') return Promise.resolve({ ok: true, pro: true, kind: 'mock', lic: lic });
    if (lic.mock) return Promise.resolve({ ok: false, pro: false, kind: 'mock_rejected', lic: lic });
    if (!cfg.organizationId) {
      var nol = touch(lic, now);
      return Promise.resolve({ ok: false, pro: isPro(nol, now, cfg), kind: 'config', network: false, lic: nol });
    }

    var body = {
      key: lic.key,
      organization_id: cfg.organizationId,
      benefit_id: cfg.benefitId || undefined,
      activation_id: lic.activationId || undefined,
      conditions: cfg.conditions || undefined
    };
    return post(cfg, '/v1/customer-portal/license-keys/validate', body, opts).then(function (r) {
      if (r.ok) {
        var next = makeLic(r.data, lic.key, now, lic);
        if (!next.pro) {
          return { ok: false, pro: false, kind: 'revoked', clearPro: true, lic: Object.assign({}, next, { pro: false, status: next.status || 'revoked' }),
            message: '이 키는 지금 사용할 수 없어요(만료·환불·구독 종료 등).' };
        }
        var pro = isPro(next, now, cfg);
        return { ok: true, pro: pro, lic: next, kind: 'validated',
          message: pro ? '' : '키가 만료됐어요. 다시 Pro 를 이용하려면 새 키를 등록해 주세요.' };
      }
      var k = classify(r);
      if (k === 'not_found' || k === 'invalid' || k === 'forbidden') {
        // 404 = 모르는 키 또는 revoked/disabled/expired. 재시도하지 않고 즉시 해제. (키는 화면 표시용으로 남김)
        return { ok: false, pro: false, kind: 'revoked', clearPro: true, status: r.status,
          lic: Object.assign({}, lic, { pro: false, status: 'revoked', lastSeenAt: Math.max(now, lic.lastSeenAt || 0) }),
          message: '이 키는 지금 사용할 수 없어요(만료·환불·구독 종료 등).' };
      }
      // 5xx·429·네트워크·타임아웃·422(요청 모양 오류) → 캐시 유지, 유예 7일 안이면 Pro 그대로
      var kept = touch(lic, now);
      var proKept = isPro(kept, now, cfg);
      return { ok: false, pro: proKept, kind: 'offline', network: true, status: r.status, lic: kept,
        message: proKept ? '' : '라이선스를 확인할 수 없어요. 인터넷에 연결되면 다시 확인할게요.' };
    });
  }

  // ---------------------------------------------------------------- deactivate (키 빼기 · 기기 슬롯 반환)
  function deactivate(cfg, lic, opts) {
    opts = opts || {};
    cfg = cfg || defaultCfg();
    if (!lic || !lic.key || cfg.mode === 'mock' || lic.mock || !lic.activationId || !cfg.organizationId) {
      return Promise.resolve({ ok: true, kind: 'skip' });
    }
    var body = { key: lic.key, organization_id: cfg.organizationId, activation_id: lic.activationId };
    return post(cfg, '/v1/customer-portal/license-keys/deactivate', body, opts).then(function (r) {
      if (r.ok || r.status === 404) return { ok: true, kind: 'deactivated' };
      if (r.network || r.status === 429 || r.status >= 500) return { ok: false, kind: 'network' };
      return { ok: false, kind: 'error', status: r.status };
    });
  }

  // ---------------------------------------------------------------- UI 문구
  function fmtDate(ms) {
    try {
      var d = new Date(ms); var p = function (n) { return String(n).padStart(2, '0'); };
      return d.getFullYear() + '.' + p(d.getMonth() + 1) + '.' + p(d.getDate());
    } catch (e) { return ''; }
  }
  function describe(lic, now, cfg) {
    cfg = cfg || defaultCfg();
    var pro = isPro(lic, now, cfg);
    var left = graceLeftMs(lic, now, cfg);
    if (!pro) return { pro: false, note: '' };
    var note = lic.mock ? '체험용 목업 키예요.' : ('마지막 확인 ' + fmtDate(lic.checkedAt) + (left > 0 ? ' · 오프라인 유예 ' + Math.ceil(left / DAY) + '일 남음' : ''));
    return { pro: true, note: note, graceLeftMs: left };
  }

  root.JopaniLicense = {
    KEY_RE: KEY_RE,
    normalizeKey: normalizeKey,
    isValidFormat: isValidFormat,
    isPro: isPro,
    graceLeftMs: graceLeftMs,
    needsRevalidate: needsRevalidate,
    activate: activate,
    validate: validate,
    deactivate: deactivate,
    describe: describe,
    touch: touch
  };
})(typeof window !== 'undefined' ? window : this);
