import { defineManifest } from "@crxjs/vite-plugin"
import pkg from "./package.json"

export default defineManifest({
  manifest_version: 3,
  name: "Personal New Tab",
  version: pkg.version,
  description:
    "Personal new-tab dashboard: widgets, tasks, Claude sessions, terminal.",
  chrome_url_overrides: {
    newtab: "index.html",
  },
  host_permissions: [
    "http://127.0.0.1:47321/*",
    "http://localhost:47321/*",
  ],
  content_security_policy: {
    extension_pages: [
      "script-src 'self' 'wasm-unsafe-eval'",
      "object-src 'self'",
      "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
      "font-src 'self' https://fonts.gstatic.com",
      "connect-src 'self' http://127.0.0.1:47321 http://localhost:47321 ws://127.0.0.1:47321 ws://localhost:47321",
    ].join("; "),
  },
})
