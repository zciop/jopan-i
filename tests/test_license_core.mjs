// 조판이 Polar 라이선스 코어 상태기계 검증 — Node 18+ (fetch 내장) · 가짜 fetch 주입
// 실행:  node downloads/jopan-i-polar-patch/tests/test_license_core.mjs
// 결과:  같은 폴더 result-2026-12-31.txt
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CORE = path.resolve(HERE, '../sidepanel/license-core.js');
const CFG = path.resolve(HERE, '../sidepanel/license-config.js');

const sandbox = { fetch: globalThis.fetch, AbortController, AbortSignal, setTimeout, Date, JSON, Math, Object, Promise, String, Number, isNaN, TypeError, console };
sandbox.window = sandbox;
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(CFG, 'utf8'), sandbox);
vm.runInContext(fs.readFileSync(CORE, 'utf8'), sandbox);
const L = sandbox.JopaniLicense;

const out = [];
const ok = (name, cond, detail) => out.push({ name, ok: !!cond, detail: detail === undefined ? '' : String(detail) });
const cfg = { mode: 'polar', apiBase: 'https://api.polar.sh', organizationId: 'org-1', benefitId: 'ben-1',
  conditions: { app: 'jopan-i', major_version: '1' }, offlineGraceDays: 7, revalidateAfterHours: 24, requestTimeoutMs: 6000 };
const DAY = 86400000, NOW = Date.parse('2026-12-31T00:00:00Z');

const mkRes = (status, body) => Promise.resolve({ ok: status >= 200 && status < 300, status,
  text: () => Promise.resolve(body === null ? '' : JSON.stringify(body)) });
const calls = [];
const fake = (status, body) => (url, init) => { calls.push({ url, body: JSON.parse(init.body), headers: init.headers }); return mkRes(status, body); };
const netFail = () => Promise.reject(new TypeError('Failed to fetch'));
const actBody = { id: 'act-1', license_key_id: 'lk-1', label: '조판이 Chrome 확장', meta: {},
  license_key: { id: 'lk-1', key: 'JOPA-1C285B2D-6CE6-4BC7-B8BE-ADB6A7E304DA', status: 'granted', customer_id: 'cus-1', benefit_id: 'ben-1', expires_at: null, limit_activations: 2 } };
const valBody = { id: 'lk-1', key: 'JOPA-1C285B2D-6CE6-4BC7-B8BE-ADB6A7E304DA', status: 'granted', customer_id: 'cus-1', benefit_id: 'ben-1', expires_at: null, activation: { id: 'act-1' } };

// 1) 형식
ok('1. Polar 키 형식(JOPA-<uuid>) 통과', L.isValidFormat('JOPA-1C285B2D-6CE6-4BC7-B8BE-ADB6A7E304DA'));
ok('2. 구 목업 키 형식 통과', L.isValidFormat('JOPA-DEMO-2026-JOPN'));
ok('3. 소문자·공백 정규화', L.normalizeKey('  jopa-1c285b2d-6ce6-4bc7-b8be-adb6a7e304da ') === 'JOPA-1C285B2D-6CE6-4BC7-B8BE-ADB6A7E304DA');
ok('4. 아무 문자열 거부', !L.isValidFormat('HELLO-WORLD-1234-5678'));

// 2) 활성화 성공
calls.length = 0;
let r = await L.activate(cfg, 'jopa-1c285b2d-6ce6-4bc7-b8be-adb6a7e304da', { now: NOW, fetchImpl: fake(200, actBody) });
ok('5. activate 200 → Pro + activationId 저장', r.ok && r.pro && r.lic.activationId === 'act-1' && r.lic.key.startsWith('JOPA-'), JSON.stringify({ kind: r.kind, act: r.lic && r.lic.activationId }));
ok('6. activate 요청 본문(key·org·label·conditions·activate URL)', calls[0].body.organization_id === 'org-1' && calls[0].body.key === 'JOPA-1C285B2D-6CE6-4BC7-B8BE-ADB6A7E304DA' && calls[0].body.label && calls[0].body.conditions.app === 'jopan-i' && calls[0].url.endsWith('/v1/customer-portal/license-keys/activate'), calls[0].url);
ok('7. 요청에 Authorization 없음 · Polar-Version 있음', !('Authorization' in calls[0].headers) && calls[0].headers['Polar-Version'] === '2026-10');
const lic1 = r.lic;

// 3) 오프라인 유예 7일
ok('8. 활성화 직후 Pro', L.isPro(lic1, NOW, cfg));
ok('9. 6일 뒤 오프라인도 Pro', L.isPro(lic1, NOW + 6 * DAY, cfg));
ok('10. 7일+1초 뒤 오프라인은 Pro 아님(무료 폴백)', !L.isPro(lic1, NOW + 7 * DAY + 1000, cfg));
ok('11. 유예 남은 일수', Math.ceil(L.graceLeftMs(lic1, NOW + 6 * DAY, cfg) / DAY) === 1, L.graceLeftMs(lic1, NOW + 6 * DAY, cfg));

// 4) 재검증 200 → checkedAt 갱신
r = await L.validate(cfg, lic1, { now: NOW + 3 * DAY, fetchImpl: fake(200, valBody) });
ok('12. validate 200 → Pro 유지 + checkedAt 갱신', r.ok && r.pro && r.lic.checkedAt === NOW + 3 * DAY, r.kind);
ok('13. 갱신 후 총 9일째 오프라인 Pro', L.isPro(r.lic, NOW + 9 * DAY, cfg));
const lic2 = r.lic;

// 5) 환불/구독종료: validate 404 → 즉시 해제
r = await L.validate(cfg, lic2, { now: NOW + 4 * DAY, fetchImpl: fake(404, { error: 'ResourceNotFound', detail: 'Not found' }) });
ok('14. validate 404 → 즉시 Pro 해제(환불·만료·구독종료)', !r.ok && !r.pro && r.kind === 'revoked' && r.lic.pro === false && r.lic.key, r.kind);
ok('15. 해제된 라이선스는 isPro false', !L.isPro(r.lic, NOW + 4 * DAY, cfg));

// 6) 네트워크 실패·5xx·429 → 유예 유지
r = await L.validate(cfg, lic2, { now: NOW + 4 * DAY, fetchImpl: netFail });
ok('16. 네트워크 실패 → 캐시 유지, Pro 그대로', !r.ok && r.pro && r.network && r.lic.checkedAt === lic2.checkedAt, r.kind);
r = await L.validate(cfg, lic2, { now: NOW + 4 * DAY, fetchImpl: fake(503, { error: 'ServerError' }) });
ok('17. 5xx → 일시 장애로 보고 유예 유지', r.pro && r.kind === 'offline', r.kind);
r = await L.validate(cfg, lic2, { now: NOW + 4 * DAY, fetchImpl: fake(429, { error: 'TooManyRequests' }) });
ok('18. 429 → 유예 유지', r.pro && r.kind === 'offline', r.kind);
r = await L.validate(cfg, lic2, { now: NOW + 10 * DAY + 1000, fetchImpl: netFail });
ok('19. 유예 7일 지난 뒤 오프라인 → Pro 해제(안전 폴백)', !r.pro && r.kind === 'offline' && r.lic.key === lic2.key, r.kind);
r = await L.validate(cfg, lic2, { now: NOW + 4 * DAY, fetchImpl: fake(422, { error: 'ValidationError', detail: 'bad uuid' }) });
ok('19b. 422(우리 요청 설정 오류) → 사용자 Pro 해제하지 않고 유예 유지', r.pro && r.kind === 'offline' && r.status === 422, r.kind + ' / ' + r.status);

// 7) 만료(expires_at) 는 서버 없이도 즉시 반영
const expLic = Object.assign({}, lic1, { expiresAt: NOW + 2 * DAY });
ok('20. expires_at 전엔 Pro', L.isPro(expLic, NOW + 1 * DAY, cfg));
ok('21. expires_at 지나면 Pro 아님', !L.isPro(expLic, NOW + 2 * DAY + 1, cfg));

// 8) activate 실패 분기
r = await L.activate(cfg, 'JOPA-11111111-2222-3333-4444-555555555555', { now: NOW, fetchImpl: fake(403, { error: 'Forbidden', detail: 'Activation limit reached' }) });
ok('22. activate 403(한도/만료) → Pro 아님 + 안내', !r.ok && r.kind === 'forbidden' && /한도|사용할 수 없/.test(r.message), r.message);
r = await L.activate(cfg, 'JOPA-11111111-2222-3333-4444-555555555555', { now: NOW, fetchImpl: fake(404, { error: 'ResourceNotFound' }) });
ok('23. activate 404(모르는 키) → Pro 아님', !r.ok && r.kind === 'not_found', r.message);
r = await L.activate(cfg, 'JOPA-11111111-2222-3333-4444-555555555555', { now: NOW, fetchImpl: netFail });
ok('24. activate 네트워크 실패 → 저장 안 함', !r.ok && r.kind === 'network' && !r.lic, r.message);
r = await L.activate(cfg, 'bad-key', { now: NOW, fetchImpl: fake(200, actBody) });
ok('25. 형식 오류 → 서버 호출 없이 거부', !r.ok && r.kind === 'format');
r = await L.activate(Object.assign({}, cfg, { organizationId: '' }), 'JOPA-11111111-2222-3333-4444-555555555555', { now: NOW, fetchImpl: fake(200, actBody) });
ok('26. org 미설정 → 열리지 않음(fail closed)', !r.ok && r.kind === 'config');

// 9) 목업 키는 출시(polar) 빌드에서 거부 / 테스트(mock) 빌드에선 통과
const mockLic = { key: 'JOPA-DEMO-2026-JOPN', pro: true, mock: true, checkedAt: NOW, lastValidatedAt: NOW, lastSeenAt: NOW, expiresAt: null };
ok('27. 출시 빌드에서 목업 키 거부', !L.isPro(mockLic, NOW, cfg));
r = await L.validate(cfg, mockLic, { now: NOW, fetchImpl: fake(200, valBody) });
ok('28. 목업 키는 서버 재검증도 거부', !r.ok && r.kind === 'mock_rejected');
const mockCfg = Object.assign({}, cfg, { mode: 'mock' });
r = await L.activate(mockCfg, 'JOPA-DEMO-2026-JOPN', { now: NOW });
ok('29. 테스트(mock) 빌드: 데모 키 즉시 Pro(E2E 호환)', r.ok && r.pro && r.lic.mock === true);
ok('30. mock 모드 needsRevalidate 없음', L.needsRevalidate(r.lic, NOW + 30 * DAY, mockCfg) === false);

// 10) 재검증 주기
ok('31. 1시간 전 검증 → 재검증 불필요', L.needsRevalidate(lic1, NOW + 3600000, cfg) === false);
ok('32. 25시간 뒤 → 재검증 필요', L.needsRevalidate(lic1, NOW + 25 * 3600000, cfg) === true);

// 11) 시계 되돌리기 방어
ok('33. 과거 시각으로 판정해도 cached Pro 는 유지(오작동 해제 없음)', L.isPro(lic1, NOW - 30 * DAY, cfg));
const touched = L.touch(lic1, NOW + 5 * DAY);
ok('34. lastSeenAt 이후로 유예 계산(시계 되돌림으로 연장 불가)', touched.lastSeenAt === NOW + 5 * DAY && !L.isPro(touched, NOW + 7 * DAY + 1, cfg));

// 12) 기기 해제
calls.length = 0;
let d = await L.deactivate(cfg, lic1, { fetchImpl: fake(204, null) });
ok('35. deactivate 204 → 슬롯 반환', d.ok && d.kind === 'deactivated' && calls[0].url.endsWith('/deactivate') && calls[0].body.activation_id === 'act-1');
d = await L.deactivate(cfg, lic1, { fetchImpl: fake(404, { error: 'ResourceNotFound' }) });
ok('36. deactivate 404(이미 없음) → 로컬 해제 진행', d.ok);
d = await L.deactivate(cfg, lic1, { fetchImpl: netFail });
ok('37. deactivate 네트워크 실패 → 로컬 해제는 계속', !d.ok && d.kind === 'network');

// 13) UI 문구
const desc = L.describe(lic1, NOW + 5 * DAY, cfg);
ok('38. describe 문구(마지막 확인·유예 2일)', desc.pro && /마지막 확인/.test(desc.note) && /유예 2일/.test(desc.note), desc.note);

// 14) 실제 Polar 엔드포인트 도달 확인 (가짜 UUID 키 → 404 → revoked 로 정규화되는지)
try {
  const realCfg = Object.assign({}, cfg, { organizationId: '00000000-0000-4000-8000-000000000000', benefitId: '00000000-0000-4000-8000-000000000001' });
  const real = await L.validate(realCfg, Object.assign({}, lic1, { key: 'JOPA-00000000-0000-4000-8000-000000000000', activationId: '00000000-0000-4000-8000-000000000002' }), { now: NOW });
  ok('39. 실 API 도달: 가짜 키 → 404 → revoked 정규화', real.kind === 'revoked' && real.status === 404, real.kind + ' / ' + (real.status || ''));
} catch (e) {
  ok('39. 실 API 도달: 가짜 키 → 404 → revoked 정규화', false, String(e));
}

// 15) config 파일 기본값
ok('40. 출시 기본값: mode=polar · apiBase=api.polar.sh · grace 7일', sandbox.JOPANI_LICENSE_CONFIG.mode === 'polar' && sandbox.JOPANI_LICENSE_CONFIG.apiBase === 'https://api.polar.sh' && sandbox.JOPANI_LICENSE_CONFIG.offlineGraceDays === 7, JSON.stringify({ mode: sandbox.JOPANI_LICENSE_CONFIG.mode, api: sandbox.JOPANI_LICENSE_CONFIG.apiBase }));

const passed = out.filter((x) => x.ok).length;
const lines = [`조판이 Polar 라이선스 코어 상태기계 검증 — ${passed}/${out.length} 통과`, `대상: ${CORE}`,
  ...out.map((x) => `[${x.ok ? 'PASS' : 'FAIL'}] ${x.name}${x.detail ? ' — ' + x.detail : ''}`)];
const text = lines.join('\n');
console.log(text);
fs.writeFileSync(path.resolve(HERE, 'result-2026-12-31.txt'), text + '\n');
process.exit(passed === out.length ? 0 : 1);
