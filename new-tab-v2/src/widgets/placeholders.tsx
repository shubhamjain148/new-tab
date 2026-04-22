import type { ReactNode } from "react"

/** Shared shell for upcoming widgets. Matches the existing card frame
 *  so the gallery drawer previews feel consistent with real widgets. */
export function WidgetPlaceholder({
  paneNo,
  label,
  title,
  description,
  cta,
}: {
  paneNo: string
  label: string
  title: string
  description: string
  cta?: ReactNode
}) {
  return (
    <section className="card card-placeholder" data-card="placeholder">
      <div className="card-head">
        <span className="card-no">{paneNo}</span>
        <span className="card-label">{label}</span>
        <span className="card-status" data-status="soon">
          COMING SOON
        </span>
      </div>
      <div className="placeholder-body">
        <h3 className="placeholder-title">{title}</h3>
        <p className="placeholder-desc">{description}</p>
        {cta ? <div className="placeholder-cta">{cta}</div> : null}
      </div>
    </section>
  )
}

export function LinearInboxWidget() {
  return (
    <WidgetPlaceholder
      paneNo="07"
      label="LINEAR INBOX"
      title="Your Linear issues"
      description="Assigned-to-you issues across all teams, bucketable into local projects. Create a task from any issue; sync back to Linear on done."
    />
  )
}

export function GoogleCalendarWidget() {
  return (
    <WidgetPlaceholder
      paneNo="08"
      label="CALENDAR"
      title="Today's events"
      description="Next meeting highlighted, Meet / Zoom links one click away. Needs Google OAuth on first run."
    />
  )
}

export function PhotoOfDayWidget() {
  return (
    <WidgetPlaceholder
      paneNo="09"
      label="PHOTO OF THE DAY"
      title="From your chosen album"
      description="Random photo from a Google Photos album you pick once. Changes at local midnight."
    />
  )
}

export function AppleHealthWidget() {
  return (
    <WidgetPlaceholder
      paneNo="10"
      label="APPLE HEALTH"
      title="Steps · Sleep · Workouts"
      description="Bridged via a macOS Shortcut that writes a daily JSON export. Shortcut install is one-click."
    />
  )
}

export function TechBlogsWidget() {
  return (
    <WidgetPlaceholder
      paneNo="11"
      label="TECH BLOGS"
      title="New posts from your feeds"
      description="RSS pulled every 30 min. Default list curated; editable in widget settings."
    />
  )
}

export function NowPlayingWidget() {
  return (
    <WidgetPlaceholder
      paneNo="12"
      label="NOW PLAYING"
      title="Whatever's playing, anywhere"
      description="Reads macOS Now Playing via nowplaying-cli — covers Apple Music, Spotify, YT Music, podcasts, browser audio."
    />
  )
}

export function TwitterBookmarksWidget() {
  return (
    <WidgetPlaceholder
      paneNo="13"
      label="BOOKMARKS"
      title="Tweets you saved on ⌘D"
      description="Captured by the companion Chrome extension. Going-forward only — existing bookmarks aren't backfilled."
    />
  )
}
