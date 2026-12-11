import { z } from "zod";
import type { MinesweeperEngine } from "../game/engine";
import {
  analyzeBoard,
  GAME_RULES,
  PLAY_STRATEGY,
} from "../game/guidance";

const StartNewGameInput = z.object({
  difficulty: z
    .enum(["beginner", "intermediate", "expert", "custom"])
    .describe("Preset difficulty or 'custom' to use rows/cols/mines."),
  rows: z
    .int()
    .min(5)
    .max(30)
    .optional()
    .describe("Board height (5–30); only used when difficulty is 'custom'."),
  cols: z
    .int()
    .min(5)
    .max(40)
    .optional()
    .describe("Board width (5–40); only used when difficulty is 'custom'."),
  mines: z
    .int()
    .min(1)
    .optional()
    .describe("Mine count; only used when difficulty is 'custom'."),
});

const CellCoordInput = z.object({
  row: z.int().min(0).describe("Zero-indexed row."),
  col: z.int().min(0).describe("Zero-indexed column."),
});

const EmptyInput = z.object({}).strict();

const GameStatusSchema = z.enum(["idle", "playing", "won", "lost"]);
const DifficultySchema = z.enum(["beginner", "intermediate", "expert", "custom"]);

const AnalyzeBoardOutput = z.object({
  status: GameStatusSchema,
  summary: z.string(),
  recommendation: z
    .object({
      tool: z.enum(["reveal_cell", "toggle_flag", "chord_cell"]),
      input: z.object({
        row: z.int().min(0),
        col: z.int().min(0),
      }),
      certainty: z.enum(["certain-safe", "certain-mine", "probabilistic"]),
      reasoning: z.string(),
      mineProbability: z.number().min(0).max(1).optional(),
    })
    .nullable(),
});

const PublicCellSchema = z.object({
  row: z.int().min(0),
  col: z.int().min(0),
  state: z.enum([
    "hidden",
    "flagged",
    "revealed-empty",
    "revealed-number",
    "revealed-mine",
  ]),
  adjacentMines: z.int().min(1).max(8).optional(),
});

const BoardStateOutput = z.object({
  rows: z.int().min(1),
  cols: z.int().min(1),
  mines: z.int().min(1),
  difficulty: DifficultySchema,
  status: GameStatusSchema,
  flagsPlaced: z.int().min(0),
  minesRemaining: z.int().min(0),
  cellsRevealed: z.int().min(0),
  elapsedMs: z.number().min(0),
  cells: z.array(z.array(PublicCellSchema)),
  cursor: z.object({
    row: z.int().min(0),
    col: z.int().min(0),
  }),
});

const GameStatusOutput = z.object({
  status: GameStatusSchema,
  rows: z.int().min(1),
  cols: z.int().min(1),
  mines: z.int().min(1),
  minesRemaining: z.int().min(0),
  cellsRevealed: z.int().min(0),
  elapsedMs: z.number().min(0),
  difficulty: DifficultySchema,
});

interface ToolSpec<S extends z.ZodType> {
  name: string;
  description: string;
  schema: S;
  outputSchema?: z.ZodType;
  annotations?: WebMCP.ToolAnnotations;
  execute(
    input: z.infer<S>,
    options: WebMCP.ToolExecuteCallbackOptions,
  ): Promise<unknown> | unknown;
}

function formatValidationError(error: z.ZodError): string {
  return error.issues
    .map((issue) => {
      const path = issue.path.length > 0 ? `${issue.path.join(".")}: ` : "";
      return `${path}${issue.message}`;
    })
    .join("; ");
}

function isEmptyInputSchema(schema: z.ZodType): boolean {
  return schema === EmptyInput;
}

function defineTool<S extends z.ZodType>(spec: ToolSpec<S>): WebMCP.ModelContextTool {
  const validateInput = !isEmptyInputSchema(spec.schema);

  const tool: WebMCP.ModelContextTool = {
    name: spec.name,
    description: spec.description,
    inputSchema: z.toJSONSchema(spec.schema),
    execute: (input, options) => {
      if (!validateInput) {
        return spec.execute((input ?? {}) as z.infer<S>, options);
      }
      const parsed = spec.schema.safeParse(input ?? {});
      if (!parsed.success) {
        // Resolve a structured error payload rather than throwing: native
        // WebMCP turns unhandled rejections into a generic OperationError.
        return {
          ok: false,
          error: `Invalid input for ${spec.name}: ${formatValidationError(parsed.error)}`,
        };
      }
      return spec.execute(parsed.data, options);
    },
  };

  if (spec.annotations) {
    tool.annotations = spec.annotations;
  }
  if (spec.outputSchema) {
    tool.outputSchema = z.toJSONSchema(spec.outputSchema);
  }

  return tool;
}

/**
 * Canonical Minesweeper tool definitions shaped for WebMCP
 * (`document.modelContext.registerTool`). The same definitions are bridged
 * into `LanguageModel.create({ tools })` via `mcpToolsAsLanguageModelTools`.
 */
export function minesweeperTools(engine: MinesweeperEngine): WebMCP.ModelContextTool[] {
  return [
    defineTool({
      name: "get_game_rules",
      description:
        "Learn the complete Minesweeper rules, coordinate system, cell states, actions, difficulty presets, and win/loss conditions before playing.",
      annotations: { readOnlyHint: true },
      schema: EmptyInput,
      execute() {
        return GAME_RULES;
      },
    }),
    defineTool({
      name: "get_play_strategy",
      description:
        "Learn an ordered Minesweeper strategy for finding forced mines, finding safe cells, chording safely, and minimizing risk when a guess is unavoidable.",
      annotations: { readOnlyHint: true },
      schema: EmptyInput,
      execute() {
        return PLAY_STRATEGY;
      },
    }),
    defineTool({
      name: "analyze_board",
      description:
        "Analyze the current public board without modifying it. Use before choosing a move to get one deduction-backed action or the lowest-risk probabilistic reveal.",
      annotations: { readOnlyHint: true },
      schema: EmptyInput,
      outputSchema: AnalyzeBoardOutput,
      execute() {
        return analyzeBoard(engine.getPublicView());
      },
    }),
    defineTool({
      name: "start_new_game",
      description:
        "Start or reset a Minesweeper game at a preset difficulty ('beginner' 9x9/10 mines, 'intermediate' 16x16/40 mines, 'expert' 16x30/99 mines) or a custom board size.",
      schema: StartNewGameInput,
      execute(input) {
        const result = engine.newGame(input, "agent");
        return {
          ok: result.ok,
          status: result.status,
          message: result.message,
          board: engine.getPublicView(),
        };
      },
    }),
    defineTool({
      name: "reveal_cell",
      description:
        "Reveal a hidden cell. Use when deduction or a guess selects a cell to open; empty cells cascade and revealing a mine ends the game.",
      schema: CellCoordInput,
      execute({ row, col }) {
        const result = engine.reveal(row, col, "agent");
        return {
          ok: result.ok,
          status: result.status,
          message: result.message,
          board: engine.getPublicView(),
        };
      },
    }),
    defineTool({
      name: "toggle_flag",
      description:
        "Toggle a mine flag on a hidden or flagged cell. Use to mark proven or suspected mines and prevent accidental reveals.",
      schema: CellCoordInput,
      execute({ row, col }) {
        const result = engine.toggleFlag(row, col, "agent");
        return {
          ok: result.ok,
          status: result.status,
          message: result.message,
          board: engine.getPublicView(),
        };
      },
    }),
    defineTool({
      name: "chord_cell",
      description:
        "Reveal all remaining unflagged neighbors around a revealed numbered cell whose adjacent flags match its number. Use after flagging all mines around a number.",
      schema: CellCoordInput,
      execute({ row, col }) {
        const result = engine.chord(row, col, "agent");
        return {
          ok: result.ok,
          status: result.status,
          message: result.message,
          board: engine.getPublicView(),
        };
      },
    }),
    defineTool({
      name: "get_board_state",
      description:
        "Return the full current public board grid, game status, dimensions, and counters. Use when you need cell-by-cell visibility across the entire board.",
      annotations: { readOnlyHint: true },
      schema: EmptyInput,
      outputSchema: BoardStateOutput,
      execute() {
        return engine.getPublicView();
      },
    }),
    defineTool({
      name: "get_game_status",
      description:
        "Return a compact summary of the current game without the cell grid. Use to check progress, remaining mines, or whether the game is won or lost.",
      annotations: { readOnlyHint: true },
      schema: EmptyInput,
      outputSchema: GameStatusOutput,
      execute() {
        const view = engine.getPublicView();
        return {
          status: view.status,
          rows: view.rows,
          cols: view.cols,
          mines: view.mines,
          minesRemaining: view.minesRemaining,
          cellsRevealed: view.cellsRevealed,
          elapsedMs: view.elapsedMs,
          difficulty: view.difficulty,
        };
      },
    }),
  ];
}
