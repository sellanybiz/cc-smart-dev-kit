/**
 * Writing a value as one word of a POSIX shell line: the one home of these forms, beside the
 * reader of such lines (`command.ts`). The launcher, the job queue's rewrite and the commands
 * that print a fix line all quote through here.
 */

/** Quotes a value for sh: single quotes, with each ' written as '\''. */
export function shellQuote(value: string): string {
  return `'${value.replaceAll("'", "'\\''")}'`;
}

/**
 * `shellQuote` for text that reaches Git Bash inside one Windows argument. Git Bash's start-up
 * makes one backslash of two in a row there, so each backslash is written as bash's `$'\134'`,
 * with no other beside it.
 */
export function gitBashQuote(value: string): string {
  return value.split("\\").map(shellQuote).join("$'\\134'");
}

/**
 * A value as one word for sh: as it is when it holds only letters, digits and `_ . / -`, else
 * `shellQuote`d. The bare set is narrow on purpose: every other character may mean something to
 * a shell (`=` after a name, `@`, `%`, `:` and `,` in some expansions), and quoting is always safe.
 */
export function shellWord(value: string): string {
  return /^[\w./-]+$/.test(value) ? value : shellQuote(value);
}
