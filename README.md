# 듀오톤 레이어이름 도구

Figma 페이지의 레이어 이름을 듀오톤 사내 그라운드룰에 맞게 자동으로 정리해주는 플러그인입니다.

---

## 디자이너를 위한 안내

### 이 플러그인이 무엇을 해주나요?

레이어 이름이 들쭉날쭉하거나 룰에서 벗어났을 때, **AI가 보조해서** 한 번에 정리할 수 있도록 도와줍니다.

크게 세 가지 작업을 할 수 있습니다:

1. **이름 검사** — 페이지를 둘러보고 그라운드룰에서 벗어난 레이어를 찾아냅니다 (예: 대문자, 잘못된 구분자).
2. **글자 정리** — 텍스트 레이어를 의미에 맞는 이름(`headline-text`, `title-text`, `sub-text` 등)으로 정리합니다.
3. **프레임 정리** — 선택한 프레임/그룹을 구조에 맞는 이름(`section`, `container`, `area`, `list`, `asset`, `text_group`)으로 정리합니다.

### 사용 방법 (간단 흐름)

플러그인 창의 **정리** 탭에서 위에서 아래로 순서대로:

1. **이름 검사** → "검사 시작" 클릭
   - 페이지를 둘러보고 룰에서 벗어난 항목을 표로 보여줍니다.
   - 자동으로 고칠 수 있는 항목은 체크박스로 선택해서 한 번에 적용할 수 있습니다.

2. **글자 정리** → "정리 시작" 클릭
   - 텍스트 레이어를 AI가 분류해 새 이름을 제안합니다.
   - 표에서 원하지 않는 항목은 체크 해제 후 적용.

3. **프레임 정리** → 먼저 **Figma에서 프레임/그룹을 선택한 뒤** "정리 시작" 클릭
   - 선택한 프레임의 모든 하위 구조를 함께 정리합니다.
   - 같은 부모 안에 같은 종류가 여러 개면 `area_01`, `area_02` 처럼 번호를 붙여줍니다.

### 적용 전후 확인 / 되돌리기

- **적용 전**에 표에서 항목 하나하나 체크박스로 확인할 수 있습니다. 의심스러우면 체크 해제하면 그 항목은 적용되지 않습니다.
- **적용 후**에는 Figma의 기본 **Ctrl + Z (Cmd + Z)** 단축키로 한 번에 되돌릴 수 있습니다.
- 한 번 적용한 단계의 카드는 색이 옅어져서 진행 상황을 알 수 있어요.

### 작은 도움말

- **AI 서버**가 잠시 꺼져 있거나 네트워크가 불안정하면 정리가 동작하지 않습니다. 현재 상태 박스에 "AI 서버에 연결할 수 없어요" 같은 안내가 뜨면 잠시 후 다시 시도하거나 IT 담당자에게 문의해 주세요.
- 같은 페이지를 다시 정리하면 이전에 본 결과를 기억하고 있어서 훨씬 빠릅니다.
- 페이지마다 사용 통계가 사내 서버에 익명으로 기록될 수 있어요 (켜고 끄는 건 **사용 기록** 탭에서 조정).

### 처음 한 번만: hosts 설정

플러그인이 사내 AI 서버에 연결하려면 본인 PC의 hosts 파일에 한 줄을 추가해야 합니다. (사내 네트워크 특성상 필요한 작업으로, PC마다 한 번만 해두면 됩니다.)

IT 담당자가 셋업해 드리거나, 직접 하시려면 [docs/NAS_SETUP.md](docs/NAS_SETUP.md#6-디자이너-pc-hosts-설정)의 "디자이너 PC hosts 설정" 항목을 참고해 주세요.

---

## 관리자·개발자를 위한 안내

### 토폴로지

```
[디자이너 PC × N]
        │
        ├──HTTPS──▶ https://<사내-NAS-도메인>:<AI-PORT> ──▶ [사내 GPU PC] Ollama(11434)
        │            (DSM 역방향 프록시 + Let's Encrypt 인증서)
        │
        └──HTTPS──▶ https://<사내-NAS-도메인>:<TELE-PORT> ──▶ [NAS Container] Node+Express+SQLite(3001)
                                                              사용 이벤트 영구 누적 + 통계 대시보드
```

- 실제 도메인/IP/포트 같은 사내 환경 값은 GitHub에 공개되지 않도록 [src/local-config.ts](src/local-config.ts)(gitignored)에 분리되어 있습니다. 본 저장소를 clone한 후 [src/local-config.example.ts](src/local-config.example.ts)를 `local-config.ts`로 복사해 본인 사내 값으로 채워주세요.
- 사내 라우터에서 hairpin NAT를 지원하지 않거나 외부 포트가 닫혀 있다면, 각 디자이너 PC의 `hosts` 파일에 사내 NAS 도메인을 내부 IP로 매핑해야 합니다. 절차는 [docs/NAS_SETUP.md](docs/NAS_SETUP.md#6-디자이너-pc-hosts-설정)의 "디자이너 PC hosts 설정" 참고.
- AI PC의 Ollama는 `OLLAMA_HOST=0.0.0.0:11434` + `OLLAMA_ORIGINS=*` + 방화벽 11434 인바운드 허용 필요.
- 자세한 NAS 셋업 절차: [docs/NAS_SETUP.md](docs/NAS_SETUP.md) (도메인/IP는 본인 사내 값으로 치환해서 읽기)

### 기술 스택

| 항목 | 선택 |
|---|---|
| 빌드 | `@create-figma-plugin/build` (esbuild) |
| 언어 | TypeScript |
| UI | Preact + `@create-figma-plugin/ui` |
| AI | Ollama 로컬 LLM (`exaone3.5:7.8b` 기본, OpenAI 호환 chat completions) |
| 영구 저장 | `figma.clientStorage` (캐시·텔레메트리·룰·AI 설정) |
| 텔레메트리 | NAS Container Manager(Node+Express+SQLite, 포트 3001) |

### 프로젝트 구조

```
src/
├── main.ts              # 메인 스레드: figma.* API, 룰 검사, AI 호출, 이름 적용
├── ui.tsx               # UI 스레드: 탭, 카드, 체크박스 표
├── ai.ts                # Ollama 클라이언트 (텍스트 분류, 구조 분류)
├── rules/               # 결정론 룰 (case, text-suffix, hierarchy, separator)
├── tree.ts              # 레이어 트리 추출
├── telemetry.ts         # NAS webhook 전송
├── default-rules.ts     # 기본 그라운드룰(§4 Naming_Rules) 텍스트
├── local-config.ts      # 사내 endpoint (gitignored)
├── local-config.example.ts  # clone 후 복사해서 사용할 템플릿
└── types.ts             # 공유 타입
docs/
└── NAS_SETUP.md         # NAS 텔레메트리 셋업 가이드
toNAS/                   # NAS Container 업로드 파일 (server.js, docker-compose.yml, package.json)
└── public/              # 통계 대시보드 정적 자산 (index.html, chart.min.js)
```

### clone 후 첫 설정

```bash
# 1) 의존성 설치
npm install

# 2) 사내 endpoint 분리 파일 생성 (gitignored)
cp src/local-config.example.ts src/local-config.ts
# 그 다음 src/local-config.ts를 열어 본인 사내 NAS·AI 서버 주소로 수정

# 3) 빌드
npm run build
```

### 개발 스크립트

```bash
npm run build    # 타입 체크 + 프로덕션 번들
npm run watch    # 파일 변경 감지 → 자동 재빌드
npm run lint     # ESLint
npm run format   # Prettier
```

### Figma에 plugin 등록

1. `npm run build` 실행 → `manifest.json`과 `build/` 생성
2. Figma 데스크탑 ▸ Quick Actions (`Ctrl/Cmd + /`) → `Import plugin from manifest…`
3. 생성된 `manifest.json` 선택

### 두 스레드 통신 패턴

```
UI 스레드                          메인 스레드
─────────                          ──────────
emit('NAME', data)       ────────▶ on('NAME', handler)
                                    ↓ figma.* API 처리
on('NAME_RESULT', h)     ◀──────── emit('NAME_RESULT', data)
```

양방향 모두 `@create-figma-plugin/utilities`의 `emit` / `on` 짝으로 통신합니다. `figma.ui.postMessage(...)`를 직접 호출하면 UI 쪽 `on()`이 받지 못합니다(utilities는 배열 형식 메시지만 인식).

### 디버깅

- `Ctrl/Cmd + /` → `Show/Hide Console`로 메인 스레드 콘솔을 엽니다.
- 메인 스레드(`main.ts`)와 UI 스레드(`ui.tsx`)의 콘솔은 별개입니다.
- 모든 핸들러는 시작 시 `busy(label)`, 종료 시 `ready()`를 emit해 UI 상단에 진행 상태를 표시합니다.

### 보안·인프라 메모

- 사내 endpoint(NAS·AI 서버 주소)는 [src/local-config.ts](src/local-config.ts)에 두고 `.gitignore`로 보호됩니다.
- Figma plugin iframe은 HTTPS context이므로 사설망 HTTP 호출은 Mixed Content로 차단됩니다 → DSM 역방향 프록시 + Let's Encrypt가 정답.
- 원격 AI PC에서 Ollama의 `OLLAMA_ORIGINS` 설정이 누락되면 OPTIONS preflight가 403으로 거부됩니다 — 시스템 환경변수 + 프로세스 재시작 필요.

### 사용 통계 확인

NAS의 telemetry 컨테이너가 통계 **웹 대시보드**를 함께 제공합니다. 브라우저에서:

```
https://<사내-NAS-도메인>:<TELE-PORT>/
```

→ KPI 4개(총 이벤트·활성 사용자·AI 캐시 효율·마지막 이벤트 시각), 일별 사용량 line chart, 사용자 TOP 10, 룰 위반 TOP, 캐시 효율 추이, 최근 100건 raw. 기간 드롭다운 7/30/90/365일, 인증 없음(사내망 한정).

자동화·외부 도구 연동용 API endpoint(`/api/summary`, `/api/daily`, `/api/users`, `/api/rules`, `/api/cache`) 목록과 재배포 절차는 [docs/NAS_SETUP.md](docs/NAS_SETUP.md#6-사용-통계-대시보드-웹)의 "§6 사용 통계 대시보드" 참고. SQL로 직접 쿼리하려면 같은 문서의 §5(통계 쿼리 예시).

### 참고 자료

- [Create Figma Plugin 문서](https://yuanqing.github.io/create-figma-plugin/)
- [Figma Plugin API 문서](https://figma.com/plugin-docs/)
- [docs/NAS_SETUP.md](docs/NAS_SETUP.md) — NAS 텔레메트리 셋업 단계별
