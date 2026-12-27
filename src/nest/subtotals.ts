// `check` over nested scopes: what each orchestrator's part holds, beside the verdict on the whole tree.
import type { Scope } from "../scopes.ts";
import { isAncestorAgent } from "./names.ts";

/** What one orchestrator's part of the tree holds. A finding can count in several parts, since parts nest and may share a file. */
export interface Subtotal {
  agent: string;
  /** Changes claimed by an agent below it. */
  changes: number;
  /** CREEP in a file one of its globs, or of an agent below it, matches, at either end of a move. */
  creep: number;
  /** New compiler errors in such a file. */
  errors: number;
}

export interface Subtotals {
  /** One per container, parents before the agents inside them, otherwise in name order. */
  parts: Subtotal[];
  /** CREEP and errors in files no part's globs match: nobody's, so the lead's. */
  outside: { creep: number; errors: number };
}

export interface SubtotalRow {
  file: string;
  /** Where a moved or renamed entity came from, when that is another file. */
  oldFile?: string;
  /** The agents that claim the change. */
  agents: string[];
  creep: boolean;
}

export interface SubtotalsOptions {
  /** Every recorded scope, containers' own included. */
  scopes: Scope[];
  /** Names of the agents that hold others. */
  containers: Set<string>;
  errors: { file: string }[];
}

/**
 * Counts changes, CREEP and errors per container; what no container's globs match is `outside`.
 * Parts come in name order by dotted part, so a parent precedes its agents.
 */
export function subtotalsOf(rows: SubtotalRow[], options: SubtotalsOptions): Subtotals {
  const containerNames = [...options.containers].sort((left, right) => subtotalsOfCompare(left, { right }));
  const parts: Subtotal[] = [];
  const matchers: Matcher[] = [];
  for (const container of containerNames) {
    const matches = subtotalsOfMatcher(options.scopes, { container });
    matchers.push(matches);
    parts.push({
      agent: container,
      changes: subtotalsOfChanges(rows, { container }),
      creep: subtotalsOfCreep(rows, { matches }),
      errors: subtotalsOfErrors(options.errors, { matches }),
    });
  }
  return {
    parts,
    outside: { creep: subtotalsOfOutsideCreep(rows, { matchers }), errors: subtotalsOfOutsideErrors(options.errors, { matchers }) },
  };
}

/**
 * The lines `check` prints for the parts, without line ends: one per part, then the outside line
 * when it holds anything. No parts means no lines.
 */
export function subtotalLines(subtotals: Subtotals): string[] {
  const lines: string[] = [];
  for (const part of subtotals.parts) {
    const indent = "  ".repeat(part.agent.split(".").length - 1);
    const changes = subtotalLinesCount(part.changes, { singular: "change", plural: "changes" });
    const errors = subtotalLinesCount(part.errors, { singular: "new error", plural: "new errors" });
    lines.push(`${indent}${part.agent}: ${changes}, ${part.creep} CREEP, ${errors}`);
  }
  if (lines.length === 0) return lines;
  const { creep, errors } = subtotals.outside;
  if (creep > 0 || errors > 0) {
    const outsideErrors = subtotalLinesCount(errors, { singular: "new error", plural: "new errors" });
    lines.push(`outside every part: ${creep} CREEP, ${outsideErrors}`);
  }
  return lines;
}

type Matcher = (file: string) => boolean;

interface SubtotalsOfCompareOptions {
  right: string;
}

interface SubtotalsOfContainerOptions {
  container: string;
}

interface SubtotalsOfMatchesOptions {
  matches: Matcher;
}

interface SubtotalLinesCountOptions {
  singular: string;
  plural: string;
}

/** Name order: dotted parts compared as plain strings, so a shorter prefix comes first. */
function subtotalsOfCompare(left: string, options: SubtotalsOfCompareOptions): number {
  const leftParts = left.split(".");
  const rightParts = options.right.split(".");
  const shared = Math.min(leftParts.length, rightParts.length);
  for (let index = 0; index < shared; index++) {
    if (leftParts[index] < rightParts[index]) return -1;
    if (leftParts[index] > rightParts[index]) return 1;
  }
  return leftParts.length - rightParts.length;
}

/** The container's own scopes and those of agents below it, as one file test. */
function subtotalsOfMatcher(scopes: Scope[], options: SubtotalsOfContainerOptions): Matcher {
  const globs = scopes.filter((scope) => scope.agent === options.container || isAncestorAgent(options.container, { of: scope.agent }));
  return (file) => globs.some((scope) => scope.re.test(file));
}

interface SubtotalsOfMatchersOptions {
  matchers: Matcher[];
}

/** CREEP rows where no part's matcher accepts either end. */
function subtotalsOfOutsideCreep(rows: SubtotalRow[], options: SubtotalsOfMatchersOptions): number {
  let count = 0;
  for (const row of rows) {
    if (!row.creep) continue;
    if (!subtotalsOfEnds(row).some((file) => subtotalsOfAccepted(file, options))) count++;
  }
  return count;
}

/** Errors in no part's files. */
function subtotalsOfOutsideErrors(errors: { file: string }[], options: SubtotalsOfMatchersOptions): number {
  let count = 0;
  for (const error of errors) {
    if (!subtotalsOfAccepted(error.file, options)) count++;
  }
  return count;
}

/** True when any part's matcher accepts the file. */
function subtotalsOfAccepted(file: string, options: SubtotalsOfMatchersOptions): boolean {
  return options.matchers.some((matches) => matches(file));
}

/** A row's file, and its old file when it moved from another. */
function subtotalsOfEnds(row: SubtotalRow): string[] {
  return row.oldFile === undefined ? [row.file] : [row.file, row.oldFile];
}

/** Rows that are not CREEP and claimed by an agent below the container, each counted once. */
function subtotalsOfChanges(rows: SubtotalRow[], options: SubtotalsOfContainerOptions): number {
  let count = 0;
  for (const row of rows) {
    if (row.creep) continue;
    if (row.agents.some((agent) => isAncestorAgent(options.container, { of: agent }))) count++;
  }
  return count;
}

/** CREEP rows whose file or old file the matcher accepts, each counted once. */
function subtotalsOfCreep(rows: SubtotalRow[], options: SubtotalsOfMatchesOptions): number {
  let count = 0;
  for (const row of rows) {
    if (!row.creep) continue;
    if (subtotalsOfEnds(row).some(options.matches)) count++;
  }
  return count;
}

/** Errors in files the matcher accepts. */
function subtotalsOfErrors(errors: { file: string }[], options: SubtotalsOfMatchesOptions): number {
  let count = 0;
  for (const error of errors) {
    if (options.matches(error.file)) count++;
  }
  return count;
}

/** `1 change` or `3 changes`, by count. */
function subtotalLinesCount(count: number, options: SubtotalLinesCountOptions): string {
  return count === 1 ? `1 ${options.singular}` : `${count} ${options.plural}`;
}
