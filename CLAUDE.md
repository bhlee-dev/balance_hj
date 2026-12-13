# 부부 가계부 (balance_hj) — AI 작업 컨텍스트

**구조**: GitHub Pages (프론트엔드, `index.html` 단일 파일) + Firebase Auth (인증) + Firestore (DB).  
외부 서버 없음. 운영 비용 0원. 저장소는 **public** — 시크릿·ID류 커밋 금지.  
Google Apps Script(`Code.gs`) + Google Sheets는 **백업 전용** (모든 변경사항 실시간 자동 백업 + 필요 시 스마트 동기화로 복구).
집계는 전부 클라이언트에서 수행하며, GAS가 노출하는 엔드포인트는 `addExpense`/`updateExpense`/`deleteExpense`/`smartSync`/`getAllExpenses` 5개뿐이다.

형제 앱: snowball_hj(자산관리, snowball-hj.web.app), trip_hj(여행경비, trip-hj.web.app). 앱 스위처로 상호 이동하며, trip의 "가계부 내보내기"가 이 앱의 `expenses`에 `여행/숙박` 카테고리로 기록함.

---

## ⚠️ 절대 건드리지 말 것 (실수 시 앱 즉시 파손)

### Firebase Config 객체 — 클라이언트 노출은 정상
`index.html`의 `firebaseConfig` 객체(apiKey 포함)는 클라이언트 코드에 공개되어 있으며, 이는 Firebase 표준 방식이다.  
Security Rules로 접근 제어하므로 apiKey 노출 자체는 문제없다.  
config 값 삭제·변경 시 Firebase 연결 자체가 끊김.

### Auth 방식 — PIN + "00" suffix
`submitPin()`(`index.html`에서 검색)에서 사용자가 입력한 PIN 뒤에 `"00"`을 붙여 Firebase 이메일/비밀번호 인증(`hj@ledger.com`)을 수행한다.  
이 suffix 로직을 변경하면 기존 세션이 전부 무효화되어 재로그인 불가. **trip_hj의 가계부 내보내기도 같은 PIN으로 이 앱에 재인증**하므로 두 앱이 함께 깨짐.  
세션은 `browserLocalPersistence`로 유지 — 탭을 닫아도 로그인 상태 유지.

### Firestore 컬렉션명 `'expenses'`
모든 데이터 쿼리·저장·수정·삭제가 `'expenses'` 컬렉션 기준으로 작동한다.  
컬렉션명 오타·변경 시 데이터 접근 불가.  
문서 필드 구조: `{ date, item, category, user, amount, memo, createdAt }` (구버전 문서엔 숫자 `rowIndex` 필드 잔존)

**문서 읽기 스프레드 순서 — 반드시 `{ ...doc.data(), rowIndex: doc.id }`**  
구버전 문서의 레거시 `rowIndex` 필드(숫자)가 `doc.id`를 덮어쓰면 수정은 조용히 실패하고 삭제는 성공 토스트가 뜨는데 실제로는 안 지워진다(유령 기록). 순서를 절대 뒤집지 말 것.

**신규 기록은 `doc()` → `setDoc` 패턴 유지 (`addDoc` 금지)**  
`doc(collection(db,'expenses'))`로 ID를 먼저 만들어 `syncToGoogleSheet({...data, docId: ref.id})`에 전달해야 시트 H열에 docId가 들어간다. docId 없는 백업 행은 동기화 진단이 비교하지 못해 시트에 중복 행이 누적된다.

### Firestore 쓰기는 `await` 금지 — 대신 `.catch`가 실패를 보여야 함
오프라인 퍼시스턴스가 켜져 있어(`initializeFirestore` + `persistentLocalCache`) 오프라인에서는
`setDoc`/`updateDoc`/`deleteDoc`의 프로미스가 **온라인 복귀까지 resolve되지 않는다**.
`await`로 바꾸면 저장 버튼이 무한 로딩에 걸린다.
낙관적 UI를 유지하되 `.catch`에서 `setBtnError`/실패 토스트를 띄우고, `_saveSeq`/`_failedSaveSeq`로
실패한 시도의 `resetForm()`을 취소해 입력을 보존한다. `.catch`를 `console.error`만 하도록
되돌리면 쓰기가 거부돼도 "기록이 추가되었습니다"가 뜨는 유령 기록 문제가 재발한다.

### 캐시 무효화는 3종 세트
저장·삭제 후 `state.cache`(30초 TTL), `_allExpensesCache`(검색), `state._annualRawData`(연간 원본,
**TTL 없음**)를 모두 비워야 한다. 마지막 것을 빠뜨리면 고정비 수정 후 연간 세금 팝업이
수정 전 값을 계속 보여준다.

### GAS 백업 Content-Type — `text/plain`
`syncToGoogleSheet()`의 fetch 헤더는 `'Content-Type': 'text/plain'` 유지.  
GAS는 `application/json` POST를 보안상 차단하므로, `application/json`으로 변경하면 백업이 막힘.  
앱 자체(Firestore)는 동작하지만 Google Sheets 백업 데이터가 소실됨.

### GAS 인증 — Firebase ID 토큰 검증 (accounts:lookup)
프론트는 요청에 Firebase ID 토큰을 담아 보내고, GAS `doPost`는 `identitytoolkit accounts:lookup`으로 검증한다 (v9에서 구버전 PIN 검증 대체).  
- **tokeninfo 엔드포인트는 Firebase 토큰 검증 불가** — accounts:lookup 방식 유지  
- 공유 시크릿 방식으로 되돌리지 말 것 (public repo라 노출됨)

### Spreadsheet ID — Config.gs 분리 (public repo)
ID는 `Config.gs`(**gitignored**, GAS에만 push)의 `SPREADSHEET_ID_FALLBACK` + Script Properties에만 존재.  
`getSpreadsheetId()`는 PropertiesService → Config.gs 폴백 순. ID를 Code.gs나 커밋 파일에 쓰지 말 것.

### 코드 변경 후에는 `npm test`
`test/regression.js`가 `index.html`의 module 스크립트를 그대로 실행해 검증한다(64개 항목).
집계·목록 렌더·사용자 분리 막대·기록 폼·오버레이 등록·XSS 이스케이프를 덮는다.
**앱을 고쳤으면 커밋 전에 돌릴 것.** 실패는 대부분 진짜 회귀다.
수정 전 버전과 대조하려면 `node test/regression.js <옛-index.html>`.

`test/**`, `package.json`, `package-lock.json`은 `.claspignore`에 등록돼 있다 — 빼면 GAS가 깨진다.

### .claspignore — clasp push 전 반드시 확인
sw.js/manifest.json/icons/html이 GAS에 push되면 top-level `self` 참조로 **백엔드 전체가 깨짐** (실제 사고 이력).  
GAS 수정 전에는 `clasp pull`로 배포본과 로컬 일치를 먼저 확인할 것 (과거 불일치 사고).  
재배포는 `clasp deploy -i <기존배포ID>` — URL 유지 필수.

---

## CSS 시스템 (`index.html` `:root` 블록)

모든 타이포그래피는 CSS 변수 사용. 하드코딩 `px` 값 추가 금지.

| 변수 | 용도 |
|---|---|
| `--text-hero` ~ `--text-micro` | 6단계 폰트 크기 |
| `--fw-bold` ~ `--fw-regular` | 4단계 굵기 |
| `--ls-tight` ~ `--ls-wider` | 자간 |
| `--bg`, `--surface-1/2/3` | 배경·카드 색 |
| `--accent` | 강조색 (단색, 그라디언트 없음) |

**예외1**: `.summary-card-amount`는 3열 고밀도 레이아웃 특성상 `clamp(13px, 3.8vw, 22px)` 직접 사용.  
CSS 토큰(`--text-h1` 등)으로 되돌리면 375px 화면에서 금액 줄바꿈 재발. 건드리지 말 것.

**예외2 — Active State 하드코딩**:  
- Segmented Control(`.seg-btn.active`): `background:#FFFFFF; color:#121212` (CSS 변수 아님)  
- Chip 버튼(`.quick-pill.active` / `.filter-chip.active`): `border:1px solid rgba(255,255,255,0.5); background:rgba(255,255,255,0.10); color:#FFFFFF`

---

## UX 원칙

- **FAB(플로팅 버튼) 없음**: 입력은 하단 탭의 `기록` 탭으로만 접근.
- **헤더 제목은 `가계부` 고정**: 탭(월간/연간/기록)이나 수정 모드에 따라 제목을 바꾸지 않는다. 현재 위치는 하단 탭, 수정 중 여부는 `edit-banner`로 표시. trip_hj(`여행`)·snowball_hj(`우상향`)와 동작 통일 — `showTab`/`fillFormWithExpense` 등에서 `#header-title`을 다시 쓰지 말 것.
- **홈 고정비는 요약 카드 1장**: 항목별 목록(결제/미결제·예상액)은 월간 탭 `이번 달 고정비 내역`에만 둔다. 홈 `#dash-fixed`는 `N / 5 결제 · 남은 예상 · 미결제 목록`만 보여주고 탭하면 이번 달 월간으로 이동. 결제 판정은 월간과 같은 기준(`category==='고정비'` + `item.includes`)을 쓸 것 — 어긋나면 탭해서 넘어간 화면과 숫자가 다르다. 헤더에 월 표시(`#header-month`)를 다시 넣지 말 것(홈 카드·월간 상단과 3중 반복).
- **카테고리 통합**: 고정비(관리비·가스비 등)는 별도 폼 없이 기록 탭 분류 세그먼트 `고정비` 선택 후 항목 드롭다운으로 입력.
- **항상 다크모드**: 라이트 모드 분기 없음.
- **사용자 식별자**: `'희'`(남편), `'정'`(아내), `'희정'`(공동비 전용, 고정비에만 사용). 구버전 DB 레코드에 `'남편'`/`'아내'` 잔존 — 프론트에서 자동 호환 처리. 신규 코드에 `'남편'`/`'아내'` 하드코딩 금지.
- **스와이프 닫기는 `initSheetGestures()` 단일 구현**: 모든 바텀시트의 아래로-스와이프 닫기는 이 함수의 `[시트id, 오버레이id, 닫기함수]` 목록 하나로만 처리한다. 신규 시트는 `LAYERS`·`Z_OVERLAYS`와 **함께** 이 목록에도 등록할 것. 과거 파일 끝에 별도 구현(`setupSwipeToDismiss`)을 덧붙였다가 핸들러가 이중으로 걸리고, 모듈 스코프 밖이라 닫기 함수 호출이 항상 실패한 사고가 있었다.
- **시트 z-index 동적 스태킹** (trip_hj와 동일 패턴, 세 앱 통일): `initBackGuard()`의 MutationObserver가 오버레이 `.show` 변화를 감지해 `manageZ()`로 **열린 순서대로 z-index(`350+seq`)를 부여** — 늦게 연 오버레이가 항상 위(DOM 순서·CSS 정적 z-index 무관). 다른 시트 위에 겹쳐 떠도 가려지지 않게 하는 근본책. `Z_OVERLAYS` 목록(모달 오버레이만, `monthly-search-wrap` 같은 인라인 요소 제외)으로 관리하며, 호출부(`classList.add('show')`)는 그대로 두고 중앙에서 처리. 신규 모달 오버레이 추가 시 `LAYERS`와 `Z_OVERLAYS`에 함께 등록할 것.
- **상태바는 `default`(불투명) — 세 앱 공통, `black-translucent`로 되돌리지 말 것** (v1.3.1): v9에서 translucent로 바꿨더니, iOS가 상태바 아래로 '흐림+어둡게' 그라데이션을 상태바보다 약 33pt 더 길게 덮어 헤더 `가계부 v…`·톱니가 뿌옇게 번졌다(실기기 캡처 실측: 제목 글자 경계 대비 170, `default`인 우상향 222). 같은 캡처에서 하단 알약 탭은 화면 바닥에서 **112pt** 떠 있었다 — CSS 설계값은 `16px + 홈 인디케이터 34` = 50pt이고, 차이 62pt가 정확히 상태바 높이다. translucent에서 화면 높이 단위와 실제 그려지는 영역이 상태바만큼 어긋나는 iOS 동작으로 보인다(WebKit 버그 301994). `default`인 우상향 알약은 설계값 그대로(16pt) 앉아 있다.
  - iOS는 이 값을 **홈 화면에 추가하는 시점에 저장**한다(WebKit 버그 316008). 바꾼 뒤엔 아이콘을 지우고 Safari에서 다시 추가해야 반영된다 — 홈 화면 앱은 저장소가 따로라 재추가 후 PIN을 다시 입력한다.
  - 헤더·오프라인 배너의 `env(safe-area-inset-top)` 계산은 그대로 둔다: `default`에선 0이라 우상향과 같은 54px 헤더가 되고, 재추가 전(옛 설정)엔 상태바를 피한다. `#app-header.with-offline{top:40px}`도 inset 0일 때 배너 높이와 맞는다.
  - `viewport-fit=cover`는 유지 — 하단 탭·시트가 `env(safe-area-inset-bottom)`을 쓴다.

---

## 릴리스 버전 규칙

버전 문자열은 **세 곳을 항상 함께** 올린다 (현재 `v1.3.1`):

| 위치 | 값 |
|---|---|
| `index.html` `#header-version` | `v1.3.1` |
| `index.html` 설정 시트 "버전 정보" | `v1.3.1` |
| `sw.js` `const CACHE` | `balance-v1.3.1` |

`sw.js`의 `CACHE`를 안 올리면 서비스워커가 CDN·폰트를 cache-first로 영구 고정하므로
Firebase SDK 버전을 바꿔도 기존 설치에 반영되지 않는다.

---

## 트러블슈팅

| 증상 | 원인 | 조치 |
|---|---|---|
| PIN 입력해도 로그인 안 됨 | Firebase Auth 비밀번호 불일치 또는 네트워크 오류 | 브라우저 콘솔에서 Firebase Auth 오류 코드 확인 |
| 데이터 불러오지 못했어요 | Firestore 연결 실패 또는 오프라인 캐시 만료 | Firebase Console → Firestore 접속 가능 여부 확인 |
| 시트 백업이 지연되거나 실패함 | 일시적 네트워크 오류 | 헤더 **기어 아이콘**(`#header-manage`) → 설정 시트 → **백업 동기화 진단** → **동기화 진단하기** → 동기화 실행 (smartSync가 수동으로 강제 동기화 수행) |
| 시트 백업이 계속 실패 | GAS 배포본이 구버전이거나 authorizeOnce 미승인 | `clasp pull`로 배포본 확인, GAS 편집기 실행 로그 확인 |
| GitHub Pages 반영 안 됨 | `main` 브랜치에 푸시 안 됨 | `git push origin main` 후 1~2분 대기 |
