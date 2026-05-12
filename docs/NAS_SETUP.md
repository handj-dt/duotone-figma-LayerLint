# NAS 텔레메트리 수신기 셋업 (단계 9-4)

LayerLint 사용 이벤트(룰 분석/AI 분류/적용 등)를 Synology NAS의 webhook 수신기에 모아 사내 사용 패턴을 추적합니다.

---

## 토폴로지

```
[Figma plugin (디자이너 PC)] ──POST /events──▶ [Synology NAS: webhook 수신기 + SQLite]
                                                       │
                                                       └──▶ (선택) Grafana 등 시각화
```

---

## 1. Container Manager에 수신기 컨테이너 띄우기

### A. 프로젝트 폴더 구조 (NAS 안 임의 경로, 예: `/volume1/docker/layerlint-telemetry/`)

```
layerlint-telemetry/
├── docker-compose.yml
├── server.js
└── package.json
```

### B. `package.json`

```json
{
  "name": "layerlint-telemetry",
  "version": "1.0.0",
  "main": "server.js",
  "dependencies": {
    "express": "^4.18.2",
    "better-sqlite3": "^11.0.0"
  }
}
```

### C. `server.js`

```js
const express = require('express')
const Database = require('better-sqlite3')

const db = new Database('/data/events.db')
db.exec(`
  CREATE TABLE IF NOT EXISTS events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ts INTEGER NOT NULL,
    user TEXT,
    fileKey TEXT,
    pageName TEXT,
    event TEXT NOT NULL,
    model TEXT,
    data TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_events_ts ON events(ts);
  CREATE INDEX IF NOT EXISTS idx_events_event ON events(event);
`)

const app = express()

// CORS + Private Network Access (PNA) — 모든 요청보다 먼저 실행되어 OPTIONS preflight도 직접 처리.
// cors() 패키지를 함께 쓰면 cors가 OPTIONS를 먼저 응답해 PNA 헤더가 빠짐 → Figma가 사설망 호출 차단.
app.use((req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin', '*')
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type')
  res.setHeader('Access-Control-Allow-Private-Network', 'true')
  if (req.method === 'OPTIONS') return res.sendStatus(204)
  next()
})

app.use(express.json({ limit: '256kb' }))

app.post('/events', (req, res) => {
  try {
    const { ts, user, fileKey, pageName, event, model, data } = req.body ?? {}
    if (!ts || !event) return res.status(400).json({ error: 'ts and event required' })
    db.prepare(
      'INSERT INTO events (ts, user, fileKey, pageName, event, model, data) VALUES (?, ?, ?, ?, ?, ?, ?)',
    ).run(
      ts,
      user ?? null,
      fileKey ?? null,
      pageName ?? null,
      event,
      model ?? null,
      JSON.stringify(data ?? {}),
    )
    res.json({ ok: true })
  } catch (e) {
    console.error(e)
    res.status(500).json({ error: String(e) })
  }
})

app.get('/events/recent', (req, res) => {
  const rows = db.prepare('SELECT * FROM events ORDER BY ts DESC LIMIT 100').all()
  res.json(rows)
})

app.get('/health', (_req, res) => res.json({ ok: true }))

const port = Number(process.env.PORT ?? 3001)
app.listen(port, '0.0.0.0', () => console.log(`LayerLint telemetry on :${port}`))
```

### D. `docker-compose.yml`

```yaml
services:
  layerlint-telemetry:
    image: node:20
    container_name: layerlint-telemetry
    working_dir: /app
    # Synology Container Manager는 상대 경로(./)에서 'bind mount failed' 발생.
    # 절대 경로 사용. 본인 경로가 다르면 두 줄을 그 경로로 수정.
    volumes:
      - /volume1/docker/layerlint-telemetry:/app
      - /volume1/docker/layerlint-telemetry/data:/data
    command: sh -c "npm install --omit=dev && node server.js"
    ports:
      - "3001:3001"
    restart: unless-stopped
```

> **주의**: `data` 폴더가 미리 없으면 마운트가 실패할 수 있으니 SSH로 한 번 생성해 둡니다:
> ```bash
> sudo mkdir -p /volume1/docker/layerlint-telemetry/data
> sudo chown -R 1000:1000 /volume1/docker/layerlint-telemetry/data
> ```

### E. 실행

Container Manager → 프로젝트 → 새 프로젝트 → 위 `docker-compose.yml` 경로 지정 → 빌드/실행.

또는 SSH:
```bash
cd /volume1/docker/layerlint-telemetry
sudo docker compose up -d
```

---

## 2. 동작 확인

NAS와 같은 네트워크 PC에서:

```powershell
# NAS_IP는 시놀로지 NAS의 사내 IP (예: 192.168.1.100)
Invoke-RestMethod -Uri "http://<NAS_IP>:3001/health"
# → { ok: true }

$body = @{ ts = [int][double]::Parse((Get-Date -UFormat %s)); event = 'test'; data = @{ hello = 'world' } } | ConvertTo-Json
Invoke-RestMethod -Uri "http://<NAS_IP>:3001/events" -Method Post -ContentType 'application/json' -Body $body
# → { ok: true }

Invoke-RestMethod -Uri "http://<NAS_IP>:3001/events/recent"
# → 방금 넣은 이벤트 보임
```

---

## 3. plugin 측 설정

### A. manifest 화이트리스트 추가

[package.json](../package.json)의 `figma-plugin.networkAccess.allowedDomains`에 NAS URL 추가:

```json
"networkAccess": {
  "allowedDomains": [
    "http://localhost:11434",
    "http://<NAS_IP>:3001"
  ],
  "reasoning": "..."
}
```

`npm run build` 후 Figma에서 **Import plugin from manifest** 재실행 필요 (manifest 변경).

### B. plugin UI 설정

플러그인 실행 후 아래 텔레메트리 섹션에서:
1. **NAS URL** 입력: `http://<NAS_IP>:3001/events`
2. **텔레메트리 활성화** 토글 ON
3. **저장** 클릭

`figma.clientStorage`에 저장되어 다음 실행에도 유지됩니다.

---

## 4. 검증

1. 플러그인에서 룰 분석 / AI 분류 / 적용 실행
2. NAS의 `http://<NAS_IP>:3001/events/recent` 응답에 이벤트가 누적되는지 확인

---

## 5. 통계 쿼리 예시 (SQLite)

NAS SSH로 SQLite 접근:
```bash
sudo docker exec -it layerlint-telemetry sh -c "apk add sqlite && sqlite3 /data/events.db"
```

```sql
-- 일별 이벤트 수
SELECT date(ts/1000, 'unixepoch', 'localtime') AS day, event, COUNT(*) AS n
FROM events
GROUP BY day, event
ORDER BY day DESC;

-- 가장 활발한 사용자
SELECT user, COUNT(*) AS n FROM events GROUP BY user ORDER BY n DESC LIMIT 10;

-- AI 호출 / 캐시 hit 비율 (aiTextClassify 이벤트에서 data JSON 파싱)
SELECT
  SUM(json_extract(data, '$.aiCalls')) AS ai_calls,
  SUM(json_extract(data, '$.cacheHits')) AS cache_hits
FROM events WHERE event = 'aiTextClassify';
```

---

## 6. 사용 통계 대시보드 (웹)

§5의 SQL 쿼리를 매번 실행할 필요 없이, NAS 컨테이너가 직접 제공하는 웹 대시보드를 통해 볼 수 있습니다.

### 접속

```
https://<사내-NAS-도메인>:<TELE-PORT>/
```

브라우저 한 번이면 끝, 별도 앱·인증 없음. 상단 기간 드롭다운으로 7일·30일·90일·1년 전환.

### 페이지 구성

1. 상단 KPI 카드 4개 — 총 이벤트 / 활성 사용자(30일) / AI 캐시 효율(누적) / 마지막 이벤트 시각
2. 일별 사용량 line chart — 이벤트 4종(이름 검사·글자 정리·프레임 정리·적용) 분리
3. 사용자별 활동 TOP 10 표
4. 가장 많이 위반된 룰 가로 막대 차트
5. AI 캐시 효율 추이 — 효율 % + AI 호출·캐시 히트 건수 dual axis
6. 최근 이벤트 100건 raw 표 (펼치기)

### 인증

현재 없음. 사내망 한정 + DSM 역방향 프록시 안이라 외부 접근 불가. 외부 노출이 필요해지면 DSM 인증 연동 또는 nginx basic auth로 보강 가능.

### 재배포 (server.js 또는 public/ 수정 시)

`toNAS/` 폴더 전체를 NAS의 `/volume1/docker/layerlint-telemetry/`로 복사한 뒤:

```bash
sudo docker compose -f /volume1/docker/layerlint-telemetry/docker-compose.yml restart layerlint-telemetry
```

`node_modules`는 볼륨에 유지되므로 `package.json` 미변경 시 재설치 없이 즉시 재기동.

### API endpoints (자동화·외부 도구 연동용)

| Path | 응답 |
|---|---|
| `GET /` | 대시보드 HTML |
| `GET /api/summary` | KPI 4종 |
| `GET /api/daily?days=30` | 일별 이벤트 카운트 (event별 pivot) |
| `GET /api/users?days=30&limit=10` | 사용자별 활동 TOP N |
| `GET /api/rules` | 룰별 위반 누적 |
| `GET /api/cache?days=30` | 일별 AI 캐시 효율 |
| `GET /events/recent?limit=100` | 최근 raw 이벤트 |

---

## 7. 디자이너 PC hosts 설정

사내 NAS 도메인(`<사내-NAS-도메인>`)이 DDNS로는 공인 IP를 가리키지만, 사내 라우터에서 hairpin NAT를 안 받거나 외부 포트가 닫혀 있는 환경에서는 디자이너 PC가 사내 IP로 직접 도달하도록 `hosts` 파일에 한 줄을 추가해야 합니다.

> 사내 NAS의 LAN IP(`<NAS_LAN_IP>`)와 도메인(`<사내-NAS-도메인>`)은 사내 onboarding 문서에서 확인하세요. 본 저장소에는 노출되지 않습니다.

이 작업은 PC마다 **1회만** 필요합니다. 이후 plugin 업데이트·일상 사용에는 추가 작업 없습니다.

### macOS

**옵션 A — Terminal 한 줄 (권장)**

`Cmd+Space` → "terminal" → Enter로 Terminal을 열고, 아래 한 줄을 그대로 복사·붙여넣고 Enter:

```bash
sudo bash -c 'grep -q <사내-NAS-도메인> /etc/hosts || echo "<NAS_LAN_IP> <사내-NAS-도메인>" >> /etc/hosts; dscacheutil -flushcache; killall -HUP mDNSResponder 2>/dev/null'
```

macOS 비밀번호 입력 후 다음 줄에 프롬프트(`$`)가 다시 뜨면 성공.

> IT 담당자가 `<NAS_LAN_IP>` · `<사내-NAS-도메인>` 두 자리만 실 값으로 치환해서 사내 onboarding 문서·Slack에 박아두고 디자이너가 복붙하는 방식이 가장 단순합니다.

이 방식의 장점: 파일을 디스크에 만들지 않으므로 macOS Gatekeeper(unidentified developer 차단)·quarantine·`chmod +x` 모두 무관. 멱등(이미 hosts에 있으면 수정 스킵, 캐시만 비움).

**옵션 B — 수동 편집**

```bash
# nano로 hosts 열기
sudo nano /etc/hosts
# → 맨 아래에 한 줄 추가: <NAS_LAN_IP> <사내-NAS-도메인>
# → Ctrl+O 저장, Ctrl+X 종료

# DNS 캐시 비우기
sudo dscacheutil -flushcache
sudo killall -HUP mDNSResponder
```

**검증** (옵션 A·B 공통):

```bash
dscacheutil -q host -a name <사내-NAS-도메인>
# → ip_address: <NAS_LAN_IP> 줄이 보이면 정상
# (nslookup·dig는 DNS 서버에 직접 질의해 hosts를 무시하므로 검증에 부적합)
```

### Windows

**옵션 A — 배치 파일 (권장, 1클릭)**

사내 공유 폴더에서 받은 `install-hosts.bat`과 같은 폴더의 `install-hosts.ps1`(쌍으로 배포) 중 .bat을 더블클릭 → UAC 창에서 **예** → 자동으로 hosts 추가 + DNS 캐시 비우기 + nslookup 검증까지 완료됩니다.

> 본 저장소에는 실 IP/도메인이 들어간 파일을 올리지 않습니다. IT 담당자가 [tools/install-hosts.bat](../tools/install-hosts.bat)과 [tools/install-hosts.ps1](../tools/install-hosts.ps1)(둘 다 gitignored, 같은 폴더에 두 파일 함께)을 사내 NAS 공유 폴더에 배포해 주세요. .bat은 ASCII 런처이고 한글 메시지를 포함한 실제 로직은 .ps1에 있어, Windows 시스템 코드페이지(cp949/UTF-8)와 무관하게 동작합니다.

**옵션 B — 수동 편집**

1. 시작 메뉴에서 **메모장** 검색 → 우클릭 → **관리자 권한으로 실행**
2. 메모장 → **파일** → **열기** → 주소창에 `C:\Windows\System32\drivers\etc\` 입력
3. 우측 하단 파일 형식을 **모든 파일**로 바꾸고 `hosts` 선택
4. 파일 맨 아래에 한 줄 추가:
   ```
   <NAS_LAN_IP> <사내-NAS-도메인>
   ```
5. 저장 후 닫기
6. PowerShell에서 DNS 캐시 비우기:
   ```powershell
   ipconfig /flushdns
   ```

### 검증

**macOS / Linux**:
```bash
nslookup <사내-NAS-도메인>
# → Address 줄이 <NAS_LAN_IP> 로 나와야 함

curl https://<사내-NAS-도메인>:<AI-PORT>/api/tags
# → {"models":[...]} JSON
```

**Windows (PowerShell)**:
```powershell
nslookup <사내-NAS-도메인>
# → Address 줄이 <NAS_LAN_IP> 로 나와야 함

Invoke-RestMethod -Uri "https://<사내-NAS-도메인>:<AI-PORT>/api/tags"
# → models 객체
```

위 두 명령이 모두 성공하면 plugin이 정상 동작합니다. 실패하면 hosts 파일 라인 또는 NAS·방화벽 상태를 점검하세요.

---

## 8. 보안·운영 메모

- 사내망 한정 접근. 외부 노출 X.
- 컨테이너 재시작 시 SQLite는 볼륨에 영구 보관(`./data` 마운트).
- Grafana 추가 원하면 별도 컨테이너 + SQLite plugin 또는 SQLite → CSV → Sheets 자동화.
- 데이터 보관 정책: 6개월 후 자동 archive 등은 향후.
