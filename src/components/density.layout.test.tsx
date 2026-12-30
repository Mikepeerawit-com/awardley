import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { column, controlRows, drawWideLetters, phone } from "@/test/layout";
import { locales, type Locale, Screen, screens } from "@/test/screens";

/**
 * **The reduction, as a number the build can fail on** (#98).
 *
 * `docs/simplification-scope.md` records that no colleague will test this work before it
 * ships. The acceptance test it would otherwise have had — *a colleague, untrained,
 * records a Quote on their phone in under two minutes* — is therefore not available as a
 * gate, and what stands in its place is this file. ADR-0016 says a check that cannot fail
 * is worse than no check, so the budgets below are set at exactly what the screens render,
 * with no headroom at all. Each was confirmed by producing the failure rather than reading
 * for it, which ADR-0016 says is the only review a check really gets: a button added to
 * `SourcingList` took the Tender detail from 8 rows to 11, one added to `QuoteForm` took
 * the sourcing screen to 11 and 10 and the form itself to 3, and the outstanding band's
 * link taken away dropped the Tender detail to 7 — the direction a ceiling would have
 * passed in silence.
 *
 * **An exact count, not a ceiling.** `toBe`, the way every other `controlRows` assertion in
 * this repo states itself, and not `toBeLessThanOrEqual`. A ceiling goes on passing when a
 * screen quietly stops drawing something, and from that moment it is a budget set above
 * what the screen renders — which is the thing #98 says is not a check, arrived at with
 * nobody editing a line. The cost is that a real reduction turns this red until somebody
 * writes the smaller number down, and that is the point: the number *is* the record, and
 * one that ratcheted downward in silence would tell nobody in three months whether
 * anything had happened.
 *
 * ## What it measures, and what it does not
 *
 * **Density, not comprehension.** `controlRows` counts distinct top edges among the links
 * and buttons a screen drew: how many separate rows of things there are to tap. That is a
 * proxy for how much a screen asks of the person reading it, and a crude one. It cannot
 * say whether a label is a phrase a new colleague knows, whether the order is the order
 * they work in, or whether anybody got a Quote entered. It counts links and buttons only,
 * so every field on the quote form — the price, the currency, the unit — is invisible to
 * it. A screen that halved its rows by putting half the work behind a menu would pass here
 * with the number improved and the person no better off.
 *
 * It is kept anyway, because it is the only thing that will tell anyone in three months
 * whether this work helped. The alternative is not a better number; it is an assertion in
 * a document that nothing checks.
 *
 * ## Which screens, and at what width
 *
 * The diagnosis in `docs/simplification-scope.md` named three screens as carrying nearly
 * all of the density. These are the two the reduction touched: the Tender detail as an
 * Assignee who does not own it reads it (ADR-0020), and the sourcing screen where that
 * Assignee records a price — what #98 calls *the quote form*. The third, the tender edit
 * screen, is the Owner's and was left alone.
 *
 * **That third absence is deliberate and is about budgets alone** (#143). #98 reduced two
 * screens and did not touch the edit screen, so it has no reduction to hold and a budget
 * written for it here would be a number nobody set — a ceiling above what the screen
 * renders, which is the thing this file's own opening says is not a check. It is *not* a
 * decision to leave that screen unmeasured: since #143 it is `"editing a tender"` in
 * `@/test/screens`, and it carries every shared guard that walks that record — contrast,
 * focus, motion, the region width and the tap floor — exactly as the rest do. (Not
 * `type.layout.test.tsx`: that one asserts the declared stack once, for the app, and
 * walks no screens at all.) Read the gap here as
 * "no budget was set", never as "this screen is not looked at".
 *
 * At 390×844, the layout project's viewport, because ADR-0021's rule is that the device
 * follows the role and an Assignee is on a phone for both of these. Width decides the
 * number — controls that share a row at a desk take two on a phone — so the count is the
 * phone's, which is the one a person actually has in front of them.
 *
 * **`main`, not the whole page.** The top line's row and the bottom bar's are outside it,
 * deliberately: they are the same on every screen, they have their own suites holding each
 * to one row, and counting them here would move these numbers when the shell moved rather
 * than when the screen did.
 *
 * The screens themselves come from `@/test/screens`, so what is budgeted here is the same
 * composition `screens.layout.test.tsx` measures and the contact sheet photographs. They
 * are named inline rather than walked, which is what makes a screen renamed in that file a
 * type error at this call site rather than a budget left quietly measuring a column with
 * nothing in it.
 */

/**
 * The budgets, per locale.
 *
 * Two numbers rather than one wherever the locales disagree. A single budget covering both
 * would have to be the larger, and would hand the other locale a row of headroom — and a
 * budget above what the screen renders is not a check. The sourcing screen is the pair that
 * differs: on a saved Quote's row at 390px, *Take a photo* and *Choose photos* wrap onto
 * two rows where 拍照 and 从相册选择 fit on one. A Han glyph is about twice the width of a
 * Latin letter and this pair is still the narrower, which is exactly the reason #56 gives
 * for measuring both scripts instead of assuming English is the worst case.
 *
 * Typed rather than inferred: `Locale` is the union `@/test/screens` derives from the
 * locales it lists, so a third one added there is a failure here at `tsc` rather than a
 * budget that silently covers two scripts out of three.
 */
const budget = {
  // Eight until the Tender detail was given parts (#149). Seven now, and the row that
  // left is the one the Assignee controls used to spend: they are behind a `Fold`, and a
  // shut `<details>` fails `checkVisibility()`, so `controlRows` stops counting the Remove
  // beside their own name until they open it. `Fold`'s own summary is a `<summary>` and
  // not an `a` or a `button`, so the disclosure that replaced the block costs nothing
  // here.
  //
  // **A number going down is the direction this file exists to record**, and the opening
  // note is explicit that it must be written down by hand rather than ratcheted in
  // silence. Worth saying plainly: it was not seven because the work got smaller. It was
  // seven because one row of it is now one tap away, which `controlRows` cannot tell
  // apart from a reduction — the limit this file's own header states.
  //
  // **Eight since #167**, and this one is a fixture moving rather than the screen: the
  // record gained a fourth Item, the one every offer on which the Owner ruled out, so the
  // Assignee's screen draws a fourth *Source this item*. One row per Item is the rate this
  // screen has always charged, which is the thing worth checking when this number moves —
  // a budget that rose by two on one Item would be the screen getting denser.
  //
  // **Thirteen since #174**, and the five rows are bought, not leaked. ADR-0033 moved
  // assignment onto the Item and made an Item nobody is sourcing a fact the screen must
  // state, so the Assignees left their `Fold` for a `Section` with one block per Item —
  // on this fixture, four *Take me off this item* rows where a shut disclosure used to
  // count zero. The fifth is the jump bar: with two Sections the Assignee's screen
  // reaches the floor `TenderSections` draws at, and the bar's links share one row. One
  // row per Item is still the rate — a fifth Item costs this number two now, one to
  // source and one to hold.
  //
  // Thirteen became seventeen when a Tender got its files, and all four are that section:
  // *Add files*, one row to open each of the fixture's two files, and *Remove* on the one
  // this reader added. A file somebody else added costs one row and not two.
  //
  // **Nine since ADR-0045**, where the screen became one row an Item and everything looked up now
  // and then went behind Details. What is left is the row of each Item with its one button,
  // the next step, the way to add an Item, and the one Item that stands open.
  tenderDetail: { en: 9, "zh-Hans": 9 },
  sourcingScreen: { en: 10, "zh-Hans": 9 },
  quoteForm: { en: 2, "zh-Hans": 2 },
} satisfies Record<string, Record<Locale, number>>;

describe(`the control-row budgets at ${phone.width}×${phone.height}`, () => {
  /**
   * **The Tender detail, read by an Assignee who does not own the Tender.**
   *
   * ADR-0020's screen: no choice, no money and nobody else's work, on a Tender of four Items.
   *
   * The fixture is the several-Item, several-Quote one #94 built, so the number is the
   * answer to a real Tender rather than to a Tender with one thing on it.
   */
  it.each(locales)(
    `holds the Tender detail somebody else owns to its budget: in %s`,
    (locale, m) => {
      render(
        <Screen locale={locale} messages={m}>
          {screens(m)["a tender somebody else owns"].body}
        </Screen>,
      );

      // The Items are really drawn, so a fixture that had quietly stopped reaching this
      // screen would fail here rather than pass by counting an empty column.
      expect(document.querySelectorAll("#items .item-row")).toHaveLength(4);

      expect(controlRows(column())).toBe(budget.tenderDetail[locale]);
    },
  );

  /**
   * **The sourcing screen, where an Assignee records a price** — #98's *quote form*, and
   * one of the three `docs/simplification-scope.md` counted at 25 to 40 controls.
   *
   * **Two budgets, because either alone has a hole.** The screen's ten rows in English are
   * the client's picture on the brief; this reader's two own Quotes, each carrying its
   * photo controls and its Edit and Delete, one of them with three photographs to remove;
   * the form's own two; and the refusal box's one. A change that added a row to the form
   * while taking one off a Quote would leave that total exactly where it is and the form
   * denser, so the form is measured again on its own.
   *
   * Two is a small number and it is the whole of what `controlRows` can see here: the photo
   * pickers, and Save. Everything else on the form is a field, and a field has no place in
   * a count of links and buttons. As the only budget on this screen it would be a number
   * almost no change could move — the check that cannot fail wearing a smaller root
   * element — which is why it is the tighter half of a pair rather than a budget on its own.
   */
  it.each(locales)(`holds the sourcing screen to its budgets: in %s`, (locale, m) => {
    render(
      <Screen locale={locale} messages={m}>
        {screens(m)["sourcing an item on a tender somebody else owns"].body}
      </Screen>,
    );

    // Throws on none and on more than one, so the form is really on this screen — it is
    // drawn only for somebody the page would accept a Quote from — and the row below is
    // measured against the form it is actually in rather than the first one in the markup.
    const save = screen.getByText(m.quotes.save);

    expect(controlRows(column())).toBe(budget.sourcingScreen[locale]);
    expect(controlRows(save.closest("form")!)).toBe(budget.quoteForm[locale]);
  });

  it.each(locales)(`keeps the Tender detail's rows with wider letters: in %s`, (locale, m) => {
    render(
      <Screen locale={locale} messages={m}>
        {screens(m)["a tender somebody else owns"].body}
      </Screen>,
    );

    drawWideLetters(column());
    expect(controlRows(column())).toBe(budget.tenderDetail[locale]);
  });

  /**
   * **The same rows where letters are wider.** The two photo keys on a saved substitute's
   * card once had 4px to spare on a Mac and stood on two rows on the runner, which an
   * Android phone's own face can do as well. The budgets are the same ones.
   */
  it.each(locales)(`keeps the sourcing screen's rows with wider letters: in %s`, (locale, m) => {
    render(
      <Screen locale={locale} messages={m}>
        {screens(m)["sourcing an item on a tender somebody else owns"].body}
      </Screen>,
    );

    drawWideLetters(column());

    // The last card is the substitute's, whose two keys have a row to themselves.
    const [take, choose] = [m.quotes.photos.take, m.quotes.photos.choose].map((name) =>
      screen.getAllByRole("button", { name }).at(-2)!,
    );

    expect(choose.offsetTop).toBe(take.offsetTop);
    expect(controlRows(column())).toBe(budget.sourcingScreen[locale]);
  });
});
