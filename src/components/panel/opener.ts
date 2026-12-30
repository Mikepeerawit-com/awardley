/**
 * **What a panel was opened from, and what it does to the page while it is open** (ADR-0045).
 *
 * In a module rather than in the panel, because the panel is drawn twice for one press: first
 * while its page is on its way, then with the page in it. The keyboard goes back, and the page
 * comes back to life, when the last of the two has left.
 */

/** The control that was pressed, or the id of the one its menu hangs from. */
let opener: HTMLElement | string | null = null;

/** The same control in the rows around it, the ones after it first. */
let neighbours: HTMLElement[] = [];

let open = 0;

export function rememberOpener(from: HTMLElement | string) {
  opener = from;

  const row = typeof from === "string" ? null : from.closest("li");
  const rows = [...(row?.parentElement?.children ?? [])];
  const at = row === null ? 0 : rows.indexOf(row);

  neighbours = [...rows.slice(at + 1), ...rows.slice(0, at).reverse()].flatMap(
    (other) => [...other.querySelectorAll<HTMLElement>("a[href], button")].at(-1) ?? [],
  );
}

/** The page under the panel: out of reach of the keyboard, and of a screen reader. */
function setBeneath(away: boolean) {
  const page = document.querySelector<HTMLElement>("[data-app-frame]");

  page?.toggleAttribute("inert", away);
  if (away) page?.setAttribute("aria-hidden", "true");
  else page?.removeAttribute("aria-hidden");
  document.documentElement.style.overflow = away ? "hidden" : "";
}

/**
 * Called when a panel is drawn; what it returns, when it is taken away. `row` is where the
 * keyboard goes when the control that was pressed is no longer on the page, as after the
 * price it asked for is saved. In a list that such a row leaves, it goes to the next one.
 */
export function holdPage(row: () => HTMLElement | null): () => void {
  open += 1;
  setBeneath(true);

  return () => {
    open -= 1;

    // A panel that takes over from another is drawn in the same breath.
    setTimeout(() => {
      if (open > 0) return;

      setBeneath(false);

      const from = typeof opener === "string" ? document.getElementById(opener) : opener;
      const back = from?.isConnected ? from : (row() ??
          neighbours.find((other) => other.isConnected) ??
          document.querySelector("main"));

      opener = null;
      neighbours = [];
      if (back?.tagName === "MAIN") back.tabIndex = -1;
      back?.focus({ preventScroll: true });
    });
  };
}
