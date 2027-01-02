/** How a supplier is reached, as it is kept: every one of these as somebody typed it. */
export type Reach = {
  contactPerson: string;
  /** A number, or what was typed before LINE, WeChat and email had boxes of their own. */
  phone: string;
  lineId: string;
  wechatId: string;
  email: string;
};

export type Chat = "line" | "wechat";

/** The one box for both, as somebody types in it: "LINE @sample-nid, WeChat sample-hengli". */
export function chatSaid({ lineId, wechatId }: Pick<Reach, "lineId" | "wechatId">): string {
  return [lineId && `LINE ${lineId}`, wechatId && `WeChat ${wechatId}`].filter(Boolean).join(", ");
}

/**
 * Whose ID each part of the box is. The word before it says so, and goes for the parts after it
 * until there is another one. Null where a part has no word and `otherwise` is not said: that is
 * asked and never guessed. A box that says what is `kept` already leaves both as they are.
 */
export function chatTyped(
  typed: string,
  otherwise: Chat | null,
  kept: Pick<Reach, "lineId" | "wechatId"> = { lineId: "", wechatId: "" },
): Pick<Reach, "lineId" | "wechatId"> | null {
  if (typed.trim() === chatSaid(kept)) return { lineId: kept.lineId, wechatId: kept.wechatId };

  const ids: Record<Chat, string[]> = { line: [], wechat: [] };
  let said = otherwise;

  for (const part of typed.split(/[,;，；、\n]|\s\/\s|\s+(?=(?:line|wechat|weixin)[\s:：@]|ไลน์|微信)/i)) {
    const [, before, id] = wordBefore.exec(part) ?? [null, null, part.trim()];
    const [, rest, after] = wordAfter.exec(id) ?? [null, id, null];

    if (before ?? after) said = /^(line|ไลน์)$/i.test((before ?? after)!) ? "line" : "wechat";
    if (rest === "") continue;
    if (said === null) return null;
    ids[said].push(rest);
  }

  const found = { lineId: ids.line.join(", "), wechatId: ids.wechat.join(", ") };

  // A word and nothing after it is still something that was typed.
  if (found.lineId + found.wechatId === "" && typed.trim() !== "") {
    return said === "wechat" ? { lineId: "", wechatId: typed.trim() } : { lineId: typed.trim(), wechatId: "" };
  }

  return found;
}

const word = "line|ไลน์|wechat|weixin|微信(?:[号號][码碼]?)?";
// "ID" is a word of its own only where an ID follows it.
const label = "(?:id(?:\\s*[:：]\\s*|\\s+|(?=@))(?=\\S))?";
const wordBefore = new RegExp(`^\\s*(${word})(?=[\\s:：@]|$|(?<=ไลน์|微信(?:[号號][码碼]?)?))\\s*${label}[:：]?\\s*(.*?)\\s*$`, "i");
const wordAfter = new RegExp(`^(.+?)\\s*[(（\\s]\\s*(${word})\\s*[)）]?$`, "i");

export type Way = { kind: "line" | "wechat" | "phone" | "email" | "typed"; text: string; href?: string };

/** Each way there is, with the address that opens it where what was typed is plainly one. */
export function waysOf({ phone, lineId, wechatId, email }: Omit<Reach, "contactPerson">): Way[] {
  const call = phoneLink(phone);
  const ways: (Way | false)[] = [
    lineId !== "" && { kind: "line", text: lineId, href: lineLink(lineId) },
    wechatId !== "" && { kind: "wechat", text: wechatId },
    phone !== "" && { kind: call ? "phone" : "typed", text: phone, href: call },
    email !== "" && { kind: "email", text: email, href: emailLink(email) },
  ];

  return ways.filter((way) => way !== false);
}

/** The number to ring: what stands there is a number, or begins with one and has an extension. */
export function phoneLink(phone: string): string | undefined {
  const [, number] = /^\s*(?:(?:tel|phone|โทร|电话)\.?\s*[:：]?\s*)?(\+?\d[\d\s().-]*\d)\s*(?:(?:ext|x|ต่อ|转)\.?\s*\d+|[,;/，、][\d\s().,;/，、+-]*)?\s*$/i.exec(phone) ?? [];
  const digits = number?.replace(/[^\d+]/g, "") ?? "";

  return /^\+?\d{7,15}$/.test(digits) ? `tel:${digits}` : undefined;
}

function emailLink(email: string): string | undefined {
  return /^[^\s@,;/]+@[^\s@,;/]+\.[^\s@,;/]+$/.test(email) ? `mailto:${email}` : undefined;
}

/** LINE's own address of an account: an official one is written with its @, and any other with ~. */
function lineLink(id: string): string | undefined {
  if (/^https:\/\/(line\.me|lin\.ee)\/[\w~@%./-]+$/i.test(id)) return id;
  if (!/^@?[a-z0-9._-]{2,}$/i.test(id)) return undefined;

  return `https://line.me/R/ti/p/${id.startsWith("@") ? encodeURIComponent(id) : `~${id}`}`;
}
