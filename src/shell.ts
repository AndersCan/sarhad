/** `text` as one shell word: unchanged when it holds only characters no shell treats specially, else single-quoted. */
export function shellQuote(text: string): string {
  if (/^[\w./@%+=:,-]+$/.test(text)) return text;
  const escaped = text.replaceAll("'", `'\\''`);
  return `'${escaped}'`;
}
