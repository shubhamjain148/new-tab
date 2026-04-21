const nf = new Intl.NumberFormat("en-US")

export function fmtNum(n: number | null | undefined): string {
  if (n === null || n === undefined || Number.isNaN(n)) return "—"
  return nf.format(Math.round(n))
}

export function fmtHours(minutesOrHours: number | null | undefined): string {
  if (!Number.isFinite(minutesOrHours)) return "—"
  return (minutesOrHours as number).toFixed(1)
}

export function fmtAge(seconds: number | null | undefined): string {
  if (!Number.isFinite(seconds)) return "—"
  const s = seconds as number
  if (s < 60) return `${s}s ago`
  if (s < 3600) return `${Math.round(s / 60)}m ago`
  return `${Math.round(s / 3600)}h ago`
}

export function relativeAge(iso?: string | null): string {
  if (!iso) return ""
  const delta = Date.now() - new Date(iso).getTime()
  const d = Math.floor(delta / 86_400_000)
  if (d < 1) {
    const h = Math.floor(delta / 3_600_000)
    if (h < 1) return `${Math.max(1, Math.floor(delta / 60_000))}m`
    return `${h}h`
  }
  return `${d}d`
}

export function pad(n: number): string {
  return String(n).padStart(2, "0")
}

export function dayOfYear(date: Date): number {
  const start = new Date(date.getFullYear(), 0, 0)
  return Math.floor((date.getTime() - start.getTime()) / 86_400_000)
}

export function cacheLabel(
  cache: { source?: string; ageSeconds?: number } | undefined,
  liveLabel = "LIVE"
): string {
  if (!cache) return liveLabel
  const age = cache.ageSeconds ?? 0
  if (cache.source === "live") return "JUST NOW"
  if (cache.source === "cache-stale") return `STALE ${Math.round(age / 60)}M`
  return age < 60 ? `CACHED ${age}S` : `CACHED ${Math.round(age / 60)}M`
}
