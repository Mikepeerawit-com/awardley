import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { useState, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import en from "@/messages/en.json";

import { BeneathProvider } from "./beneath";
import { rememberOpener } from "./opener";
import { Panel, PanelBody, PanelClose, PanelFoot, PanelRefusal } from "./panel";
import { PanelRoute } from "./panel-route";

/**
 * **What a panel does to the page under it, and to the keyboard** (ADR-0045): focus goes in,
 * goes round inside, and comes back to what was pressed.
 *
 * jsdom has no `inert` behaviour, so what is asserted is the attribute; that a real Tab never
 * leaves the panel is `focus.layout.test.tsx`'s, which walks every panel in a real browser.
 */
const router = vi.hoisted(() => ({ back: vi.fn(), replace: vi.fn() }));

vi.mock("next/navigation", () => ({
  useRouter: () => router,
  useParams: () => ({ id: "a-tender", itemId: "an-item" }),
}));

/** Whether the window is a computer's, as the panel asks it. */
let isComputer = true;

beforeEach(() => {
  isComputer = true;
  router.back.mockReset();
  router.replace.mockReset();
  window.matchMedia = ((query: string) => ({ matches: isComputer, media: query })) as never;
});

afterEach(() => window.history.replaceState(null, "", "/"));

function Page({ children, row = true }: { children?: ReactNode; row?: boolean }) {
  const [isOpen, setIsOpen] = useState(false);
  const [isGone, setIsGone] = useState(false);

  return (
    <NextIntlClientProvider locale="en" messages={en}>
      <div data-app-frame>
        <main>
          {row ? (
            <div id="item-one">
              <button type="button" aria-expanded="false">
                Photo sensor
              </button>
            </div>
          ) : null}
          {isGone ? null : (
            <button
              type="button"
              onClick={(event) => {
                rememberOpener(event.currentTarget);
                setIsOpen(true);
              }}
            >
              Open
            </button>
          )}
        </main>
      </div>
      {isOpen ? (
        <PanelClose value={() => setIsOpen(false)}>
          <Panel title="Add a price" row="item-one">
            <PanelBody>
              <input aria-label="Supplier" data-first />
              {children}
              <button type="button" onClick={() => setIsGone(true)}>
                Take the opener away
              </button>
            </PanelBody>
            <PanelFoot>
              <button type="button">Save</button>
            </PanelFoot>
          </Panel>
        </PanelClose>
      ) : null}
    </NextIntlClientProvider>
  );
}

const opener = () => screen.getByRole("button", { name: "Open", hidden: true });
const panel = () => screen.getByRole("dialog", { name: "Add a price" });
const frame = () => document.querySelector("[data-app-frame]")!;

describe("a panel over a page", () => {
  it("puts the keyboard in its first field, and the page out of reach", async () => {
    const user = userEvent.setup();

    render(<Page />);
    await user.click(opener());

    expect(document.activeElement).toBe(screen.getByLabelText("Supplier"));
    expect(frame().hasAttribute("inert")).toBe(true);
    expect(frame().getAttribute("aria-hidden")).toBe("true");
  });

  it("raises no keyboard on a phone: the panel itself is where the reader starts", async () => {
    const user = userEvent.setup();

    isComputer = false;
    render(<Page />);
    await user.click(opener());

    expect(document.activeElement).toBe(panel());
  });

  it("goes round inside itself with Tab, both ways", async () => {
    const user = userEvent.setup();

    render(<Page />);
    await user.click(opener());

    const close = screen.getByRole("button", { name: en.app.panel.close });
    const save = screen.getByRole("button", { name: "Save" });

    act(() => save.focus());
    await user.tab();
    expect(document.activeElement).toBe(close);

    await user.tab({ shift: true });
    expect(document.activeElement).toBe(save);
  });

  it.each([
    ["the cross", (user: ReturnType<typeof userEvent.setup>) =>
      user.click(screen.getByRole("button", { name: en.app.panel.close }))],
    ["Escape", (user: ReturnType<typeof userEvent.setup>) => user.keyboard("{Escape}")],
  ])("closes with %s, and hands the page and the keyboard back", async (_how, close) => {
    const user = userEvent.setup();

    render(<Page />);
    await user.click(opener());
    await close(user);

    expect(screen.queryByRole("dialog")).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(opener()));
    expect(frame().hasAttribute("inert")).toBe(false);
    expect(frame().hasAttribute("aria-hidden")).toBe(false);
    expect(document.documentElement.style.overflow).toBe("");
  });

  it("goes to the row it was about when what was pressed is no longer there", async () => {
    // As after the price it asked for is saved: the button that asked is gone.
    const user = userEvent.setup();

    render(<Page />);
    await user.click(opener());
    await user.click(screen.getByRole("button", { name: "Take the opener away" }));
    await user.keyboard("{Escape}");

    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole("button", { name: "Photo sensor" })),
    );
  });

  it("goes to the page when the row is gone as well", async () => {
    const user = userEvent.setup();

    render(<Page row={false} />);
    await user.click(opener());
    await user.click(screen.getByRole("button", { name: "Take the opener away" }));
    await user.keyboard("{Escape}");

    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("main")));
  });

  it("goes to the next row of a list that the one it was opened from has left", async () => {
    // My work: the price is saved, and its row is gone.
    function List() {
      const [rows, setRows] = useState(["Gloves", "Masks", "Pads"]);
      const [asked, setAsked] = useState<string | null>(null);

      return (
        <NextIntlClientProvider locale="en" messages={en}>
          <main>
            <ul>
              {rows.map((row) => (
                <li key={row}>
                  <a href="#row">{row}</a>
                  <button
                    onClick={(event) => {
                      rememberOpener(event.currentTarget);
                      setAsked(row);
                    }}
                  >
                    Add price: {row}
                  </button>
                </li>
              ))}
            </ul>
          </main>
          {asked === null ? null : (
            <Panel title="Add a price">
              <button
                onClick={() => {
                  setRows(rows.filter((row) => row !== asked));
                  setAsked(null);
                }}
              >
                Save
              </button>
            </Panel>
          )}
        </NextIntlClientProvider>
      );
    }
    const user = userEvent.setup();
    const save = async (row: string) => {
      await user.click(screen.getByRole("button", { name: `Add price: ${row}` }));
      await user.click(screen.getByRole("button", { name: "Save" }));
    };
    const at = (name: string) =>
      waitFor(() => expect(document.activeElement?.textContent).toBe(`Add price: ${name}`));

    render(<List />);
    await save("Masks");
    await at("Pads");
    // The last one has none after it.
    await save("Pads");
    await at("Gloves");
    await save("Gloves");
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("main")));
  });

  it.each(["the cross", "Escape"])(
    "closed with %s while it is saving, waits for the answer and stays for a refusal",
    async (how) => {
      const user = userEvent.setup();
      const said = (state: "resting" | "saving" | "refused") => (
        <NextIntlClientProvider locale="en" messages={en}>
          <PanelClose value={leave}>
            <Panel title="Add a price">
              <button aria-disabled={state === "saving" || undefined}>Save</button>
              {state === "refused" ? <PanelRefusal>Not saved</PanelRefusal> : null}
            </Panel>
          </PanelClose>
        </NextIntlClientProvider>
      );
      const leave = vi.fn();
      const close = () =>
        how === "Escape"
          ? user.keyboard("{Escape}")
          : user.click(screen.getByRole("button", { name: en.app.panel.close }));
      const aMoment = () => act(() => new Promise((next) => setTimeout(next, 60)));

      const { rerender } = render(said("saving"));

      await close();
      await aMoment();
      expect(leave).not.toHaveBeenCalled();
      rerender(said("refused"));
      await aMoment();
      expect(leave).not.toHaveBeenCalled();

      // Read, the refusal holds nobody back.
      await close();
      expect(leave).toHaveBeenCalledOnce();

      rerender(said("saving"));
      await close();
      rerender(said("resting"));
      await waitFor(() => expect(leave).toHaveBeenCalledTimes(2));
    },
  );

  it("leaves Escape to a picture opened from it, and to somebody typing Chinese", async () => {
    const user = userEvent.setup();

    render(
      <Page>
        <div role="dialog" aria-label="A picture" />
      </Page>,
    );
    await user.click(opener());
    await user.keyboard("{Escape}");
    expect(panel()).toBeDefined();

    screen.getByRole("dialog", { name: "A picture" }).remove();
    act(() => {
      document.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", isComposing: true, bubbles: true }),
      );
    });
    expect(panel()).toBeDefined();
  });
});

it("says why nothing was saved in a browser whose scrolling answers with a promise", () => {
  // An effect may not return one: React then gives up on the whole panel, and what was typed
  // in it goes with it.
  const complaints = vi.spyOn(console, "error").mockImplementation(() => {});
  const scrolled = vi.fn(() => Promise.resolve());

  Element.prototype.scrollIntoView = scrolled as never;
  const { unmount } = render(<PanelRefusal>Not saved</PanelRefusal>);

  expect(screen.getByRole("alert").textContent).toBe("Not saved");
  expect(scrolled).toHaveBeenCalledOnce();
  unmount();
  expect(complaints).not.toHaveBeenCalled();

  complaints.mockRestore();
  delete (Element.prototype as Partial<Element>).scrollIntoView;
});

describe("closing a panel that has an address", () => {
  const address = "/tenders/a-tender/items/an-item/quote";

  function draw(beneath: string, path = address) {
    window.history.replaceState(null, "", path);
    render(
      <NextIntlClientProvider locale="en" messages={en}>
        <BeneathProvider value={beneath}>
          <PanelRoute>
            <Panel title="Add a price">
              <PanelBody>{null}</PanelBody>
            </Panel>
          </PanelRoute>
        </BeneathProvider>
      </NextIntlClientProvider>,
    );
  }

  it.each(["/my-work", "/tenders/a-tender"])("goes back to %s, once", async (beneath) => {
    const user = userEvent.setup();

    draw(beneath);
    await user.keyboard("{Escape}");
    await user.keyboard("{Escape}");

    // Twice would leave the page beneath as well.
    expect(router.back).toHaveBeenCalledOnce();
    expect(router.replace).not.toHaveBeenCalled();
  });

  it("leads to the item in its client request when it was opened by a link", async () => {
    // From a reminder there is nothing in this app to go back to.
    const user = userEvent.setup();

    draw(address);
    await user.keyboard("{Escape}");

    expect(router.back).not.toHaveBeenCalled();
    expect(router.replace).toHaveBeenCalledExactlyOnceWith(
      "/tenders/a-tender?item=an-item#item-an-item",
    );
  });

  it.each(["add", "an-item/edit"])("closes a direct item link to the request (%s)", async (suffix) => {
    const path = `/tenders/a-tender/items/${suffix}`;
    draw(path, path);
    await userEvent.keyboard("{Escape}");
    expect(router.replace).toHaveBeenCalledExactlyOnceWith("/tenders/a-tender");
    expect(router.back).not.toHaveBeenCalled();
  });

  it("closes a direct panel when the address bar catches up after hydration", async () => {
    draw(address, "/");
    window.history.replaceState(null, "", address);
    await userEvent.keyboard("{Escape}");
    expect(router.replace).toHaveBeenCalledExactlyOnceWith(
      "/tenders/a-tender?item=an-item#item-an-item",
    );
  });

  it("does nothing once the reader is somewhere else", async () => {
    // Closed with Back while the price was being saved.
    const user = userEvent.setup();

    draw("/my-work");
    window.history.replaceState(null, "", "/my-work");
    await user.keyboard("{Escape}");

    expect(router.back).not.toHaveBeenCalled();
  });
});
