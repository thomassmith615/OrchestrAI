/**
 * Relevance ranking.
 *
 * No embeddings and no model call: ranking must be cheap enough to run before
 * every request. The signals are deliberately explainable, because when the
 * wrong files reach the model the first question is always "why was that
 * chosen", and `orch context` has to be able to answer it.
 */
import type { FileEntry } from "../repo/scan.js";
import { stem as stemWord, taskTerms } from "./terms.js";

export interface RankedFile {
  readonly file: FileEntry;
  readonly score: number;
  /** Human readable justification, shown by `orch context`. */
  readonly reasons: readonly string[];
}

export interface RankOptions {
  /** Terms from the task at hand. Matching paths are boosted heavily. */
  readonly focus?: readonly string[];
  /** Paths touched by recent commits, relative to the repository root. */
  readonly recent?: readonly string[];
  /**
   * Reads a file's text, so focus terms can match what a file says and not
   * only what it is called. In a large repository the file a task concerns is
   * usually found by its contents: the function it calls, the constant it
   * uses, the mistake it repeats.
   */
  readonly read?: (path: string) => string | null;
  /**
   * The task in plain language. Its words are weighed by how rare they are in
   * this repository: a word in every file says nothing, one in six files says
   * where to look. Needs `read`.
   */
  readonly task?: string;
}

/** A task word and how much finding it in a file is worth, from 0 to 1. */
export interface TaskTerm {
  readonly term: string;
  readonly weight: number;
  /** Files that mention it. */
  readonly files: number;
}

/** Points for a task word in a file's path, and in its contents, at full weight. */
const TASK_PATH_MATCH = 12;
const TASK_CONTENT_MATCH = 6;
/** Files up to this size earn full points for task words. */
const TASK_FULL_BYTES = 40_000;
/** A word in more than this share of files is too common to point anywhere. */
const TASK_COMMON = 0.2;

interface TaskScoring {
  readonly terms: readonly (TaskTerm & { readonly stem: string })[];
  readonly text: (path: string) => string;
}

/** Points per focus term found in a file's contents (a path match earns 10). */
const CONTENT_MATCH = 4;

/** Files that describe the project rather than implement it. */
const ENTRY_NAMES: ReadonlySet<string> = new Set([
  "readme.md",
  "package.json",
  "pom.xml",
  "pyproject.toml",
  "go.mod",
  "cargo.toml",
  "makefile",
  "dockerfile",
]);

const INDEX_STEMS: ReadonlySet<string> = new Set([
  "index",
  "main",
  "app",
  "cli",
  "server",
]);

const DOC_DIRS: ReadonlySet<string> = new Set(["docs", "doc"]);
const TEST_MARKERS: readonly string[] = ["test", "spec", "__tests__", "fixture"];

function basename(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1);
}

function stem(name: string): string {
  const dot = name.indexOf(".");
  return (dot > 0 ? name.slice(0, dot) : name).toLowerCase();
}

function looksLikeTest(path: string): boolean {
  const lower = path.toLowerCase();
  return TEST_MARKERS.some((marker) => lower.includes(marker));
}

export function scoreFile(
  file: FileEntry,
  options: RankOptions = {},
  task: TaskScoring | null = null,
): RankedFile {
  const reasons: string[] = [];
  let score = 1;

  const name = basename(file.path);
  const lowerName = name.toLowerCase();
  const depth = file.path.split("/").length - 1;

  if (ENTRY_NAMES.has(lowerName)) {
    score += 6;
    reasons.push("project manifest");
  }

  if (INDEX_STEMS.has(stem(name))) {
    score += 3;
    reasons.push("entry point");
  }

  // Shallow files describe the shape of a project; deep ones are details.
  const depthBonus = Math.max(0, 3 - depth);
  if (depthBonus > 0) {
    score += depthBonus;
    reasons.push("near the root");
  }

  if (DOC_DIRS.has(file.path.split("/")[0]?.toLowerCase() ?? "")) {
    score += 2;
    reasons.push("documentation");
  }

  if (looksLikeTest(file.path)) {
    score -= 2;
    reasons.push("test file");
  }

  const focus = options.focus ?? [];
  if (focus.length > 0) {
    const lowerPath = file.path.toLowerCase();
    const hits = focus.filter((term) =>
      lowerPath.includes(term.toLowerCase()),
    );
    if (hits.length > 0) {
      score += 10 * hits.length;
      reasons.push(`matches ${hits.join(", ")}`);
    }

    const text = options.read?.(file.path);
    if (text) {
      const mentioned = focus.filter((term) => !hits.includes(term) && text.includes(term));
      if (mentioned.length > 0) {
        score += CONTENT_MATCH * mentioned.length;
        reasons.push(`mentions ${mentioned.join(", ")}`);
      }
    }
  }

  if (task) {
    const lowerPath = file.path.toLowerCase();
    const text = task.text(file.path);
    const found: string[] = [];
    let points = 0;
    for (const t of task.terms) {
      if (lowerPath.includes(t.stem)) points += TASK_PATH_MATCH * t.weight;
      else if (text.includes(t.stem)) points += TASK_CONTENT_MATCH * t.weight;
      else continue;
      found.push(t.term);
    }
    if (found.length > 0) {
      // A changelog or a data dump mentions every word eventually. Past about
      // 40 KB a match is worth less, in proportion to how much text it hid in.
      points *= Math.min(1, Math.sqrt(TASK_FULL_BYTES / Math.max(1, file.bytes)));
      score += Math.round(points * 10) / 10;
      reasons.push(`about ${found.join(", ")}`);
    }
  }

  if (options.recent?.includes(file.path) === true) {
    score += 4;
    reasons.push("recently changed");
  }

  // Very large files crowd out several smaller ones for the same budget.
  if (file.bytes > 40_000) {
    score -= 2;
    reasons.push("large file");
  }

  if (reasons.length === 0) {
    // Every included file must be explainable, even the unremarkable ones.
    reasons.push("source file");
  }

  return { file, score, reasons };
}

export function rankFiles(
  files: readonly FileEntry[],
  options: RankOptions = {},
): readonly RankedFile[] {
  const candidates = files.filter((file) => !file.binary && !file.oversized);
  const task = taskScoring(candidates, options);
  return candidates
    .map((file) => scoreFile(file, options, task))
    .sort(
      (a, b) => b.score - a.score || a.file.path.localeCompare(b.file.path),
    );
}

/**
 * The task's words, weighted by rarity across the candidates, or null when
 * there is no task or no way to read files.
 */
function taskScoring(files: readonly FileEntry[], options: RankOptions): TaskScoring | null {
  if (!options.task || !options.read || files.length === 0) return null;
  const cache = new Map<string, string>();
  const text = (path: string): string => {
    let value = cache.get(path);
    if (value === undefined) {
      value = (options.read?.(path) ?? "").toLowerCase();
      cache.set(path, value);
    }
    return value;
  };
  const terms = weighTaskTerms(files, options.task, text);
  return terms.length === 0 ? null : { terms, text };
}

/**
 * Weighs each task word by inverse document frequency, scaled to 0..1: a word
 * in one file weighs 1, one in a fifth of the files or more weighs nothing.
 */
export function weighTaskTerms(
  files: readonly FileEntry[],
  task: string,
  text: (path: string) => string,
): (TaskTerm & { stem: string })[] {
  const n = files.length;
  const result: (TaskTerm & { stem: string })[] = [];
  for (const term of taskTerms(task)) {
    const s = stemWord(term);
    let df = 0;
    for (const file of files) {
      if (file.path.toLowerCase().includes(s) || text(file.path).includes(s)) df += 1;
    }
    // In a handful of files every word is "common"; rarity only means something at scale.
    if (df === 0 || (n >= 10 && df / n > TASK_COMMON)) continue;
    const weight = n < 2 ? 1 : Math.log(n / df) / Math.log(n);
    result.push({ term, stem: s, files: df, weight: Math.round(weight * 100) / 100 });
  }
  return result.sort((a, b) => b.weight - a.weight);
}
