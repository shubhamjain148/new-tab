import { pad, dayOfYear } from "@/lib/format"
import { useClock } from "@/hooks/useClock"

export function SessionCard() {
  const now = useClock()
  const h = now.getHours()
  const part = h < 12 ? "morning" : h < 17 ? "afternoon" : "evening"
  const weekday = now.toLocaleDateString("en-US", { weekday: "long" })
  const monthDay = now.toLocaleDateString("en-US", { month: "long", day: "numeric" })
  const off = -now.getTimezoneOffset()
  const tz = `UTC ${off >= 0 ? "+" : "-"}${pad(Math.floor(Math.abs(off) / 60))}:${pad(
    Math.abs(off) % 60
  )}`

  return (
    <section className="card card-session" data-card="session">
      <div className="card-head">
        <span className="card-no">02</span>
        <span className="card-label">SESSION</span>
        <span className="card-status">{tz}</span>
      </div>
      <div className="session-body">
        <h1 className="session-greet">
          Good <em>{part}</em>, Shubham.
        </h1>
        <p className="session-date">
          {weekday} · {monthDay}, {now.getFullYear()} · Day {dayOfYear(now)} of 365
        </p>
        <div className="session-clock" aria-live="off">
          <span className="clock-h">{pad(now.getHours())}</span>
          <span className="clock-colon">:</span>
          <span className="clock-m">{pad(now.getMinutes())}</span>
          <span className="clock-s">{pad(now.getSeconds())}</span>
        </div>
        <p className="session-local">LOCAL TIME</p>
      </div>
    </section>
  )
}
