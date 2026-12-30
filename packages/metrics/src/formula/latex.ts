import { FormulaError } from "./ast.js";

const ALLOWED_LATEX_COMMANDS = new Set([
  "frac",
  "sqrt",
  "bar",
  "log",
  "cdot",
  "kappa",
  "alpha",
  "text"
]);

/**
 * Translates the supported LaTeX subset into Sorot formula expression syntax
 * that compiles through the exact same AST parser & evaluator (zero eval).
 * Rejects unknown commands with command name and character position.
 */
export function translateLatexToFormula(input: string, availableColumns: readonly string[] = []): string {
  // Reject any backslash command outside the allowlist
  const cmdRe = /\\([a-zA-Z]+)/g;
  let m: RegExpExecArray | null;
  while ((m = cmdRe.exec(input)) !== null) {
    const cmd = m[1]!;
    if (!ALLOWED_LATEX_COMMANDS.has(cmd)) {
      throw new FormulaError(`Unsupported LaTeX command "\\${cmd}"`, m.index, availableColumns);
    }
  }

  let s = input.trim();

  // Iteratively expand \frac{a}{b} -> ((a)/(b)), \sqrt{a} -> SQRT(a), \text{x} -> "x", \bar{x} -> AVG([x])
  const expandOneArg = (str: string, cmd: string, fn: (arg: string) => string): string => {
    const token = `\\${cmd}{`;
    let idx = str.indexOf(token);
    while (idx !== -1) {
      let depth = 1;
      let i = idx + token.length;
      while (i < str.length && depth > 0) {
        if (str[i] === "{") depth += 1;
        else if (str[i] === "}") depth -= 1;
        i += 1;
      }
      if (depth !== 0) {
        throw new FormulaError(`Unclosed brace in \\${cmd}`, idx, availableColumns);
      }
      const inner = str.slice(idx + token.length, i - 1);
      str = str.slice(0, idx) + fn(inner) + str.slice(i);
      idx = str.indexOf(token);
    }
    return str;
  };

  const expandFrac = (str: string): string => {
    const token = "\\frac{";
    let idx = str.indexOf(token);
    while (idx !== -1) {
      const readGroup = (start: number): { text: string; end: number } => {
        if (str[start] !== "{") {
          throw new FormulaError("Expected '{' in \\frac", start, availableColumns);
        }
        let depth = 1;
        let i = start + 1;
        while (i < str.length && depth > 0) {
          if (str[i] === "{") depth += 1;
          else if (str[i] === "}") depth -= 1;
          i += 1;
        }
        if (depth !== 0) {
          throw new FormulaError("Unclosed '{' in \\frac", start, availableColumns);
        }
        return { text: str.slice(start + 1, i - 1), end: i };
      };
      const num = readGroup(idx + 5);
      let nextPos = num.end;
      while (nextPos < str.length && /\s/.test(str[nextPos]!)) nextPos += 1;
      const den = readGroup(nextPos);
      str = `${str.slice(0, idx)}((${num.text})/(${den.text}))${str.slice(den.end)}`;
      idx = str.indexOf(token);
    }
    return str;
  };

  s = expandFrac(s);
  s = expandOneArg(s, "sqrt", (inner) => `SQRT(${inner})`);
  s = expandOneArg(s, "bar", (inner) => `AVG([${inner.trim()}])`);
  s = expandOneArg(s, "text", (inner) => `"${inner}"`);

  s = s
    .replaceAll("\\cdot", "*")
    .replaceAll("\\log", "LOG")
    .replaceAll("\\kappa", "KAPPA([A],[B])")
    .replaceAll("\\alpha", "ALPHA([A],[B])")
    .replace(/\bp_o\b/g, "[p_o]")
    .replace(/\bp_e\b/g, "[p_e]")
    .replace(/\bn\b/g, "[n]")
    .replace(/\bk\b/g, "[k]");

  return s;
}
