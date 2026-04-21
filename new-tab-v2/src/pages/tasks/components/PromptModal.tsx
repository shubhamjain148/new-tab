import { useState } from "react"
import { useTasksStore } from "../store"

export function PromptModal() {
  const open = useTasksStore((s) => s.promptOpen)
  const hide = useTasksStore((s) => s.hidePrompt)
  const text = useTasksStore((s) => s.promptText)
  const [copyLabel, setCopyLabel] = useState("COPY")

  if (!open) return null

  async function copy() {
    try {
      await navigator.clipboard.writeText(text)
      setCopyLabel("COPIED")
    } catch {
      setCopyLabel("FAILED")
    }
    window.setTimeout(() => setCopyLabel("COPY"), 1200)
  }

  return (
    <div className="modal-backdrop" onClick={hide}>
      <div className="modal" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <span className="pane-no">GEN</span>
          <span className="pane-label">GENERATED PROMPT</span>
          <button className="mini-btn" type="button" onClick={copy}>
            {copyLabel}
          </button>
          <button className="mini-btn" type="button" onClick={hide}>×</button>
        </div>
        <textarea className="prompt-textarea" spellCheck={false} readOnly value={text} />
        <p className="prompt-hint">
          Auto-sent into tmux when status flips to In progress. Manual copy for pasting elsewhere.
        </p>
      </div>
    </div>
  )
}
