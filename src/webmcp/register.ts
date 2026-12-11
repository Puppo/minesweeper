import type { MinesweeperEngine } from "../game/engine";
import { minesweeperTools } from "./tools";

export interface WebMcpHandle {
  available: boolean;
  dispose(): void;
  toolNames: string[];
  ready: Promise<void>;
}

// `document.modelContext` comes from the browser where WebMCP ships natively
// (Chrome 150+), or from `@w3c/webmcp-polyfill` (conditionally loaded in
// `main.tsx`) everywhere else. So in any secure context it is always set by
// the time this runs; the `undefined` path is only hit in non-secure contexts
// (plain HTTP). The legacy `navigator.modelContext` surface (deprecated in
// Chrome 150, removed in Chrome 152) needs no fallback: the polyfill installs
// on `Document` there too.
function resolveModelContext(): WebMCP.ModelContext | undefined {
  if (typeof document === "undefined") {
    return undefined;
  }
  return document.modelContext;
}

export function registerWebMcpTools(engine: MinesweeperEngine): WebMcpHandle {
  const modelContext = resolveModelContext();
  if (!modelContext) {
    return {
      available: false,
      dispose() {},
      toolNames: [],
      ready: Promise.resolve(),
    };
  }

  const controller = new AbortController();
  const tools = minesweeperTools(engine);
  const toolNames = tools.map((t) => t.name);

  // Since Chrome 151 (and in @w3c/webmcp-polyfill), `registerTool` returns a
  // Promise that settles once the tool is visible to `getTools()`. Wrapping
  // with `Promise.resolve` keeps compatibility with Chrome 150. Swallow
  // rejections caused by our own abort — React StrictMode's double-mount
  // aborts the first mount's registrations mid-flight — but surface genuine
  // registration failures.
  const ready = Promise.allSettled(
    tools.map((tool) =>
      Promise.resolve(
        modelContext.registerTool(tool, { signal: controller.signal }),
      ).catch((err: unknown) => {
        if (!controller.signal.aborted) {
          console.warn(
            `[minesweeper] failed to register WebMCP tool "${tool.name}"`,
            err,
          );
        }
      }),
    ),
  ).then(() => undefined);

  // Chrome 160+: signal browser agents to wait until asynchronous tool
  // registration settles before reading the page's tools.
  try {
    modelContext.waitForToolsUntil?.(ready);
  } catch (err: unknown) {
    console.warn("[minesweeper] waitForToolsUntil failed", err);
  }

  return {
    available: true,
    toolNames,
    ready,
    dispose() {
      // `unregisterTool` was removed; the AbortSignal is the only lifecycle
      // mechanism.
      controller.abort();
    },
  };
}
