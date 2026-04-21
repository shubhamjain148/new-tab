import { Chrome } from "@/components/Chrome"
import { ChromeFooter } from "@/components/ChromeFooter"
import { OperatorCard } from "@/components/cards/OperatorCard"
import { SessionCard } from "@/components/cards/SessionCard"
import { VitalsCard } from "@/components/cards/VitalsCard"
import { PrsCard } from "@/components/cards/PrsCard"
import { TasksCard } from "@/components/cards/TasksCard"
import { ClaudeSessionsCard } from "@/components/cards/ClaudeSessionsCard"

export function App() {
  return (
    <>
      <Chrome />
      <main className="grid">
        <OperatorCard />
        <SessionCard />
        <VitalsCard />
        <PrsCard />
        <TasksCard />
        <ClaudeSessionsCard />
      </main>
      <ChromeFooter />
    </>
  )
}

export default App
