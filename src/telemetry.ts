type TelemetryPayload = {
  ts: number
  user: string | null
  fileKey: string | null
  pageName: string | null
  event: string
  model: string
  data: Record<string, unknown>
}

const URL_KEY = 'LAYERLINT_TELEMETRY_URL'
const ENABLED_KEY = 'LAYERLINT_TELEMETRY_ENABLED'

let endpoint: string | null = null
// 새 사용자는 기본 ON. 이미 OFF로 설정한 사용자는 clientStorage 값을 그대로 존중(아래 loader 참고).
let enabled = true
let loaded = false

export type TelemetrySettings = { endpoint: string | null; enabled: boolean }

export async function loadTelemetrySettings(): Promise<TelemetrySettings> {
  if (loaded) return { endpoint, enabled }
  try {
    endpoint = ((await figma.clientStorage.getAsync(URL_KEY)) as string | null) ?? null
    // 키가 없으면(첫 사용) true, 있으면 저장된 값 그대로(false도 그대로).
    const stored = (await figma.clientStorage.getAsync(ENABLED_KEY)) as boolean | null | undefined
    enabled = typeof stored === 'boolean' ? stored : true
  } catch (e) {
    console.warn('[LayerLint] 텔레메트리 설정 로드 실패:', e)
  }
  loaded = true
  return { endpoint, enabled }
}

export async function saveTelemetrySettings(s: TelemetrySettings): Promise<void> {
  endpoint = s.endpoint
  enabled = s.enabled
  try {
    await figma.clientStorage.setAsync(URL_KEY, endpoint)
    await figma.clientStorage.setAsync(ENABLED_KEY, enabled)
  } catch (e) {
    console.warn('[LayerLint] 텔레메트리 설정 저장 실패:', e)
  }
}

export function getTelemetrySettings(): TelemetrySettings {
  return { endpoint, enabled }
}

export async function sendEvent(
  event: string,
  data: Record<string, unknown>,
  model: string,
): Promise<void> {
  if (!loaded) await loadTelemetrySettings()
  if (!enabled || !endpoint) return

  let user: string | null = null
  try {
    user = figma.currentUser?.name ?? null
  } catch {
    user = null
  }

  const payload: TelemetryPayload = {
    ts: Date.now(),
    user,
    fileKey: (figma as unknown as { fileKey?: string }).fileKey ?? null,
    pageName: figma.currentPage?.name ?? null,
    event,
    model,
    data,
  }

  try {
    await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    })
  } catch (e) {
    console.warn('[LayerLint] 텔레메트리 전송 실패 (무시):', e)
  }
}
