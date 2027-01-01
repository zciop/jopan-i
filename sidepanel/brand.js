/* 조판이 — 화이트라벨 A4 리포트 설정 (Pro 전용 · chrome API 의존 없음 · 저장소 주입 가능)
 *
 * panel.js 가 쓰는 최소 표면:
 *   JopaniBrand.normalize(raw)               입력값 정리(앞뒤 공백·길이 상한·줄바꿈 제거)
 *   JopaniBrand.isActive(brand)              화이트라벨이 켜져 있는가(= 에이전시명이 있는가)
 *   JopaniBrand.resolve(brand, pro)          리포트에 넣을 최종 브랜드 정보(Pro 아니면 강제로 조판이)
 *   JopaniBrand.monogram(brand)              로고 텍스트가 없을 때 쓸 머리글자
 *   JopaniBrand.toReportPayload(brand, pro)  리포트 세션 데이터에 넣을 객체
 *   JopaniBrand.createStore(storageAdapter)  chrome.storage.local 'jpBrand' 래퍼
 *   JopaniBrand.BRAND_KEY / LIMITS / EMPTY
 *
 * 저장 스키마 (chrome.storage.local 'jpBrand'):
 *   { agency:'', logoText:'', contact:'', note:'', showEngine:false, updatedAt:<ms> }
 */
(function (root) {
  'use strict';

  var BRAND_KEY = 'jpBrand';
  var LIMITS = { agency: 48, logoText: 8, contact: 80, note: 80 };
  var EMPTY = { agency: '', logoText: '', contact: '', note: '', showEngine: false, updatedAt: 0 };

  function clip(v, max) {
    var s = String(v == null ? '' : v).replace(/[\r\n\t]+/g, ' ').replace(/\s{2,}/g, ' ').trim();
    return s.length > max ? s.slice(0, max) : s;
  }

  function normalize(raw) {
    var r = raw || {};
    return {
      agency: clip(r.agency, LIMITS.agency),
      logoText: clip(r.logoText, LIMITS.logoText),
      contact: clip(r.contact, LIMITS.contact),
      note: clip(r.note, LIMITS.note),
      showEngine: !!r.showEngine,
      updatedAt: Number(r.updatedAt) || 0,
    };
  }

  function isActive(brand) {
    var b = normalize(brand);
    return b.agency.length > 0;
  }

  function monogram(brand) {
    var b = normalize(brand);
    var src = b.logoText || b.agency;
    if (!src) return '조';
    // 영문은 머리글자 2자, 한글·기타는 1자
    if (/^[A-Za-z]/.test(src)) {
      var words = src.split(' ').filter(Boolean);
      if (words.length >= 2) return (words[0][0] + words[1][0]).toUpperCase();
      return src.slice(0, 2).toUpperCase();
    }
    return src.slice(0, 2);
  }

  /** Pro 가 아니면 화이트라벨은 무시되고 조판이 브랜드로 돌아간다. */
  function resolve(brand, pro) {
    var b = normalize(brand);
    var whitelabel = !!pro && isActive(b);
    return {
      whitelabel: whitelabel,
      agency: whitelabel ? b.agency : '조판이',
      logoText: whitelabel ? (b.logoText || '') : '',
      monogram: whitelabel ? monogram(b) : '조',
      contact: whitelabel ? b.contact : '',
      note: whitelabel ? b.note : '',
      showEngine: whitelabel ? b.showEngine : true,
      title: whitelabel ? b.agency + ' 검수 리포트' : '조판이 검수 리포트',
      sub: whitelabel ? '한글 조판·접근성 검수 리포트' : '한글 조판·접근성 검사 · Jopan-i',
    };
  }

  function toReportPayload(brand, pro) {
    var r = resolve(brand, pro);
    return {
      whitelabel: r.whitelabel,
      agency: r.agency,
      logoText: r.logoText,
      monogram: r.monogram,
      contact: r.contact,
      note: r.note,
      showEngine: r.showEngine,
      title: r.title,
      sub: r.sub,
    };
  }

  function createStore(storage) {
    return {
      key: BRAND_KEY,
      async load() {
        var res = await storage.get(BRAND_KEY);
        return normalize(res && res[BRAND_KEY]);
      },
      async save(brand) {
        var next = normalize(Object.assign({}, brand, { updatedAt: Date.now() }));
        await storage.set({ [BRAND_KEY]: next });
        return next;
      },
      async clear() {
        var next = Object.assign({}, EMPTY, { updatedAt: Date.now() });
        await storage.set({ [BRAND_KEY]: next });
        return next;
      },
    };
  }

  var api = { BRAND_KEY: BRAND_KEY, LIMITS: LIMITS, EMPTY: EMPTY, normalize: normalize, isActive: isActive, monogram: monogram, resolve: resolve, toReportPayload: toReportPayload, createStore: createStore };
  root.JopaniBrand = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
