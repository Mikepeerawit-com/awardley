import { expect } from "vitest";

export { phone } from "./phone.mjs";

/**
 * The shared half of the `layout` project: the viewports, and the measurements every
 * suite in it makes.
 *
 * `overflowing` began at the bottom of `working-sheet.layout.test.tsx`, where it guarded
 * the only screen anybody measured. #56 was the bill for that — the tender list, the
 * Tender detail and the app shell had never been measured at all — so it lives here now,
 * to be pointed at anything drawn.
 */

/**
 * The wide viewport every screen is judged at (ADR-0022, #97). It was the Owner's two
 * alone until #131, when they stopped being the only screens with a width to commit to.
 *
 * ADR-0022 caps the region **at 1280px**, and this is deliberately wider than that. At
 * exactly 1280 a column capped at 1280 and a column that simply took whatever the window
 * gave it measure the same number, so a suite standing there could not tell a committed
 * width from no cap at all — and the fault it is guarding against is the one #97 was raised
 * for, a screen that never says how wide it means to be. The 160px of daylight is what
 * lets the assertion fail (ADR-0016).
 *
 * 1440×900 rather than a round number, because it is the default logical resolution of the
 * laptop an Owner in this org actually has open.
 */
export const desk = { width: 1440, height: 900 };

/**
 * The `main` a screen's body is drawn inside, without the bars the shell draws around it.
 *
 * **The region**, since ADR-0022: one column at `max-w-7xl`, the same on every screen
 * behind the login, which is what `ScreenBody` caps it at. It was a per-screen number
 * until #131 and this is where that was measured. The signed-out screens are the exception
 * worth naming — `AuthScreen` draws its own `main` at `max-w-sm`, with no shell around it
 * at all — and they are measured through this too, because it is the same element the
 * suites want either way. What varies inside the region is {@link measures}.
 *
 * Not `body`, which is taken twice over — `document.body` is what
 * {@link expectNoSidewaysScroll} measures, and `Body` is the page wrapper
 * `@/test/screens` exports.
 *
 * **Exactly one `main` on the page** is the assumption, and today the tag carries it on
 * its own. `screens.layout.test.tsx` cannot say that of its `appBar()`: `ScreenHeader`
 * and `AuthScreen` both draw a `header` *inside* the column, so finding the bar means
 * asking which `header` is outside a `main` rather than which comes first. Nothing else
 * on a screen is a `main`, so this needs no such question — and asking it in one place
 * is what makes the day a screen draws a second column, or a fallback draws none, a
 * single edit here rather than three suites quietly disagreeing about what they measured.
 *
 * The element, not its rect. The two width suites take `getBoundingClientRect()` at the
 * call site; one that handed back a `DOMRect` could not serve `controlRows(column())`.
 */
export function column(): HTMLElement {
  return document.querySelector("main")!;
}

/**
 * The distinct widths of the **measure** columns a screen drew, inside {@link column}.
 *
 * The narrower column ADR-0022 puts a screen's prose and its form fields in. `Measure` in
 * `screen-body.tsx` marks each one and takes its cap from a custom property the screen
 * sets once, so a screen that has more than one of them still has one width — and this
 * returns a set rather than a list so that saying so costs a caller nothing.
 *
 * **Distinct widths, not a count.** How many blocks of prose a screen happens to draw is
 * composition and moves whenever the screen does; what ADR-0022 commits to is the number
 * they are all drawn at. A screen that drew none at all answers `[]`, which is a real
 * answer and a failing one wherever a measure was declared.
 */
export function measures(): number[] {
  const widths = [...column().querySelectorAll<HTMLElement>("[data-measure]")].map(
    (element) => element.getBoundingClientRect().width,
  );

  return [...new Set(widths)].sort((a, b) => a - b);
}

/**
 * ADR-0009's bar, as every layout suite states it: nothing on the page scrolls sideways.
 *
 * Both halves are needed and neither implies the other. `overflowing` catches a single
 * element wider than its own box — one cell past its column — which the page-level
 * measurement misses entirely, because an element too wide for its parent is clipped or
 * scrolled by that parent rather than widening the document. The `documentElement` check
 * catches the opposite case: a page pushed out by something that is itself within its
 * box, such as a row of buttons that simply will not wrap.
 */
export function expectNoSidewaysScroll(): void {
  expect(overflowing(document.body)).toEqual([]);
  expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(
    document.documentElement.clientWidth,
  );
}

/**
 * How many rows a bar laid its controls out on.
 *
 * Every link and button inside `root`, grouped by the top edge they were drawn at: one
 * distinct top edge means one row. This is the half `expectNoSidewaysScroll` cannot see —
 * a header allowed to wrap never overflows, it just gets taller, and #56's first fix did
 * exactly that and cost three rows on a phone. Measuring the outcome rather than the
 * `flex-wrap` property keeps the assertion about what a reader sees.
 *
 * **Controls that are not {@link drawn} are not counted.** Settings writes its pages as tabs for a
 * computer and hides them on a phone (ADR-0045), and a `display: none`
 * element reports a top of `0` — so an undrawn control would invent a second row on
 * a phone out of a bar that renders one.
 */
export function controlRows(root: HTMLElement): number {
  const tops = [...root.querySelectorAll<HTMLElement>("a, button")]
    .filter(drawn)
    // On the page and not inside whatever box is positioned round it: two rows of a list are
    // two rows, though each control stands equally far down its own.
    .map((control) => Math.round(control.getBoundingClientRect().top));

  return new Set(tops).size;
}

/**
 * Draws the words on every link and button inside `root`, or on what `of` selects, at one
 * stated width a letter, whichever face the machine has.
 *
 * A row that only just fits on one machine wraps on the next, because the face behind Inter
 * is the device's own. The width is stated rather than added to what was drawn, so a suite
 * asks the same of the row on a Mac and on the runner. In parts of the type size: `latin` is
 * what a wide bold face such as DejaVu Sans Bold needs, about a sixth more than a Mac
 * draws, and `han` a tenth more than the square a Han glyph fills.
 */
export function drawWideLetters(root: HTMLElement, { latin = 0.625, han = 1.1, of = "a, button" } = {}): void {
  for (const control of root.querySelectorAll<HTMLElement>(of)) {
    const words = document.createTreeWalker(control, NodeFilter.SHOW_TEXT);

    while (words.nextNode()) {
      const text = words.currentNode as Text;
      const letters = [...text.data];
      const element = text.parentElement!;
      const range = document.createRange();

      // Measured on one line, because a wide face may have wrapped the words already.
      const { whiteSpace } = element.style;

      element.style.letterSpacing = "0";
      element.style.whiteSpace = "nowrap";
      range.selectNodeContents(text);

      const size = Number.parseFloat(getComputedStyle(element).fontSize);
      const wanted = letters.reduce(
        (sum, letter) => sum + size * (/\p{Script=Han}/u.test(letter) ? han : latin),
        0,
      );

      element.style.letterSpacing = `${(wanted - range.getBoundingClientRect().width) / letters.length}px`;
      element.style.whiteSpace = whiteSpace;
    }
  }
}

/**
 * Whether an element was given a box on the page at all.
 *
 * The question every measurement here is really asking — *did a reader see this* — and
 * since #96 it is a question with two answers at one width: the places everybody goes exist
 * twice in the markup, in the side menu and in the bar at the bottom, and exactly one of the
 * pair is drawn at any viewport.
 *
 * `checkVisibility`, not `offsetParent !== null`. The two agree on `display: none`, which
 * is the case this exists for, and disagree on `position: fixed` — which has no offset
 * parent and is nonetheless on the screen. Nothing in the app is fixed today, and a helper
 * that would quietly stop counting it the day something is would be a budget with a hole
 * in it (#98 sets budgets with `controlRows`).
 */
export function drawn(element: HTMLElement | undefined | null): boolean {
  return element != null && element.checkVisibility();
}

/**
 * Every element whose own content is wider than the box drawn for it.
 *
 * Four things are excluded, and only four. What is not {@link drawn} has no box to be wider
 * than: a panel folded away is measured by the record that opens it. `.sr-only` *is* a one-pixel box with its
 * content clipped out of it, so overflowing is how it works rather than a way it has
 * failed. A form control scrolls its own value by design — a price longer than its field
 * is a text box doing its job, not a page pushed sideways, and how wide the value
 * measures depends on the font that happened to load. And an element clipping on its own
 * x-axis is doing the same: `truncate` is `overflow: hidden` plus an ellipsis, so a
 * truncating element *always* measures wider than its box — that is the mechanism, not a
 * fault. A long name in the top line is one, deliberately (#56).
 *
 * What unites them is that none can widen the page: an element too wide for its
 * parent is caught on the parent, one that clips has already given up the excess, and the
 * page itself is measured separately by {@link expectNoSidewaysScroll}.
 */
export function overflowing(root: HTMLElement): string[] {
  return [...root.querySelectorAll<HTMLElement>("*")]
    .filter(drawn)
    .filter((element) => element.closest(".sr-only") === null)
    .filter((element) => !["INPUT", "TEXTAREA", "SELECT"].includes(element.tagName))
    .filter((element) => !clipsHorizontally(element))
    .filter((element) => element.scrollWidth > element.clientWidth)
    .map(describeBox);
}

/**
 * Every two texts that lie on top of each other, by their words.
 *
 * Neither text is too wide for its box, so {@link overflowing} sees nothing: a line that has
 * wrapped is taller than the place left for it, and the small line under it is drawn over it.
 *
 * What is compared is the letters, one font size high in the middle of each line, and not the
 * line itself: lines set close share a pixel or two of air. What is cut off by its own box is
 * measured as far as it is seen. What floats or stays put is laid over the page on purpose, so
 * its words are held only against the others inside it.
 */
export function overlapping(root: HTMLElement): string[] {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const lines: { words: string; owner: HTMLElement; layer: Element | null; box: Box }[] = [];

  while (walker.nextNode()) {
    const text = walker.currentNode;
    const owner = text.parentElement!;
    const words = (text.textContent ?? "").trim();

    if (words === "" || !owner.checkVisibility({ opacityProperty: true, visibilityProperty: true }))
      continue;
    if (owner.closest(".sr-only, select, svg") !== null) continue;

    const range = document.createRange();
    range.selectNodeContents(text);

    const size = Number.parseFloat(getComputedStyle(owner).fontSize);

    for (const { left, right, top, bottom } of range.getClientRects()) {
      const middle = (top + bottom) / 2;
      const box = seenOf(owner, { left, right, top: middle - size / 2, bottom: middle + size / 2 });

      lines.push({ words: words.slice(0, 40), owner, layer: layerOf(owner), box });
    }
  }

  const found = lines.flatMap((one, index) =>
    lines
      .slice(index + 1)
      .filter(({ owner, layer }) => owner !== one.owner && layer === one.layer)
      .filter(
        ({ box }) =>
          Math.min(one.box.right, box.right) - Math.max(one.box.left, box.left) > 1 &&
          Math.min(one.box.bottom, box.bottom) - Math.max(one.box.top, box.top) > 1,
      )
      .map(({ words }) => `"${one.words}" and "${words}"`),
  );

  return [...new Set(found)];
}

type Box = { left: number; right: number; top: number; bottom: number };

/** As much of the box as the elements round it leave to be seen. */
function seenOf(owner: HTMLElement, box: Box): Box {
  let seen = box;

  for (let around: HTMLElement | null = owner; around; around = around.parentElement) {
    if (around === document.body || getComputedStyle(around).overflow === "visible") continue;

    const edge = around.getBoundingClientRect();

    seen = {
      left: Math.max(seen.left, edge.left),
      right: Math.min(seen.right, edge.right),
      top: Math.max(seen.top, edge.top),
      bottom: Math.min(seen.bottom, edge.bottom),
    };
  }

  return seen;
}

/** The nearest box around the element that floats over the page, or stays put as it moves. */
function layerOf(owner: HTMLElement): Element | null {
  for (let around: HTMLElement | null = owner; around; around = around.parentElement) {
    if (["fixed", "sticky"].includes(getComputedStyle(around).position)) return around;
    if (around.matches("[role=dialog], header details[open] > :not(summary)")) return around;
  }

  return null;
}

/** Whether the element hides its own horizontal overflow rather than passing it on. */
function clipsHorizontally(element: HTMLElement): boolean {
  return ["hidden", "clip"].includes(getComputedStyle(element).overflowX);
}

/**
 * Enough of an element to find it in the markup from a failure message, **by what it is**.
 *
 * The overflow suites want the tag and its classes, because a box too wide for its parent
 * is found by its layout rather than by its words — and half the offenders are wrappers
 * with no words of their own. {@link describeElement} is the other question, asked by the
 * suites about colour, and the two are deliberately different descriptions rather than one
 * stretched over both.
 */
function describeBox(element: Element): string {
  const text = (element.textContent ?? "").trim().slice(0, 40);

  // `getAttribute`, not `className`: on an SVG — and lucide's chevrons are in this tree —
  // `className` is an `SVGAnimatedString` and stringifies to nothing anybody can search for.
  return `${element.tagName.toLowerCase()}.${element.getAttribute("class")} — "${text}"`;
}

/** One tier of the type scale, as one script really draws it. */
export type TypeTier = { size: number; weight: number; tracking: number; leading: number };

/**
 * **The type scale as `globals.css` states it, loudest first**, with `null` for body — the
 * tier every other one is measured against and the one thing in the scale deliberately not
 * a class (#153).
 *
 * Beside the probe rather than in either suite that walks it. `type.layout.test.tsx` holds
 * the shape of the table and `spacing.layout.test.tsx` asks the same tiers how far the two
 * scripts move a line apart; a tier added to the scale and to only one of those lists is a
 * tier one of them silently stops measuring.
 */
export const typeScale = [
  "type-display",
  "type-section",
  "type-subhead",
  null,
  "type-group",
] as const;

/** The tiers that recede: supporting prose, and the name of a field. */
export const quietTiers = ["type-quiet", "field-label"] as const;

/**
 * What one tier of the type scale computes to under a given `lang` (ADR-0019, #153).
 *
 * **The element is drawn rather than the stylesheet read.** Half the scale is a second
 * rule per script and `:lang()` matches by prefix against an ancestor's attribute, so a
 * rule that stopped matching — a renamed class, a `lang` that never arrived — is invisible
 * to anything that only reads the rule text. That is exactly the fault #153 found: the
 * ground in `@/test/screens` carried no `lang`, so the CJK half had never been drawn by
 * anything in this project.
 *
 * `null` is body: a bare `text-sm`, the tier every other one is measured against and the
 * one thing in the scale deliberately not a class.
 *
 * **Here rather than in `type.layout.test.tsx`, because two suites now ask it.** That one
 * holds the shape of the table; `spacing.layout.test.tsx` asks it how much the script moves
 * a line of text by, which is the number that decides whether the spacing scale needs a
 * second reading per script or gets away with one. Two copies of this probe would be two
 * suites quietly disagreeing about what they measured, which is what this file exists to
 * stop.
 */
export function typeTier(locale: "en" | "zh-Hans", tier: string | null): TypeTier {
  const ground = document.createElement("div");

  ground.lang = locale;
  ground.className = "font-sans";

  const line = document.createElement("p");

  line.className = tier ?? "text-sm";
  // Han, so that nothing here can pass by measuring a face the script never reaches.
  line.textContent = "招标 Tender";
  ground.append(line);
  document.body.append(ground);

  const style = getComputedStyle(line);
  const measured = {
    size: Number.parseFloat(style.fontSize),
    weight: Number(style.fontWeight),
    tracking: style.letterSpacing === "normal" ? 0 : Number.parseFloat(style.letterSpacing),
    // Leading is the only thing that separates the two readings of `.type-quiet` — Han is
    // denser per line and opens up — so a probe that left it out would report that tier
    // unsplit and would be the one hole in the checks that use this.
    leading: Number.parseFloat(style.lineHeight),
  };

  ground.remove();

  return measured;
}

/**
 * A font stack token as the browser really substitutes it.
 *
 * Resolved through a real element rather than read off the custom property, because it is
 * the *substituted* value that decides what gets drawn: a `var()` that fell through to
 * nothing serialises as the token's own text and would pass a string comparison while the
 * page rendered in Times. Which is the whole fault `type.layout.test.tsx` exists for, so
 * the probe it uses and the one the working sheet compares its figures against have to be
 * the same probe.
 */
export function fontStack(token: string): string {
  const probe = document.createElement("span");

  probe.style.fontFamily = `var(${token})`;
  document.body.append(probe);

  const substituted = getComputedStyle(probe).fontFamily;

  probe.remove();

  return substituted;
}

/** A computed `font-family` as the families a browser will try, in order, unquoted. */
export function familiesIn(fontFamily: string): string[] {
  return fontFamily
    .split(",")
    .map((family) => family.trim().replace(/^["']|["']$/g, ""))
    .filter((family) => family !== "");
}

/**
 * What a face does on the machine that ran this: **drew it**, **never reached** because
 * something ahead of it resolved first, or **not installed** at all.
 *
 * The middle role is the one worth keeping separate. A family that is declared and never
 * consulted is a different fact from a family that is absent, and a reader looking at a
 * measurement to decide how much to trust it needs them told apart.
 */
export type FaceRole = "drew this" | "never reached" | "not installed";

export type ResolvedFace = { family: string; role: FaceRole };

/** CSS keywords, not faces: nothing to probe, and they always resolve to something. */
const GENERIC = new Set([
  "system-ui",
  "sans-serif",
  "serif",
  "monospace",
  "cursive",
  "fantasy",
  "ui-sans-serif",
  "ui-serif",
  "ui-monospace",
  "ui-rounded",
]);

/**
 * Which of the families the app *declares* actually drew whatever was just rendered.
 *
 * Read off the element's own computed stack rather than hardcoded, so a caller cannot
 * claim a stack the stylesheet no longer has. Availability is **measured, not asked for**:
 * there is no API that answers it — `document.fonts.check` reports on loaded webfonts, and
 * these are the device's own.
 *
 * This is what makes a measurement taken in this harness safe to read on another machine.
 * `next/font` sets `--font-inter` on the real `<html>` and is absent here, so unless
 * Inter is installed locally the Latin text is being drawn by the CJK face behind it —
 * a real difference from production, and one the reader has to be told rather than spared
 * (ADR-0019). It lives here because both things that report it — the contact sheet (#78)
 * and the screen-length report (#151) — would otherwise each keep a copy, and #151 shipped
 * with a copy that had silently dropped {@link GENERIC} and reported `sans-serif` absent.
 */
export function resolvedFaces(root: HTMLElement = document.body): ResolvedFace[] {
  const declared = familiesIn(getComputedStyle(root).fontFamily);

  // A generic keyword always resolves, so the walk stops there if it gets that far.
  const resolves = declared.map(
    (family) => GENERIC.has(family.toLowerCase()) || canDraw(family),
  );

  // Only the first family that resolves draws anything; everything after it is declared
  // and never consulted.
  const winner = resolves.indexOf(true);

  return declared.map((family, index) => ({
    family,
    role:
      index === winner ? "drew this" : resolves[index] ? "never reached" : "not installed",
  }));
}

/** Han and Latin both, because a CJK face can carry one and not the other. */
const SAMPLE = "尚未开始 Sourcing 1,240.50";

/**
 * Whether a named family is really installed, measured rather than asked for.
 *
 * A family the machine does not have falls through to the same last-resort face as a name
 * nothing can match, so an identical advance width means it did not resolve.
 */
export function canDraw(family: string): boolean {
  const context = document.createElement("canvas").getContext("2d");

  if (context === null) return false;

  const missing = "__no_such_family__";

  context.font = `24px "${missing}"`;
  const fallback = context.measureText(SAMPLE).width;

  context.font = `24px "${family}", "${missing}"`;

  return context.measureText(SAMPLE).width !== fallback;
}

/**
 * Enough of an element to find it in the markup from a failure message, **by what it
 * says**.
 *
 * What a colour, a focus ring or a running animation was found on is identified by the
 * words it drew: those suites walk elements that carry text of their own, and a class list
 * would name a `<span>` among four hundred of them. {@link describeBox} is the other
 * question — see the note there.
 */
export function describeElement(element: HTMLElement): string {
  const words = [...element.childNodes]
    .filter((node) => node.nodeType === Node.TEXT_NODE)
    .map((node) => node.textContent?.trim())
    .join(" ");

  return `<${element.localName}> ${words.slice(0, 60)}`.trim();
}

/** The 44px floor under everything a thumb has to hit (`buildspec_2`). */
export const thumb = 44;

/**
 * The part of a screen a reader can press now: the menu, the box or the filters that are open
 * over it, or the whole of it. What is open covers the page behind, and that page is measured
 * by the record that draws it at rest.
 */
export function inReach(container: HTMLElement): HTMLElement {
  return (
    [...document.querySelectorAll<HTMLElement>("[role=dialog], header details[open]")].find(drawn) ??
    container
  );
}

/**
 * How large a control is **to a thumb**, which is not always the box drawn for it.
 *
 * Two controls are larger than they look. A radio input is 13×13 whatever anybody writes on
 * it, and sits in a `<label>` that answers for it. And the key in a row is 28px to look at and
 * 44 to press (ADR-0045), its area being its own `::after`; the link of a row is the row.
 *
 * So whatever is drawn under the floor is **pressed at**, up and down and to either side of
 * its middle, until something else answers. That is the browser's own answer to the only
 * question there is, and it sees what no box can: an area another control has been laid over.
 */
export function reach(control: HTMLElement): { width: number; height: number } {
  const target = control.closest("label") ?? control;
  const drawnAs = target.getBoundingClientRect();

  if (drawnAs.width >= thumb && drawnAs.height >= thumb) return drawnAs;

  target.scrollIntoView({ block: "center" });

  // A control saving its own press answers nothing for that moment, and is no smaller for it.
  const { pointerEvents } = target.style;
  target.style.pointerEvents = "auto";

  const { x, y, width, height } = target.getBoundingClientRect();
  const middle = { x: x + width / 2, y: y + height / 2 };
  const answers = (dx: number, dy: number) =>
    target.contains(document.elementFromPoint(middle.x + dx, middle.y + dy));
  const run = (stepX: number, stepY: number) => {
    let length = 0;

    while (length < 2 * thumb && answers(stepX * (length + 0.5), stepY * (length + 0.5))) length++;

    return length;
  };
  const reached = { width: run(-1, 0) + run(1, 0), height: run(0, -1) + run(0, 1) };

  target.style.pointerEvents = pointerEvents;

  return reached;
}

/** Why this control is too small for a thumb, or `null` if it is not. */
export function undersized(control: HTMLElement): string | null {
  const { width, height } = reach(control);

  if (width >= thumb && height >= thumb) return null;

  return `${Math.round(width)}×${Math.round(height)} — ${describeElement(control)}`;
}
