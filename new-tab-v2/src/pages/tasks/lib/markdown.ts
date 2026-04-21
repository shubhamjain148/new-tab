/**
 * Safe markdown → HTML for task summaries.
 * Escapes first, then opens only specific block/inline patterns.
 */

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!
  )
}

function mdInline(s: string): string {
  return escapeHtml(s)
    .replace(/`([^`]+)`/g, '<code class="md-code">$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
}

export function renderMarkdown(md?: string | null): string {
  if (!md) return ""
  const lines = String(md).split("\n")
  const out: string[] = []
  let inCode = false
  let inList = false
  const flushList = () => {
    if (inList) {
      out.push("</ul>")
      inList = false
    }
  }
  for (const raw of lines) {
    if (/^```/.test(raw)) {
      flushList()
      if (inCode) {
        out.push("</code></pre>")
        inCode = false
      } else {
        out.push(`<pre class="md-pre"><code>`)
        inCode = true
      }
      continue
    }
    if (inCode) {
      out.push(escapeHtml(raw))
      continue
    }
    if (/^-\s+/.test(raw)) {
      if (!inList) {
        out.push(`<ul class="md-ul">`)
        inList = true
      }
      out.push(`<li>${mdInline(raw.replace(/^-\s+/, ""))}</li>`)
      continue
    }
    flushList()
    const h = /^(#{1,3})\s+(.*)$/.exec(raw)
    if (h) {
      const level = h[1].length
      const tag = `h${level + 2}`
      out.push(`<${tag} class="md-h md-h-${level}">${mdInline(h[2])}</${tag}>`)
      continue
    }
    if (raw.trim() === "") {
      out.push("")
      continue
    }
    out.push(`<p class="md-p">${mdInline(raw)}</p>`)
  }
  flushList()
  if (inCode) out.push("</code></pre>")
  return out.join("\n")
}
