/**
 * Writing values into .env files.
 *
 * The applications keep their variables in their own env folder, one file per
 * environment, and envTransfer writes into them what an import carries. A
 * value has to land there in a form dotenv reads back as the same value.
 */

/**
 * A value as a .env file can carry it, and as dotenv reads it back.
 *
 * dotenv strips the surrounding quotes and expands `\n` inside double quoted
 * values -- but it does not undo any other escape, so a value is quoted with
 * a character it does not itself contain rather than escaped.
 *
 * @param {string} value
 * @returns {string}
 */
const serialize = (value: string): string => {
  const text = String(value);

  // Plain enough to need no quoting at all
  if (/^[A-Za-z0-9_@%+=:,./-]*$/.test(text)) { return text; }

  // Double quotes are the readable choice, and the only ones that can carry
  // a line break
  if (!text.includes('"')) {
    return `"${text.replace(/\r/g, '\\r').replace(/\n/g, '\\n')}"`;
  }

  // Single quotes and backticks keep every character of the value verbatim,
  // line breaks included
  if (!text.includes('\'')) { return `'${text}'`; }
  if (!text.includes('`')) { return `\`${text}\``; }

  // A value carrying all three kinds of quote: nothing can hold it verbatim,
  // so escape the one that would end it early
  return `"${text.replace(/"/g, '\\"').replace(/\r/g, '\\r').replace(/\n/g, '\\n')}"`;
};

export { serialize };
