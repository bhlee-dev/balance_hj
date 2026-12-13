// ─────────────────────────────────────────────────────────────
// balance_hj 회귀 테스트 하네스
//
// index.html의 실제 module 스크립트를 그대로 꺼내 Firebase 부분만
// 스텁으로 갈아끼운 뒤 jsdom에서 실행하고, 집계·렌더·폼 로직을
// 고정 픽스처로 검증한다. 앱 코드는 한 줄도 고치지 않는다.
//
//   실행:  node test/regression.js
//   비교:  node test/regression.js <다른-index.html-경로>
//          (수정 전 버전에 돌려 "무엇이 고쳐졌는지" 대조할 때 사용)
//
// 이 파일은 .claspignore의 test/** 로 제외된다 — GAS에 올라가면 백엔드가 깨진다.
// ─────────────────────────────────────────────────────────────
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const APP = process.argv[2] || path.join(__dirname, '..', 'index.html');
const html = fs.readFileSync(APP, 'utf8');

// ── 1) module 스크립트 추출 + Firebase import만 스텁으로 치환 ──
const m = html.match(/<script type="module">([\s\S]*?)<\/script>/);
if (!m) { console.error('module script를 찾지 못했습니다:', APP); process.exit(2); }
let code = m[1].replace(
  /import\s*\{[\s\S]*?\}\s*from\s*"https:\/\/www\.gstatic\.com\/firebasejs\/[^"]+";/g, '');

const STUB = `
const __noop = () => {};
const initializeApp = () => ({});
const initializeFirestore = () => ({});
const persistentLocalCache = () => ({});
const persistentSingleTabManager = () => ({});
const collection = (db, name) => ({ __col: name });
const doc = (...a) => ({ id: 'STUBID', __args: a });
const getDocs = async () => ({ docs: [], empty: true });
const setDoc = async () => {};
const updateDoc = async () => {};
const deleteDoc = async () => {};
const query = (...a) => ({ __q: a });
const where = (...a) => ({ __w: a });
const orderBy = (...a) => ({ __o: a });
const limit = (...a) => ({ __l: a });
const getAuth = () => ({ currentUser: null });
const signInWithEmailAndPassword = async () => ({});
const onAuthStateChanged = __noop;
const setPersistence = async () => {};
const browserLocalPersistence = {};
`;

// 모듈 스코프 함수를 밖에서 부를 수 있게 노출 (없는 심볼은 조용히 건너뜀 —
// 구버전 index.html과 대조 실행할 때 ReferenceError로 죽지 않게 하기 위함)
const EXPOSED = [
  'state','calcMonthlySummary','calcYearlySummary','calcYearlyFixedBreakdown',
  'renderMonthlyExpenses','renderMonthlyFixedBreakdown','renderMonthlyUserSplit',
  'renderHomeSummary','renderHomeDashboard','renderMonthlySummary',
  'resetForm','fillFormWithExpense','updateCategoryForm','updateUserSeg',
  'updateDatePills','updateItemSuggestions','effectiveCategory','getItemValue',
  'catToMajor','formatMoney','formatNum','parseMoney','formatDate','todayStr','yesterdayStr',
  'escHtml','showToast','setBtnError','setBtnLoading','showSaveSuccess',
  'closeSheetOverlay','closeActionSheet','closeDatePicker','renderDatePicker',
  'initSheetGestures','initBackGuard','initOfflineBar','getCached','setCached',
  'FIXED_BREAKDOWN_ITEMS','MONTHLY_FIXED_ITEMS','CATEGORY_EMOJI','DAY_KO',
];
const EXPOSE = '\n;window.__T = {};\n' +
  EXPOSED.map(n => `try{ window.__T.${n} = ${n} }catch(e){}`).join('\n') + '\n';

// ── 2) jsdom 구성 ──
const dom = new JSDOM(
  html.replace(/<script type="module">[\s\S]*?<\/script>/, '<script id="__mod"></script>'),
  { runScripts: 'dangerously', pretendToBeVisual: true, url: 'http://localhost/' });
const { window } = dom;
const D = window.document;

window.scrollTo = () => {};
window.matchMedia = window.matchMedia || (() => ({ matches:false, addListener(){}, removeListener(){}, addEventListener(){}, removeEventListener(){} }));
if (!window.navigator.serviceWorker) Object.defineProperty(window.navigator, 'serviceWorker',
  { value: { register: async()=>({}), getRegistrations: async()=>[] }, configurable:true });
window.caches = { keys: async()=>[], delete: async()=>true };
window.fetch = async () => ({ json: async()=>({ success:true }), ok:true });
window.HTMLCanvasElement.prototype.getContext = () => null;

const errors = [];
window.addEventListener('error', e => errors.push('window.error: ' + (e.error && e.error.stack || e.message)));
window.console.error = (...a) => errors.push('console.error: ' + a.map(String).join(' '));
window.console.warn = () => {};

try {
  window.eval(STUB + code + EXPOSE);
} catch (e) {
  console.error('!! module 실행 실패:', e.stack);
  process.exit(2);
}
const T = window.__T;
if (!T || !T.state) { console.error('!! 모듈이 끝까지 실행되지 않음'); process.exit(2); }

// ── 3) 테스트 러너 ──
let pass = 0, fail = 0;
const failed = [];
function check(name, fn) {
  let r;
  try { r = fn(); } catch (e) { r = 'THREW ' + e.message; }
  if (r === true || r === undefined) { console.log('  PASS  ' + name); pass++; }
  else { console.log('  FAIL  ' + name + '\n          → ' + r); fail++; failed.push(name); }
}
const section = t => console.log('\n' + t);
const eq = (a, b, label) => a === b ? true : `${label||''} ${JSON.stringify(a)} !== ${JSON.stringify(b)}`;

// ── 4) 픽스처 ──
// 실제 데이터에서 문제를 일으켰던 형태를 모두 담는다:
// 레거시 카테고리/사용자, 공동(희정) 고정비, 주담대 메모, 고정비 이름을 포함한 생활비 항목
const FIX = [
  { rowIndex:'a1', date:'2026-08-01', item:'마트',        category:'식비/주류', user:'희',   amount:45000,   memo:'' },
  { rowIndex:'a2', date:'2026-08-02', item:'주유',        category:'교통/차량', user:'정',   amount:60000,   memo:'' },
  { rowIndex:'a3', date:'2026-08-03', item:'관리비',      category:'고정비',    user:'희정', amount:180000,  memo:'' },
  { rowIndex:'a4', date:'2026-08-04', item:'주담대',      category:'고정비',    user:'희정', amount:1200000, memo:'원금: 800,000원 / 이자: 400,000원' },
  { rowIndex:'a5', date:'2026-08-05', item:'세금',        category:'고정비',    user:'희정', amount:90000,   memo:'재산세' },
  { rowIndex:'a6', date:'2026-08-06', item:'관리비 정산', category:'주거/생활', user:'희',   amount:15000,   memo:'' },
  { rowIndex:'a7', date:'2026-08-07', item:'옛날기록',    category:'식비',      user:'남편', amount:12000,   memo:'' },
  { rowIndex:'a8', date:'2026-08-08', item:'선물',        category:'기타',      user:'정',   amount:30000,   memo:'' },
];
const 합계 = FIX.reduce((a, b) => a + b.amount, 0);
const 고정비합 = FIX.filter(e => e.category === '고정비').reduce((a,b)=>a+b.amount, 0);
const 공동합   = FIX.filter(e => e.user === '희정').reduce((a,b)=>a+b.amount, 0);

const num = t => parseInt(((t||'').split('(')[0]).replace(/[^0-9]/g,''),10) || 0;
const pctOf = t => { const m = (t||'').match(/\((\d+)%\)/); return m ? +m[1] : 0; };
const listText = () => D.getElementById('monthly-expense-list').textContent.replace(/\s+/g,' ').trim();
const listRows = () => D.querySelectorAll('#monthly-expense-list .expense-list-item').length;

// ═══════════════════════════════════════════════════════════════
section('=== 1. 부팅 ===');
check('module이 에러 없이 실행됨', () => errors.length === 0 || errors.join('\n          '));
check('state 초기화', () => !!T.state);
check('필수 함수가 모두 정의됨', () => {
  const need = ['calcMonthlySummary','renderMonthlyExpenses','renderMonthlyUserSplit','resetForm','fillFormWithExpense'];
  const miss = need.filter(n => typeof T[n] !== 'function');
  return miss.length === 0 || `누락: ${miss.join(',')}`;
});

section('=== 2. 유틸 (기존 동작 보존) ===');
check('formatNum 천단위 구분', () => eq(T.formatNum(1234567), '1,234,567'));
check('formatNum null/0 처리', () => eq(T.formatNum(null), '0') === true && eq(T.formatNum(0), '0'));
check('formatMoney 원 접미사', () => eq(T.formatMoney(1000), '1,000원'));
check('parseMoney 역변환', () => eq(T.parseMoney('1,234,567'), 1234567));
check('parseMoney 빈값/문자 → 0', () => T.parseMoney('') === 0 && T.parseMoney('abc') === 0 || 'fallback 실패');
check('parseMoney 원 표기 포함', () => eq(T.parseMoney('45,000원'), 45000));
check('formatDate 한국어 요일', () => eq(T.formatDate('2026-08-06'), '8월 6일 (목)'));
check('todayStr YYYY-MM-DD 형식', () => /^\d{4}-\d{2}-\d{2}$/.test(T.todayStr()) || T.todayStr());
check('yesterdayStr가 하루 전', () => {
  const d = new Date(T.todayStr()+'T00:00:00'); d.setDate(d.getDate()-1);
  const exp = d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');
  return eq(T.yesterdayStr(), exp);
});
check('escHtml XSS 차단 (HTML로 파싱되지 않음)', () => {
  // 진짜 보안 속성: 이스케이프 결과를 innerHTML로 넣어도 요소가 생기지 않아야 한다.
  // (onerror= 같은 문자열이 텍스트로 남는 것 자체는 무해하다 — < 가 막히면 태그가 못 된다)
  const probe = D.createElement('div');
  probe.innerHTML = T.escHtml('<img src=x onerror=alert(1)><script>alert(2)<\/script>');
  if (probe.children.length !== 0) return `요소 ${probe.children.length}개 생성됨`;
  return probe.textContent.includes('<img') || `원문이 텍스트로 보존되지 않음: ${probe.textContent}`;
});
check('escHtml 5종 문자 모두 이스케이프', () => {
  const o = T.escHtml(`&<>"'`);
  return o === '&amp;&lt;&gt;&quot;&#39;' || o;
});
check('catToMajor 신규 카테고리 6종 → 생활비', () => {
  const c = ['식비/주류','교통/차량','주거/생활','쇼핑/의료','취미/여가','여행/숙박'];
  const bad = c.filter(x => T.catToMajor(x) !== '생활비');
  return bad.length === 0 || `오분류: ${bad}`;
});
check('catToMajor 레거시 축약명 → 생활비', () => {
  const bad = ['식비','교통','생활','의료','여가'].filter(x => T.catToMajor(x) !== '생활비');
  return bad.length === 0 || `오분류: ${bad}`;
});
check('catToMajor 고정비', () => eq(T.catToMajor('고정비'), '고정비'));
check('catToMajor 미상 → 생활비 폴백', () => eq(T.catToMajor('없는카테고리'), '생활비'));
check('getCached/setCached 왕복', () => {
  T.setCached('__t', [1,2,3]);
  const g = T.getCached('__t');
  return (g && g.length === 3) || '캐시 왕복 실패';
});
check('getCached 미존재 키 → null', () => eq(T.getCached('__없음'), null));

section('=== 3. 집계 (기존 동작 보존) ===');
check('calcMonthlySummary 생활비/고정비 분리', () => {
  const s = T.calcMonthlySummary(2026, 8, FIX);
  if (s.fixedTotal !== 고정비합) return `fixedTotal ${s.fixedTotal} != ${고정비합}`;
  if (s.livingTotal !== 합계 - 고정비합) return `livingTotal ${s.livingTotal}`;
  return eq(s.total, 합계, 'total');
});
check('calcMonthlySummary 빈 배열', () => {
  const s = T.calcMonthlySummary(2026, 8, []);
  return (s.total === 0 && s.livingTotal === 0 && s.fixedTotal === 0) || JSON.stringify(s);
});
check('calcYearlySummary 12개월 구조', () => {
  const s = T.calcYearlySummary(2026, FIX);
  if (s.months.length !== 12) return `months=${s.months.length}`;
  if (s.months[7].month !== 8) return 'month 인덱스 오류';
  return eq(s.yearTotal, 합계, 'yearTotal');
});
check('calcYearlySummary 생활비+고정비=합계', () => {
  const s = T.calcYearlySummary(2026, FIX);
  return eq(s.yearLiving + s.yearFixed, s.yearTotal, '연간');
});
check('calcYearlyFixedBreakdown 주담대는 이자만', () => {
  const aug = T.calcYearlyFixedBreakdown(2026, FIX).months.find(x => x.month === 8);
  return eq(aug['주담대'], 400000, '주담대(이자)');
});
check('calcYearlyFixedBreakdown 생활비 항목 제외', () => {
  const aug = T.calcYearlyFixedBreakdown(2026, FIX).months.find(x => x.month === 8);
  // '관리비 정산'(주거/생활)이 섞이면 195,000이 된다
  return eq(aug['관리비'], 180000, '관리비');
});
check('calcYearlyFixedBreakdown activeItems는 금액>0만', () => {
  const b = T.calcYearlyFixedBreakdown(2026, FIX);
  return (!b.activeItems.includes('수도요금')) || `미사용 항목 포함: ${b.activeItems}`;
});

section('=== 4. 목록 렌더 (기존 동작 보존) ===');
check('전체 항목 렌더', () => {
  T.renderMonthlyExpenses(FIX, 'date_desc');
  return eq(listRows(), FIX.length, '건수');
});
check('레거시 사용자 남편/아내 → 희/정 변환', () => {
  T.renderMonthlyExpenses(FIX, 'date_desc');
  const t = listText();
  return (!t.includes('남편') && !t.includes('아내')) || '레거시 사용자명 노출';
});
check('고액순 정렬', () => {
  T.renderMonthlyExpenses(FIX, 'amt_desc');
  return eq(D.querySelector('#monthly-expense-list .ei-name').textContent, '주담대');
});
check('저액순 정렬', () => {
  T.renderMonthlyExpenses(FIX, 'amt_asc');
  return eq(D.querySelector('#monthly-expense-list .ei-name').textContent, '옛날기록');
});
check('빈 목록 → 기록 유도 문구', () => {
  T.renderMonthlyExpenses([], 'date_desc');
  return listText().includes('이번 달 지출 내역이 없어요') || listText();
});
check('검색 빈 결과 → 검색 전용 문구', () => {
  T.renderMonthlyExpenses([], 'search');
  const t = listText();
  return (t.includes('검색 결과가 없어요') && !t.includes('이번 달 지출 내역이 없어요')) || t;
});
check('항목명 XSS가 렌더에서 이스케이프됨', () => {
  T.renderMonthlyExpenses([{ ...FIX[0], item:'<img src=x onerror=alert(1)>' }], 'date_desc');
  return D.querySelectorAll('#monthly-expense-list img').length === 0 || 'img 태그가 주입됨';
});
check('고정비 내역이 생활비 동명 항목을 제외', () => {
  T.renderMonthlyFixedBreakdown(FIX);
  const t = D.getElementById('monthly-fixed-breakdown').textContent;
  if (t.includes('195,000')) return '생활비가 고정비에 합산됨';
  return t.includes('180,000') || t.slice(0,120);
});
check('고정비 미결제 항목 표시', () => {
  T.renderMonthlyFixedBreakdown(FIX);
  return D.getElementById('monthly-fixed-breakdown').textContent.includes('미결제') || '미결제 표기 없음';
});

// 홈 고정비는 항목별 목록이 아니라 요약 카드(결제 수 · 남은 예상 · 미결제 목록) — 상세는 월간 탭
const homeFixedText = () => D.getElementById('dash-fixed').textContent.replace(/\s+/g, ' ');
const PREV = [
  { rowIndex:'p1', date:'2026-07-03', item:'도시가스', category:'고정비',    user:'희정', amount:40000, memo:'' },
  { rowIndex:'p2', date:'2026-07-04', item:'수도요금', category:'고정비',    user:'희정', amount:20000, memo:'' },
  { rowIndex:'p3', date:'2026-07-05', item:'도시가스', category:'주거/생활', user:'희',   amount:99999, memo:'' },
  { rowIndex:'p4', date:'2026-07-06', item:'세금',     category:'고정비',    user:'희정', amount:77777, memo:'' },
];
check('홈 고정비 요약: 결제 수 · 남은 예상 · 미결제 목록', () => {
  T.renderHomeDashboard(FIX, PREV, [], 8);
  const t = homeFixedText();
  if (!t.includes('3 / 5 결제')) return '결제 수 ' + t;
  if (!t.includes('남은 예상 60,000원')) return '예상액(생활비 동명 항목 제외) ' + t;
  if (!t.includes('미결제 · 도시가스, 수도요금')) return '미결제 목록 ' + t;
  return true;
});
check('홈 고정비 요약: 세금 예상은 지난달이 아니라 작년 같은 달 기준', () => {
  const LY = [{ rowIndex:'y1', date:'2025-08-10', item:'세금', category:'고정비', user:'희정', amount:50000, memo:'' }];
  const curr = FIX.filter(e => e.item !== '세금');
  T.renderHomeDashboard(curr, PREV, LY, 8);
  return homeFixedText().includes('남은 예상 110,000원') || homeFixedText();   // 도시가스 40,000 + 수도 20,000 + 세금 50,000
});
check('홈 고정비 요약: 모두 결제 시 완료 문구, 기준 없으면 예상 줄 생략', () => {
  const all = T.MONTHLY_FIXED_ITEMS.map((n, i) => ({ rowIndex:'f'+i, date:'2026-08-01', item:n, category:'고정비', user:'희정', amount:1000, memo:'' }));
  T.renderHomeDashboard(all, [], [], 8);
  if (!homeFixedText().includes('모두 기록했어요')) return '완료 문구 ' + homeFixedText();
  T.renderHomeDashboard([], [], [], 8);
  const t = homeFixedText();
  return (!t.includes('남은 예상') && t.includes('0 / 5 결제')) || t;
});
check('제거된 요소(헤더 월 표시 · 준비 중 설정 메뉴)가 남아있지 않음', () => {
  if (D.getElementById('header-month')) return '#header-month 잔존';
  if (D.getElementById('manage-categories-btn')) return '#manage-categories-btn 잔존';
  return true;
});

section('=== 5. 사용자 분리 막대 ===');
check('공동(희정) 포함해 월 총액과 일치', () => {
  T.renderMonthlyUserSplit(FIX);
  const h = num(D.getElementById('split-hee-label').textContent);
  const j = num(D.getElementById('split-jung-label').textContent);
  const c = num(D.getElementById('split-common-label').textContent);
  if (c !== 공동합) return `공동 ${c} != ${공동합}`;
  return eq(h + j + c, 합계, '막대 합계');
});
check('퍼센트 합 = 100', () => {
  T.renderMonthlyUserSplit(FIX);
  const s = ['split-hee-label','split-jung-label','split-common-label']
    .reduce((a,i) => a + pctOf(D.getElementById(i).textContent), 0);
  return eq(s, 100, '퍼센트 합');
});
check('공동 없는 달은 2분할 유지 + 라벨 숨김', () => {
  const noCommon = FIX.filter(e => e.user !== '희정');
  T.renderMonthlyUserSplit(noCommon);
  if (D.getElementById('split-common-label').style.display !== 'none') return '공동 라벨이 안 숨겨짐';
  const s = pctOf(D.getElementById('split-hee-label').textContent) + pctOf(D.getElementById('split-jung-label').textContent);
  return eq(s, 100, '희+정 퍼센트');
});
check('전액 공동인 달도 100%', () => {
  const only = FIX.filter(e => e.user === '희정');
  T.renderMonthlyUserSplit(only);
  return eq(pctOf(D.getElementById('split-common-label').textContent), 100, '공동 퍼센트');
});
check('지출 0원이면 막대 숨김', () => {
  T.renderMonthlyUserSplit([]);
  return eq(D.getElementById('monthly-user-split').style.display, 'none');
});

section('=== 6. 기록 폼 ===');
check('resetForm 후 세부 카테고리가 유효값', () => {
  window.localStorage.clear(); T.resetForm();
  const v = D.getElementById('expense-subcat').value;
  return (v && v === '식비/주류') || `subcat="${v}" (빈값이면 저장 차단됨)`;
});
check('resetForm 후 저장 가능 상태', () => {
  window.localStorage.clear(); T.resetForm();
  return !!T.effectiveCategory() || 'effectiveCategory가 빈값';
});
check('resetForm이 금액/메모 초기화', () => {
  D.getElementById('expense-amount').value = '999';
  D.getElementById('expense-memo').value = 'x';
  T.resetForm();
  return (!D.getElementById('expense-amount').value && !D.getElementById('expense-memo').value) || '초기화 안 됨';
});
check('고정비 드롭다운 option == FIXED_BREAKDOWN_ITEMS', () => {
  const opts = [...D.querySelectorAll('#expense-item-select option')].map(o => o.value);
  const miss = T.FIXED_BREAKDOWN_ITEMS.filter(w => !opts.includes(w));
  const extra = opts.filter(o => !T.FIXED_BREAKDOWN_ITEMS.includes(o));
  if (miss.length) return `드롭다운 누락: ${miss}`;
  if (extra.length) return `연간표에 없는 옵션: ${extra}`;
  return true;
});
check('모든 고정비 항목이 수정 시 이름 그대로 복원', () => {
  for (const item of T.FIXED_BREAKDOWN_ITEMS) {
    T.fillFormWithExpense({ date:'2026-08-01', item, category:'고정비', user:'희정', amount:10000, memo:'' });
    const got = T.getItemValue();
    if (got !== item) return `"${item}" → "${got}" 로 변질`;
  }
  return true;
});
check('생활비 수정 시 카테고리 복원', () => {
  T.fillFormWithExpense(FIX[0]);
  return eq(D.getElementById('expense-subcat').value, '식비/주류');
});
check('주담대 수정 시 원금/이자 복원', () => {
  T.fillFormWithExpense(FIX[3]);
  const p = T.parseMoney(D.getElementById('mortgage-principal').value);
  const i = T.parseMoney(D.getElementById('mortgage-interest').value);
  if (p !== 800000 || i !== 400000) return `원금 ${p} / 이자 ${i}`;
  return D.getElementById('expense-amount').readOnly || '주담대인데 금액이 편집 가능';
});
check('주담대 아닌 고정비는 금액 편집 가능', () => {
  T.fillFormWithExpense(FIX[2]);
  return !D.getElementById('expense-amount').readOnly || '금액이 readOnly로 잠김';
});
check('생활비 선택 시 항목명은 텍스트 입력', () => {
  T.state.selectedMajorCat = '생활비'; T.updateCategoryForm();
  return D.getElementById('expense-item-select').style.display === 'none' || 'select가 노출됨';
});
check('고정비 선택 시 항목명은 드롭다운', () => {
  T.state.selectedMajorCat = '고정비'; T.updateCategoryForm();
  return D.getElementById('expense-item').style.display === 'none' || '텍스트 입력이 노출됨';
});

section('=== 7. UI 상태 ===');
check('오프라인 배너 토글', () => {
  T.initOfflineBar();
  const bar = D.getElementById('offline-bar');
  Object.defineProperty(window.navigator, 'onLine', { value:false, configurable:true });
  window.dispatchEvent(new window.Event('offline'));
  const on = bar.classList.contains('show');
  Object.defineProperty(window.navigator, 'onLine', { value:true, configurable:true });
  window.dispatchEvent(new window.Event('online'));
  const off = !bar.classList.contains('show');
  return (on && off) || `오프라인시 표시=${on}, 복귀시 숨김=${off}`;
});
check('closeSheetOverlay가 닫힘 애니메이션 적용', () => {
  const ov = D.getElementById('filter-sheet-overlay');
  ov.classList.add('show'); T.closeSheetOverlay('filter-sheet-overlay');
  return ov.classList.contains('closing') || 'closing 미적용';
});
check('스와이프 중복 구현 없음', () =>
  typeof window.setupSwipeToDismiss === 'undefined' || '중복 구현이 남아있음');
check('아이콘 전용 버튼에 aria-label', () => {
  const miss = ['monthly-prev','monthly-next','annual-prev','annual-next']
    .filter(i => !D.getElementById(i)?.getAttribute('aria-label'));
  return miss.length === 0 || `누락: ${miss}`;
});
check('사용자 필터에 희정 칩 존재', () => {
  const v = [...D.querySelectorAll('#fchip-user .filter-chip')].map(c => c.dataset.val);
  return v.includes('희정') || `칩: ${v}`;
});
check('모달 오버레이가 백가드/z스태킹에 모두 등록', () => {
  const src = m[1];
  const layers = (src.match(/LAYERS\s*=\s*\[([\s\S]*?)\]/) || [])[1] || '';
  const zov = (src.match(/Z_OVERLAYS\s*=\s*\[([^\]]*)\]/) || [])[1] || '';
  const modal = ['confirm-overlay','action-sheet-overlay','datepicker-overlay',
                 'filter-sheet-overlay','data-mgmt-overlay','manage-overlay','app-switcher-overlay'];
  const miss = modal.filter(id => !layers.includes(id) || !zov.includes(id));
  return miss.length === 0 || `미등록: ${miss}`;
});

// 이벤트 연결은 DOMContentLoaded 안에 있어 지금까지는 실행되지 않았다. 여기서 한 번 발생시켜
// ① 연결 블록 전체가 예외 없이 끝나는지(삭제된 요소를 참조하는 리스너가 남으면 이후 연결이 전부 끊긴다)
// ② 홈 고정비 요약 카드의 탭 동작을 함께 확인한다. 부팅 후반에 두는 건 다른 시나리오에 리스너가 끼지 않게 하기 위함.
check('DOMContentLoaded 이벤트 연결 블록이 예외 없이 완료', () => {
  const before = errors.length;
  D.dispatchEvent(new window.Event('DOMContentLoaded'));
  return errors.length === before || '\n          ' + errors.slice(before).join('\n          ');
});
check('홈 고정비 요약 탭 → 이번 달 월간 탭으로 이동', () => {
  T.state.monthlyYear = 2020; T.state.monthlyMonth = 1;
  D.getElementById('dash-fixed').click();
  const now = new Date();
  if (!D.getElementById('tab-monthly').classList.contains('active')) return '월간 탭 아님';
  return eq(`${T.state.monthlyYear}-${T.state.monthlyMonth}`, `${now.getFullYear()}-${now.getMonth()+1}`, '월간 기준월');
});

section('=== 8. 최종 ===');
check('전 시나리오 후 누적 에러 0건', () =>
  errors.length === 0 || '\n          ' + errors.join('\n          '));

// ── 5) 결과 ──
const bar = '='.repeat(56);
console.log(`\n${bar}\n  PASS ${pass}   FAIL ${fail}   (대상: ${path.relative(process.cwd(), APP)})\n${bar}`);
if (fail) console.log('실패 항목:\n' + failed.map(f => '  - ' + f).join('\n'));
process.exit(fail ? 1 : 0);
