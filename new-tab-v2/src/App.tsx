import { Chrome } from "@/components/Chrome"
import { ChromeFooter } from "@/components/ChromeFooter"
import { Dashboard } from "@/components/Dashboard"

export function App() {
  return (
    <>
      <Chrome />
      <main className="view-dashboard">
        <Dashboard />
      </main>
      <ChromeFooter />
    </>
  )
}

export default App
