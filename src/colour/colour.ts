import type { styleText } from "node:util";

type Format = Parameters<typeof styleText>[0];

/** `styleText` from node:util, or a fake in a test. It drops the colour when stdout is not a terminal, or NO_COLOR is set. */
export type Paint = (format: Format, text: string) => string;

export interface ColourOptions {
  paint: Paint;
}

const MARKS: Record<string, Format> = { "+": "green", "-": "red", "!": "yellow", ">": "cyan" };
const ENTITY_ROW = /^( {2})(\S)( .*?)((?:CREEP \(|OVERLAP \(|\(container CREEP\)).*)?$/;
const PLUGIN_ROW = /^(\S+: \+)(\d+)( errors?.*)$/;

function colourEntityRow(row: RegExpExecArray, options: ColourOptions): string {
  const [, indent = "", mark = "", rest = "", flag = ""] = row;
  const markStyle = MARKS[mark];
  const shownMark = markStyle === undefined ? mark : options.paint(markStyle, mark);
  const flagStyle: Format = flag.startsWith("OVERLAP") ? "yellow" : ["red", "bold"];
  const shownFlag = flag === "" ? "" : options.paint(flagStyle, flag);
  return `${indent}${shownMark}${rest}${shownFlag}`;
}

/** One line of the text report of `check` or `scopes`, coloured for a person at a terminal. */
export function colourLine(line: string, options: ColourOptions): string {
  const { paint } = options;
  if (line.startsWith("result: clean")) return paint("green", line);
  if (line.startsWith("result: ")) return paint(["red", "bold"], line);
  const level = /^(ERROR|WARN) /.exec(line)?.[1];
  if (level !== undefined) return paint(level === "ERROR" ? ["red", "bold"] : "yellow", level) + line.slice(level.length);
  if (line.startsWith("      api: ")) return paint("dim", line);
  const entity = ENTITY_ROW.exec(line);
  if (entity) return colourEntityRow(entity, options);
  const plugin = PLUGIN_ROW.exec(line);
  if (plugin) return paint(plugin[2] === "0" ? "dim" : "red", line);
  return line;
}
