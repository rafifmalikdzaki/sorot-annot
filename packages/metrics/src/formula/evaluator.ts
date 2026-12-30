import { cohenKappa, gwetAC1, pabak, percentAgreement } from "../categorical.js";
import { entropy } from "../advanced.js";
import { FormulaError, type FormulaNode } from "./ast.js";
import { translateLatexToFormula } from "./latex.js";

type Token =
  | { type: "num"; value: number; pos: number }
  | { type: "str"; value: string; pos: number }
  | { type: "field"; value: string; pos: number }
  | { type: "ident"; value: string; pos: number }
  | { type: "op"; value: string; pos: number }
  | { type: "punct"; value: string; pos: number };

function tokenize(input: string, availableColumns: readonly string[]): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  while (i < input.length) {
    const ch = input[i]!;
    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }
    if (ch === "[") {
      const end = input.indexOf("]", i + 1);
      if (end === -1) throw new FormulaError("Unclosed field bracket '['", i, availableColumns);
      tokens.push({ type: "field", value: input.slice(i + 1, end).trim(), pos: i });
      i = end + 1;
      continue;
    }
    if (ch === '"') {
      const end = input.indexOf('"', i + 1);
      if (end === -1) throw new FormulaError("Unclosed string quote", i, availableColumns);
      tokens.push({ type: "str", value: input.slice(i + 1, end), pos: i });
      i = end + 1;
      continue;
    }
    if (/[0-9]/.test(ch) || (ch === "." && /[0-9]/.test(input[i + 1] ?? ""))) {
      const start = i;
      while (i < input.length && /[0-9.]/.test(input[i]!)) i += 1;
      const num = Number(input.slice(start, i));
      if (!Number.isFinite(num)) throw new FormulaError("Invalid number", start, availableColumns);
      tokens.push({ type: "num", value: num, pos: start });
      continue;
    }
    if (/[A-Za-z_]/.test(ch)) {
      const start = i;
      while (i < input.length && /[A-Za-z0-9_]/.test(input[i]!)) i += 1;
      tokens.push({ type: "ident", value: input.slice(start, i), pos: start });
      continue;
    }
    const two = input.slice(i, i + 2);
    if (two === "==" || two === "!=" || two === "<=" || two === ">=") {
      tokens.push({ type: "op", value: two, pos: i });
      i += 2;
      continue;
    }
    if ("+-*/^<>".includes(ch)) {
      tokens.push({ type: "op", value: ch, pos: i });
      i += 1;
      continue;
    }
    if ("(){}:,".includes(ch)) {
      tokens.push({ type: "punct", value: ch, pos: i });
      i += 1;
      continue;
    }
    throw new FormulaError(`Unexpected character "${ch}"`, i, availableColumns);
  }
  return tokens;
}

export function parseFormula(
  source: string,
  availableColumns: readonly string[] = []
): FormulaNode {
  const tokens = tokenize(source, availableColumns);
  let pos = 0;

  const peek = () => tokens[pos];
  const consume = () => tokens[pos++]!;
  const expectPunct = (ch: string) => {
    const t = peek();
    if (!t || t.type !== "punct" || t.value !== ch) {
      throw new FormulaError(`Expected "${ch}"`, t?.pos ?? source.length, availableColumns);
    }
    pos += 1;
  };

  function parseOr(): FormulaNode {
    let left = parseAnd();
    while (peek()?.type === "ident" && String(peek()!.value).toUpperCase() === "OR") {
      consume();
      left = { kind: "binary", op: "OR", left, right: parseAnd() };
    }
    return left;
  }

  function parseAnd(): FormulaNode {
    let left = parseCmp();
    while (peek()?.type === "ident" && String(peek()!.value).toUpperCase() === "AND") {
      consume();
      left = { kind: "binary", op: "AND", left, right: parseCmp() };
    }
    return left;
  }

  function parseCmp(): FormulaNode {
    let left = parseAdd();
    const t = peek();
    if (t?.type === "op" && ["==", "!=", "<", "<=", ">", ">="].includes(t.value)) {
      consume();
      left = {
        kind: "binary",
        op: t.value as "==" | "!=" | "<" | "<=" | ">" | ">=",
        left,
        right: parseAdd()
      };
    }
    return left;
  }

  function parseAdd(): FormulaNode {
    let left = parseMul();
    while (peek()?.type === "op" && (peek()!.value === "+" || peek()!.value === "-")) {
      const op = consume().value as "+" | "-";
      left = { kind: "binary", op, left, right: parseMul() };
    }
    return left;
  }

  function parseMul(): FormulaNode {
    let left = parsePow();
    while (peek()?.type === "op" && (peek()!.value === "*" || peek()!.value === "/")) {
      const op = consume().value as "*" | "/";
      left = { kind: "binary", op, left, right: parsePow() };
    }
    return left;
  }

  function parsePow(): FormulaNode {
    let left = parseUnary();
    while (peek()?.type === "op" && peek()!.value === "^") {
      consume();
      left = { kind: "binary", op: "^", left, right: parseUnary() };
    }
    return left;
  }

  function parseUnary(): FormulaNode {
    const t = peek();
    if (t?.type === "op" && t.value === "-") {
      consume();
      return { kind: "unary", op: "-", expr: parseUnary() };
    }
    if (t?.type === "ident" && t.value.toUpperCase() === "NOT") {
      consume();
      return { kind: "unary", op: "NOT", expr: parseUnary() };
    }
    return parsePrimary();
  }

  function parsePrimary(): FormulaNode {
    const t = peek();
    if (!t) throw new FormulaError("Unexpected end of expression", source.length, availableColumns);

    if (t.type === "num") {
      consume();
      return { kind: "number", value: t.value };
    }
    if (t.type === "str") {
      consume();
      return { kind: "string", value: t.value };
    }
    if (t.type === "field") {
      consume();
      return { kind: "field", name: t.value };
    }
    if (t.type === "punct" && t.value === "(") {
      consume();
      const expr = parseOr();
      expectPunct(")");
      return expr;
    }
    if (t.type === "punct" && t.value === "{") {
      consume();
      let mode: "FIXED" | "INCLUDE" | "EXCLUDE" = "FIXED";
      const dims: string[] = [];
      const next = peek();
      if (
        next?.type === "ident" &&
        ["FIXED", "INCLUDE", "EXCLUDE"].includes(String(next.value).toUpperCase())
      ) {
        mode = String(consume().value).toUpperCase() as "FIXED" | "INCLUDE" | "EXCLUDE";
        while (peek()?.type === "field") {
          dims.push(String(consume().value));
          if (peek()?.type === "punct" && peek()!.value === ",") consume();
        }
        expectPunct(":");
      }
      const expr = parseOr();
      expectPunct("}");
      return { kind: "lod", mode, dims, expr };
    }
    if (t.type === "ident") {
      const upper = t.value.toUpperCase();
      if (upper === "IF") {
        consume();
        const cond = parseOr();
        const thenTok = peek();
        if (thenTok?.type !== "ident" || thenTok.value.toUpperCase() !== "THEN") {
          throw new FormulaError("Expected THEN", thenTok?.pos ?? source.length, availableColumns);
        }
        consume();
        const thenExpr = parseOr();
        const elseTok = peek();
        if (elseTok?.type !== "ident" || elseTok.value.toUpperCase() !== "ELSE") {
          throw new FormulaError("Expected ELSE", elseTok?.pos ?? source.length, availableColumns);
        }
        consume();
        const elseExpr = parseOr();
        const endTok = peek();
        if (endTok?.type !== "ident" || endTok.value.toUpperCase() !== "END") {
          throw new FormulaError("Expected END", endTok?.pos ?? source.length, availableColumns);
        }
        consume();
        return { kind: "if", cond, thenExpr, elseExpr };
      }
      consume();
      if (peek()?.type === "punct" && peek()!.value === "(") {
        consume();
        const args: FormulaNode[] = [];
        if (!(peek()?.type === "punct" && peek()!.value === ")")) {
          args.push(parseOr());
          while (peek()?.type === "punct" && peek()!.value === ",") {
            consume();
            args.push(parseOr());
          }
        }
        expectPunct(")");
        return { kind: "call", fn: upper, args };
      }
      return { kind: "field", name: t.value };
    }
    throw new FormulaError(`Unexpected token "${t.value}"`, t.pos, availableColumns);
  }

  const ast = parseOr();
  if (pos < tokens.length) {
    throw new FormulaError(
      `Unexpected trailing token "${tokens[pos]!.value}"`,
      tokens[pos]!.pos,
      availableColumns
    );
  }
  return ast;
}

export type FormulaRow = Record<string, string | number | boolean | null | undefined>;

export interface EvalResult {
  defined: boolean;
  value?: number | boolean | string;
  reason?: string;
}

function numericValues(rows: readonly FormulaRow[], node: FormulaNode, cols: readonly string[]): number[] {
  const out: number[] = [];
  for (const row of rows) {
    const v = evalScalar(node, row, rows, cols);
    if (typeof v === "number" && Number.isFinite(v)) out.push(v);
  }
  return out;
}

function evalScalar(
  node: FormulaNode,
  row: FormulaRow,
  allRows: readonly FormulaRow[],
  cols: readonly string[]
): number | boolean | string | null {
  switch (node.kind) {
    case "number":
      return node.value;
    case "string":
      return node.value;
    case "field": {
      if (!(node.name in row)) {
        throw new FormulaError(`Unknown column "[${node.name}]"`, 0, cols);
      }
      return row[node.name] ?? null;
    }
    case "unary": {
      const val = evalScalar(node.expr, row, allRows, cols);
      if (node.op === "-") return typeof val === "number" ? -val : NaN;
      return !val;
    }
    case "if": {
      const c = evalScalar(node.cond, row, allRows, cols);
      return c ? evalScalar(node.thenExpr, row, allRows, cols) : evalScalar(node.elseExpr, row, allRows, cols);
    }
    case "binary": {
      const l = evalScalar(node.left, row, allRows, cols);
      const r = evalScalar(node.right, row, allRows, cols);
      switch (node.op) {
        case "+": return Number(l) + Number(r);
        case "-": return Number(l) - Number(r);
        case "*": return Number(l) * Number(r);
        case "/": return Number(r) === 0 ? NaN : Number(l) / Number(r);
        case "^": return Number(l) ** Number(r);
        case "==": return l === r;
        case "!=": return l !== r;
        case "<": return Number(l) < Number(r);
        case "<=": return Number(l) <= Number(r);
        case ">": return Number(l) > Number(r);
        case ">=": return Number(l) >= Number(r);
        case "AND": return Boolean(l) && Boolean(r);
        case "OR": return Boolean(l) || Boolean(r);
      }
      break;
    }
    case "lod": {
      let groupRows = allRows;
      if (node.mode === "FIXED" && node.dims.length > 0) {
        groupRows = allRows.filter((r) => node.dims.every((d) => r[d] === row[d]));
      }
      const res = evalAggregate(node.expr, groupRows, cols);
      return res.defined ? (res.value ?? null) : null;
    }
    case "call": {
      const fn = node.fn;
      if (fn === "SQRT") return Math.sqrt(Number(evalScalar(node.args[0]!, row, allRows, cols)));
      if (fn === "LOG") return Math.log(Number(evalScalar(node.args[0]!, row, allRows, cols)));
      if (fn === "EXP") return Math.exp(Number(evalScalar(node.args[0]!, row, allRows, cols)));
      if (fn === "ABS") return Math.abs(Number(evalScalar(node.args[0]!, row, allRows, cols)));
      const agg = evalAggregate(node, allRows, cols);
      return agg.defined ? (agg.value ?? null) : NaN;
    }
  }
}

export function evalAggregate(
  node: FormulaNode,
  rows: readonly FormulaRow[],
  cols: readonly string[]
): EvalResult {
  if (node.kind === "number" || node.kind === "string" || node.kind === "binary" || node.kind === "unary" || node.kind === "if") {
    const val = evalScalar(node, rows[0] ?? {}, rows, cols);
    if (typeof val === "number" && !Number.isFinite(val)) {
      return { defined: false, reason: "division_by_zero_or_nan" };
    }
    return val === null ? { defined: false, reason: "null_value" } : { defined: true, value: val };
  }
  if (node.kind === "lod") {
    const scopeRows =
      node.mode === "FIXED" && node.dims.length > 0 && rows[0]
        ? rows.filter((r) => node.dims.every((d) => r[d] === rows[0]![d]))
        : rows;
    return evalAggregate(node.expr, scopeRows, cols);
  }
  if (node.kind === "field") {
    const vals = numericValues(rows, node, cols);
    if (vals.length === 0) return { defined: false, reason: "empty_field" };
    return { defined: true, value: vals[0]! };
  }

  const fn = node.fn;
  const arg0 = node.args[0];
  if (fn === "COUNT") return { defined: true, value: rows.length };
  if (fn === "COUNTD" && arg0 && arg0.kind === "field") {
    const distinct = new Set(rows.map((r) => String(r[arg0.name] ?? "")));
    return { defined: true, value: distinct.size };
  }
  if (["SUM", "AVG", "MIN", "MAX", "MEDIAN", "STDEV"].includes(fn) && arg0) {
    const vals = numericValues(rows, arg0, cols);
    if (vals.length === 0) return { defined: false, reason: "no_numeric_values" };
    if (fn === "SUM") return { defined: true, value: vals.reduce((a, b) => a + b, 0) };
    if (fn === "AVG") return { defined: true, value: vals.reduce((a, b) => a + b, 0) / vals.length };
    if (fn === "MIN") return { defined: true, value: Math.min(...vals) };
    if (fn === "MAX") return { defined: true, value: Math.max(...vals) };
    if (fn === "MEDIAN") {
      const s = [...vals].sort((a, b) => a - b);
      const mid = Math.floor(s.length / 2);
      return {
        defined: true,
        value: s.length % 2 === 1 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2
      };
    }
    const mean = vals.reduce((a, b) => a + b, 0) / vals.length;
    const variance = vals.reduce((acc, v) => acc + (v - mean) ** 2, 0) / vals.length;
    return { defined: true, value: Math.sqrt(variance) };
  }
  if (fn === "ENTROPY" && arg0 && arg0.kind === "field") {
    const counts = new Map<string, number>();
    for (const r of rows) {
      const k = String(r[arg0.name] ?? "");
      counts.set(k, (counts.get(k) ?? 0) + 1);
    }
    const probs = [...counts.values()].map((c) => c / Math.max(1, rows.length));
    return { defined: true, value: entropy(probs) };
  }
  if (["KAPPA", "AC1", "PABAK", "AGREE"].includes(fn) && node.args.length >= 2) {
    const colA = node.args[0]!;
    const colB = node.args[1]!;
    if (colA.kind !== "field" || colB.kind !== "field") {
      throw new FormulaError(`${fn} expects two column fields`, 0, cols);
    }
    const a = rows.map((r) => String(r[colA.name] ?? ""));
    const b = rows.map((r) => String(r[colB.name] ?? ""));
    const metric =
      fn === "KAPPA"
        ? cohenKappa(a, b)
        : fn === "AC1"
          ? gwetAC1(a, b)
          : fn === "PABAK"
            ? pabak(a, b)
            : percentAgreement(a, b);
    return metric.defined
      ? { defined: true, value: metric.value }
      : { defined: false, reason: metric.reason };
  }
  if (fn === "SQRT" && arg0) {
    const v = Number(evalScalar(arg0, rows[0] ?? {}, rows, cols));
    return v < 0 ? { defined: false, reason: "sqrt_negative" } : { defined: true, value: Math.sqrt(v) };
  }
  if (fn === "LOG" && arg0) {
    const v = Number(evalScalar(arg0, rows[0] ?? {}, rows, cols));
    return v <= 0 ? { defined: false, reason: "log_non_positive" } : { defined: true, value: Math.log(v) };
  }
  if (fn === "ABS" && arg0) {
    return { defined: true, value: Math.abs(Number(evalScalar(arg0, rows[0] ?? {}, rows, cols))) };
  }

  throw new FormulaError(`Unknown function "${fn}"`, 0, cols);
}

export function evaluateFormula(
  source: string,
  rows: readonly FormulaRow[],
  language: "lod" | "latex" = "lod"
): EvalResult {
  const cols = [...new Set(rows.flatMap((r) => Object.keys(r)))];
  const exprStr = language === "latex" ? translateLatexToFormula(source, cols) : source;
  const ast = parseFormula(exprStr, cols);
  return evalAggregate(ast, rows, cols);
}
