// A tokenizer-free guess at how many model tokens a text costs.

const PIECES = /[A-Za-z]+|\d+|\s+|[^\sA-Za-z\d]/g;

/**
 * Words cost a token per four letters, digit runs one per three, each symbol one, and whitespace one per
 * run that holds a newline or more than one space (a single space rides on the next word). Code with its
 * short names and dense punctuation lands near three characters per token, prose near four or five:
 * an estimate, usually within a fifth of a real tokenizer, never an exact count.
 */
export function estimateTokens(text: string): number {
  let tokens = 0;
  for (const [piece] of text.matchAll(PIECES)) tokens += pieceCost(piece);
  return tokens;
}

function pieceCost(piece: string): number {
  const first = piece[0];
  if (/[A-Za-z]/.test(first)) return Math.ceil(piece.length / 4);
  if (/\d/.test(first)) return Math.ceil(piece.length / 3);
  if (/\s/.test(first)) return piece === " " ? 0 : 1;
  return 1;
}
