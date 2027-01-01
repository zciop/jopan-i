// 조판이 v0.2 — 이력·점수 추이 + 화이트라벨 브랜드 단위 테스트 (node:test, 의존성 0)
// 실행: node --test tests/test_history.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const H = require(path.resolve(HERE, '../sidepanel/history.js'));
const B = require(path.resolve(HERE, '../sidepanel/brand.js'));

const DAY = 86400000;
const NOW = Date.parse('2026-12-31T12:00:00+09:00');

function report(over = {}) {
  return Object.assign({
    score: 72,
    grade: '조금만 더 손보면 좋아요',
    title: '조판이 테스트 페이지',
    url: 'https://example.com/landing?utm=1#top',
    counts: { error: 3, warn: 2, info: 1 },
    findings: [
      { id: 'f1', rule: 'word-break', severity: 'error', title: 't', message: 'm' },
      { id: 'f2', rule: 'word-break', severity: 'error', title: 't', message: 'm' },
      { id: 'f3', rule: 'orphan', severity: 'warn', title: 't', message: 'm' },
    ],
    perRule: { 'word-break': { total: 2 }, orphan: { total: 1 } },
    rules: [
      { id: 'word-break', no: 1, label: '단어 중간 줄바꿈' },
      { id: 'orphan', no: 3, label: '외톨이 줄·어절' },
      { id: 'contrast', no: 7, label: 'KWCAG 명도 대비' },
    ],
  }, over);
}

function entry(score, at, url = 'https://example.com/a', title = 'A') {
  return H.makeEntry(report({ score }), { url, title }, at);
}

function fakeStorage(initial = {}) {
  const data = { ...initial };
  const calls = [];
  return {
    data,
    calls,
    async get(key) {
      return key in data ? { [key]: data[key] } : {};
    },
    async set(obj) {
      calls.push(obj);
      Object.assign(data, obj);
    },
  };
}

// ---------------------------------------------------------------- makeEntry / safeUrl
test('makeEntry: 점수·카운트·룰별 건수를 담는다', () => {
  const e = H.makeEntry(report(), { url: 'https://example.com/a', title: '제목' }, NOW);
  assert.equal(e.score, 72);
  assert.deepEqual(e.counts, { error: 3, warn: 2, info: 1 });
  assert.equal(e.total, 3);
  assert.deepEqual(e.rules.map((r) => [r.id, r.count]), [['word-break', 2], ['orphan', 1], ['contrast', 0]]);
  assert.equal(e.at, NOW);
  assert.match(e.id, /^h[0-9a-z]+$/);
});

test('makeEntry: 점수는 0~100으로 클램프, 소수는 반올림', () => {
  assert.equal(H.makeEntry(report({ score: 137 }), {}, NOW).score, 100);
  assert.equal(H.makeEntry(report({ score: -20 }), {}, NOW).score, 0);
  assert.equal(H.makeEntry(report({ score: 71.6 }), {}, NOW).score, 72);
  assert.equal(H.makeEntry(report({ score: 'NaN!' }), {}, NOW).score, 0);
});

test('safeUrl: 쿼리·해시를 버리고 origin+path만 남긴다', () => {
  assert.equal(H.safeUrl('https://example.com/a/b?q=%EA%B2%80%EC%83%89#x'), 'https://example.com/a/b');
  assert.equal(H.safeUrl('https://example.com/'), 'https://example.com');
  assert.equal(H.safeUrl('chrome://extensions'), '');
  assert.equal(H.safeUrl('about:blank'), '');
  assert.equal(H.safeUrl(''), '');
  assert.equal(H.safeUrl('not a url'), '');
});

test('makeEntry: URL은 report.url로 폴백하고 쿼리를 지운다', () => {
  const e = H.makeEntry(report(), {}, NOW);
  assert.equal(e.url, 'https://example.com/landing');
});

test('makeEntry: 제목은 120자로 자른다', () => {
  const e = H.makeEntry(report({ title: 'ㄱ'.repeat(300) }), {}, NOW);
  assert.equal([...e.title].length, 120);
  assert.ok(e.title.endsWith('…'));
});

test('makeEntry: rules가 없으면 findings에서 룰별 건수를 복원한다', () => {
  const e = H.makeEntry(report({ rules: [], perRule: {} }), {}, NOW);
  assert.deepEqual(e.rules.map((r) => [r.id, r.count]).sort(), [['orphan', 1], ['word-break', 2]]);
});

test('makeEntry: 한 건 JSON 크기는 1KB 미만 (100건 저장 예산)', () => {
  const e = H.makeEntry(report(), {}, NOW);
  const bytes = Buffer.byteLength(JSON.stringify(e), 'utf8');
  assert.ok(bytes < 1024, `${bytes}B`);
});

// ---------------------------------------------------------------- prune / add
test('prune: 30일 밖 항목을 버리고 최신순으로 정렬한다', () => {
  const list = [entry(80, NOW - 40 * DAY), entry(60, NOW - 2 * DAY), entry(70, NOW - 1 * DAY)];
  const out = H.prune(list, NOW);
  assert.deepEqual(out.entries.map((e) => e.score), [70, 60]);
  assert.equal(out.droppedOld, 1);
  assert.equal(out.droppedOver, 0);
});

test('prune: 100건 상한은 오래된 것부터 자른다', () => {
  const list = Array.from({ length: 130 }, (_, i) => entry(50 + (i % 40), NOW - i * 3600000, 'https://e.com/' + i));
  const out = H.prune(list, NOW);
  assert.equal(out.entries.length, 100);
  assert.equal(out.droppedOver, 30);
  assert.equal(out.entries[0].at, NOW); // 가장 최근
  assert.equal(out.entries[99].at, NOW - 99 * 3600000);
});

test('prune: 시계 오류로 미래에 찍힌 항목은 버린다', () => {
  const out = H.prune([entry(90, NOW + 5 * DAY), entry(50, NOW)], NOW);
  assert.deepEqual(out.entries.map((e) => e.score), [50]);
  assert.equal(out.droppedOld, 1);
});

test('prune: 깨진 항목(점수·시각 없음)은 조용히 무시한다', () => {
  const out = H.prune([null, {}, { at: 'x', score: 10 }, entry(66, NOW)], NOW);
  assert.equal(out.entries.length, 1);
});

test('add: 새 항목을 넣고 같은 규칙으로 정리한다', () => {
  const base = [entry(60, NOW - DAY), entry(58, NOW - 40 * DAY)];
  const out = H.add(base, entry(75, NOW), NOW);
  assert.equal(out.added, true);
  assert.deepEqual(out.entries.map((e) => e.score), [75, 60]);
});

test('add: 깨진 항목은 added=false로 거절한다', () => {
  const out = H.add([], { score: 1 }, NOW);
  assert.equal(out.added, false);
  assert.equal(out.entries.length, 0);
});

// ---------------------------------------------------------------- trend
test('trend: 이전 검사 대비 변화량을 계산한다 (▲/▼)', () => {
  const list = [entry(66, NOW - DAY), entry(80, NOW)];
  const t = H.trend(list);
  assert.equal(t.latest.score, 80);
  assert.equal(t.prev.score, 66);
  assert.equal(t.delta, 14);
  assert.equal(H.describeDelta(t.delta), '▲14');
  assert.equal(H.direction(t.delta), 'up');
});

test('trend: 점수가 내려가면 ▼', () => {
  const t = H.trend([entry(90, NOW - DAY), entry(71, NOW)]);
  assert.equal(t.delta, -19);
  assert.equal(H.describeDelta(t.delta), '▼19');
  assert.equal(H.direction(t.delta), 'down');
});

test('trend: 같은 페이지의 이전 검사를 따로 고른다', () => {
  const list = [
    entry(90, NOW - DAY, 'https://example.com/b'),
    entry(70, NOW - 2 * DAY, 'https://example.com/a'),
    entry(50, NOW - 3 * DAY, 'https://example.com/a'),
  ];
  const now = entry(64, NOW, 'https://example.com/a');
  const t = H.trend(list.concat([now]));
  assert.equal(t.delta, -26);            // 전체 이전 검사(90) 대비
  assert.equal(t.sameUrlPrev.score, 70); // 같은 페이지 직전 검사
  assert.equal(t.sameUrlDelta, -6);
});

test('trend: 첫 검사면 delta는 null, 문구는 ±0', () => {
  const t = H.trend([entry(80, NOW)]);
  assert.equal(t.delta, null);
  assert.equal(t.sameUrlDelta, null);
  assert.equal(H.describeDelta(null), '±0');
  assert.equal(H.direction(null), 'same');
});

test('trend: 이력이 없으면 빈 결과', () => {
  const t = H.trend([]);
  assert.equal(t.latest, null);
  assert.equal(t.delta, null);
});

// ---------------------------------------------------------------- series / sparkline
test('series: 30칸을 오름차순 날짜로 만들고 오늘 마지막 검사 점수를 쓴다', () => {
  const s = H.series([entry(60, NOW - DAY), entry(77, NOW), entry(66, NOW - 3600000)], NOW, { days: 30 });
  assert.equal(s.length, 30);
  assert.equal(s[29].score, 77);
  assert.equal(s[29].count, 2);
  assert.equal(s[28].score, 60);
  assert.equal(s[0].score, null);
});

test('series: 30일 밖 항목은 시계열에 안 들어간다', () => {
  const s = H.series([entry(90, NOW - 45 * DAY)], NOW, { days: 30 });
  assert.ok(s.every((d) => d.score == null));
});

test('sparkline: 빈 입력은 세그먼트 0개', () => {
  const sp = H.sparkline(H.series([], NOW), { width: 300, height: 58 });
  assert.deepEqual(sp.segments, []);
  assert.deepEqual(sp.dots, []);
  assert.equal(sp.min, null);
});

test('sparkline: 한 점이면 가운데에 찍는다', () => {
  const sp = H.sparkline([{ date: '2026-12-31', score: 80, count: 1 }], { width: 300, height: 58, pad: 4 });
  assert.equal(sp.dots.length, 1);
  assert.equal(sp.dots[0].x, 150);
  assert.equal(sp.dots[0].y, 29);
  assert.equal(sp.area, '');
});

test('sparkline: 점수가 모두 같으면 세로 중앙', () => {
  const pts = [{ score: 70 }, { score: 70 }, { score: 70 }];
  const sp = H.sparkline(pts, { width: 100, height: 56, pad: 4 });
  assert.ok(sp.dots.every((p) => p.y === 28));
  assert.equal(sp.min, 70);
  assert.equal(sp.max, 70);
});

test('sparkline: 빈 날은 선을 끊어 세그먼트를 나눈다', () => {
  const pts = [{ score: 50 }, { score: 60 }, { score: null }, { score: 80 }, { score: 90 }];
  const sp = H.sparkline(pts, { width: 200, height: 50 });
  assert.equal(sp.segments.length, 2);
  assert.match(sp.segments[0], /^M[\d.]+ [\d.]+ L/);
  assert.equal(sp.dots.length, 4);
  assert.ok(sp.area.startsWith('M'));
});

test('sparkline: 첫 점은 왼쪽, 마지막 점은 오른쪽 끝에 붙는다', () => {
  const sp = H.sparkline([{ score: 10 }, { score: 90 }], { width: 100, height: 40, pad: 5 });
  assert.equal(sp.dots[0].x, 5);
  assert.equal(sp.dots[1].x, 95);
  assert.equal(sp.dots[0].y, 35); // 최저점은 아래
  assert.equal(sp.dots[1].y, 5);  // 최고점은 위
});

// ---------------------------------------------------------------- summary / deltas / CSV
test('summary: 평균·최고·최저·검사한 날 수', () => {
  const s = H.summary([entry(70, NOW - 2 * DAY), entry(90, NOW - DAY), entry(80, NOW)], NOW);
  assert.equal(s.count, 3);
  assert.equal(s.avg, 80);
  assert.equal(s.best.score, 90);
  assert.equal(s.worst.score, 70);
  assert.equal(s.days, 3);
  assert.equal(s.lastAt, NOW);
});

test('summary: 이력이 없으면 count 0, 값은 null', () => {
  const s = H.summary([], NOW);
  assert.deepEqual([s.count, s.avg, s.best, s.worst, s.days], [0, null, null, null, 0]);
});

test('ruleDeltas: 룰별 증감(이전에 없던 룰은 prev=null)', () => {
  const prev = entry(60, NOW - DAY);
  const cur = H.makeEntry(report({ perRule: { 'word-break': { total: 0 }, orphan: { total: 3 }, contrast: { total: 1 } } }), {}, NOW);
  const d = H.ruleDeltas(cur, prev);
  assert.deepEqual(d.map((r) => [r.id, r.prev, r.delta]), [['word-break', 2, -2], ['orphan', 1, 2], ['contrast', 0, 1]]);
  assert.deepEqual(H.ruleDeltas(cur, null), []);
});

test('toCsv: 헤더 + 최신순 행, 쉼표·따옴표는 이스케이프', () => {
  const csv = H.toCsv([entry(70, NOW - DAY, 'https://e.com/a', '제목, "인용"'), entry(80, NOW, 'https://e.com/b', 'B')]);
  const lines = csv.split('\n');
  assert.equal(lines[0], '검사시각,점수,심각,보통,참고,이슈수,URL,제목');
  assert.equal(lines.length, 3);
  assert.ok(lines[1].startsWith('2026-')); // 최신순
  assert.equal(lines[1].split(',')[1], '80');
  assert.ok(lines[2].includes('"제목, ""인용"""'));
  assert.equal(lines[2].split(',')[1], '70');
});

// ---------------------------------------------------------------- createStore
test('createStore: record → 정리된 이력을 저장하고 updatedAt·version을 남긴다', async () => {
  const storage = fakeStorage();
  const store = H.createStore(storage);
  const e = entry(72, NOW);
  const out = await store.record(e, NOW);
  assert.equal(out.entries.length, 1);
  assert.equal(storage.data[H.HISTORY_KEY].entries[0].id, e.id);
  assert.equal(storage.data[H.HISTORY_KEY].version, 2);
  assert.equal(storage.data[H.HISTORY_KEY].updatedAt, NOW);
  const loaded = await store.load(NOW);
  assert.equal(loaded.length, 1);
});

test('createStore: load는 30일 밖 항목을 걸러 준다', async () => {
  const storage = fakeStorage({ [H.HISTORY_KEY]: { entries: [entry(50, NOW - 31 * DAY), entry(80, NOW)], version: 2 } });
  const loaded = await H.createStore(storage).load(NOW);
  assert.deepEqual(loaded.map((e) => e.score), [80]);
});

test('createStore: 예전 배열 형식도 읽는다', async () => {
  const storage = fakeStorage({ [H.HISTORY_KEY]: [entry(80, NOW)] });
  const loaded = await H.createStore(storage).load(NOW);
  assert.equal(loaded.length, 1);
});

test('createStore: clear는 빈 목록을 남긴다', async () => {
  const storage = fakeStorage({ [H.HISTORY_KEY]: { entries: [entry(80, NOW)], version: 2 } });
  const store = H.createStore(storage);
  await store.clear();
  assert.deepEqual(storage.data[H.HISTORY_KEY].entries, []);
  assert.deepEqual(await store.load(NOW), []);
});

test('createStore: 저장 키를 바꿀 수 있다', async () => {
  const storage = fakeStorage();
  await H.createStore(storage, { key: 'myHistory' }).record(entry(80, NOW), NOW);
  assert.ok(storage.data.myHistory);
});

// ---------------------------------------------------------------- brand (화이트라벨)
test('brand.normalize: 공백·줄바꿈을 정리하고 길이를 자른다', () => {
  const b = B.normalize({ agency: '  모노폼   스튜디오 \n', logoText: 'MONOFORMSTUDIO', contact: 'x'.repeat(200), note: 'a\nb', showEngine: 1 });
  assert.equal(b.agency, '모노폼 스튜디오');
  assert.equal(b.logoText, 'MONOFORM');
  assert.equal(b.contact.length, B.LIMITS.contact);
  assert.equal(b.note, 'a b');
  assert.equal(b.showEngine, true);
});

test('brand.isActive: 에이전시명이 있어야 켜진다', () => {
  assert.equal(B.isActive({ agency: '모노폼' }), true);
  assert.equal(B.isActive({ agency: '   ' }), false);
  assert.equal(B.isActive({}), false);
  assert.equal(B.isActive(null), false);
});

test('brand.resolve: 무료(Pro 아님)면 화이트라벨을 무시하고 조판이로 돌아간다', () => {
  const r = B.resolve({ agency: '모노폼 스튜디오', contact: 'kim@studio.kr' }, false);
  assert.equal(r.whitelabel, false);
  assert.equal(r.agency, '조판이');
  assert.equal(r.title, '조판이 검수 리포트');
  assert.equal(r.contact, '');
  assert.equal(r.showEngine, true);
});

test('brand.resolve: Pro + 에이전시명이면 화이트라벨 리포트', () => {
  const r = B.resolve({ agency: '모노폼 스튜디오', logoText: 'MF', contact: '김담당 · kim@studio.kr', note: '검수본', showEngine: false }, true);
  assert.equal(r.whitelabel, true);
  assert.equal(r.title, '모노폼 스튜디오 검수 리포트');
  assert.equal(r.sub, '한글 조판·접근성 검수 리포트');
  assert.equal(r.monogram, 'MF');
  assert.equal(r.contact, '김담당 · kim@studio.kr');
  assert.equal(r.showEngine, false);
});

test('brand.monogram: 영문은 2자, 한글은 앞 2자', () => {
  assert.equal(B.monogram({ agency: 'Monogram Studio' }), 'MS');
  assert.equal(B.monogram({ agency: 'monoform' }), 'MO');
  assert.equal(B.monogram({ agency: '모노폼 스튜디오' }), '모노');
  assert.equal(B.monogram({ agency: '모노폼', logoText: 'MF' }), 'MF');
  assert.equal(B.monogram({}), '조');
});

test('brand.toReportPayload: 리포트가 그대로 쓰는 필드', () => {
  const p = B.toReportPayload({ agency: '모노폼', contact: 'c' }, true);
  assert.deepEqual(Object.keys(p).sort(), ['agency', 'contact', 'logoText', 'monogram', 'note', 'showEngine', 'sub', 'title', 'whitelabel']);
  assert.equal(p.whitelabel, true);
});

test('brand.createStore: 저장 → 읽기 → 초기화', async () => {
  const storage = fakeStorage();
  const store = B.createStore(storage);
  const saved = await store.save({ agency: '모노폼 스튜디오', contact: 'kim@studio.kr' });
  assert.ok(saved.updatedAt > 0);
  const loaded = await store.load();
  assert.equal(loaded.agency, '모노폼 스튜디오');
  await store.clear();
  assert.equal((await store.load()).agency, '');
});
