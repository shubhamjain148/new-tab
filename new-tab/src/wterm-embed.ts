// Bundles @wterm/dom + exposes its symbols on window for tasks.js.
// Matches vercel-labs/wterm's vanilla + local example patterns.
//
// Build:  cd new-tab && bun install && bun run build
// Output: new-tab/wterm-embed.js (+ wterm-embed.css)

import { WTerm, WebSocketTransport } from "@wterm/dom";
import "@wterm/dom/css";

type WinShape = {
  WTerm: typeof WTerm;
  WebSocketTransport: typeof WebSocketTransport;
  __wtermReady?: boolean;
};

(window as unknown as WinShape).WTerm = WTerm;
(window as unknown as WinShape).WebSocketTransport = WebSocketTransport;
(window as unknown as WinShape).__wtermReady = true;

window.dispatchEvent(new CustomEvent("wterm-ready"));
