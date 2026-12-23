// Whether the current branch reached its commits by taking a ref in, as its reflog tells: the commit graph cannot.

/** Runs one git command; undefined when git fails. */
type TryGit = (args: string[]) => string | undefined;

export interface TookRefOptions {
  /** The current branch's short name. */
  branch: string;
  /** The recorded base. */
  base: string;
  /** The ref that holds HEAD, such as `main` or `origin/main`. */
  ref: string;
  /** The branch's upstream, which a bare `git pull` takes in. */
  upstream: string | undefined;
  run: TryGit;
}

interface Move {
  /** The commit the branch pointed at after the move. */
  commit: string;
  /** What git recorded: `commit: ...`, `merge main: Fast-forward`, `reset: moving to main`, ... */
  message: string;
}

interface MovesOptions {
  ref: string;
  run: TryGit;
}

/** A ref's reflog, newest first; empty when it has none. */
function movesOf(options: MovesOptions): Move[] {
  const text = options.run(["reflog", "show", "--format=%H %gs", options.ref, "--"]) ?? "";
  const moves: Move[] = [];
  for (const line of text.split("\n")) {
    const space = line.indexOf(" ");
    if (space > 0) moves.push({ commit: line.slice(0, space), message: line.slice(space + 1) });
  }
  return moves;
}

interface SourceOfOptions {
  upstream: string | undefined;
  /** HEAD's own moves: a rebase names there what it was onto. */
  headMoves: Move[];
}

/** The ref a move took in whole, with no commit of the branch's own; undefined for every other move. */
function sourceOf(move: Move, options: SourceOfOptions): string | undefined {
  const { commit, message } = move;
  const taken = /^merge (\S+): Fast-forward$/.exec(message) ?? /^reset: moving to (\S+)$/.exec(message);
  if (taken) return taken[1];
  const pulled = /^pull\b(.*): Fast-forward$/.exec(message);
  if (pulled) {
    const words = pulled[1].split(" ").filter((word) => word !== "" && !word.startsWith("-"));
    return words.length === 0 ? options.upstream : words.join("/");
  }
  // A rebase that ends on the commit it was onto replayed nothing.
  const onto = /^rebase \(finish\): \S+ onto ([0-9a-f]+)$/.exec(message);
  if (onto?.[1] !== commit) return undefined;
  const started = options.headMoves.find((head) => head.commit === commit && head.message.startsWith("rebase (start): checkout "));
  return started?.message.slice("rebase (start): checkout ".length);
}

/** A move that made a commit, rather than went to one. */
const MADE_COMMIT = /^(?:commit\b|cherry-pick\b|revert\b|am\b|merge .*: Merge made|rebase \((?!start|finish|abort))/;

interface MadeOffRefOptions {
  /** The commits past the base. */
  past: Set<string>;
  ref: string;
}

/** Whether this worktree made one of the commits off the ref's own branch: work the ref got from here, whatever branch took it back. */
function madeOffRef(headMoves: Move[], options: MadeOffRefOptions): boolean {
  const { past, ref } = options;
  // Newest first: a checkout tells which branch the moves before it, the ones listed after it, were made on.
  const checkouts = headMoves.map(({ message }) => /^checkout: moving from (\S+) to \S+$/.exec(message)?.[1]);
  return headMoves.some(({ commit, message }, index) => {
    if (!past.has(commit) || !MADE_COMMIT.test(message)) return false;
    const laterCheckouts = checkouts.slice(0, index);
    const branch = laterCheckouts.findLast((from) => from !== undefined);
    return branch === undefined || (ref !== branch && !ref.endsWith(`/${branch}`));
  });
}

/**
 * True when every reflog move that put the branch on a commit past `base` took in `ref`. False when one did anything
 * else (a commit, an amend, a replayed rebase, another ref), when this worktree made one of the commits on another
 * branch, and when the reflog is missing or does not reach back to before the first of them.
 */
export function tookRef(options: TookRefOptions): boolean {
  const { branch, base, ref, upstream, run } = options;
  const past = new Set((run(["rev-list", `${base}..HEAD`]) ?? "").split("\n"));
  const moves = movesOf({ ref: `refs/heads/${branch}`, run });
  const oldest = moves.at(-1);
  if (oldest === undefined || past.has(oldest.commit)) return false;
  const headMoves = movesOf({ ref: "HEAD", run });
  if (madeOffRef(headMoves, { past, ref })) return false;
  const pastMoves = moves.filter((move) => past.has(move.commit));
  return pastMoves.length > 0 && pastMoves.every((move) => sourceOf(move, { upstream, headMoves }) === ref);
}
