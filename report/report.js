/* 조판이 — A4 print report renderer (reads data from chrome.storage.session, no network). */
(() => {
  'use strict';
  const SEV_LABEL = { error: '심각', warn: '보통', info: '참고' };
  const SEV_RANK = { error: 0, warn: 1, info: 2 };

  const esc = (s) => String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

  function fmtDateTime(iso) {
    try {
      const d = new Date(iso);
      const p = (n) => String(n).padStart(2, '0');
      return `${d.getFullYear()}.${p(d.getMonth() + 1)}.${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
    } catch (e) { return ''; }
  }
  function scoreColor(score) {
    if (score >= 90) return '#5F8A63';
    if (score >= 75) return '#C9942E';
    if (score >= 60) return '#D9813B';
    return '#C24B33';
  }

  const MASCOT = `<svg viewBox="0 0 48 48" aria-hidden="true">
    <rect x="1" y="1" width="46" height="46" rx="14" fill="#FAF3E8"/>
    <rect x="7" y="7" width="34" height="34" rx="11" fill="#E2703A"/>
    <ellipse cx="19" cy="21.5" rx="3.1" ry="4.2" fill="#FFF8EE"/>
    <ellipse cx="29" cy="21.5" rx="3.1" ry="4.2" fill="#FFF8EE"/>
    <circle cx="19.6" cy="22.6" r="1.5" fill="#3A2418"/>
    <circle cx="29.6" cy="22.6" r="1.5" fill="#3A2418"/>
    <path d="M20 29.5 Q24 33 28 29.5" stroke="#FFF8EE" stroke-width="2.2" fill="none" stroke-linecap="round"/>
  </svg>`;

  function issueHtml(f, idx, pro) {
    const fix = pro
      ? (f.fix ? `<div class="r-fix"><span class="r-fix-label">CSS 한 줄</span><code>${esc(f.fix)}</code></div>` : '')
      : `<div class="r-fix locked"><span class="r-fix-label">CSS 한 줄</span><code>Pro 리포트에서 열려요</code></div>`;
    return `
      <div class="r-issue">
        <div class="r-issue-top">
          <span class="r-sev ${esc(f.severity)}">${esc(SEV_LABEL[f.severity] || f.severity)}</span>
          <span class="r-issue-h">${String(idx).padStart(2, '0')}. ${esc(f.title)}</span>
        </div>
        <p class="r-issue-msg">${esc(f.message)}</p>
        ${f.snippet ? `<div class="r-snippet">“${esc(f.snippet)}”</div>` : ''}
        ${f.detail ? `<p class="r-detail">${esc(f.detail)}</p>` : ''}
        ${fix}
      </div>`;
  }

  function render(data) {
    const report = data.report;
    const totals = data.totals;
    const pro = !!data.pro;
    const brand = data.brand || { whitelabel: false, agency: '조판이', monogram: '조', contact: '', note: '', showEngine: true, title: '조판이 검수 리포트', sub: '한글 조판·접근성 검사' };
    const previous = data.previous || null;
    const hist = data.history || null;
    const sheet = document.getElementById('sheet');
    const counts = totals.counts || report.counts || { error: 0, warn: 0, info: 0 };
    const perRule = report.perRule || {};
    const findings = report.findings || [];
    const title = report.title || report.url || '현재 페이지';
    const color = scoreColor(totals.score);
    const zero = totals.total === 0;

    document.title = `${brand.title || '조판이 리포트'} — ${title}`;

    // 화면 상단바도 화이트라벨 이름을 따른다(인쇄에서는 숨김).
    const tName = document.getElementById('toolbarName');
    const tMono = document.getElementById('toolbarMono');
    const tMark = document.getElementById('toolbarMark');
    if (tName) tName.textContent = brand.title || '조판이 검수 리포트';
    if (brand.whitelabel) {
      if (tMark) tMark.style.display = 'none';
      if (tMono) { tMono.textContent = brand.monogram || ''; tMono.hidden = false; }
    }

    const brandMark = brand.whitelabel
      ? `<span class="r-mono">${esc(brand.monogram || '')}</span>`
      : MASCOT;
    const deltaLine = previous && previous.delta != null
      ? `<div class="r-delta ${previous.delta > 0 ? 'up' : previous.delta < 0 ? 'down' : 'same'}">이전 검사 ${previous.score}점 대비 <b>${previous.delta > 0 ? '▲' + previous.delta : previous.delta < 0 ? '▼' + Math.abs(previous.delta) : '±0'}</b> · ${esc(fmtDateTime(new Date(previous.at).toISOString()))}</div>`
      : '';
    const historyLine = hist && hist.count > 1
      ? `최근 30일 ${hist.count}회 검사 · 평균 ${hist.avg}점 (최고 ${hist.best} · 최저 ${hist.worst})`
      : '';
    const brandFoot = brand.whitelabel
      ? `${esc(brand.agency)}${brand.contact ? ' · ' + esc(brand.contact) : ''}${brand.note ? ' · ' + esc(brand.note) : ''}`
      : '조판이로 검사함';
    const engineCredit = brand.whitelabel && brand.showEngine
      ? `<div class="r-engine">조판이 엔진 v${esc(report.version || '0.2.0')} · jopani.app</div>`
      : '';

    const ruleRows = (report.rules || []).map((r) => {
      const pr = perRule[r.id] || { error: 0, warn: 0, info: 0, total: 0 };
      let verdict = '<span class="verdict ok">통과</span>';
      if (pr.error > 0) verdict = '<span class="verdict ng">확인 필요</span>';
      else if (pr.warn > 0) verdict = '<span class="verdict warn">확인 필요</span>';
      else if (pr.info > 0) verdict = '<span class="verdict" style="color:var(--blue)">참고</span>';
      return `<tr>
        <td><span class="rno">${r.no}</span><b>${esc(r.label)}</b></td>
        <td class="num">${pr.error}</td>
        <td class="num">${pr.warn}</td>
        <td class="num">${pr.info}</td>
        <td class="num">${verdict}</td>
      </tr>`;
    }).join('');

    const groups = (report.rules || []).map((r) => {
      const items = findings.filter((f) => f.rule === r.id)
        .sort((a, b) => SEV_RANK[a.severity] - SEV_RANK[b.severity]);
      if (!items.length) return '';
      return `
        <section class="r-rule-block">
          <div class="r-rule-title">
            <span class="rno">${r.no}</span>
            <h3>${esc(r.label)}</h3>
            <span class="cnt">${items.length}건</span>
          </div>
          ${items.map((f, i) => issueHtml(f, i + 1, pro)).join('')}
        </section>`;
    }).join('');

    const freeNote = !pro && totals.shown < totals.total
      ? `<div class="r-free-note"><b>무료 리포트</b> — 상위 ${totals.shown}개 이슈만 담았어요 (전체 ${totals.total}개). 나머지 이슈와 CSS 한 줄 수정안은 조판이 Pro에서 볼 수 있어요.</div>`
      : (!pro ? `<div class="r-free-note"><b>무료 리포트</b> — 전체 ${totals.total}개 이슈를 모두 담았어요. Pro에서는 워터마크 없는 리포트와 CSS 한 줄 수정안을 제공해요.</div>` : '');

    const cleanNote = zero ? `<div class="r-clean">🎉 조판이가 깨끗해요! 7가지 룰에서 걸리는 곳이 없어요. 이 페이지는 그대로 납품해도 좋아요.</div>` : '';

    sheet.innerHTML = `
      <div class="sheet">
        ${pro ? '' : '<div class="r-watermark">조판이 무료 리포트</div>'}
        <header class="r-head">
          <div class="r-brand">
            ${brandMark}
            <div>
              <div class="r-brand-name">${esc(brand.title || '조판이 검수 리포트')}</div>
              <div class="r-brand-sub">${esc(brand.sub || '한글 조판·접근성 검사')} · v${esc(report.version || '0.2.0')}</div>
            </div>
          </div>
          <div class="r-head-right">
            <span class="r-plan ${pro ? 'pro' : ''}">${esc(data.planLabel || (pro ? 'Pro 리포트' : '무료 리포트'))}</span><br>
            검사 ${esc(fmtDateTime(report.scannedAt))}<br>
            내보냄 ${esc(fmtDateTime(data.exportedAt))}
          </div>
        </header>

        <div class="r-title-block">
          <div class="r-kicker">WEB PAGE TYPESETTING &amp; ACCESSIBILITY REPORT</div>
          <h1 class="r-title">${esc(title)}</h1>
          <div class="r-url">${esc(report.url || '')}</div>
        </div>

        <div class="r-score-row">
          <div class="r-score-box">
            <span class="r-score-num" style="color:${color}">${totals.score}</span><span class="r-score-of">/100</span>
            <div class="r-score-grade">${esc(totals.grade || '')}</div>
            <div class="r-score-bar"><span style="width:${totals.score}%;background:${color}"></span></div>
          </div>
          <div class="r-summary-box">
            <div class="r-counts">
              <span class="r-count error">심각 <b>${counts.error}</b></span>
              <span class="r-count warn">보통 <b>${counts.warn}</b></span>
              <span class="r-count info">참고 <b>${counts.info}</b></span>
            </div>
            <div class="r-summary-note">
              실제 렌더링 그대로 7가지 조판 룰로 검사했어요 — 단어 중간 줄바꿈, 불필요한 &lt;br&gt;, 외톨이 줄·어절,
              웹폰트 로딩·폴백, 모바일 390px 넘침, 줄 길이·자간·글자 크기, KWCAG 2.2 명도 대비.
            </div>
            <div class="r-meta-line">요소 ${report.elementsScanned}개 · 검사 ${(report.elapsedMs / 1000).toFixed(1)}초 · 뷰포트 ${report.viewport ? report.viewport.width + '×' + report.viewport.height : '-'} · 룰 ${(report.rules || []).length}개</div>
            ${deltaLine}
            ${historyLine ? `<div class="r-history">${esc(historyLine)}</div>` : ''}
          </div>
        </div>

        <div class="r-section-title">룰별 요약</div>
        <table class="rules">
          <thead>
            <tr><th>룰</th><th class="num">심각</th><th class="num">보통</th><th class="num">참고</th><th class="num">판정</th></tr>
          </thead>
          <tbody>${ruleRows}</tbody>
        </table>

        ${cleanNote}

        ${groups ? `<div class="r-section-title">발견한 이슈 ${findings.length}건</div>${groups}` : ''}

        ${freeNote}

        <footer class="r-footer">
          <div class="r-footer-brand">${brandMark}<span>${brandFoot}</span></div>
          <div class="r-footer-right">페이지 내용은 기기 밖으로 보내지 않고 이 브라우저 안에서 검사·생성했어요${brand.whitelabel ? '' : ' · jopani.app (준비 중)'}${engineCredit}</div>
        </footer>
      </div>`;
  }

  async function boot() {
    const sheet = document.getElementById('sheet');
    const printBtn = document.getElementById('printBtn');
    if (printBtn) printBtn.addEventListener('click', () => window.print());
    const rid = new URLSearchParams(location.search).get('rid');
    if (!rid) {
      sheet.innerHTML = '<div class="r-empty">리포트 데이터를 찾지 못했어요. 사이드패널에서 “A4 리포트 내보내기”를 다시 눌러 주세요.</div>';
      return;
    }
    try {
      const key = 'jpReport_' + rid;
      const res = await chrome.storage.session.get(key);
      const data = res && res[key];
      if (!data || !data.report) {
        sheet.innerHTML = '<div class="r-empty">리포트 데이터가 만료됐어요(브라우저를 다시 열면 사라져요). 사이드패널에서 “A4 리포트 내보내기”를 다시 눌러 주세요.</div>';
        return;
      }
      render(data);
    } catch (e) {
      sheet.innerHTML = '<div class="r-empty">리포트를 그리지 못했어요: ' + esc((e && e.message) || e) + '</div>';
    }
  }
  boot();
})();
