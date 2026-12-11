import { afterEach, describe, expect, it, vi } from "vitest";
import { MinesweeperEngine } from "../game/engine";
import { registerWebMcpTools } from "./register";

const originalDocument = globalThis.document;

function setMockDocument(modelContext?: Partial<WebMCP.ModelContext>): void {
  Object.defineProperty(globalThis, "document", {
    configurable: true,
    writable: true,
    value: modelContext ? { modelContext } : {},
  });
}

afterEach(() => {
  vi.restoreAllMocks();
  if (originalDocument === undefined) {
    Reflect.deleteProperty(globalThis, "document");
  } else {
    Object.defineProperty(globalThis, "document", {
      configurable: true,
      writable: true,
      value: originalDocument,
    });
  }
});

describe("registerWebMcpTools", () => {
  it("returns unavailable when document.modelContext is missing", async () => {
    setMockDocument(undefined);
    const handle = registerWebMcpTools(new MinesweeperEngine());
    expect(handle.available).toBe(false);
    expect(handle.toolNames).toEqual([]);
    await expect(handle.ready).resolves.toBeUndefined();
  });

  it("registers all tools with an AbortSignal and calls waitForToolsUntil", async () => {
    const registerTool = vi.fn().mockResolvedValue(undefined);
    const waitForToolsUntil = vi.fn();
    setMockDocument({ registerTool, waitForToolsUntil });

    const handle = registerWebMcpTools(new MinesweeperEngine());
    expect(handle.available).toBe(true);
    expect(handle.toolNames).toHaveLength(9);
    expect(registerTool).toHaveBeenCalledTimes(9);
    expect(waitForToolsUntil).toHaveBeenCalledTimes(1);
    expect(waitForToolsUntil).toHaveBeenCalledWith(handle.ready);

    const signal = registerTool.mock.calls[0][1]?.signal as AbortSignal;
    expect(signal).toBeInstanceOf(AbortSignal);
    expect(signal.aborted).toBe(false);

    await expect(handle.ready).resolves.toBeUndefined();

    handle.dispose();
    expect(signal.aborted).toBe(true);
  });

  it("works when waitForToolsUntil is absent or throws synchronously", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const registerTool = vi.fn().mockResolvedValue(undefined);

    setMockDocument({ registerTool });
    const handleNoWait = registerWebMcpTools(new MinesweeperEngine());
    expect(handleNoWait.available).toBe(true);
    await expect(handleNoWait.ready).resolves.toBeUndefined();
    expect(warn).not.toHaveBeenCalled();

    const waitForToolsUntil = vi.fn(() => {
      throw new DOMException("Not allowed", "NotAllowedError");
    });
    setMockDocument({ registerTool, waitForToolsUntil });
    const handleThrowingWait = registerWebMcpTools(new MinesweeperEngine());
    expect(handleThrowingWait.available).toBe(true);
    await expect(handleThrowingWait.ready).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it("suppresses expected abort rejections on dispose (StrictMode cleanup)", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const registerTool = vi.fn(
      (_tool: unknown, options?: WebMCP.ModelContextRegisterToolOptions) =>
        new Promise<void>((_resolve, reject) => {
          options?.signal?.addEventListener("abort", () => {
            reject(new DOMException("Aborted", "AbortError"));
          });
        }),
    );
    setMockDocument({ registerTool, waitForToolsUntil: vi.fn() });

    const handle = registerWebMcpTools(new MinesweeperEngine());
    handle.dispose();
    await expect(handle.ready).resolves.toBeUndefined();
    expect(warn).not.toHaveBeenCalled();
  });
});
