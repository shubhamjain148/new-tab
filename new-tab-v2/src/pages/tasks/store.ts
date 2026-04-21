import { create } from "zustand"

export type TasksView = "kanban" | "focus" | "project"

type TasksUIState = {
  view: TasksView
  setView: (v: TasksView) => void

  activeProjectId: number | null
  setActiveProjectId: (id: number | null) => void

  activeTaskId: number | null
  setActiveTaskId: (id: number | null) => void

  sidecarOpen: boolean
  toggleSidecar: () => void

  promptOpen: boolean
  promptText: string
  showPrompt: (text: string) => void
  hidePrompt: () => void

  newProjectOpen: boolean
  openNewProject: () => void
  closeNewProject: () => void

  resetOpen: boolean
  openReset: () => void
  closeReset: () => void
}

export const useTasksStore = create<TasksUIState>((set) => ({
  view: "kanban",
  setView: (v) => set({ view: v }),

  activeProjectId: null,
  setActiveProjectId: (id) => set({ activeProjectId: id }),

  activeTaskId: null,
  setActiveTaskId: (id) => set({ activeTaskId: id }),

  sidecarOpen: false,
  toggleSidecar: () => set((s) => ({ sidecarOpen: !s.sidecarOpen })),

  promptOpen: false,
  promptText: "",
  showPrompt: (text) => set({ promptOpen: true, promptText: text }),
  hidePrompt: () => set({ promptOpen: false }),

  newProjectOpen: false,
  openNewProject: () => set({ newProjectOpen: true }),
  closeNewProject: () => set({ newProjectOpen: false }),

  resetOpen: false,
  openReset: () => set({ resetOpen: true }),
  closeReset: () => set({ resetOpen: false }),
}))
