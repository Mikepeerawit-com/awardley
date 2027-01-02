import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";
import { createTranslator } from "use-intl/core";
import type en from "@/messages/en.json";

import { defaultLocale, locales } from "@/i18n/config";
import { themeChoices } from "@/lib/theme/config";
import { loginErrors } from "@/lib/auth/session";
import { setPasswordErrors } from "@/lib/auth/password";
import { signupErrors } from "@/lib/auth/signup";
import { inviteStatuses, wecomUserIdStatuses } from "@/lib/auth/invite";
import { pricingProblems, selectionProblems } from "@/lib/comparison/sheet";
import { checkoutRefusals, portalRefusals } from "@/lib/billing/checkout";
import { trialRefusals } from "@/lib/billing/trial";
import { fileProblems } from "@/lib/files/files";
import { unopened } from "@/lib/invoices/po-words";
import { unusable } from "@/lib/invoices/read-po";
import { oldColumns, oldRowProblems } from "@/lib/accounting/old-list";
import { unreadReasons } from "@/lib/accounting/bill-file";
import { accountingProblems } from "@/lib/accounting/save";
import { billProblems } from "@/lib/accounting/save-bills";
import { apartReasons } from "@/lib/accounting/month";
import { monthProblems } from "@/lib/accounting/save-month";
import { invoiceProblems } from "@/lib/invoices/save";
import { fxBufferStatuses } from "@/lib/org/fx-buffer";
import { accountantStatuses } from "@/lib/org/accountant";
import { membershipDisableStatuses } from "@/lib/org/members";
import { imageProblems } from "@/lib/images/images";
import { lineProblems, listProblems } from "@/lib/item-list/lines";
import { moneyDirections } from "@/lib/money/direction";
import { priceSheetWords } from "@/lib/price-sheet/words";
import { quoteProblems } from "@/lib/quotes/quotes";
import { tenderOutcomes } from "@/lib/tenders/outcome";
import { groupRobotStatuses } from "@/lib/wecom/group-robot";
import { testMentionStatuses } from "@/lib/wecom/test-mention";
import { requestGroups } from "@/lib/tenders/next-step";
import { tenderProgresses } from "@/lib/tenders/progress";
import { tenderProblems } from "@/lib/tenders/tenders";

/**
 * Both locales are complete at launch, and stay complete.
 *
 * A switcher over half-translated strings sends the first person who flips it to raw
 * message keys — and it does so on their phone, in the language they chose precisely
 * because the other one is hard for them. Nothing at runtime notices: `next-intl`
 * renders the key and carries on.
 *
 * The placeholder check is the second half of the same rule. A translation that drops
 * `{name}` renders happily and silently stops saying whose Tender it is.
 */

type Messages = { [key: string]: string | Messages };

function messages(locale: string): Messages {
  return JSON.parse(
    readFileSync(join(process.cwd(), "src", "messages", `${locale}.json`), "utf8"),
  );
}

/** Every leaf, flattened to `a.b.c` => the message itself. */
function flatten(tree: Messages, prefix = ""): Map<string, string> {
  const flat = new Map<string, string>();

  for (const [key, value] of Object.entries(tree)) {
    const path = prefix === "" ? key : `${prefix}.${key}`;

    if (typeof value === "string") {
      flat.set(path, value);
    } else {
      for (const [nested, message] of flatten(value, path)) {
        flat.set(nested, message);
      }
    }
  }

  return flat;
}

/**
 * The ICU arguments a message says, ignoring how it formats them.
 *
 * The words of a plural are in braces too, so its branches are read as messages of their own.
 * A reader is shown one of them, so an argument counts as often as the branch that says it
 * most. And one that only picks between "has" and "have" says nothing: Chinese has no such
 * choice to make. A `select` does count, because it changes what is said.
 */
function placeholders(message: string): string[] {
  const { said } = read(0);

  return [...said].flatMap(([name, times]) => Array<string>(times).fill(name)).sort();

  function read(from: number): { said: Map<string, number>; end: number } {
    const said = new Map<string, number>();
    const add = (name: string, times: number) => said.set(name, (said.get(name) ?? 0) + times);
    let at = from;

    while (at < message.length && message[at] !== "}") {
      if (message[at++] !== "{") continue;

      const [argument, name, branches] = /^\s*(\w+)\s*(?:,\s*(plural|select|selectordinal)\s*,)?/.exec(
        message.slice(at),
      )!;

      at += argument.length;
      if (branches === undefined || branches === "select") add(name, 1);
      if (branches === undefined) {
        at = message.indexOf("}", at) + 1;
        continue;
      }

      const most = new Map<string, number>();

      for (;;) {
        const selector = /^\s*(?:=\d+|\w+)\s*\{/.exec(message.slice(at));
        if (selector === null) break;

        const branch = read(at + selector[0].length);

        if (branches !== "select") {
          const written = message.slice(at + selector[0].length, branch.end);
          const signs = written.split("#").length - 1;

          if (signs > 0) branch.said.set(name, (branch.said.get(name) ?? 0) + signs);
        }
        for (const [one, times] of branch.said) most.set(one, Math.max(most.get(one) ?? 0, times));
        at = branch.end + 1;
      }
      for (const [one, times] of most) add(one, times);
      at = message.indexOf("}", at) + 1;
    }

    return { said, end: at };
  }
}

const reference = flatten(messages(defaultLocale));
const others = locales.filter((locale) => locale !== defaultLocale);

describe.each(others)("%s", (locale) => {
  const translated = flatten(messages(locale));

  it("translates every key, and invents none", () => {
    expect([...translated.keys()].sort()).toEqual([...reference.keys()].sort());
  });

  it("keeps the arguments each message is given", () => {
    // Said another way on purpose: "Anan and 2 others" is Anan 等 3 人, which counts Anan too,
    // and "6 of 6" is one number where nothing is missing.
    const otherwise = ["tenders.people.others", "tenders.request.count.chosen"];
    const drifted = [...reference]
      .filter(([key]) => !otherwise.includes(key))
      .filter(([key, message]) => {
        const other = translated.get(key);

        return other !== undefined && placeholders(other).join() !== placeholders(message).join();
      })
      .map(([key]) => key);

    expect(drifted).toEqual([]);
  });

  it("leaves nothing untranslated by copy-paste", () => {
    // A key whose value is identical in both files is usually one somebody forgot,
    // rather than one that genuinely reads the same in Chinese.
    const identical = [...reference]
      .filter(([key, message]) => translated.get(key) === message)
      .map(([key]) => key)
      .sort();

    expect(identical).toEqual(
      [
        // The brand is a Latin-only word in both languages on purpose: Awardley is a
        // name, not a description, and a name is not translated (#181).
        "app.name",
        // Both locale names are written in their own language on purpose: someone who
        // cannot read the current one has to be able to find their way out.
        "localeSwitcher.en",
        "localeSwitcher.zh-Hans",
        "chooseLanguage.title",
        "chooseLanguage.option.en",
        "chooseLanguage.option.zh-Hans",
        // A quantity beside its unit, and the × is the whole message.
        "tenders.item.quantified",
        // Names, a number and a day with the marks between them: no word in any of the four.
        "tenders.people.list",
        "tenders.people.more",
        "tenders.request.itemOption",
        "tenders.request.price.on",
        // LINE writes its name in these letters in every language.
        "suppliers.kind.line",
        "suppliers.way.line",
        // A URL WeCom issues. Translating it would make it a different address.
        "groupRobot.placeholder",
        // The per-cent sign beside the box it belongs to: it is a
        // sign rather than a word, and it is the same sign in both languages. It is in
        // the catalogue at all so that the screen holds no string the catalogue does not
        // — a locale that wanted percent written differently would have somewhere to say
        // so, which a glyph hardcoded in the markup would not.
        "currencyConversion.percentSign",
      ].sort(),
    );
  });
});

/**
 * `TenderProblemNotice` renders `tenders.error.<reason>` for whatever the server
 * refused, so a reason added to `TenderProblem` with no message renders as the raw key
 * — in the one place a user is already stuck. The union is derived from this list so
 * that adding a reason and forgetting its wording is a failing test rather than a
 * screen reading `tenders.error.unassignable`.
 *
 * The same argument covers every other union the app renders a key from — the worklist's
 * groups, Progress, and which deadline a row is due on. Each is walked rather than
 * listed, so a value added to one of them cannot ship without a sentence.
 */
describe.each(locales)("%s wording", (locale) => {
  const flat = flatten(messages(locale));

  it("has wording for every reason a write can be refused", () => {
    const missing = tenderProblems.filter((problem) => !flat.has(`tenders.error.${problem}`));

    expect(missing).toEqual([]);
  });

  it("has wording for everything that can be wrong with a client's list or a line of it", () => {
    const missing = [
      ...lineProblems.map((problem) => `tenders.list.problem.${problem}`),
      ...listProblems.map((problem) => `tenders.list.unread.${problem}`),
    ].filter((key) => !flat.has(key));

    expect(missing).toEqual([]);
  });

  it.each([1, 18])("counts %i Items in words that fit the number", (count) => {
    const t = createTranslator({
      locale,
      messages: messages(locale) as unknown as typeof en,
      namespace: "tenders.list",
    });
    const items = locale !== "en" ? /产品项/ : count === 1 ? /\b1 item\b/ : /\b18 items\b/;

    expect(t("found", { count })).toMatch(items);
    expect(t("add", { count })).toMatch(items);
    expect(t("added", { count })).toMatch(items);
    expect(t("title", { name: "Gloves", count })).toMatch(items);
  });

  it("has wording for every reason an image can be refused", () => {
    // Same argument, second union — and one union for Reference Images and Quote Photos
    // alike, because the sentences are the same whoever sent the picture. An upload that
    // fails is the one moment somebody is holding a phone with pictures on it and no
    // idea what to do next.
    const missing = imageProblems.filter(
      (problem) => !flat.has(`images.error.${problem}`),
    );

    expect(missing).toEqual([]);
  });

  it("has wording for every reason a file can be refused", () => {
    const missing = fileProblems.filter((problem) => !flat.has(`files.error.${problem}`));

    expect(missing).toEqual([]);
  });

  it("keeps files wording short, consistent and actionable at 390px", () => {
    const t = createTranslator({
      locale,
      messages: messages(locale) as unknown as typeof en,
      namespace: "files",
    });
    const all = messages(locale) as unknown as typeof en;
    const about = createTranslator({ locale, messages: all, namespace: "tenders.request.about" });

    // Match words already used across the app for Remove, Keep it, uploading and try again.
    expect(t("remove")).toBe(all.tenders.assignees.remove);
    expect(t("removing")).toBe(all.tenders.assignees.removing);
    expect(t("removeCancel")).toBe(all.quotes.deleteCancel);

    if (locale === "en") {
      expect(t("uploading", { done: 1, total: 3 })).toBe("Uploading 1 of 3…");
      expect(about("files", { count: 1 })).toBe("1 file");
      expect(about("files", { count: 3 })).toBe("3 files");
      expect(t("notUploaded", { count: 1 })).toMatch(/^1 file did not finish uploading.*try again\.$/i);
      expect(t("notUploaded", { count: 3 })).toMatch(/^3 files did not finish uploading.*try again\.$/i);
      expect(t("error.not_found")).toMatch(/\bclient request\b/i);
      expect(t("error.not_yours")).toMatch(/\bclient request's owner\b/i);
      expect(t("error.failed")).toMatch(/try again/i);
    } else {
      expect(t("uploading", { done: 1, total: 3 })).toContain("正在上传");
      expect(t("uploading", { done: 1, total: 3 })).toContain("1");
      expect(t("uploading", { done: 1, total: 3 })).toContain("3");
      expect(about("files", { count: 1 })).toBe("1 个文件");
      expect(about("files", { count: 3 })).toBe("3 个文件");
      expect(t("notUploaded", { count: 1 })).toContain("1 个文件");
      expect(t("notUploaded", { count: 1 })).toContain("重试");
      expect(t("notUploaded", { count: 3 })).toContain("3 个文件");
      expect(t("error.not_found")).toContain("客户询价");
      expect(t("error.not_yours")).toContain("客户询价");
      expect(t("error.not_yours")).toContain("负责人");
      expect(t("error.failed")).toContain("重试");
    }

    // Empty state is one quiet line and does not repeat the hint above it.
    expect(t("none")).not.toContain("PDF");
    expect(t("none")).not.toContain("20 MB");
    expect(t("none")).not.toBe(t("hint"));

    // Every refusal is one short sentence that says what to do next.
    const refusals = [
      ...fileProblems.map((problem) => t(`error.${problem}`)),
      t("notUploaded", { count: 1 }),
      t("notUploaded", { count: 3 }),
    ];
    const refusalLimit = locale === "en" ? 65 : 32;
    const secondSentence = locale === "en" ? /\.\s+\S/ : /。\s*\S/;

    for (const line of refusals) {
      expect(line.length, line).toBeLessThanOrEqual(refusalLimit);
      expect(line, line).not.toMatch(secondSentence);
    }

    // Every files string stays short enough for a 390px phone screen and avoids retired terms.
    const rendered = [
      t("title"),
      t("dropArea"),
      t("add"),
      t("adding"),
      t("hint"),
      t("everyone"),
      t("uploading", { done: 3, total: 10 }),
      about("files", { count: 10 }),
      t("none"),
      t("unreadable"),
      t("remove"),
      t("removeConfirm"),
      t("removeCancel"),
      t("removing"),
      t("cannotOpen"),
      ...refusals,
    ];
    const limit = locale === "en" ? 70 : 38;

    for (const line of rendered) {
      expect(line.length, line).toBeLessThanOrEqual(limit);
      expect(line, line).not.toMatch(/\b(rfq|enquiry|line item|sku)\b/i);
      expect(line, line).not.toContain("标书");
    }
  });

  it("has wording for every reason a selection can be refused", () => {
    // The shortest of the four unions, and the one whose silence would be worst: a
    // Select button that does nothing leaves the row looking pressed and the person
    // walking away believing the Item is decided.
    const missing = selectionProblems.filter(
      (problem) => !flat.has(`comparison.error.${problem}`),
    );

    expect(missing).toEqual([]);
  });

  it("has wording for every reason a price can be refused", () => {
    // The prices are typed straight into the Item's row, with no page of their own to
    // land an error on. A refusal with no wording is a figure that silently stays as it
    // was while somebody watches themselves type a new one.
    const missing = pricingProblems.filter(
      (problem) => !flat.has(`comparison.pricing.error.${problem}`),
    );

    expect(missing).toEqual([]);
  });

  it("has a word for every direction a change figure can have gone", () => {
    // The word *is* the glyph's accessible name: the triangle beside a Margin is
    // `aria-hidden` and this is what a screen reader hears instead, so a missing one is a
    // figure that reads out as a bare amount with no direction on it at all. Colour never
    // carries the only copy of a meaning (ADR-0019), and neither does a shape.
    const missing = moneyDirections.filter(
      (direction) => !flat.has(`money.direction.${direction}`),
    );

    expect(missing).toEqual([]);
  });

  it("names every group of the worklist, and explains the one that is loud", () => {
    // The list is the app's home, and a group whose title renders as
    // `tenders.group.waiting.title` is a heading nobody can act on. The union is walked
    // rather than the keys listed, so a sixth group cannot ship unnamed. Only the pinned one
    // carries a sentence: the others say it all in their name (ADR-0045).
    const missing = [
      ...requestGroups.map((group) => `tenders.group.${group}.title`),
      "tenders.group.missed.hint",
    ].filter((key) => !flat.has(key));

    expect(missing).toEqual([]);
  });

  it("has a word for every Progress a Tender can read as", () => {
    const missing = tenderProgresses.filter(
      (progress) => !flat.has(`tenders.progress.${progress}`),
    );

    expect(missing).toEqual([]);
  });

  it("says when a row of My work is due, and how far off that is", () => {
    // The day alone, and the word over one that has gone by (ADR-0045).
    const missing = ["myWork.by", "tenders.due.late"].filter((key) => !flat.has(key));

    expect(missing).toEqual([]);
  });

  it("names every date the work list can show in a row, at both widths", () => {
    const missing = ["prices", "client", "sent", "finished"]
      .flatMap((kind) => [`tenders.due.${kind}`, `tenders.when.${kind}`])
      .concat("tenders.due.late", "tenders.when.pricesLate", "tenders.when.clientLate")
      .filter((key) => !flat.has(key));

    expect(missing).toEqual([]);
  });

  it("has wording for every reason a Quote can be refused", () => {
    const missing = quoteProblems.filter(
      (problem) => !flat.has(`quotes.error.${problem}`),
    );

    expect(missing).toEqual([]);
  });

  it("says why somebody was not let in", () => {
    // The one screen where a raw key cannot be worked around: whoever is reading it is
    // outside the app, and the sentence explaining why is the only instruction they get.
    // `link` is in the list and comes from no action — an expired invite link lands on
    // the login as a flag on the URL, which is exactly the arrival most likely to need
    // the wording.
    const missing = loginErrors.filter((error) => !flat.has(`login.error.${error}`));

    expect(missing).toEqual([]);
  });

  it("says why a password was not accepted", () => {
    // Refused at the one moment the account does not exist yet. Somebody who cannot read
    // why has no signed-in app to retreat into and no password to get back in with.
    const missing = setPasswordErrors.filter(
      (error) => !flat.has(`setPassword.error.${error}`),
    );

    expect(missing).toEqual([]);
  });

  it("says why an organisation was not created", () => {
    // The screen with the least behind it: nobody is signed in, there is no organisation
    // yet and no Org Admin to ask. Whoever is reading a refusal here has no app to
    // retreat into, and a raw key leaves them with a form and no idea which guard turned
    // them away — the code, the address, or the currency.
    const missing = signupErrors.filter((error) => !flat.has(`signup.error.${error}`));

    expect(missing).toEqual([]);
  });

  it("reports how every invitation ended", () => {
    // Success and refusal walk the same list on purpose. An invite whose outcome renders
    // as a key leaves the Org Admin unable to tell a sent invitation from a silent
    // failure, and the person waiting for it has no way to ask.
    const missing = inviteStatuses.filter(
      (status) => !flat.has(`people.invite.status.${status}`),
    );

    expect(missing).toEqual([]);
  });

  it("reports how every WeCom userid save ended", () => {
    const missing = wecomUserIdStatuses.filter(
      (status) => !flat.has(`people.wecom.status.${status}`),
    );

    expect(missing).toEqual([]);
  });

  it("reports how every end and restart of a Membership ended", () => {
    // The two successes are opposite sentences — one says a colleague can no longer sign
    // in, the other that they can again — and `last_admin` is the only place the app ever
    // explains why an org must keep an Administrator (ADR-0017). As a raw key it is a
    // button that appears to do nothing.
    const missing = membershipDisableStatuses.filter(
      (status) => !flat.has(`people.membership.status.${status}`),
    );

    expect(missing).toEqual([]);
  });

  it("reports how every giving of the accountant's role ended", () => {
    const missing = accountantStatuses.filter(
      (status) => !flat.has(`people.accountant.status.${status}`),
    );

    expect(missing).toEqual([]);
  });

  it("reports how every test mention ended", () => {
    // The wording here is load-bearing beyond legibility: `errcode 0` means accepted and
    // never notified, so this status is the only thing standing between the Org Admin and
    // believing a mention was delivered. `conventions.test.ts` holds the success string to
    // its promise; this holds every status to having one at all.
    const missing = testMentionStatuses.filter(
      (status) => !flat.has(`people.wecom.test.status.${status}`),
    );

    expect(missing).toEqual([]);
  });

  it("reports how every group robot save ended", () => {
    const missing = groupRobotStatuses.filter(
      (status) => !flat.has(`groupRobot.status.${status}`),
    );

    expect(missing).toEqual([]);
  });

  it("reports how every change to the FX Buffer ended", () => {
    // Four of the six are refusals of a number somebody typed, and the screen has no
    // other way to say what was wrong with it — a raw key there is a Save button that
    // silently leaves the old buffer in place while re-pricing nothing. `saved` matters
    // for the opposite reason: it is where the admin is told the change reaches the next
    // Quote and no Quote already frozen.
    const missing = fxBufferStatuses.filter(
      (status) => !flat.has(`currencyConversion.status.${status}`),
    );

    expect(missing).toEqual([]);
  });

  it("has a sentence for every way paying can be refused", () => {
    // Three refusal lists feed one `billing.status.*` namespace, rendered from a
    // template the source scan cannot see. A refusal without a sentence lands on the
    // Plan screen as a raw key, on the one screen where a reader was about to pay.
    const missing = [...trialRefusals, ...checkoutRefusals, ...portalRefusals].filter(
      (status) => !flat.has(`billing.status.${status}`),
    );

    expect(missing).toEqual([]);
  });

  it("names an Alternative where it is entered and where it is read", () => {
    // A box labelled with its own key is one nobody can tick deliberately, which turns the
    // one field that tells a reviewer they are being offered a different product into a guess.
    const missing = ["quotes.different", "quotes.alternativeProductName", "tenders.request.price.different"]
      .filter((key) => !flat.has(key));

    expect(missing).toEqual([]);
  });

  it("names every Outcome a Tender can read as, and explains it", () => {
    // `partial` is the reason this walks a list of its own rather than reusing the Items'
    // one: it is the only Outcome no Item can hold, so a union built from `itemOutcomes`
    // alone would pass while the mixed result — the single most confusing thing the bar
    // ever says — rendered as its key.
    const missing = tenderOutcomes.flatMap((outcome) =>
      ["value", "explain"]
        .map((part) => `tenders.outcome.${part}.${outcome}`)
        .filter((key) => !flat.has(key)),
    );

    expect(missing).toEqual([]);
  });

  it("offers every locale by name on the first-run choice", () => {
    // Written in its own language, so this is the one screen whose wording cannot be read
    // by falling back to the other locale. A third locale added without its own name here
    // would be an option nobody who needs it can identify.
    const missing = locales.flatMap((locale) =>
      [`chooseLanguage.option.${locale}`, `localeSwitcher.${locale}`].filter(
        (key) => !flat.has(key),
      ),
    );

    expect(missing).toEqual([]);
  });

  it("names every theme a member can be painted in", () => {
    // The switcher renders `t(choice)` over the list rather than three literal keys, so
    // the source scan below cannot see these: a fourth theme added to `themeChoices` would
    // draw a raw key at somebody and nothing else here would notice.
    const missing = themeChoices.filter((choice) => !flat.has(`themeSwitcher.${choice}`));

    expect(missing).toEqual([]);
  });

  it("has wording for every price-sheet problem, empty state, status and file heading", () => {
    const keys = [
      "priceSheet.open",
      "priceSheet.close",
      "priceSheet.priced",
      "priceSheet.onePriced",
      "priceSheet.nonePriced",
      "priceSheet.allLeftOut",
      "priceSheet.unpriced",
      "priceSheet.leftOut",
      "priceSheet.alternatives",
      "priceSheet.offeredInstead",
      "priceSheet.showAll",
      "priceSheet.unreadable",
      "priceSheet.vat",
      "priceSheet.wrongVat",
      "priceSheet.download",
      "priceSheet.starting",
      "priceSheet.cannotDownload",
    ];
    const missing = keys.filter((key) => !flat.has(key));

    expect(missing).toEqual([]);

    const headings = Object.values(priceSheetWords(locale, 700));

    expect(headings.every((word) => word !== "" && !word.includes("priceSheet"))).toBe(true);
  });

  it("uses CONTEXT.md words and proper singular and plural on the price sheet", () => {
    const t = createTranslator({
      locale,
      messages: messages(locale) as unknown as typeof en,
      namespace: "priceSheet",
    });

    if (locale === "en") {
      expect(t("priced", { priced: 1, total: 18 })).toBe("1 of 18 items has a selling price");
      expect(t("priced", { priced: 15, total: 18 })).toBe("15 of 18 items have a selling price");
      expect(t("onePriced")).toBe("1 item has a selling price");
      expect(t("nonePriced")).toMatch(/\bitem\b/i);
      expect(t("allLeftOut")).toMatch(/\bitem\b/i);
      expect(t("allLeftOut")).toMatch(/\bprice sheet\b/i);
      expect(t("unpriced", { count: 1 })).toMatch(/^1 item stays\b/);
      expect(t("unpriced", { count: 3 })).toMatch(/^3 items stay\b/);
      expect(t("leftOut", { count: 1 })).toMatch(/^1 item is\b/);
      expect(t("leftOut", { count: 2 })).toMatch(/^2 items are\b/);
      expect(t("alternatives", { count: 1 })).toMatch(/^1 item is a different product\b/);
      expect(t("alternatives", { count: 3 })).toMatch(/^3 items are different products\b/);
    } else {
      expect(t("priced", { priced: 1, total: 18 })).toContain("产品项");
      expect(t("priced", { priced: 15, total: 18 })).toContain("产品项");
      expect(t("onePriced")).toContain("产品项");
      expect(t("nonePriced")).toContain("产品项");
      expect(t("allLeftOut")).toContain("产品项");
      expect(t("allLeftOut")).toContain("价格表");
      expect(t("unpriced", { count: 1 })).toContain("产品项");
      expect(t("leftOut", { count: 1 })).toContain("产品项");
      expect(t("alternatives", { count: 1 })).toContain("产品项");
    }

    // Every price-sheet sentence stays short enough for a 390px phone screen.
    const rendered = [
      t("open"),
      t("close"),
      t("priced", { priced: 15, total: 18 }),
      t("onePriced"),
      t("nonePriced"),
      t("allLeftOut"),
      t("unpriced", { count: 3 }),
      t("leftOut", { count: 2 }),
      t("alternatives", { count: 3 }),
      t("offeredInstead", { name: "Glove B" }),
      t("showAll", { count: 12 }),
      t("unreadable"),
      t("vat"),
      t("wrongVat"),
      t("download"),
      t("starting"),
      t("cannotDownload"),
    ];
    const limit = locale === "en" ? 90 : 40;

    for (const line of rendered) {
      expect(line.length, line).toBeLessThanOrEqual(limit);
      expect(line, line).not.toMatch(/\b(rfq|enquiry|line item|sku)\b/i);
    }
  });
});

/**
 * ICU arguments are named in English out of necessity — `{owner}` is a variable, not a
 * word anybody reads — so they come out before a sentence is read for the words in it.
 *
 * Shared by the two blocks below, both of which decide what a Chinese message is about by
 * reading the English one: `{product}` is no more the English word for the goods than
 * `{owner}` is the English word for the role.
 */
function sentence(message: string): string {
  return message.replace(/\{\s*\w+/g, "{");
}

/**
 * Two roles, two Chinese words, and neither borrowed by the other.
 *
 * **The screens name the Assignee by what they do** (ADR-0045): "the people finding prices",
 * 找价格的同事. The email and the WeCom messages keep the older pair, "assignee" and 参与人, so
 * both pairs are the role's name here, and the last assertion is what keeps the older one off
 * the screens.
 *
 * 负责人 read as both Owner and Assignee for as long as both roles existed, and that is a
 * translation no single sentence catches you out on: every screen stays fluent, and the
 * reader simply cannot tell which of the two people a sentence is about. The app had
 * already noticed and papered over it — `quotes.error.not_sourced_by_you` ended
 * 负责人（Owner）, glossing one of the two occurrences in English so a Chinese reader
 * could tell them apart. A parenthesis is not a translation; it is a translation
 * admitting it does not have a word.
 *
 * It is load-bearing rather than tidy. ADR-0020 gives an Assignee a different Tender
 * screen from the Owner's, and a split between two roles cannot be explained — in wording,
 * in an error, or in the sentence telling somebody why the sheet is not there — in a
 * language that has one word for both.
 *
 * English is what says which role a message is about. It is the file the strings are
 * written in first, and its two words have never been confused for each other. The two
 * locales are named here rather than taken from `defaultLocale` and `locales`, because
 * these are assertions about two particular languages' words: were English to stop being
 * the default, this would still be the file that decides, and 负责人 would still be
 * Chinese.
 */
describe("the two roles in Chinese", () => {
  const englishAssignee =
    /\bassignees?\b|\bpeople finding prices\b|\bperson who found this price\b|\bto find prices\b/i;
  const chineseAssignee = /参与人|找价格的同事|找到这个价格的同事/;

  const english = flatten(messages("en"));
  const chinese = flatten(messages("zh-Hans"));

  const names = {
    owner: (message: string) => /\bowners?\b/i.test(sentence(message)),
    assignee: (message: string) => englishAssignee.test(sentence(message)),
  };

  it("spends 负责人 on the Owner and on nobody else", () => {
    // Goes red on the sentence this ticket started from: the sourcing group's hint said
    // 负责人正在收集价格 for an English line about Assignees getting prices in.
    const misused = [...chinese]
      .filter(([, message]) => message.includes("负责人"))
      .filter(([key]) => !names.owner(english.get(key) ?? ""))
      .map(([key]) => key)
      .sort();

    expect(misused).toEqual([]);
  });

  it("spends the Assignee's name on the Assignee and on nobody else", () => {
    // The same rule pointed the other way, and not symmetry for its own sake: without it,
    // `tenders.step.owner` could read 找价格的同事：{name} against English "Owner: {name}" and every
    // other assertion here stays green. That is this ticket's own fault with the roles
    // exchanged, which is the one regression a fix like this actually invites.
    //
    const misused = [...chinese]
      .filter(([, message]) => chineseAssignee.test(message))
      .filter(([key]) => !names.assignee(english.get(key) ?? ""))
      .map(([key]) => key)
      .sort();

    expect(misused).toEqual([]);
  });

  it("names the Assignee in Chinese wherever English names one", () => {
    // The two above say a Chinese word is never spent on the wrong role. This says the
    // word is spent at all — a translation that drops the role and says 有人 instead
    // breaks nothing above and loses exactly what this ticket is for.
    //
    // The person and not the act: "Nobody is finding prices yet" is about what is not
    // happening, and Chinese says that with a verb.
    const unnamed = [...english]
      .filter(([, message]) => names.assignee(message))
      .filter(([key]) => !chineseAssignee.test(chinese.get(key) ?? ""))
      .map(([key]) => key)
      .sort();

    expect(unnamed).toEqual([]);
  });

  it("keeps the two in their own clauses where one message names both", () => {
    // `quotes.error.not_sourced_by_you` is the only message naming both roles, and it is
    // the reason this whole block exists — so it is also the one message every check above
    // is weakest on. Each of them is satisfied by a word appearing *somewhere* in the
    // sentence, which means the two could be swapped for each other and nothing would
    // notice: "only the Owner who found this price, or the Tender's Assignee". That
    // sentence is fluent, is the opposite of the rule it states, and would ship.
    //
    // Order is what tells the two apart, and it is readable here because both languages
    // list the roles in the same order — "the person who found this price, or the owner
    // of the client request". A translation that deliberately reordered them would go red and should:
    // whoever did it has to say why the clauses no longer line up.
    const jumbled = [...english]
      .filter(([, message]) => names.owner(message) && names.assignee(message))
      .filter(([key, message]) => {
        const zh = chinese.get(key) ?? "";
        const assignee = zh.search(chineseAssignee);
        const owner = zh.indexOf("负责人");

        // Both have to be there before an order means anything — a Chinese sentence that
        // simply dropped the Owner half would otherwise read as correctly ordered.
        if (assignee === -1 || owner === -1) return true;

        const assigneeFirstInChinese = assignee < owner;
        const assigneeFirstInEnglish =
          sentence(message).search(englishAssignee) <
          sentence(message).search(/\bowners?\b/i);

        return assigneeFirstInChinese !== assigneeFirstInEnglish;
      })
      .map(([key]) => key)
      .sort();

    expect(jumbled).toEqual([]);
  });

  it("names neither role in English inside a Chinese message", () => {
    // The gloss that existed only because the two roles shared a word. With the words
    // separated there is nothing left for it to disambiguate, and leaving it would invite
    // the next one — a reader who has been shown that Chinese role names need an English
    // footnote will keep expecting it.
    const glossed = [...chinese]
      .filter(([, message]) => names.owner(message) || names.assignee(message))
      .map(([key]) => key)
      .sort();

    expect(glossed).toEqual([]);
  });

  it("keeps the older names of the role to the messages that are sent", () => {
    const onScreens = [...english.keys()]
      .filter((key) => !key.startsWith("email."))
      .filter(
        (key) =>
          /\bassignees?\b/i.test(sentence(english.get(key) ?? "")) ||
          (chinese.get(key) ?? "").includes("参与人"),
      )
      .sort();

    expect(onScreens).toEqual([]);
  });
});

/**
 * One Chinese word for a Tender, and one for a Tender Item.
 *
 * The Tender answered to 招标, 投标 and 标书; the Tender Item to 招标明细, 条目 and bare
 * 产品. Six words for two things, and not one of them wrong on the screen it appeared on —
 * which is why it survived. A reader met 明细 on the edit screen, 条目 in the picture
 * gallery and 产品项 on the comparison sheet, and was left to work out for themselves that
 * all three are the row they are quoting against. Nothing renders as a key, nothing reads
 * as a mistranslation, and the app is harder to hold in your head for every extra word.
 *
 * 标书 was the worst of the six, and not by degree. It names the bid *document we send
 * back*, so `quotes.error.not_assignee` — 请先把自己加入该标书 — asked somebody to add
 * themselves to our own submission when it meant the client's enquiry. It pointed at the
 * opposite end of the exchange from the thing it named.
 *
 * After this, `CONTEXT.md` reads back off the screen: **Tender is 客户询价, Tender Item is
 * 产品项** (ADR-0045; it was 招标, which the messages that are sent still say). 投标 survives, but as the act of bidding — a different concept, not a second
 * name for this one — which is what the second assertion is here to hold apart.
 *
 * Three of the words are retired outright rather than only where English names an Item,
 * and that is the lesson of the strings this ticket had to fix by hand. The four
 * `quotes.noSupplier.*` refusals say "you could not source this" in English: they name
 * the row with a pronoun, so a rule keyed on the English word "item" would have had
 * nothing to say about the very sentences that carried the fault. An outright absence has
 * no such blind spot. The cost is that a screen wanting 明细 for something else — a
 * landed-cost breakdown is 成本明细 and is the one use we can foresee — goes red, and
 * whoever writes it amends the check and says which concept the word is naming. That is
 * the trade this repo wants: a check somebody must consciously argue past, over one that
 * is quiet about the strings most likely to go wrong.
 *
 * English still decides for the two words that stay in use, for the reason it does one
 * block above: it is where the strings are written first, and it has never used one word
 * for two concepts here. `\bitems?\b` and `\bproducts?\b` are what separate the row from
 * the goods.
 *
 * **There is deliberately no check that Chinese says 产品项 everywhere English says
 * "item",** which is the mirror of the third assertion one block above and would be wrong
 * here. Chinese counts with a classifier: `tenders.item.numbered` is 第 {number} 项 and
 * `tenders.row.unsourced` is {total} 项中有 {count} 项尚未询价. That 项 is grammar, not a
 * seventh name for the concept, and a check demanding the noun in front of it would be
 * demanding worse Chinese in the name of consistency. The one place it *is* demanded is
 * the last assertion, where a message names the row and the goods both and the bare word
 * cannot be told which of them it is doing.
 */
describe("one word for a Tender, one for its Items, in Chinese", () => {
  const english = flatten(messages("en"));
  const chinese = flatten(messages("zh-Hans"));

  const names = {
    item: (message: string) => /\bitems?\b/i.test(sentence(message)),
    product: (message: string) => /\bproducts?\b/i.test(sentence(message)),
    // `submi` rather than a whole word: the English says "bid", "submitted" and
    // "submission" for the one act, and it is the act that licenses the word.
    bid: (message: string) => /\bbids?\b|submi/i.test(sentence(message)),
  };

  /**
   * Every key whose Chinese still says a word, for the assertions that retire one.
   *
   * Returned whole and sorted rather than counted, so a failure names the strings to go
   * and read — the fault is always in a particular sentence, never in a total.
   */
  function saying(word: string): string[] {
    return [...chinese]
      .filter(([, message]) => message.includes(word))
      .map(([key]) => key)
      .sort();
  }

  /** The same, for a word that keeps a use: where its English does not license it. */
  function unlicensed(word: RegExp, licence: (english: string) => boolean): string[] {
    return [...chinese]
      .filter(([, message]) => word.test(message))
      .filter(([key]) => !licence(english.get(key) ?? ""))
      .map(([key]) => key)
      .sort();
  }

  it("has no 标书 left to name the client's enquiry, or anything else", () => {
    // The Bid document, which this app has never had a screen for: every one of the five
    // occurrences was the Tender wearing the name of the thing we send back.
    expect(saying("标书")).toEqual([]);
  });

  it("has no 条目 left to name a Tender Item", () => {
    // Four, all in the reference-image gallery, which was the only screen calling the row
    // this — so the gallery was the one place a reader had to guess that the thing a
    // picture is "of" is the thing they are quoting against.
    expect(saying("条目")).toEqual([]);
  });

  it("has no 明细 left to name a Tender Item", () => {
    // Seventeen, and the widest-travelled of the three: the edit screen, the worklist
    // hints, five validation errors and every outcome sentence.
    expect(saying("明细")).toEqual([]);
  });

  it("spends 投标 on the act of bidding and never on the client's enquiry", () => {
    // The one neighbouring word that is not retired — 投标 is right in all eighteen places
    // it stands, and this is what stops it drifting back into the nineteenth. Goes red on
    // 本次投标的负责人 for "the tender's owner", which is the substitution a reader who has
    // just been told 标书 is wrong will reach for next.
    expect(unlicensed(/投标/, names.bid)).toEqual([]);
  });

  it("spends bare 产品 on the goods and 产品项 on the row", () => {
    // The subtlest of the five, because 产品项 contains 产品 — the lookahead is what makes
    // this a check on the bare word rather than one that passes on every string it is
    // pointed at. Goes red on `tenders.sourcing.source` (为该产品询价 for "Source this
    // item") and on the four `quotes.noSupplier.*` refusals, which recorded a supplier
    // that could not be found for a *product* when what they are filed against is a row.
    //
    // One sentence is about the goods without English having to say so: "What the supplier
    // offers". Chinese needs the noun, and it is the right one.
    const aboutTheGoods = ["quotes.alternativeProductName"];

    expect(unlicensed(/产品(?!项)/, names.product)).toEqual(aboutTheGoods);
  });

  it("names the row too, in any message that is about both", () => {
    // The licence above is granted per message, and a message can be about two things.
    // "A client request asks for at least one product. Add an item." would name the goods
    // in English and so keep its 产品, which leaves the check above blind on the other half
    // of that sentence: 请添加产品 for "Add an item" names the row with the bare word and
    // stays green.
    //
    // So where English names both, the Chinese has to name both too. It is the narrowest
    // form of the "wherever English says item" rule that the block comment rules out in
    // general, and it is safe here for the reason the general form is not: a sentence
    // already using 产品 for the goods cannot fall back on the bare classifier for the
    // row without saying the same word twice for two things.
    const rowUnnamed = [...english]
      .filter(([, message]) => names.item(message) && names.product(message))
      .filter(([key]) => !(chinese.get(key) ?? "").includes("产品项"))
      .map(([key]) => key)
      .sort();

    expect(rowUnnamed).toEqual([]);
  });
});

/**
 * One name for one thing on every screen (ADR-0045).
 *
 * The screens say client request, price, and the client's answer. "Tender", "quote" and
 * "bid" named the same three things until then, and they still do in the email and the
 * WeCom messages, whose words the owner chose to keep. What must not happen is one screen
 * keeping the old name, so that a reader meets two.
 */
describe("one name for one thing on the screens", () => {
  it.each([
    ["en", /\b(?:tenders?|quot(?:e|es|ed|ing)|bids?|bidding|sourc(?:e|es|ed|ing))\b/i],
    ["zh-Hans", /招标|投标|标书|报价单(?!位)/],
  ] as const)("has none of the older names left on a screen in %s", (locale, older) => {
    const stillSaying = [...flatten(messages(locale))]
      .filter(([key]) => !key.startsWith("email."))
      .filter(([, message]) => older.test(sentence(message)))
      .map(([key]) => key)
      .sort();

    expect(stillSaying).toEqual([]);
  });
});

/**
 * Every key written as a literal in the source resolves to a message.
 *
 * The tests above walk the unions the app builds keys from at runtime. This walks the
 * other half — the several hundred keys typed out by hand — and it is the half where the
 * mistake is a typo rather than an omission. `next-intl` renders an unresolved key as
 * itself and reports nothing: no throw, no console line, no failing render. The screen
 * simply reads `tenders.sourcing.bidTotl` and every automated test in this repo stays
 * green, because none of them assert on wording.
 *
 * Read out of the source rather than asserted screen by screen, because the point is
 * coverage: a screen nobody wrote a test for is exactly the screen this is here to catch.
 */
describe("keys written into the source", () => {
  const sourceRoot = join(process.cwd(), "src");

  function sourceFiles(directory: string): string[] {
    return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
      const path = join(directory, entry.name);

      if (entry.isDirectory()) return sourceFiles(path);
      if (/\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name)) return [path];

      return [];
    });
  }

  /**
   * Brace depth at every character, which is what tells a binding from a sibling's.
   *
   * Several files here declare `t` more than once — `item-prices.tsx` binds it to four
   * namespaces in four components. Taking the nearest declaration above a
   * call is not enough: the nearest one may belong to a function that has already closed,
   * which would check most of that file against the wrong namespace and report a wall of
   * keys that are all perfectly fine.
   */
  function depths(source: string): number[] {
    const depth = new Array<number>(source.length);
    let level = 0;

    for (let index = 0; index < source.length; index++) {
      if (source[index] === "}") level--;
      depth[index] = level;
      if (source[index] === "{") level++;
    }

    return depth;
  }

  type Binding = { name: string; namespace: string; at: number };

  function bindings(source: string): Binding[] {
    return [
      ...source.matchAll(
        /(?:const|let)\s+(\w+)\s*=\s*(?:await\s+)?(?:useTranslations|getTranslations)\(\s*(?:"([^"]*)")?\s*\)/g,
      ),
    ].map((match) => ({ name: match[1], namespace: match[2] ?? "", at: match.index }));
  }

  /**
   * The namespace a translator *received as a prop* carries, read off its type.
   *
   * `request-step.tsx` hands `t` down to `together` rather than binding a second one, so
   * those calls have no declaration in scope at all. The annotation is what says which
   * namespace they are in — guessing from the enclosing file would be right today only
   * because the parent happens to share it.
   */
  function annotated(source: string, name: string): string | undefined {
    return new RegExp(
      `\\b${name}\\s*:[^;,\\n]*?(?:useTranslations|getTranslations)<"([^"]*)">`,
    ).exec(source)?.[1];
  }

  /**
   * The literal `t("…")` calls in a file, paired with the namespace in force at each.
   *
   * `t.has(…)` is deliberately not among the call forms matched: it is next-intl's
   * existence check, the idiom for a message that is *optional*. Requiring those keys
   * would invert what the guard around them is for.
   */
  function literalKeys(source: string): string[] {
    const declared = bindings(source);
    const depth = depths(source);
    const names = [...new Set(declared.map((binding) => binding.name))];

    return names.flatMap((name) => {
      const calls = source.matchAll(
        new RegExp(`\\b${name}(?:\\.rich|\\.markup|\\.raw)?\\(\\s*"([^"]*)"`, "g"),
      );

      return [...calls].flatMap((call) => {
        const inScope = declared.filter(
          (binding) =>
            binding.name === name &&
            binding.at < call.index &&
            // Never dips below the binding's own depth on the way to the call, which is
            // what rules out a binding whose function has already closed.
            Math.min(...depth.slice(binding.at, call.index)) >= depth[binding.at],
        );

        const namespace = inScope.at(-1)?.namespace ?? annotated(source, name);

        // A translator that arrives from somewhere else and says nothing about which
        // namespace it is in cannot be checked. Skipped rather than guessed at.
        if (namespace === undefined) return [];

        return [namespace === "" ? call[1] : `${namespace}.${call[1]}`];
      });
    });
  }

  // The accounting pages are in Thai for everyone, and read one file of their own.
  const isThai = (path: string) => /\/(tax-invoices?|accounting)\//.test(path);
  const keysOf = (paths: string[]) =>
    [...new Set(paths.flatMap((path) => literalKeys(readFileSync(path, "utf8"))))].sort();
  const used = keysOf(sourceFiles(sourceRoot).filter((path) => !isThai(path)));

  it("finds keys to check at all", () => {
    // The scan is a regex over source, so it fails open: a refactor that renamed the
    // hooks or changed how they are called would quietly check nothing and pass. The
    // count only has to be large enough to prove it is still reading the app.
    expect(used.length).toBeGreaterThan(100);
  });

  it("reads the keys a translator passed as a prop renders", () => {
    // The one case with no binding in scope, and the one most easily skipped silently.
    // Named here so that losing it is a failure rather than a quieter suite.
    expect(used).toContain("tenders.people.two");
  });

  it.each(locales)("resolves every one of them in %s", (locale) => {
    const flat = flatten(messages(locale));

    expect(used.filter((key) => !flat.has(key))).toEqual([]);
  });

  it("resolves those of the tax invoice pages in Thai, and of what they share", () => {
    const flat = flatten(messages("th"));
    const shared = [
      "components/admin/use-settings-action.ts", "components/frame/top-line.tsx",
      "components/papers/client-fields.tsx", "components/papers/form-parts.tsx",
      "components/ui/screen-error.tsx", "components/ui/screen-skeleton.tsx", "app/(app)/error.tsx",
    ].map((path) => join(sourceRoot, path));
    const thai = keysOf([...sourceFiles(sourceRoot).filter(isThai), ...shared]);

    expect(thai.length).toBeGreaterThan(100);
    expect(
      [
        ...thai,
        ...[...invoiceProblems, "unanswered"].map((problem) => `taxInvoices.problem.${problem}`),
        ...[...unopened, ...unusable].map((problem) => `taxInvoices.unread.${problem}`),
        ...[...accountingProblems, "unanswered"].map((problem) => `accounting.problem.${problem}`),
        ...[...billProblems, "unanswered"].map((problem) => `accounting.bills.problem.${problem}`),
        ...unreadReasons.map((reason) => `accounting.bills.state.${reason}`),
        ...[...monthProblems, "unanswered"].map((problem) => `accounting.month.problem.${problem}`),
        ...apartReasons.map((reason) => `accounting.month.apart.${reason}`),
        ...oldRowProblems.map((problem) => `accounting.old.problem.${problem}`),
        ...oldColumns.map((column) => `accounting.old.column.${column}`),
        ...listProblems.map((problem) => `accounting.old.file.${problem}`),
      ].filter((key) => !flat.has(key)),
    ).toEqual([]);
  });
});

/**
 * The English stops using vocabulary we invented for ourselves.
 *
 * A person whose job is phoning suppliers for prices opens this app and meets "Digest",
 * "Landed cost", "Margin", "Group Robot" and "Org Admin" — five terms that name real
 * things, and not one of which they would have used for those things an hour earlier.
 * None of them is *wrong*, which is exactly why they lasted: every one is defensible to
 * whoever wrote it and opaque to whoever reads it.
 *
 * "Digest" was the worst of the five, and for a reason the others do not share. It is a
 * capitalised proper noun for a thing the reader **has no screen for** — it exists only
 * as a message in a WeCom group — so the one word that could have told them what it is
 * is a word they can only have learned from us. The other four at least sit beside the
 * thing they name.
 *
 * The Chinese does not move. It already says 每日摘要, 到岸成本, 毛利, 群机器人 and
 * 组织管理员, and each is the ordinary word in that language rather than a calque of
 * ours — 到岸成本 is what a Chinese trade reader calls the figure, and 群机器人 is
 * WeCom's own name for the feature, on WeCom's own screens. This block is therefore about
 * English alone, which is the reverse of the two above it, where English was the file
 * that decided and Chinese was the file that moved.
 *
 * `CONTEXT.md` keeps all five as domain terms and so does the code: `landedCost` is still
 * `landedCost`, `groupRobot.title` is still `groupRobot.title`, and the `_Label_` lines
 * are what say the screen disagrees. A key is a name we say to each other; a message is
 * a name we say to somebody else.
 *
 * Each assertion below names a retired word rather than demanding the new one. "Cost to
 * us" appearing somewhere in `en.json` proves nothing about the string that still says
 * "Landed cost" three keys away, and it is the survivor that this ticket is about.
 */
describe("the words the English says", () => {
  const english = flatten(messages("en"));

  /**
   * Every key whose English still says a retired word.
   *
   * The English twin of the block above's `saying`, and separate from it rather than
   * hoisted: that one matches a Chinese word as a substring, because Chinese does not
   * space its words, and this one needs `\b` to keep "landed" out of "landedCost" —
   * the two blocks agree on the shape of the answer and disagree on what a word is.
   *
   * Sorted and returned whole, so a failure names the strings to go and rewrite. Read
   * through `sentence` for the reason the blocks above are: `app.error.reference` is
   * "Reference {digest}", and that `digest` is Next's own name for an error's hash —
   * a variable, not a word anybody reads.
   */
  function stillSaying(retired: RegExp): string[] {
    return [...english]
      .filter(([, message]) => retired.test(sentence(message)))
      .map(([key]) => key)
      .sort();
  }

  it("has no Digest left, capitalised or otherwise", () => {
    expect(stillSaying(/\bdigests?\b/i)).toEqual([]);
  });

  it("has no Landed cost left", () => {
    // Three: the comparison sheet's column, the field's own label inside a row, and the
    // totals bar. 到岸成本 stays on the Chinese side of all three deliberately.
    expect(stillSaying(/\blanded\b/i)).toEqual([]);
  });

  it("has no Margin left", () => {
    // Three, and "Margin on line" is the one worth reading twice. It becomes "Profit on
    // line" rather than plain "Profit", which is a deliberate half-step away from the
    // ticket's own wording: the sheet shows a per-unit figure and a per-line one in the
    // same row, so a heading that says only "Profit" beside "Profit / unit" is asking
    // the reader to work out which of the two it is. What the ticket objected to was a
    // compound of two pieces of jargon, and "on line" is not one of them — the Chinese
    // has drawn exactly this distinction all along, 毛利 / 单位 against 该行毛利.
    expect(stillSaying(/\bmargins?\b/i)).toEqual([]);
  });

  it("has no Group Robot left, outside the sentence that sends a reader into WeCom", () => {
    // The one exception is argued rather than tolerated, and argued in `CONTEXT.md`
    // rather than only here: `groupRobot.help` is the sentence that walks somebody
    // through WeCom's own interface to find the webhook, and a wayfinding instruction has
    // to use the name the feature carries on the screen it is sending them to. That is
    // the same argument that keeps 群机器人 in Chinese everywhere. Should WeCom's English
    // wording turn out to be something else, the fix is to match it — not to drop it.
    //
    // `groupRobot.status.not_a_wecom_webhook` is the string most likely to be read as
    // inconsistent with this one, and is not: it refuses a URL rather than sending
    // anybody to find one, so it names our own concept and lets the address do the rest.
    //
    // Checked on the bare word rather than on the pair, because "the robot" is what a
    // retired "Group Robot" decays into, and a check on /group robot/ would be silent on
    // exactly that.
    expect(stillSaying(/\brobots?\b/i)).toEqual(["groupRobot.help"]);
  });

  it("has no Org Admin left", () => {
    // Twelve, and the half that matter are the ones a person reads while locked out:
    // "Ask your Org Admin" is an instruction to go and find somebody, and it only works
    // if the word names a person the reader could ask for by that name.
    expect(stillSaying(/\borg admins?\b/i)).toEqual([]);
  });
});

/**
 * One state, one label.
 *
 * A Landed Cost still sitting at its pre-filled value was marked twice in the same row,
 * in two different words. An amber "Unconfirmed" chip sat beside the field's caption, and
 * "Provisional" stood where the Margin derived from that cost would otherwise have been a
 * number — a reader was left to work out for themselves that the two were about the same
 * figure, and neither word told them so.
 *
 * **"Provisional" wins**, and it wins on the Margin rather than on the field: a cost with
 * no shipping, duty or handling added is only misleading through the profit it implies,
 * and the profit is the figure somebody bids on. It also says what the figure *is* rather
 * than what nobody has got round to doing to it, which is the whole of `CONTEXT.md`'s
 * `_Label_` line for this term.
 *
 * **The domain term stays Unconfirmed.** `landed_cost_confirmed_at`, `landedCostConfirmed`
 * and every sentence in ADR-0014 keep the word, because it is the one that says what the
 * column records. A key is a name we say to each other; a message is a name we say to
 * somebody else — the same split the block above draws for five other terms.
 *
 * The checks name the retired words rather than demanding the surviving one, for the
 * reason that block gives: "Provisional" appearing somewhere proves nothing about a
 * second label three keys away, and it is the survivor this is about.
 *
 * The English half is a `stillSaying` in all but name, and it stays here rather than
 * joining the five in the block above, which is where the helper lives. That block is
 * about English words a reader could not have known; this one is about *one word too
 * many*, and its two halves only mean something as a pair — retiring the English label
 * while 未确认 stayed on the Chinese screen would leave the fault this is for entirely
 * intact, in the language most of the readers use. Keeping the pair together costs four
 * lines of filter and is the reason a failure in either half is read beside the other.
 */
describe("one label for a cost that is not final", () => {
  const english = flatten(messages("en"));
  const chinese = flatten(messages("zh-Hans"));

  it("has no Unconfirmed left in the English", () => {
    // One, on the pricing row: `comparison.pricing.unconfirmed`, rendered by a chip in
    // `item-pricing.tsx` that goes with it. The key could not simply be re-pointed at
    // "Provisional" — that would leave the row marking one state twice, in one word.
    const stillSaying = [...english]
      .filter(([, message]) => /\bunconfirmed\b/i.test(sentence(message)))
      .map(([key]) => key)
      .sort();

    expect(stillSaying).toEqual([]);
  });

  it("has no 未确认 left in the Chinese", () => {
    // Retired the same way and for the same reason, beside a 暂估 that was already
    // saying it. Chinese would otherwise be free to keep the second label after English
    // had dropped it, and nothing else in this file would notice.
    const saying = [...chinese]
      .filter(([, message]) => message.includes("未确认"))
      .map(([key]) => key)
      .sort();

    expect(saying).toEqual([]);
  });
});

/**
 * Sourcing is something an Assignee did, not a state somebody set on them.
 *
 * No Supplier Found is a record with a person's name on it (ADR-0004: Assignees compete
 * rather than divide, so one of them failing to find a supplier is a fact about their
 * suppliers and not a verdict on the Item).
 *
 * The control itself says "No supplier found", which is what the owner chose and what the
 * record is called everywhere else (ADR-0045). So whose answer it is has to be said by the
 * three sentences round it: the hint before it is pressed, the line that stands there
 * afterwards, and the way back out, which is the reader's own "I found one after all".
 */
describe("the sourcing refusal reads as something the Assignee did", () => {
  // What the first person looks like in each script, on a control this short: English
  // opens with the pronoun, Chinese with 我. The two locales are named rather than taken
  // from `locales`, because these are assertions about two particular languages' grammar.
  const firstPerson: Record<string, RegExp> = { en: /^I\b/, "zh-Hans": /^我/ };

  it("knows what the first person looks like in every locale the app ships", () => {
    // The table is written out by hand, which is what makes it readable and what would
    // otherwise make it quietly incomplete: a third locale added to `locales` would not
    // be checked by the assertion below, and this block would go on reporting green
    // about two languages while a third said whatever it liked. Naming the locales is
    // the right call — a pronoun is a fact about a particular language — so the cost of
    // naming them is a check that they are all named.
    expect(Object.keys(firstPerson).sort()).toEqual([...locales].sort());
  });

  it.each(Object.keys(firstPerson))(
    "says whose answer it is, before and after, in %s",
    (locale) => {
      const flat = flatten(messages(locale));
      const said = (key: string) => flat.get(`quotes.noSupplier.${key}`) ?? "";
      const reader = { en: /^You\b/, "zh-Hans": /^你/ }[locale] ?? /$^/;

      expect(said("clear")).toMatch(firstPerson[locale]);
      expect(said("hint")).toMatch(locale === "en" ? /\byour answer\b/ : /你自己/);

      for (const key of ["mine", "mineWithNote"]) expect(said(key)).toMatch(reader);
      for (const key of ["by", "byWithNote"]) expect(said(key)).toMatch(/^\{name\}/);

      // What is pressed, the heading over the note, and the row of the request afterwards are
      // one name for one record. The first two are one message; the button under them is Save.
      expect(flat.get("tenders.request.words.no_supplier")).toBe(said("title"));
    },
  );
});

/**
 * A hint teaches a section; a field carries none.
 *
 * The quote form had a sentence under nearly every input, and an Assignee off the phone
 * read all nine to write down one price — every visit, and in whichever language they
 * chose. #91's rule is what tells the useful ones from the rest: **a hint attached to a
 * field goes, a hint attached to a section stays.** A field hint is re-read by everyone
 * every time and says nothing the label did not; a section hint teaches a concept once,
 * at the top of the group where it is used.
 *
 * `quote-hints.test.tsx` counts what the form draws, which is the half a reader meets.
 * This is the other half: a message file may keep a string long after the last thing
 * rendering it is gone, and an unrendered hint is exactly what the next person writing
 * this form reaches for — it is already translated, already reviewed, and re-attaching it
 * is one prop.
 *
 * The keys are named rather than the sentences, unlike #88's and #89's checks. Those
 * retired *words*, which reappear under any key at all; this retires five particular
 * strings, and a check on their wording would go red on the day somebody legitimately
 * writes "Optional." somewhere else.
 *
 * Both locales, walked separately rather than trusting key parity to imply the second.
 * Parity is asserted one block up and could itself be the thing that broke.
 */
describe.each(locales)("%s hints", (locale) => {
  const flat = flatten(messages(locale));

  it("carries no hint for a quote field that lost one", () => {
    // Supplier, quoted-on, priced-per, lead time, notes and the Alternative's own name.
    // What they have in common is that each sat under a labelled input, and the last is
    // the one that most looks like an exception: its field appears only once somebody has
    // chosen Alternative, but the concept it explained is already taught by the sentence
    // above the radio group, which is where that choice is made.
    const retired = [
      "quotes.supplierHint",
      "quotes.quotedAtHint",
      "quotes.quotedUnitHint",
      "quotes.alternativeProductHint",
      "quotes.leadTimeHint",
      "quotes.detailNotesHint",
    ];

    expect(retired.filter((key) => flat.has(key))).toEqual([]);
  });
});

/**
 * Sentences that say something the code works out. The arithmetic has its own tests; these
 * are that the words beside it say the same thing, in both languages.
 */
describe("what the words claim is what the code does", () => {
  const english = flatten(messages("en"));
  const chinese = flatten(messages("zh-Hans"));

  it("measures a close lead from the cheaper price, as `tooCloseToCall` does", () => {
    const key = "comparison.banner.tooClose";

    expect(english.get(key)).toMatch(/^\{runnerUp\} is only \{gap\}% above \{leader\}/);
    expect(chinese.get(key)).toMatch(/^\{runnerUp\} 只比 \{leader\} 高 \{gap\}%/);
  });

  it.each([
    ["en", english, "price"],
    ["zh-Hans", chinese, "价格"],
  ])("counts an Item as waiting only while it has neither answer, in %s", (_, all, price) => {
    // The two answers `notYetSourcedCount` accepts, the second by the name it is given. The
    // view's own name is too short to say both, so its hint does.
    const hint = "tenders.filter.notYetSourcedHint";

    expect(all.get("tenders.filter.notYetSourced")).toContain(price);
    expect(all.get(hint)).toContain(price);
    expect(all.get(hint)).toContain(all.get("quotes.noSupplier.title"));
  });

  it.each([
    ["en", english],
    ["zh-Hans", chinese],
  ])("excuses an Item that is not offered from having a price, in %s", (_, all) => {
    expect(all.get("tenders.request.step.noSupplier")).toContain(
      all.get("tenders.outcome.value.no_bid"),
    );
  });

  // Everybody reads the list over every Tender, and somebody who is not the Owner is told
  // only of their own prices (ADR-0020). Which group a Tender stands in, and how far it has
  // got, is said by whose turn it is: never by whether, or how many, prices are in.
  it.each([
    ["en", english, /\b(some|no|every|each|all|any|only|one)\b|\bfound\b|\bhas\b|\bhave\b/i],
    ["zh-Hans", chinese, /部分|每个|所有|任何|已有|已找到|没有/],
  ])("tells nobody what a colleague has entered, in %s", (_, all, tells) => {
    const keys = [
      ...["needs_you", "waiting", "with_client", "finished"].map((group) => `group.${group}.title`),
      ...["new", "sourcing", "quoted"].flatMap((at) => [`progress.${at}`, `progressHint.${at}`]),
    ];

    for (const key of keys) {
      expect(all.get(`tenders.${key}`), key).toBeTruthy();
      expect(all.get(`tenders.${key}`), key).not.toMatch(tells);
    }
  });

  // Both stand in one box on a phone. "Needs prices" is every client request with an Item
  // nobody has answered for, and this Progress is a part of those.
  it.each([
    ["en", english],
    ["zh-Hans", chinese],
  ])("gives a view and a Progress that differ two names, in %s", (_, all) => {
    expect(all.get("tenders.progress.sourcing")).not.toBe(all.get("tenders.filter.notYetSourced"));
    expect(all.get("tenders.progress.submitted")).toBe(all.get("tenders.filter.sent"));
  });

  // `bill_suppliers` and `bill_orders` tell the accountant these, and an Administrator reads it
  // before they give the role (ADR-0052).
  it.each([
    ["en", english],
    ["zh-Hans", chinese],
  ])("says what the accountant sees of a supplier and an order, in %s", (_, all) => {
    const help = all.get("people.accountant.roleHelp")!.toLowerCase();

    for (const key of ["supplierDetails.legalName", "supplierDetails.taxNumber", "supplierDetails.branch", "purchaseOrder.title", "quotes.currencyName.THB"]) {
      expect(help, key).toContain(all.get(key)!.toLowerCase());
    }
  });

  // An Item every price of which was ruled out is still `quoted`, and there is nothing on
  // it to choose.
  it.each([
    ["en", english, /choos|chose|select|pick/i],
    ["zh-Hans", chinese, /选/],
  ])("promises no choice where there may be none, in %s", (_, all, promises) => {
    for (const key of ["progress.quoted", "progressHint.quoted"]) {
      expect(all.get(`tenders.${key}`), key).not.toMatch(promises);
    }
  });

  // The rate behind a price is usually that of the day it was given, sometimes an earlier
  // one, and with the rate service out of reach the newest one stored, which can be later
  // (`lastKnown` in `rates.ts`). So neither the note nor the mark may say which.
  it.each([
    ["en", english, /\b(earlier|later|old|older|stale|today)\b/i],
    ["zh-Hans", chinese, /更早|更晚|旧|过期|今天/],
  ])("does not date the rate a price was saved with, in %s", (_, all, dates) => {
    for (const key of ["comparison.derivedNote", "quotes.staleRate"]) {
      expect(all.get(key), key).not.toMatch(dates);
    }
  });

  // The newest rate stored can also be that very day's: one lookup saves it, the next one
  // fails and falls back on it. All that is known then is that a rate already stored was
  // used, never that the day is another one or that rates moved by more than the gap.
  it.each([
    ["en", english, /\b(another|different|other) days?\b|\bdrift|\bsmaller than\b/i, /last known/],
    ["zh-Hans", chinese, /非当日|日期不同|不同日期|超过/, /最近已知/],
  ])("claims no other day for a rate that was fallen back on, in %s", (_, all, claims, says) => {
    for (const key of ["quotes.staleRate", "comparison.banner.tooClose"]) {
      expect(all.get(key), key).not.toMatch(claims);
      expect(all.get(key)?.toLowerCase(), key).toMatch(says);
    }
  });
});
