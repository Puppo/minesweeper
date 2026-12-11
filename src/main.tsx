// Probe native support before conditionally loading the polyfill so
// `webMcpNativeAtLoad` never mistakes the polyfill for native support, and
// browsers with native WebMCP don't download the polyfill chunk at all.
import { webMcpNativeAtLoad } from "./webmcp/native";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { ErrorBoundary } from "./components/ErrorBoundary";
import App from "./App";
import "./styles.css";

if (
  typeof window !== "undefined" &&
  window.isSecureContext &&
  !webMcpNativeAtLoad
) {
  await import("@w3c/webmcp-polyfill/auto");
}

const rootElement = document.getElementById("root");
if (!rootElement) {
  throw new Error("Root element #root not found");
}

createRoot(rootElement).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </StrictMode>,
);
