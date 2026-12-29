# MoldGuard PoC — 결로·곰팡이 대응 3단계 알림 시연 웹앱

온습도·이슬점 기반 1차 절전 게이트 → 허스키렌즈 비전 검증 → 서보 모형 1차 청소 → 사후 관리 경고를 **Web Serial API**로 연동하는 시연용 프로토타입입니다.

## 파일 구성
- [index.html](index.html) — 메인 웹앱 UI (7개 필수 구성 요소 포함)
- [styles.css](styles.css) — 반응형 UI 및 애니메이션 스타일
- [app.js](app.js) — Magnus 이슬점 계산, 상태머신, 중복 방지, Web Serial 통신, 시뮬레이터
- [arduino/condensation_mold_poc.ino](arduino/condensation_mold_poc.ino) — 아두이노 참고 스케치

## 실행 방법 (중요: Web Serial API 보안 조건)
Chrome / Edge의 Web Serial API는 `file://` 대신 **`http://localhost` 또는 HTTPS** 환경에서만 동작합니다.  
(단, 시연 시뮬레이터는 별도 서버 없이 `index.html`만 열어도 작동합니다.)

```powershell
# 이 폴더에서 간이 로컬 서버 실행 (Python 3)
python -m http.server 8000
```
실행 후 브라우저에서 `http://localhost:8000`으로 접속하세요.

## 시연 빠른 순서 (하드웨어 없이 발표할 때)
1. 상단 **`시연 시뮬레이터`** 버튼 클릭
2. **`곰팡이 1→2→3단계`** 또는 **`결로 1→2→3단계`** 버튼으로 자동 타임라인 시연
3. **`중복 패킷 테스트`** 버튼으로 동일 `ep`/`stage` 중복 알림 억제 확인
4. **`파싱 오류 테스트`** 버튼으로 JSON 깨짐 시 앱 무중단·오류 카운트 동작 확인
5. **`시뮬 슬라이더`**에서 표면 온도(`T_s`)를 이슬점(`T_d`) 아래로 내려 결로 조건 진입 확인

## 안전 고지
본 프로젝트는 **의료 진단·치료 기기가 아닌 시연용 PoC**입니다. 실제 곰팡이를 마른 솔로 털면 포자가 비산해 호흡기 자극이 커질 수 있으므로, 실사용에서는 습식 제거·보호구 착용·환기 및 단열/누수 점검이 필수입니다.
