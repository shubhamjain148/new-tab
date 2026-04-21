import { useEffect } from "react"
import { useQuery } from "@tanstack/react-query"
import { api } from "@/lib/api"
import { useTasksStore } from "./store"
import { TasksChrome } from "./chrome/TasksChrome"
import { TasksFooter } from "./chrome/TasksFooter"
import { KanbanView } from "./views/KanbanView"
import { FocusView } from "./views/FocusView"
import { ProjectEditorView } from "./views/ProjectEditorView"
import { NewProjectModal } from "./components/NewProjectModal"
import { ResetModal } from "./components/ResetModal"
import { PromptModal } from "./components/PromptModal"

export function Tasks() {
  const view = useTasksStore((s) => s.view)
  const activeProjectId = useTasksStore((s) => s.activeProjectId)
  const setActiveProjectId = useTasksStore((s) => s.setActiveProjectId)

  // Seed the active project from the first project once projects load.
  const { data: projectList } = useQuery({
    queryKey: ["projects"],
    queryFn: api.projects,
  })

  useEffect(() => {
    if (activeProjectId == null && projectList?.projects.length) {
      setActiveProjectId(projectList.projects[0].id)
    }
  }, [activeProjectId, projectList, setActiveProjectId])

  // Apply the data-view attribute for the legacy CSS that keys on it.
  useEffect(() => {
    document.body.setAttribute("data-view", view)
  }, [view])

  return (
    <>
      <TasksChrome />
      {view === "kanban" && <KanbanView />}
      {view === "focus" && <FocusView />}
      {view === "project" && <ProjectEditorView />}
      <TasksFooter />
      <NewProjectModal />
      <ResetModal />
      <PromptModal />
    </>
  )
}
