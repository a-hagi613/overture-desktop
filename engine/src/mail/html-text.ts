/**
 * Turning an HTML mail body into text (`docs/SPEC.md` §12).
 *
 * Most verification mail has a `text/plain` part, and the reader always prefers it. When a tenant sends HTML
 * only, the body goes through the runtime's streaming HTML parser (`HTMLRewriter`) rather than a regular
 * expression: stripping tags with a pattern is how `</script >`, comments and nested tags slip through, and a
 * mail body is attacker-influenced input. The parser drops `script` and `style` content, keeps visible text,
 * and separates block elements with a space so words do not run together.
 */

/** The named entities a transactional mail body uses, beyond the numeric ones. */
const NAMED_ENTITIES: ReadonlyMap<string, string> = new Map([
  ["amp", "&"],
  ["apos", "'"],
  ["gt", ">"],
  ["lt", "<"],
  ["nbsp", " "],
  ["quot", '"'],
]);

/**
 * Decodes the HTML character references a text node can hold.
 *
 * @param text The raw text from the parser.
 * @returns The decoded text.
 */
export function decodeEntities(text: string) {
  return text.replaceAll(
    /&(?:#(?<decimal>\d{1,7})|#x(?<hex>[0-9a-f]{1,6})|(?<named>[a-z]{2,8}));/giu,
    (
      entity: string,
      decimal: string | undefined,
      hex: string | undefined,
      named: string | undefined,
    ) => {
      if (decimal !== undefined) {
        return String.fromCodePoint(Number(decimal));
      }

      if (hex !== undefined) {
        return String.fromCodePoint(Number.parseInt(hex, 16));
      }

      const decoded =
        named === undefined
          ? undefined
          : NAMED_ENTITIES.get(named.toLowerCase());

      return decoded ?? entity;
    },
  );
}

/** Elements that end a line of text in a mail. */
const BLOCK_ELEMENTS = "p, div, li, tr, br, h1, h2, h3, h4, h5, h6, blockquote";

/**
 * Converts an HTML body to readable text.
 *
 * @param html The HTML the mail carried.
 * @returns The visible text, whitespace collapsed.
 */
export async function htmlToText(html: string): Promise<string> {
  const parts: string[] = [];
  let suppressed = 0;

  const rewriter = new HTMLRewriter()
    .on("head, script, style", {
      element: (element) => {
        suppressed += 1;
        element.onEndTag(() => {
          suppressed -= 1;
        });
      },
    })
    .on("*", {
      text: (token) => {
        if (suppressed === 0) {
          parts.push(token.text);
        }
      },
    })
    .on(BLOCK_ELEMENTS, {
      element: (element) => {
        element.onEndTag(() => {
          parts.push(" ");
        });
      },
    });

  const response = rewriter.transform(
    new Response(html, { headers: { "content-type": "text/html" } }),
  );

  // Reading the transformed body drives the parser; the text we want is already collected by the handlers.
  await response.text();

  return decodeEntities(parts.join("").replaceAll(/\s+/gu, " ").trim());
}
