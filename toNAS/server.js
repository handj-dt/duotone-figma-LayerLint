const express = require('express')
const Database = require('better-sqlite3')
const path = require('path')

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
// cors() 패키지를 같이 쓰면 cors가 OPTIONS를 가로채 PNA 헤더가 응답에 빠짐 → Figma가 사설망 호출 차단.
// 따라서 cors() 사용 안 함.
app.use((req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin', '*')
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type')
  res.setHeader('Access-Control-Allow-Private-Network', 'true')
  if (req.method === 'OPTIONS') return res.sendStatus(204)
  next()
})

app.use(express.json({ limit: '256kb' }))

// 정적 자산 (대시보드 HTML/JS/CSS). public/ 안의 index.html이 루트("/")로 서비스.
app.use(express.static(path.join(__dirname, 'public')))

// ── 텔레메트리 수집/조회 ──────────────────────────────────────────────────────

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
  const limit = Math.min(Number(req.query.limit) || 100, 1000)
  const rows = db.prepare('SELECT * FROM events ORDER BY ts DESC LIMIT ?').all(limit)
  res.json(rows)
})

app.get('/health', (_req, res) => res.json({ ok: true }))

// ── 대시보드 집계 API ────────────────────────────────────────────────────────

// 상단 KPI 카드용 요약
app.get('/api/summary', (_req, res) => {
  try {
    const totalEvents = db.prepare('SELECT COUNT(*) AS n FROM events').get().n
    const activeUsersLast30d = db
      .prepare(
        `SELECT COUNT(DISTINCT user) AS n FROM events
         WHERE user IS NOT NULL AND ts > (strftime('%s','now','-30 days') * 1000)`,
      )
      .get().n
    const cacheStats = db
      .prepare(
        `SELECT
           COALESCE(SUM(json_extract(data, '$.aiCalls')), 0)   AS calls,
           COALESCE(SUM(json_extract(data, '$.cacheHits')), 0) AS hits
         FROM events
         WHERE event IN ('aiTextClassify','aiStructureClassify')`,
      )
      .get()
    const denom = cacheStats.calls + cacheStats.hits
    const cacheHitRate = denom > 0 ? Math.round((cacheStats.hits / denom) * 1000) / 10 : null
    const lastEventTs = db.prepare('SELECT MAX(ts) AS ts FROM events').get().ts
    res.json({ totalEvents, activeUsersLast30d, cacheHitRate, lastEventTs })
  } catch (e) {
    console.error(e)
    res.status(500).json({ error: String(e) })
  }
})

// 일별 사용량 (이벤트별 pivot)
app.get('/api/daily', (req, res) => {
  try {
    const days = Math.min(Math.max(Number(req.query.days) || 30, 1), 365)
    const rows = db
      .prepare(
        `SELECT
           date(ts/1000, 'unixepoch', 'localtime') AS day,
           event,
           COUNT(*) AS n
         FROM events
         WHERE ts > (strftime('%s','now', ?) * 1000)
         GROUP BY day, event
         ORDER BY day`,
      )
      .all(`-${days} days`)
    const byDay = new Map()
    for (const r of rows) {
      if (!byDay.has(r.day)) {
        byDay.set(r.day, {
          day: r.day,
          ruleAnalyze: 0,
          aiTextClassify: 0,
          aiStructureClassify: 0,
          applyChanges: 0,
        })
      }
      const entry = byDay.get(r.day)
      if (r.event in entry) entry[r.event] = r.n
    }
    res.json(Array.from(byDay.values()))
  } catch (e) {
    console.error(e)
    res.status(500).json({ error: String(e) })
  }
})

// 사용자별 활동 TOP N
app.get('/api/users', (req, res) => {
  try {
    const days = Math.min(Math.max(Number(req.query.days) || 30, 1), 365)
    const limit = Math.min(Math.max(Number(req.query.limit) || 10, 1), 100)
    const rows = db
      .prepare(
        `SELECT
           user,
           COUNT(*) AS total,
           SUM(CASE WHEN event='ruleAnalyze' THEN 1 ELSE 0 END)         AS analyzes,
           SUM(CASE WHEN event='aiTextClassify' THEN 1 ELSE 0 END)      AS textClassifies,
           SUM(CASE WHEN event='aiStructureClassify' THEN 1 ELSE 0 END) AS structureClassifies,
           SUM(CASE WHEN event='applyChanges' THEN 1 ELSE 0 END)        AS applies
         FROM events
         WHERE user IS NOT NULL AND ts > (strftime('%s','now', ?) * 1000)
         GROUP BY user
         ORDER BY total DESC
         LIMIT ?`,
      )
      .all(`-${days} days`, limit)
    res.json(rows)
  } catch (e) {
    console.error(e)
    res.status(500).json({ error: String(e) })
  }
})

// 룰별 위반 누적
app.get('/api/rules', (_req, res) => {
  try {
    const rows = db
      .prepare(
        `SELECT
           json_each.key   AS rule,
           SUM(json_each.value) AS violations
         FROM events, json_each(events.data, '$.byRule')
         WHERE events.event = 'ruleAnalyze'
         GROUP BY rule
         ORDER BY violations DESC`,
      )
      .all()
    res.json(rows)
  } catch (e) {
    console.error(e)
    res.status(500).json({ error: String(e) })
  }
})

// AI 캐시 효율 (일별)
app.get('/api/cache', (req, res) => {
  try {
    const days = Math.min(Math.max(Number(req.query.days) || 30, 1), 365)
    const rows = db
      .prepare(
        `SELECT
           date(ts/1000, 'unixepoch', 'localtime') AS day,
           COALESCE(SUM(json_extract(data, '$.aiCalls')),   0) AS aiCalls,
           COALESCE(SUM(json_extract(data, '$.cacheHits')), 0) AS cacheHits
         FROM events
         WHERE event IN ('aiTextClassify','aiStructureClassify')
           AND ts > (strftime('%s','now', ?) * 1000)
         GROUP BY day
         ORDER BY day`,
      )
      .all(`-${days} days`)
      .map((r) => {
        const denom = r.aiCalls + r.cacheHits
        return {
          day: r.day,
          aiCalls: r.aiCalls,
          cacheHits: r.cacheHits,
          hitPct: denom > 0 ? Math.round((r.cacheHits / denom) * 1000) / 10 : null,
        }
      })
    res.json(rows)
  } catch (e) {
    console.error(e)
    res.status(500).json({ error: String(e) })
  }
})

const port = Number(process.env.PORT ?? 3001)
app.listen(port, '0.0.0.0', () => console.log(`LayerLint telemetry on :${port}`))
