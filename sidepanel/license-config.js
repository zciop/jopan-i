/* 조판이 — Polar 라이선스 설정 (출시 빌드용 초안)
 *
 * 출시 전에 채울 값은 딱 2개: organizationId, benefitId.
 * - organizationId: Polar 대시보드 Settings → General 의 Organization ID (공개 식별자, 비밀 아님)
 * - benefitId: Catalog → Benefits → License Keys benefit 의 ID (공개 식별자, 비밀 아님)
 * 두 값 모두 "비밀 토큰"이 아니며, customer-portal 엔드포인트는 토큰 없이 이 둘로만 검증한다.
 * (Polar access token 은 절대 확장에 넣지 않는다.)
 *
 * mode: 'polar' = 실제 검증 (출시 빌드 기본값)
 *       'mock'  = 서버 호출 없이 형식만 확인 (v0.1.0 동작과 동일 — E2E 테스트 빌드에서만 사용)
 */
(function (root) {
  'use strict';
  root.JOPANI_LICENSE_CONFIG = {
    mode: 'polar',
    apiBase: 'https://api.polar.sh',
    organizationId: '',   // TODO(출시 전): Polar Settings → General
    benefitId: '',        // TODO(출시 전): License Keys benefit ID
    keyPrefix: 'JOPA',
    activationLabel: '조판이 Chrome 확장',
    // activation/validate 에 함께 보내는 조건 — 나중에 v2 에서 v1 키를 막고 싶을 때 major_version 만 바꾸면 된다.
    conditions: { app: 'jopan-i', major_version: '1' },
    offlineGraceDays: 7,      // 마지막 서버 확인 후 오프라인으로 Pro 를 유지하는 기간
    revalidateAfterHours: 24, // 이 간격보다 오래됐으면 다음 패널 열기 때 조용히 재검증
    requestTimeoutMs: 6000,
    maxDevicesHint: 2         // 안내 문구용 (실제 제한은 Polar benefit 의 Limit Activations)
  };
})(typeof window !== 'undefined' ? window : this);
