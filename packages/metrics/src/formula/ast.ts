export type FormulaNode =
  | { kind: "number"; value: number }
  | { kind: "string"; value: string }
  | { kind: "field"; name: string }
  | { kind: "binary"; op: "+" | "-" | "*" | "/" | "^" | "==" | "!=" | "<" | "<=" | ">" | ">=" | "AND" | "OR"; left: FormulaNode; right: FormulaNode }
  | { kind: "unary"; op: "-" | "NOT"; expr: FormulaNode }
  | { kind: "if"; cond: FormulaNode; thenExpr: FormulaNode; elseExpr: FormulaNode }
  | { kind: "call"; fn: string; args: FormulaNode[] }
  | { kind: "lod"; mode: "FIXED" | "INCLUDE" | "EXCLUDE"; dims: string[]; expr: FormulaNode };

export class FormulaError extends Error {
  readonly position: number;
  readonly availableColumns: readonly string[];

  constructor(message: string, position: number, availableColumns: readonly string[] = []) {
    const colHint =
      availableColumns.length > 0
        ? ` Available columns: ${availableColumns.join(", ")}.`
        : "";
    super(`Formula error at position ${position}: ${message}.${colHint}`);
    this.name = "FormulaError";
    this.position = position;
    this.availableColumns = availableColumns;
  }
}
