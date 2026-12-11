// Member order is not part of a class or interface API: swapping two members is not a signature change.
const HEADER = /^(?:export\s+)?(?:default\s+)?(?:abstract\s+)?(?:class|interface)\s/;
const QUOTES = "'\"`";
const OPENERS = "{([";
const CLOSERS = "})]";

interface Shape { head: string; tail: string; members: string[] }
interface CloseOfOptions { text: string; open: number }
interface SameApiOptions { after: string | undefined }

/** Marks the characters of text that are code, not inside a string literal (the quotes themselves are not code). */
function codeMask(text: string): boolean[] {
  const mask = text.split("").map(() => false);
  let quote: string | undefined;
  for (let index = 0; index < text.length; index++) {
    const character = text[index];
    if (quote) {
      if (character === "\\") index++;
      else if (character === quote) quote = undefined;
    } else if (QUOTES.includes(character)) quote = character;
    else mask[index] = true;
  }
  return mask;
}

/** The index of the bracket that closes the one at open, counting {} () [] in code only; -1 if none. */
function closeOf(options: CloseOfOptions): number {
  const { text, open } = options;
  const mask = codeMask(text);
  let depth = 0;
  for (let index = open; index < text.length; index++) {
    if (!mask[index]) continue;
    if (OPENERS.includes(text[index])) depth++;
    else if (CLOSERS.includes(text[index])) {
      depth--;
      if (depth === 0) return index;
    }
  }
  return -1;
}

/** The members of a body: text between `;` at bracket depth 0, in code only. */
function membersOf(body: string): string[] {
  const mask = codeMask(body);
  const out: string[] = [];
  let depth = 0;
  let start = 0;
  for (let index = 0; index < body.length; index++) {
    if (!mask[index]) continue;
    const character = body[index];
    if (OPENERS.includes(character)) depth++;
    else if (CLOSERS.includes(character)) depth--;
    else if (character === ";" && depth === 0) {
      out.push(body.slice(start, index).trim());
      start = index + 1;
    }
  }
  out.push(body.slice(start).trim());
  return out.filter(Boolean);
}

/** A member's identity: its text up to the first `(`, `<`, `:`, `?`, `=` or `!`, so modifiers stay in it. */
function keyOf(member: string): string {
  return member.split(/[(<:?=!]/, 1)[0].trim();
}

function shapeOf(decl: string): Shape | undefined {
  if (!HEADER.test(decl)) return undefined;
  const open = decl.indexOf("{");
  if (open < 0) return undefined;
  const close = closeOf({ text: decl, open });
  if (close < 0) return undefined;
  const members = membersOf(decl.slice(open + 1, close)).sort((member, other) => {
    const [keyBefore, keyAfter] = [keyOf(member), keyOf(other)];
    return keyBefore < keyAfter ? -1 : keyBefore > keyAfter ? 1 : 0;
  });
  return { head: decl.slice(0, open), tail: decl.slice(close + 1), members };
}

/** True when two API declarations are the same, ignoring the order of class or interface members. */
export function sameApi(before: string | undefined, options: SameApiOptions): boolean {
  const { after } = options;
  if (before === after) return true;
  if (before === undefined || after === undefined) return false;
  const [beforeShape, afterShape] = [shapeOf(before), shapeOf(after)];
  if (!beforeShape || !afterShape) return false;
  const sameMembers = beforeShape.members.length === afterShape.members.length
    && beforeShape.members.every((member, index) => member === afterShape.members[index]);
  return beforeShape.head === afterShape.head && beforeShape.tail === afterShape.tail && sameMembers;
}
