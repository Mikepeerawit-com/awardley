/**
 * A small reader of XML for a file that somebody else made. It knows elements, text and the five
 * characters that are written as a word, and nothing else: a file that declares anything of its own,
 * names another file, or is not well formed is not read at all.
 */

export type XmlElement = {
  /** Without the prefix in front of it. */
  name: string;
  /** What stands in it directly. */
  text: string;
  children: XmlElement[];
};

/** Far more than any invoice has. */
export const xmlLimits = { characters: 2 * 1024 * 1024, deep: 60, elements: 20_000 };

const tag =
  /<(\/?)([^\s<>/="'!?]+)((?:\s+[^\s<>/="']+\s*=\s*(?:"[^"<]*"|'[^'<]*'))*)\s*(\/?)>/y;
const written: Record<string, string> = { lt: "<", gt: ">", amp: "&", apos: "'", quot: '"' };

/** Its outermost element, or null for a file that is not plainly XML or is over a limit. */
export function readXml(source: string): XmlElement | null {
  if (source.length > xmlLimits.characters) return null;

  const whole: XmlElement = { name: "", text: "", children: [] };
  const open = [{ element: whole, written: "" }];
  let elements = 0;
  let at = source.startsWith("\uFEFF") ? 1 : 0;

  while (at < source.length) {
    const next = source.indexOf("<", at);
    const text = plain(source.slice(at, next === -1 ? undefined : next));

    if (text === null) return null;

    open.at(-1)!.element.text += text;

    if (next === -1) break;

    const passed = after(source, next, "<!--", "-->") ?? after(source, next, "<?", "?>");

    if (passed !== null) {
      at = passed;
      continue;
    }

    const quoted = after(source, next, "<![CDATA[", "]]>");

    if (quoted !== null) {
      open.at(-1)!.element.text += source.slice(next + 9, quoted - 3);
      at = quoted;
      continue;
    }

    // A declaration is none of these, so it ends here.
    tag.lastIndex = next;
    const found = tag.exec(source);

    if (found === null) return null;

    const [all, closing, name, , empty] = found;

    at = next + all.length;

    if (closing !== "") {
      if (open.length === 1 || open.pop()!.written !== name) return null;
      continue;
    }

    const element = { name: name.slice(name.indexOf(":") + 1), text: "", children: [] };

    elements += 1;
    open.at(-1)!.element.children.push(element);

    if (empty === "") open.push({ element, written: name });
    if (elements > xmlLimits.elements || open.length > xmlLimits.deep) return null;
  }

  return open.length === 1 && whole.children.length === 1 && whole.text.trim() === ""
    ? whole.children[0]
    : null;
}

/** Where a piece with this beginning and end is over, or null for another or an endless one. */
function after(source: string, at: number, begins: string, ends: string): number | null {
  if (!source.startsWith(begins, at)) return null;

  const end = source.indexOf(ends, at + begins.length);

  return end === -1 ? null : end + ends.length;
}

/** The text that was meant, or null where it names what only a declaration could say. */
function plain(text: string): string | null {
  let isKnown = true;
  const said = text.replace(/&(?:#(\d{1,7})|#x([0-9a-f]{1,6})|(\w{1,8}));|&/gi, (_, ten, sixteen, word) => {
    const code = ten ? Number(ten) : sixteen ? parseInt(sixteen, 16) : null;

    if (code !== null && code > 0 && code <= 0x10ffff) return String.fromCodePoint(code);
    if (word && Object.hasOwn(written, word)) return written[word];

    isKnown = false;

    return "";
  });

  return isKnown ? said : null;
}
