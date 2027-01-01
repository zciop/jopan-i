/* 조판이 — 검사 이력 저장소 + 점수 추이 (chrome API 의존 없음 · 저장소 주입 가능 · 순수 계산)
 *
 * panel.js 가 쓰는 최소 표면:
 *   JopaniHistory.makeEntry(report, meta, now)      검사 결과 → 이력 1건
 *   JopaniHistory.add(entries, entry, now, opts)    이력 추가 + 정리(최근 30일 · 최대 100건)
 *   JopaniHistory.prune(entries, now, opts)         정리만 (30일 창 · 100건 상한)
 *   JopaniHistory.trend(entries)                    최신 vs 이전 검사 변화량(▲/▼), 같은 URL 기준도 함께
 *   JopaniHistory.series(entries, now, opts)        30일 일별 점수 시계열
 *   JopaniHistory.sparkline(series, opts)           SVG 좌표(패스) 계산
 *   JopaniHistory.summary(entries, now, opts)       카드 문구용 요약(평균·최고·최저·검사 수)
 *   JopaniHistory.ruleDeltas(entry, prev)           룰별 증감
 *   JopaniHistory.describeDelta(delta)              '+12' / '-5' / '±0'
 *   JopaniHistory.toCsv(entries)                    CSV(엑셀에서 바로 열림)
 *   JopaniHistory.createStore(storageAdapter)       chrome.storage.local 어댑터 래퍼
 *   JopaniHistory.HISTORY_KEY / KEEP_DAYS / MAX_ENTRIES / DAY
 *
 * 저장 스키마 (chrome.storage.local 'jpHistory'):
 *   { entries: [entry, ...], updatedAt: <ms>, version: 2 }
 *   entry = { id, at:<ms>, score:0~100, grade, url(origin+path, 쿼리·해시 제거), title,
 *             counts:{error,warn,info}, total:<findings 수>, rules:[{id,no,label,count}] }
 *
 * 프라이버시: URL은 origin+path만 남기고 쿼리·해시는 버린다. 페이지 본문·스크린샷·이슈 문구는 저장하지 않는다.
 */
(function (root) {
  'use strict';

  var DAY = 86400000;
  var KEEP_DAYS = 30;
  var MAX_ENTRIES = 100;
  var HISTORY_KEY = 'jpHistory';
  var VERSION = 2;

  function clampScore(n) {
    var v = Number(n);
    if (!isFinite(v)) return 0;
    return Math.max(0, Math.min(100, Math.round(v)));
  }
  function text(s, max) {
    var v = String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
    return max && v.length > max ? v.slice(0, max - 1) + '…' : v;
  }
  /** 쿼리·해시를 버린 표시용 URL (페이지 내용·검색어가 이력에 남지 않게). */
  function safeUrl(raw) {
    var s = String(raw == null ? '' : raw).trim();
    if (!s) return '';
    try {
      var u = new (root.URL || URL)(s);
      if (!/^https?:$/i.test(u.protocol)) return '';
      return (u.origin + u.pathname).replace(/\/+$/, '') || u.origin;
    } catch (e) {
      return '';
    }
  }
  function ruleRows(report) {
    var findings = (report && report.findings) || [];
    var per = (report && report.perRule) || {};
    var rows = ((report && report.rules) || []).map(function (r) {
      var total = per[r.id] && per[r.id].total != null
        ? Number(per[r.id].total)
        : findings.filter(function (f) { return f.rule === r.id; }).length;
      return { id: r.id, no: r.no, label: text(r.label, 40), count: total || 0 };
    });
    // 룰 메타데이터가 없으면 findings 에서 복원
    if (!rows.length && findings.length) {
      var seen = {};
      findings.forEach(function (f) {
        if (seen[f.rule]) { seen[f.rule].count++; return; }
        seen[f.rule] = { id: f.rule, no: 99, label: text(f.rule, 40), count: 1 };
        rows.push(seen[f.rule]);
      });
    }
    return rows;
  }

  function makeEntry(report, meta, now) {
    var at = Number(now) || Date.now();
    var counts = (report && report.counts) || {};
    var findings = (report && report.findings) || [];
    var m = meta || {};
    return {
      id: 'h' + at.toString(36) + Math.random().toString(36).slice(2, 6),
      at: at,
      score: clampScore(report && report.score),
      grade: text((report && report.grade) || '', 40),
      url: safeUrl(m.url || (report && report.url)),
      title: text(m.title || (report && report.title), 120),
      counts: {
        error: Number(counts.error) || 0,
        warn: Number(counts.warn) || 0,
        info: Number(counts.info) || 0,
      },
      total: findings.length,
      rules: ruleRows(report),
    };
  }

  function isEntry(e) {
    return !!e && typeof e === 'object' && typeof e.at === 'number' && isFinite(e.at) && typeof e.score === 'number';
  }
  function sortDesc(list) {
    return list.slice().sort(function (a, b) { return b.at - a.at; });
  }

  /** 최근 KEEP_DAYS일 창 + MAX_ENTRIES 상한으로 정리한다. 최신순 정렬까지 포함. */
  function prune(entries, now, opts) {
    opts = opts || {};
    var days = opts.days != null ? Number(opts.days) : KEEP_DAYS;
    var max = opts.max != null ? Number(opts.max) : MAX_ENTRIES;
    var at = Number(now) || Date.now();
    var floor = at - days * DAY;
    var list = (Array.isArray(entries) ? entries : []).filter(isEntry);
    var droppedOld = 0;
    var kept = [];
    for (var i = 0; i < list.length; i++) {
      var e = list[i];
      if (e.at < floor) { droppedOld++; continue; }
      if (e.at > at + DAY) { droppedOld++; continue; } // 시계 오류로 미래에 찍힌 항목은 버린다
      kept.push(e);
    }
    kept = sortDesc(kept);
    var droppedOver = Math.max(0, kept.length - max);
    if (droppedOver > 0) kept = kept.slice(0, max);
    return { entries: kept, droppedOld: droppedOld, droppedOver: droppedOver };
  }

  function add(entries, entry, now, opts) {
    if (!isEntry(entry)) return { entries: prune(entries, now, opts).entries, added: false };
    var list = (Array.isArray(entries) ? entries : []).concat([entry]);
    var out = prune(list, now, opts);
    out.added = true;
    return out;
  }

  function previousOf(entries, entry) {
    if (!entry) return null;
    var list = sortDesc((entries || []).filter(isEntry));
    for (var i = 0; i < list.length; i++) {
      var e = list[i];
      if (e.id === entry.id) continue;
      if (e.at <= entry.at) return e;
    }
    return null;
  }
  function previousSameUrlOf(entries, entry) {
    if (!entry || !entry.url) return null;
    var list = sortDesc((entries || []).filter(isEntry));
    for (var i = 0; i < list.length; i++) {
      var e = list[i];
      if (e.id === entry.id) continue;
      if (e.url === entry.url && e.at <= entry.at) return e;
    }
    return null;
  }

  /** 최신 검사와 그 이전 검사의 점수 차이. 같은 페이지끼리의 차이도 같이 준다. */
  function trend(entries) {
    var list = sortDesc((entries || []).filter(isEntry));
    if (!list.length) return { latest: null, prev: null, delta: null, sameUrlPrev: null, sameUrlDelta: null };
    var latest = list[0];
    var prev = previousOf(list, latest);
    var same = previousSameUrlOf(list, latest);
    return {
      latest: latest,
      prev: prev,
      delta: prev ? latest.score - prev.score : null,
      sameUrlPrev: same,
      sameUrlDelta: same ? latest.score - same.score : null,
    };
  }

  function dayKey(ms) {
    var d = new Date(ms);
    var p = function (n) { return String(n).padStart(2, '0'); };
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
  }

  /** 30일(기본) 일별 시계열 — 같은 날 여러 번 검사했으면 그날 마지막 점수. 날짜는 오름차순. */
  function series(entries, now, opts) {
    opts = opts || {};
    var days = opts.days != null ? Number(opts.days) : KEEP_DAYS;
    var at = Number(now) || Date.now();
    var list = prune(entries, at, { days: days, max: opts.max }).entries;
    var buckets = {};
    list.forEach(function (e) {
      var k = dayKey(e.at);
      var b = buckets[k] || (buckets[k] = { date: k, scores: [], lastAt: 0, count: 0 });
      b.count++;
      if (e.at >= b.lastAt) { b.lastAt = e.at; b.score = e.score; }
    });
    var out = [];
    var today = new Date(at);
    for (var i = days - 1; i >= 0; i--) {
      var d = new Date(today.getFullYear(), today.getMonth(), today.getDate() - i);
      var k = dayKey(d.getTime());
      var b = buckets[k];
      out.push({ date: k, score: b ? b.score : null, count: b ? b.count : 0 });
    }
    return out;
  }

  /** 시계열 → SVG 폴리라인 좌표. 끊긴 구간은 별도 세그먼트로 나눈다. */
  function sparkline(points, opts) {
    opts = opts || {};
    var w = opts.width != null ? Number(opts.width) : 260;
    var h = opts.height != null ? Number(opts.height) : 56;
    var pad = opts.pad != null ? Number(opts.pad) : 4;
    var list = Array.isArray(points) ? points : [];
    var vals = list.map(function (p) { return p && typeof p.score === 'number' ? p.score : null; });
    var present = vals.filter(function (v) { return v != null; });
    if (!present.length) return { segments: [], area: '', min: null, max: null, dots: [], width: w, height: h };
    var min = Math.min.apply(null, present);
    var max = Math.max.apply(null, present);
    var span = max - min;
    var x0 = pad, x1 = w - pad, y0 = pad, y1 = h - pad;
    var xOf = function (i) { return list.length === 1 ? (x0 + x1) / 2 : x0 + (x1 - x0) * (i / (list.length - 1)); };
    var yOf = function (v) { return span === 0 ? (y0 + y1) / 2 : y1 - (y1 - y0) * ((v - min) / span); };
    var segments = [];
    var current = [];
    var dots = [];
    for (var i = 0; i < vals.length; i++) {
      if (vals[i] == null) {
        if (current.length) { segments.push(current); current = []; }
        continue;
      }
      var pt = { x: +xOf(i).toFixed(2), y: +yOf(vals[i]).toFixed(2), i: i, score: vals[i] };
      current.push(pt);
      dots.push(pt);
    }
    if (current.length) segments.push(current);
    var path = function (seg) {
      return seg.map(function (p, idx) { return (idx === 0 ? 'M' : 'L') + p.x + ' ' + p.y; }).join(' ');
    };
    var first = dots[0];
    var last = dots[dots.length - 1];
    var area = first && last && dots.length > 1
      ? path(dots) + ' L' + last.x + ' ' + (h - pad) + ' L' + first.x + ' ' + (h - pad) + ' Z'
      : '';
    return {
      segments: segments.map(path),
      area: area,
      min: min,
      max: max,
      dots: dots,
      width: w,
      height: h,
    };
  }

  function ruleDeltas(entry, prev) {
    if (!entry || !prev) return [];
    var prevMap = {};
    (prev.rules || []).forEach(function (r) { prevMap[r.id] = r.count; });
    return (entry.rules || []).map(function (r) {
      var before = prevMap[r.id];
      return {
        id: r.id,
        no: r.no,
        label: r.label,
        count: r.count,
        prev: before == null ? null : before,
        delta: before == null ? null : r.count - before,
      };
    });
  }

  function summary(entries, now, opts) {
    var at = Number(now) || Date.now();
    var list = prune(entries, at, opts).entries;
    if (!list.length) return { count: 0, avg: null, best: null, worst: null, days: 0, lastAt: null };
    var sum = 0, best = null, worst = null;
    list.forEach(function (e) {
      sum += e.score;
      if (!best || e.score > best.score) best = e;
      if (!worst || e.score < worst.score) worst = e;
    });
    return {
      count: list.length,
      avg: Math.round(sum / list.length),
      best: best,
      worst: worst,
      days: series(list, at, opts).filter(function (d) { return d.score != null; }).length,
      lastAt: list[0].at,
    };
  }

  function describeDelta(delta) {
    if (delta == null || isNaN(delta)) return '±0';
    if (delta > 0) return '▲' + delta;
    if (delta < 0) return '▼' + Math.abs(delta);
    return '±0';
  }
  function direction(delta) {
    if (delta == null || isNaN(delta) || delta === 0) return 'same';
    return delta > 0 ? 'up' : 'down';
  }

  function toCsv(entries) {
    var rows = [['검사시각', '점수', '심각', '보통', '참고', '이슈수', 'URL', '제목']];
    sortDesc((entries || []).filter(isEntry)).forEach(function (e) {
      var d = new Date(e.at);
      var p = function (n) { return String(n).padStart(2, '0'); };
      var when = d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
      rows.push([when, e.score, e.counts.error, e.counts.warn, e.counts.info, e.total, e.url, e.title]);
    });
    return rows.map(function (cols) {
      return cols.map(function (c) {
        var v = String(c == null ? '' : c);
        return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v;
      }).join(',');
    }).join('\n');
  }

  /** chrome.storage.local 어댑터 — load()/record()/clear() 만 노출한다. */
  function createStore(storage, opts) {
    opts = opts || {};
    var key = opts.key || HISTORY_KEY;
    return {
      key: key,
      async load(now) {
        var res = await storage.get(key);
        var raw = res && res[key];
        var entries = raw && Array.isArray(raw.entries) ? raw.entries : (Array.isArray(raw) ? raw : []);
        return prune(entries, now, opts).entries;
      },
      async record(entry, now) {
        var res = await storage.get(key);
        var raw = res && res[key];
        var entries = raw && Array.isArray(raw.entries) ? raw.entries : (Array.isArray(raw) ? raw : []);
        var out = add(entries, entry, now, opts);
        await storage.set({ [key]: { entries: out.entries, updatedAt: Number(now) || Date.now(), version: VERSION } });
        return out;
      },
      async clear() {
        await storage.set({ [key]: { entries: [], updatedAt: Date.now(), version: VERSION } });
      },
    };
  }

  var api = {
    DAY: DAY,
    KEEP_DAYS: KEEP_DAYS,
    MAX_ENTRIES: MAX_ENTRIES,
    HISTORY_KEY: HISTORY_KEY,
    safeUrl: safeUrl,
    makeEntry: makeEntry,
    prune: prune,
    add: add,
    trend: trend,
    series: series,
    sparkline: sparkline,
    ruleDeltas: ruleDeltas,
    summary: summary,
    describeDelta: describeDelta,
    direction: direction,
    toCsv: toCsv,
    createStore: createStore,
  };
  root.JopaniHistory = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
