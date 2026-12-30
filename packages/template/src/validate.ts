import type { AnswerPayload } from "@sorot/core";
import {
  FREE_TEXT_ANSWER_TYPES,
  ProjectTemplateSchema,
  type ContentKind,
  type ProjectTemplate,
  type TemplateAnswer,
  type TemplateAnswerType,
  type TemplateOption
} from "./schema.js";

export interface TemplateValidationError {
  path: string;
  code: string;
  message: string;
  fix: string;
}

export type TemplateValidationResult =
  | { ok: true; value: ProjectTemplate; errors: [] }
  | { ok: false; value: null; errors: TemplateValidationError[] };

const UNSAFE_PATTERNS: Array<{ rx: RegExp; reason: string }> = [
  { rx: /<\s*(script|style|iframe|object|embed|img|svg|link)\b/i, reason: "HTML/script tag" },
  { rx: /\bjavascript\s*:/i, reason: "javascript: URI" },
  { rx: /\bon\w+\s*=/i, reason: "inline HTML event handler" },
  { rx: /\burl\s*\(/i, reason: "CSS url() expression" },
  { rx: /https?:\/\//i, reason: "external auto-loaded URL" }
];

function checkSafeStrings(
  value: unknown,
  path: string,
  errors: TemplateValidationError[]
): void {
  if (typeof value === "string") {
    for (const pat of UNSAFE_PATTERNS) {
      if (pat.rx.test(value)) {
        errors.push({
          path,
          code: "unsafe_content",
          message: `Disallowed ${pat.reason} in pure-data template.`,
          fix: `Remove HTML, CSS, scripts, or external URLs from "${path}".`
        });
        break;
      }
    }
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((item, idx) => checkSafeStrings(item, `${path}[${idx}]`, errors));
    return;
  }
  if (value && typeof value === "object") {
    for (const [k, v] of Object.entries(value)) {
      checkSafeStrings(v, path ? `${path}.${k}` : k, errors);
    }
  }
}

function maxTreeDepth(options: readonly TemplateOption[], depth = 1): number {
  let max = depth;
  for (const opt of options) {
    if (typeof opt !== "string" && opt.children && opt.children.length > 0) {
      max = Math.max(max, maxTreeDepth(opt.children, depth + 1));
    }
  }
  return max;
}

const REQUIRED_CONTENT_BY_ANSWER: Partial<Record<TemplateAnswerType, ContentKind[]>> = {
  box: ["image"],
  polygon: ["image"],
  caption: ["image"],
  transcribe: ["image"],
  fields: ["image"],
  keypoints: ["image"],
  mask: ["image"],
  tracks: ["video"],
  contours: ["volume"],
  cuboids: ["cloud"],
  pages: ["pdf"],
  turns: ["messages"],
  compare: ["responses"],
  rank: ["responses"],
  segments: ["audio", "signal"],
  events: ["audio", "signal"]
};

export function validateTemplate(input: unknown): TemplateValidationResult {
  const parsed = ProjectTemplateSchema.safeParse(input);
  if (!parsed.success) {
    const errors: TemplateValidationError[] = parsed.error.issues.map((issue) => {
      const path = issue.path.join(".") || "$";
      const isUnrecognized = issue.code === "unrecognized_keys";
      return {
        path,
        code: isUnrecognized ? "unknown_key" : issue.code,
        message: issue.message,
        fix: isUnrecognized
          ? `Remove unrecognized keys at "${path}".`
          : `Fix field "${path}": ${issue.message}.`
      };
    });
    return { ok: false, value: null, errors };
  }

  const tpl = parsed.data;
  const errors: TemplateValidationError[] = [];

  checkSafeStrings(tpl, "", errors);

  const contentSet = new Set(tpl.content);
  const answerById = new Map<string, TemplateAnswer>();
  for (let i = 0; i < tpl.answers.length; i += 1) {
    const ans = tpl.answers[i]!;
    if (answerById.has(ans.id)) {
      errors.push({
        path: `answers[${i}].id`,
        code: "duplicate_answer_id",
        message: `Duplicate answer id "${ans.id}".`,
        fix: `Give answer "${ans.id}" a unique id.`
      });
    }
    answerById.set(ans.id, ans);
  }

  for (let i = 0; i < tpl.answers.length; i += 1) {
    const ans = tpl.answers[i]!;
    const p = `answers[${i}]`;

    const reqContent = REQUIRED_CONTENT_BY_ANSWER[ans.type];
    if (reqContent && !reqContent.some((k) => contentSet.has(k))) {
      errors.push({
        path: p,
        code: "missing_content",
        message: `Answer type "${ans.type}" requires content to include one of: ${reqContent.join(", ")}.`,
        fix: `Add "${reqContent[0]}" to the template "content" array.`
      });
    }

    if (ans.type === "relation") {
      const target = ans.from ? answerById.get(ans.from) : undefined;
      if (!target || target.type !== "highlight") {
        errors.push({
          path: `${p}.from`,
          code: "invalid_relation_from",
          message: `Relation answer "${ans.id}" must reference a "highlight" answer via "from".`,
          fix: `Set "from" to the id of an existing "highlight" answer.`
        });
      }
    }

    if (ans.type === "tree") {
      if (!ans.options || ans.options.length === 0) {
        errors.push({
          path: `${p}.options`,
          code: "missing_options",
          message: `Tree answer "${ans.id}" requires non-empty options.`,
          fix: `Provide at least one top-level option in "${p}.options".`
        });
      } else if (maxTreeDepth(ans.options) > 6) {
        errors.push({
          path: `${p}.options`,
          code: "tree_too_deep",
          message: `Tree answer "${ans.id}" exceeds maximum depth of 6 levels.`,
          fix: `Flatten "${p}.options" to at most 6 levels.`
        });
      }
    }

    if (ans.type === "keypoints") {
      if (!ans.points || ans.points.length === 0) {
        errors.push({
          path: `${p}.points`,
          code: "missing_keypoints",
          message: `Keypoints answer "${ans.id}" requires a non-empty "points" list.`,
          fix: `Add skeleton point names in "${p}.points".`
        });
      } else if (ans.edges) {
        const ptSet = new Set(ans.points);
        for (const [a, b] of ans.edges) {
          if (!ptSet.has(a) || !ptSet.has(b)) {
            errors.push({
              path: `${p}.edges`,
              code: "invalid_keypoint_edge",
              message: `Edge [${a}, ${b}] references a point not listed in "points".`,
              fix: `Ensure all edge endpoints exist in "${p}.points".`
            });
          }
        }
      }
    }

    if (ans.minWords !== undefined && ans.maxWords !== undefined && ans.minWords > ans.maxWords) {
      errors.push({
        path: `${p}.maxWords`,
        code: "invalid_word_range",
        message: `minWords (${ans.minWords}) cannot exceed maxWords (${ans.maxWords}).`,
        fix: `Set maxWords >= minWords.`
      });
    }
  }

  if (errors.length > 0) {
    return { ok: false, value: null, errors };
  }

  // Normalize default `count` for free-text answers (false by default)
  const normalized: ProjectTemplate = {
    ...tpl,
    answers: tpl.answers.map((a) => ({
      ...a,
      count: a.count ?? !FREE_TEXT_ANSWER_TYPES.has(a.type)
    }))
  };

  return { ok: true, value: normalized, errors: [] };
}

function collectOptionIds(options: readonly TemplateOption[] | undefined): Set<string> {
  const out = new Set<string>();
  if (!options) return out;
  for (const opt of options) {
    if (typeof opt === "string") {
      out.add(opt);
    } else {
      out.add(opt.id);
      out.add(opt.name);
      if (opt.children) {
        for (const childId of collectOptionIds(opt.children)) {
          out.add(childId);
        }
      }
    }
  }
  return out;
}

const PAYLOAD_TO_TEMPLATE_TYPES: Record<AnswerPayload["type"], TemplateAnswerType[]> = {
  span: ["highlight"],
  class: ["choice"],
  scale: ["scale"],
  relation: ["relation"],
  bbox: ["box"],
  obb: ["box"],
  polygon: ["polygon"],
  region: ["transcribe"],
  text: ["caption", "write", "correction"],
  qa: ["qa"],
  prefer: ["compare"],
  rank: ["rank"],
  reply: ["write", "turns"],
  turn: ["turns"],
  link: ["fields"],
  fields: ["fields"],
  tree: ["tree"],
  keypoints: ["keypoints"],
  mask: ["mask"],
  segment: ["segments"],
  event: ["events"],
  track: ["tracks"],
  contour: ["contours"],
  cuboid: ["cuboids"],
  pages: ["pages"],
  sample_tags: []
};

export function validateAnswerAgainstTemplate(
  template: ProjectTemplate,
  payloads: readonly AnswerPayload[]
): { ok: boolean; errors: string[] } {
  const errors: string[] = [];

  for (const p of payloads) {
    if (p.type === "sample_tags") continue;
    const allowedTemplateTypes = PAYLOAD_TO_TEMPLATE_TYPES[p.type];
    const matchingAnswers = template.answers.filter((a) =>
      allowedTemplateTypes.includes(a.type)
    );
    if (matchingAnswers.length === 0) {
      errors.push(`Payload type "${p.type}" is not permitted by template "${template.name}".`);
      continue;
    }

    if ("label" in p && typeof p.label === "string") {
      const allAllowedLabels = new Set<string>();
      for (const a of matchingAnswers) {
        for (const id of collectOptionIds(a.options)) {
          allAllowedLabels.add(id);
        }
      }
      if (allAllowedLabels.size > 0 && !allAllowedLabels.has(p.label)) {
        errors.push(`Label "${p.label}" is not defined in template "${template.name}".`);
      }
    }

    if (p.type === "keypoints") {
      const kpAns = matchingAnswers.find((a) => a.type === "keypoints");
      if (kpAns?.points && p.points.length !== kpAns.points.length) {
        errors.push(
          `Keypoints count (${p.points.length}) does not match skeleton length (${kpAns.points.length}).`
        );
      }
    }
  }

  return { ok: errors.length === 0, errors };
}
