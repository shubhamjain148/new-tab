import type { ComponentType } from "react"

import { OperatorCard } from "@/components/cards/OperatorCard"
import { SessionCard } from "@/components/cards/SessionCard"
import { VitalsCard } from "@/components/cards/VitalsCard"
import { PrsCard } from "@/components/cards/PrsCard"
import { TasksCard } from "@/components/cards/TasksCard"
import { ClaudeSessionsCard } from "@/components/cards/ClaudeSessionsCard"

import {
  AppleHealthWidget,
  GoogleCalendarWidget,
  LinearInboxWidget,
  NowPlayingWidget,
  PhotoOfDayWidget,
  TechBlogsWidget,
  TwitterBookmarksWidget,
} from "./placeholders"

export type WidgetSize = "1x1" | "2x1" | "2x2" | "1x2"
export type WidgetStatus = "stable" | "beta" | "coming-soon"

export type WidgetDef = {
  id: string
  title: string
  description: string
  paneNo: string
  category: "personal" | "work" | "media" | "info" | "utility"
  status: WidgetStatus
  defaultSize: WidgetSize
  /** Rendered by the dashboard. Keep the existing `.card` markup so the
   *  visual language is consistent. */
  component: ComponentType
}

/** Source of truth for every widget the dashboard knows about. Gallery,
 *  layout loader, and edit mode all read from here. */
export const widgetRegistry: Record<string, WidgetDef> = {
  operator: {
    id: "operator",
    title: "Operator",
    description: "Who you are — the card you see first each morning.",
    paneNo: "01",
    category: "personal",
    status: "stable",
    defaultSize: "1x1",
    component: OperatorCard,
  },
  session: {
    id: "session",
    title: "Session",
    description: "Greeting, date, wall clock, day-of-year.",
    paneNo: "02",
    category: "personal",
    status: "stable",
    defaultSize: "1x1",
    component: SessionCard,
  },
  vitals: {
    id: "vitals",
    title: "Vitals",
    description: "Ultrahuman rings: steps, heart, sleep, HRV, recovery.",
    paneNo: "03",
    category: "personal",
    status: "stable",
    defaultSize: "2x1",
    component: VitalsCard,
  },
  prs: {
    id: "prs",
    title: "Pull requests",
    description: "Your open PRs + ones waiting on your review.",
    paneNo: "04",
    category: "work",
    status: "stable",
    defaultSize: "2x1",
    component: PrsCard,
  },
  tasks: {
    id: "tasks",
    title: "Tasks",
    description: "Top 4 tasks by priority + due date.",
    paneNo: "05",
    category: "work",
    status: "stable",
    defaultSize: "1x1",
    component: TasksCard,
  },
  claude: {
    id: "claude",
    title: "Claude sessions",
    description: "Live Claude Code sessions with their working tree.",
    paneNo: "06",
    category: "work",
    status: "stable",
    defaultSize: "2x1",
    component: ClaudeSessionsCard,
  },

  // ---- Coming soon (Phase 2+) ---------------------------------------------
  linear_inbox: {
    id: "linear_inbox",
    title: "Linear inbox",
    description: "Issues assigned to you, assignable into local projects.",
    paneNo: "07",
    category: "work",
    status: "coming-soon",
    defaultSize: "1x1",
    component: LinearInboxWidget,
  },
  google_calendar: {
    id: "google_calendar",
    title: "Calendar",
    description: "Today's Google Calendar events.",
    paneNo: "08",
    category: "personal",
    status: "coming-soon",
    defaultSize: "1x1",
    component: GoogleCalendarWidget,
  },
  photo_of_day: {
    id: "photo_of_day",
    title: "Photo of the day",
    description: "Random photo from a Google Photos album.",
    paneNo: "09",
    category: "media",
    status: "coming-soon",
    defaultSize: "1x1",
    component: PhotoOfDayWidget,
  },
  apple_health: {
    id: "apple_health",
    title: "Apple Health",
    description: "Steps / sleep / workouts via macOS Shortcut.",
    paneNo: "10",
    category: "personal",
    status: "coming-soon",
    defaultSize: "1x1",
    component: AppleHealthWidget,
  },
  tech_blogs: {
    id: "tech_blogs",
    title: "Tech blogs",
    description: "New posts from curated RSS feeds.",
    paneNo: "11",
    category: "info",
    status: "coming-soon",
    defaultSize: "1x1",
    component: TechBlogsWidget,
  },
  now_playing: {
    id: "now_playing",
    title: "Now playing",
    description: "Whatever's playing — YT Music, Spotify, Apple Music, podcasts.",
    paneNo: "12",
    category: "media",
    status: "coming-soon",
    defaultSize: "1x1",
    component: NowPlayingWidget,
  },
  twitter_bookmarks: {
    id: "twitter_bookmarks",
    title: "Twitter bookmarks",
    description: "Tweets you ⌘D'd — captured by the companion extension.",
    paneNo: "13",
    category: "info",
    status: "coming-soon",
    defaultSize: "1x1",
    component: TwitterBookmarksWidget,
  },
}

export const widgetIds = Object.keys(widgetRegistry)
