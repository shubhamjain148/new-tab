import { useQuery } from "@tanstack/react-query"
import { api, type VitalsResp } from "@/lib/api"
import { cacheLabel, fmtNum } from "@/lib/format"

type Metric = { type: string; object?: Record<string, unknown> }
type ExtractedVitals = {
  steps: number | null
  hr: number | null
  hrv: number | null
  sleepHours: number | null
  recovery: number | null
  movement: number | null
  activeMinutes: number | null
  sleepEfficiency: number | null
  goal: number
}

function findMetric(items: Metric[], type: string) {
  return items.find((m) => m && m.type === type) ?? null
}

function findQuickMetric(sleepObj: Record<string, unknown> | undefined, type: string) {
  const qm = sleepObj?.quick_metrics
  if (!Array.isArray(qm)) return null
  return (qm as Metric[]).find((q) => q && q.type === type) ?? null
}

function extractVitals(payload: VitalsResp | undefined): ExtractedVitals | null {
  if (!payload) return null
  const byDate = (payload.data as Record<string, unknown> | undefined)?.data as
    | { metrics?: Record<string, Metric[]> }
    | undefined
  if (!byDate?.metrics) {
    return {
      steps: null,
      hr: null,
      hrv: null,
      sleepHours: null,
      recovery: null,
      movement: null,
      activeMinutes: null,
      sleepEfficiency: null,
      goal: 10_000,
    }
  }
  const firstKey = Object.keys(byDate.metrics)[0]
  const items: Metric[] = firstKey ? byDate.metrics[firstKey] : []

  const num = (obj: Record<string, unknown> | undefined, key: string): number | null =>
    typeof obj?.[key] === "number" ? (obj[key] as number) : null

  const stepsObj = findMetric(items, "steps")?.object
  const hrObj = findMetric(items, "hr")?.object
  const hrvObj = findMetric(items, "hrv")?.object
  const recoveryObj = findMetric(items, "recovery_index")?.object
  const movementObj = findMetric(items, "movement_index")?.object
  const activeObj = findMetric(items, "active_minutes")?.object
  const sleepObj = findMetric(items, "sleep")?.object

  const totalSleepQm = findQuickMetric(sleepObj, "total_sleep")
  const efficiencyQm = findQuickMetric(sleepObj, "sleep_efic")
  const avgHrQm = findQuickMetric(sleepObj, "avg_hr")

  let hr = num(hrObj, "last_reading")
  if (hr === null && typeof avgHrQm?.object === "object") {
    hr = num(avgHrQm.object, "value")
  }

  return {
    steps: num(stepsObj, "total"),
    hr,
    hrv: num(hrvObj, "avg"),
    sleepHours:
      totalSleepQm && typeof totalSleepQm.object === "object"
        ? num(totalSleepQm.object, "value") !== null
          ? (num(totalSleepQm.object, "value") as number) / 3600
          : null
        : null,
    recovery: num(recoveryObj, "value"),
    movement: num(movementObj, "value"),
    activeMinutes: num(activeObj, "value"),
    sleepEfficiency:
      efficiencyQm && typeof efficiencyQm.object === "object"
        ? num(efficiencyQm.object, "value")
        : null,
    goal: 10_000,
  }
}

function Ring({ pct, label, value }: { pct: number; label: string; value: string }) {
  const circumference = 163.363 // 2π × 26
  const offset = circumference * (1 - Math.max(0, Math.min(100, pct || 0)) / 100)
  return (
    <div className="ring">
      <svg viewBox="0 0 64 64" className="ring-svg" aria-hidden="true">
        <circle className="ring-bg" cx="32" cy="32" r="26" />
        <circle
          className="ring-fg"
          cx="32"
          cy="32"
          r="26"
          style={{ strokeDashoffset: offset }}
        />
      </svg>
      <p className="ring-label">{label}</p>
      <p className="ring-value">{value}</p>
    </div>
  )
}

export function VitalsCard() {
  const { data, isError, error } = useQuery({
    queryKey: ["vitals"],
    queryFn: api.vitals,
  })

  const v = extractVitals(data)
  const isOffline = isError || data?.error

  if (isOffline) {
    const msg = (error as Error | undefined)?.message ?? data?.error ?? "offline"
    return (
      <section className="card card-vitals" data-card="vitals">
        <div className="card-head">
          <span className="card-no">03</span>
          <span className="card-label">VITALS</span>
          <span className="card-status" style={{ color: "var(--danger)" }}>
            OFFLINE
          </span>
        </div>
        <div className="vitals-body">
          <p className="error">
            VITALS UNAVAILABLE · {msg}
            <span className="error-hint d-block">
              {data?.detail ?? "Check UH_TOKEN in server/.env."}
            </span>
          </p>
        </div>
      </section>
    )
  }

  const pct = v?.steps ? Math.min(100, Math.round((v.steps / v.goal) * 100)) : 0
  const movePct = v?.steps ? Math.min(100, ((v.steps || 0) / v.goal) * 100) : 0
  const sleepRingPct = v?.sleepEfficiency ?? (v?.sleepHours ? Math.min(100, (v.sleepHours / 8) * 100) : 0)

  return (
    <section className="card card-vitals" data-card="vitals">
      <div className="card-head">
        <span className="card-no">03</span>
        <span className="card-label">VITALS</span>
        <span className="card-status">{cacheLabel(data?._cache, "LIVE")}</span>
      </div>
      <div className="vitals-body">
        <div className="vitals-hero">
          <p className="vitals-big">{fmtNum(v?.steps)}</p>
          <p className="vitals-big-label">STEPS</p>
          <p className="vitals-big-sub">
            today · goal {fmtNum(v?.goal)} · {pct}%
          </p>
        </div>

        <div className="vitals-tiles">
          <div className="tile">
            <p className="tile-label">HEART</p>
            <p className="tile-value">
              {fmtNum(v?.hr)}
              <span className="tile-unit"> bpm</span>
            </p>
          </div>
          <div className="tile">
            <p className="tile-label">SLEEP</p>
            <p className="tile-value">
              {v?.sleepHours !== null && v?.sleepHours !== undefined
                ? v.sleepHours.toFixed(1)
                : "—"}
              <span className="tile-unit"> hrs</span>
            </p>
          </div>
          <div className="tile">
            <p className="tile-label">HRV</p>
            <p className="tile-value">
              {fmtNum(v?.hrv)}
              <span className="tile-unit"> ms</span>
            </p>
          </div>
          <div className="tile">
            <p className="tile-label">RECOVERY</p>
            <p className="tile-value">
              {fmtNum(v?.recovery)}
              <span className="tile-unit"> /100</span>
            </p>
          </div>
        </div>

        <div className="vitals-rings">
          <Ring
            pct={movePct}
            label="MOVE"
            value={v?.steps !== null && v?.steps !== undefined ? `${pct}%` : "—"}
          />
          <Ring
            pct={v?.movement ?? 0}
            label="EXERCISE"
            value={
              v?.movement !== null && v?.movement !== undefined
                ? `${Math.round(v.movement)}%`
                : v?.activeMinutes !== null && v?.activeMinutes !== undefined
                  ? `${v.activeMinutes}m`
                  : "—"
            }
          />
          <Ring
            pct={sleepRingPct as number}
            label="SLEEP"
            value={
              v?.sleepEfficiency !== null && v?.sleepEfficiency !== undefined
                ? `${Math.round(v.sleepEfficiency)}%`
                : v?.sleepHours !== null && v?.sleepHours !== undefined
                  ? `${v.sleepHours.toFixed(1)}h`
                  : "—"
            }
          />
        </div>
      </div>
    </section>
  )
}
