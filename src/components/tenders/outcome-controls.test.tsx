import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { act } from "react";
import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { OutcomeNews } from "@/lib/tenders/request-items";
import messages from "@/messages/en.json";
import zhHans from "@/messages/zh-Hans.json";

import { ItemOutcomePicker, RecordSubmissionButton } from "./outcome-controls";

/**
 * The half of recording an Outcome that only exists once it is interactive: a picker with
 * no Save button beside it, which therefore has to be trusted to have saved.
 *
 * The regression the second test is here for is not hypothetical. React resets a form
 * after a function action, and a reset puts a `<select>` back to the option it was
 * mounted with — so the picker read `won` for the beat it took to save, then quietly
 * dropped back to what it had been, beside a row already saying the Item was decided.
 * Nothing about that is visible from the server; it is what the acceptance criteria mean
 * by an Outcome being recorded.
 *
 * The action is the seam's edge and is stubbed. What the four values *mean* is asserted
 * over fixtures in `@/lib/tenders/outcome`.
 */

type OutcomeAction = (previous: unknown, formData: FormData) => Promise<object>;

const posted = {
  outcome: vi.fn<OutcomeAction>(async () => ({})),
  submission: vi.fn<OutcomeAction>(async () => ({})),
};

vi.mock("@/app/actions/tenders", () => ({
  setItemOutcomeAction: (previous: unknown, formData: FormData) =>
    posted.outcome(previous, formData),
  recordSubmissionAction: (previous: unknown, formData: FormData) =>
    posted.submission(previous, formData),
}));

type Outcome = "won" | "lost" | "no_bid" | "cancelled" | null;

/** An Item nobody gave a price for: there is nobody to tell, and nothing is asked. */
const nobody: OutcomeNews = { people: [], you: false, group: false, any: false, mark: "" };
const three: OutcomeNews = { people: ["Ploy", "Tawin"], you: true, group: false, any: true, mark: "ploy,tawin,me" };

function picked(outcome: Outcome, news = nobody, locale: "en" | "zh-Hans" = "en") {
  return (
    <NextIntlClientProvider locale={locale} messages={locale === "en" ? messages : zhHans}>
      <ItemOutcomePicker
        tenderId="a-tender"
        itemId="an-item"
        productName="Nitrile gloves, powder-free"
        outcome={outcome}
        news={news}
      />
    </NextIntlClientProvider>
  );
}

function renderPicker(...args: Parameters<typeof picked>) {
  return render(picked(...args));
}

const picker = () => screen.getByLabelText(/client's answer for nitrile gloves/i);

/** The FormData of the last call, as plain fields. */
function lastPost(action: typeof posted.outcome): Record<string, string> {
  const formData = action.mock.calls.at(-1)?.[1];

  return Object.fromEntries([...(formData ?? new FormData())]) as Record<string, string>;
}

describe("the Outcome picker", () => {
  beforeEach(() => {
    posted.outcome.mockClear();
    posted.submission.mockClear();
  });

  it("saves the Outcome as it is picked, with no Save button to press", async () => {
    const user = userEvent.setup();

    renderPicker(null);
    await user.selectOptions(picker(), "won");

    await waitFor(() => expect(posted.outcome).toHaveBeenCalledTimes(1));
    expect(lastPost(posted.outcome)).toEqual({
      tenderId: "a-tender",
      itemId: "an-item",
      outcome: "won",
      // That nobody was named, for the server to hold against who would be told by now.
      told: "",
      // And what the picker showed, to hold against what is saved by now.
      shown: "",
    });
  });

  it("still shows what was picked once the save has landed", async () => {
    // The regression, and the whole reason this file exists. React resets a form after
    // every action, and a reset puts a `<select>` back to the option it was mounted with
    // — so the picker un-picked itself a beat after saving, beside a row already reading
    // "Decided today". A picker that silently reverts is indistinguishable from one that
    // failed to save, on the one screen where nothing else says whether it did.
    const user = userEvent.setup();
    const { rerender } = renderPicker(null);

    await user.selectOptions(picker(), "won");
    await waitFor(() => expect(posted.outcome).toHaveBeenCalledTimes(1));

    // What the revalidated Tender sends back down once the write has landed.
    rerender(picked("won"));

    await waitFor(() => expect(picker()).toHaveProperty("value", "won"));
  });

  it("keeps what was picked when it is refused, and saves that with the next press", async () => {
    const user = userEvent.setup();
    const { rerender } = renderPicker("lost");

    posted.outcome.mockResolvedValueOnce({ error: "failed" });
    await user.selectOptions(picker(), "won");
    await screen.findByText(messages.tenders.error.failed);
    expect(picker()).toHaveProperty("value", "won");

    // Picking what is picked already saves nothing, so there is a button for it now.
    const save = screen.getByRole("button", { name: messages.tenders.outcome.save });

    expect(save.className).not.toContain("sr-only");
    await user.click(save);
    expect(posted.outcome).toHaveBeenCalledTimes(2);
    expect(lastPost(posted.outcome).outcome).toBe("won");
    rerender(picked("won"));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(picker()).toHaveProperty("value", "won");
    expect(save.className).toBe("sr-only");
  });

  it("keeps the last of two refused picks, and follows what is saved again after a save", async () => {
    const user = userEvent.setup();
    const { rerender } = renderPicker(null);

    posted.outcome.mockResolvedValueOnce({ error: "failed" });
    await user.selectOptions(picker(), "won");
    await screen.findByRole("alert");
    posted.outcome.mockResolvedValueOnce({ error: "failed" });
    await user.selectOptions(picker(), "no_bid");
    await waitFor(() => expect(posted.outcome).toHaveBeenCalledTimes(2));
    expect(picker()).toHaveProperty("value", "no_bid");

    await user.selectOptions(picker(), "lost");
    rerender(picked("lost"));
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    rerender(picked("cancelled"));
    expect(picker()).toHaveProperty("value", "cancelled");
  });

  it("posts an empty Outcome when the decision is taken back off", async () => {
    // Which clears `outcome_at` with it — a date with no Outcome is a row the
    // `outcome_dated` CHECK refuses outright.
    const user = userEvent.setup();

    renderPicker("won");
    await user.selectOptions(picker(), "");

    await waitFor(() => expect(posted.outcome).toHaveBeenCalledTimes(1));
    expect(lastPost(posted.outcome).outcome).toBe("");
  });

  it("offers the four stored values and nothing else", async () => {
    // `partial` is a Tender-level display state derived from these rows, and there is no
    // row for it to be written to. It must not be on offer here.
    renderPicker(null);

    expect(
      [...picker().querySelectorAll("option")].map((option) => option.value),
    ).toEqual(["", "won", "lost", "no_bid", "cancelled"]);
  });

  it("records the Bid as having gone out", async () => {
    const user = userEvent.setup();

    render(
      <NextIntlClientProvider locale="en" messages={messages}>
        <RecordSubmissionButton tenderId="a-tender" />
      </NextIntlClientProvider>,
    );

    await user.click(screen.getByRole("button", { name: messages.tenders.outcome.record }));

    await waitFor(() => expect(posted.submission).toHaveBeenCalledTimes(1));
    // No instant in the payload: `submitted_at` is stamped at the request boundary, so a
    // browser clock cannot decide when the Bid went out.
    expect(lastPost(posted.submission)).toEqual({ tenderId: "a-tender" });
  });
});

/**
 * What the server sends, before a script has run. Nothing in it may save: it could not ask yet, and
 * React plays a submit from then back once the page is ready.
 */
describe("the picker before its scripts are there", () => {
  const page = () => {
    const root = document.createElement("div");

    root.innerHTML = renderToString(picked(null, three));

    // To a browser that runs scripts it is text, and to one that runs none it is a form.
    const plain = root.querySelector("noscript")!;
    const inside = document.createElement("div");

    inside.innerHTML = plain.textContent;
    document.body.append(root);

    return { root, inside };
  };

  beforeEach(() => {
    posted.outcome.mockReset();
    posted.outcome.mockImplementation(async () => ({}));
  });

  afterEach(() => document.body.replaceChildren());

  it("cannot be used, submits nowhere, and has nothing played back when they come", async () => {
    const { root } = page();
    const form = root.querySelector("form")!;
    const select = root.querySelector("select")!;

    expect(form.hasAttribute("action")).toBe(false);
    expect(select.disabled).toBe(true);
    expect([...root.querySelectorAll("button")].every((button) => button.disabled)).toBe(true);

    select.value = "lost";
    form.addEventListener("submit", (event) => event.preventDefault(), { once: true });
    form.dispatchEvent(new SubmitEvent("submit", { bubbles: true, cancelable: true }));

    const app = await act(async () => hydrateRoot(root, picked(null, three)));

    expect(posted.outcome).not.toHaveBeenCalled();
    expect(root.querySelector("select")!.disabled).toBe(false);
    await act(async () => app.unmount());
  });

  it("has a form of its own for a browser that runs none, with a button that is seen", () => {
    const { inside } = page();
    const button = inside.querySelector("button")!;

    expect(inside.querySelectorAll("form")).toHaveLength(1);
    expect(inside.querySelector("form")!.hasAttribute("action")).toBe(true);
    expect(inside.querySelector("select")!.disabled).toBe(false);
    expect(button.disabled).toBe(false);
    expect(button.className).not.toContain("sr-only");
  });
});

describe.each([
  ["en", messages],
  ["zh-Hans", zhHans],
] as const)("a win or a loss that people are told of, read in %s", (locale, language) => {
  const w = language.tenders.outcome;
  const select = () => screen.getByRole<HTMLSelectElement>("combobox");
  const key = (name: string) => screen.getByRole("button", { name });
  const asks = (outcome: "won" | "lost") =>
    w.ask[outcome].replace("{item}", "Nitrile gloves, powder-free");

  beforeEach(() => {
    posted.outcome.mockReset();
    posted.outcome.mockImplementation(async () => ({}));
  });

  it("says who is told and saves nothing until it is answered", async () => {
    const user = userEvent.setup();
    const { rerender } = renderPicker(null, three, locale);

    await user.selectOptions(select(), "lost");
    expect(screen.getByRole("alert").textContent).toContain(asks("lost"));
    expect(posted.outcome).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(key(w.cancel));
    // The picker's own Save would send it unasked.
    expect(screen.queryByRole("button", { name: w.save })).toBeNull();

    await user.click(key(w.mark.lost));
    await waitFor(() => expect(posted.outcome).toHaveBeenCalledTimes(1));
    expect(lastPost(posted.outcome).outcome).toBe("lost");
    rerender(picked("lost", three, locale));
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    expect(select().value).toBe("lost");
    await waitFor(() => expect(document.activeElement).toBe(select()));
  });

  it.each([
    ["Cancel", (user: ReturnType<typeof userEvent.setup>) => user.click(key(w.cancel))],
    ["Escape", (user: ReturnType<typeof userEvent.setup>) => user.keyboard("{Escape}")],
  ])("shows what is saved again after %s", async (_name, leave) => {
    const user = userEvent.setup();

    renderPicker("won", three, locale);
    await user.selectOptions(select(), "lost");
    await leave(user);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(select().value).toBe("won");
    await waitFor(() => expect(document.activeElement).toBe(select()));
    expect(posted.outcome).not.toHaveBeenCalled();
  });

  it("does not take the second half of a double-click for an answer", async () => {
    const user = userEvent.setup();

    renderPicker(null, three, locale);
    await user.selectOptions(select(), "won");
    fireEvent.click(key(w.mark.won), { detail: 2 });
    fireEvent.click(key(w.cancel), { detail: 2 });
    expect(screen.getByRole("alert").textContent).toContain(asks("won"));
    expect(posted.outcome).not.toHaveBeenCalled();
  });

  it("asks again to turn one into the other, and nothing for what is saved already", async () => {
    const user = userEvent.setup();

    renderPicker("won", three, locale);
    await user.selectOptions(select(), "lost");
    expect(screen.getByRole("alert").textContent).toContain(asks("lost"));
    await user.selectOptions(select(), "won");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(posted.outcome).not.toHaveBeenCalled();
  });

  it("saves the other answers at once", async () => {
    const user = userEvent.setup();

    renderPicker("won", three, locale);
    for (const value of ["no_bid", "cancelled", ""]) {
      await user.selectOptions(select(), value);
      await waitFor(() => expect(lastPost(posted.outcome).outcome).toBe(value));
      expect(lastPost(posted.outcome)).not.toHaveProperty("told");
    }
    expect(posted.outcome).toHaveBeenCalledTimes(3);
  });

  it("sends nothing while somebody goes through the choices with the arrow keys", async () => {
    const user = userEvent.setup();

    renderPicker(null, three, locale);
    select().focus();
    // As a browser does it: the choice is reported while the key is still being handled.
    for (const value of ["won", "lost", "no_bid", "cancelled"]) {
      fireEvent.keyDown(select(), { key: "ArrowDown" });
      fireEvent.change(select(), { target: { value } });
      expect(document.activeElement).toBe(select());
      if (value === "won" || value === "lost") {
        expect(screen.getByRole("alert").textContent).toContain(asks(value));
      } else expect(screen.queryByRole("alert")).toBeNull();
    }
    expect(posted.outcome).not.toHaveBeenCalled();

    // It stands there unsaved, and there is a button to save it with.
    expect(key(w.save).className).not.toContain("sr-only");
    await user.click(key(w.save));
    await waitFor(() => expect(lastPost(posted.outcome).outcome).toBe("cancelled"));
  });

  it.each([
    ["was refused", async () => ({ error: "failed" }), language.tenders.error.failed],
    [
      "got no answer",
      async () => {
        throw new TypeError("Failed to fetch");
      },
      language.tenders.request.notSaved.unanswered,
    ],
  ])("says so beside the question when it %s", async (_name, answer, reason) => {
    const user = userEvent.setup();

    renderPicker(null, three, locale);
    posted.outcome.mockImplementationOnce(answer);
    await user.selectOptions(select(), "won");
    await user.click(key(w.mark.won));
    expect(await screen.findByText(reason)).toBeDefined();
    expect(select().value).toBe("won");

    await user.click(key(w.cancel));
    expect(select().value).toBe("");
    expect(posted.outcome).toHaveBeenCalledTimes(1);
  });

  it("is shut when what it says has changed, and nothing is sent", async () => {
    const user = userEvent.setup();
    const { rerender } = renderPicker(null, three, locale);

    await user.selectOptions(select(), "won");
    rerender(picked(null, { ...three, people: ["Ploy"] }, locale));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(select().value).toBe("");
    await waitFor(() => expect(document.activeElement).toBe(select()));
    expect(posted.outcome).not.toHaveBeenCalled();
  });

  it("sends what the question said along, and asks anew where that is not so any more", async () => {
    const user = userEvent.setup();
    const { rerender } = renderPicker(null, three, locale);

    posted.outcome.mockImplementationOnce(async () => ({ error: "news_changed" }));
    await user.selectOptions(select(), "won");
    await user.click(key(w.mark.won));
    expect(lastPost(posted.outcome).told).toBe("ploy,tawin,me");
    expect(await screen.findByText(language.tenders.error.news_changed)).toBeDefined();

    const now = { ...three, people: ["Nok", "Ploy", "Tawin"], mark: "nok,ploy,tawin,me" };

    rerender(picked(null, now, locale));
    expect(screen.getAllByRole("alert")[0].textContent).toContain(asks("won"));
    expect(screen.getAllByRole("alert")[0].textContent).toContain("Nok");
    expect(screen.getByText(language.tenders.error.news_changed)).toBeDefined();
    await waitFor(() => expect(document.activeElement).toBe(key(w.cancel)));

    await user.click(key(w.mark.won));
    await waitFor(() => expect(posted.outcome).toHaveBeenCalledTimes(2));
    expect(lastPost(posted.outcome)).toMatchObject({ outcome: "won", told: now.mark });
  });

  it("asks after all where nobody was told when the page was read", async () => {
    const { rerender } = renderPicker(null, nobody, locale);

    posted.outcome.mockImplementationOnce(async () => ({ error: "news_changed" }));
    await userEvent.selectOptions(select(), "lost");
    await waitFor(() => expect(lastPost(posted.outcome).told).toBe(""));
    rerender(picked(null, three, locale));
    await waitFor(() => expect(screen.getAllByRole("alert")[0].textContent).toContain(asks("lost")));
    await userEvent.click(key(w.cancel));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(select().value).toBe("");
    expect(posted.outcome).toHaveBeenCalledTimes(1);
  });

  it("promises no email to people it could not read, and asks with their names once it can", async () => {
    const user = userEvent.setup();
    const { rerender } = renderPicker(null, { ...three, people: null, mark: "unread" }, locale);

    await user.selectOptions(select(), "won");
    expect(screen.getByRole("alert").textContent).toBe(
      asks("won") +
        (locale === "en"
          ? "Who gets an email could not be read just now. Nothing is saved or sent before it is."
          : "暂时无法读取会收到邮件的人员。读取到之前，不会保存，也不会发送。"),
    );
    posted.outcome.mockResolvedValueOnce({ error: "news_changed" });
    await user.click(key(w.mark.won));
    await waitFor(() => expect(lastPost(posted.outcome).told).toBe("unread"));
    rerender(picked(null, three, locale));
    await waitFor(() => expect(screen.getAllByRole("alert")[0].textContent).toContain("Tawin"));
    expect(posted.outcome).toHaveBeenCalledTimes(1);
  });

  it("is shut again when what it says has changed once more after it was asked anew", async () => {
    const { rerender } = renderPicker(null, three, locale);

    posted.outcome.mockResolvedValueOnce({ error: "news_changed" });
    await userEvent.selectOptions(select(), "won");
    await userEvent.click(key(w.mark.won));
    await screen.findByText(language.tenders.error.news_changed);
    rerender(picked(null, { ...three, people: ["Nok"], mark: "nok,me" }, locale));
    await waitFor(() => expect(screen.getAllByRole("alert")[0].textContent).toContain("Nok"));
    rerender(picked(null, three, locale));
    expect(screen.queryByRole("button", { name: w.mark.won })).toBeNull();
    expect(posted.outcome).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["another one is saved by now", "lost"],
    ["it was changed and changed back", null],
  ] as const)("shows what is saved and says so when %s", async (_what, now) => {
    const user = userEvent.setup();
    const { rerender } = renderPicker(null, three, locale);

    posted.outcome.mockResolvedValueOnce({ error: "outcome_changed" });
    await user.selectOptions(select(), "won");
    await user.click(key(w.mark.won));
    expect(await screen.findByText(language.tenders.error.outcome_changed)).toBeDefined();
    expect(lastPost(posted.outcome).shown).toBe("");
    rerender(picked(now, three, locale));
    await waitFor(() => expect(select().value).toBe(now ?? ""));
    expect(screen.queryByRole("button", { name: w.mark.won })).toBeNull();
    expect(screen.getByText(language.tenders.error.outcome_changed)).toBeDefined();

    // The next one is another question, about what is saved now.
    await user.selectOptions(select(), "won");
    await user.click(key(w.mark.won));
    await waitFor(() => expect(posted.outcome).toHaveBeenCalledTimes(2));
    expect(lastPost(posted.outcome).shown).toBe(now ?? "");
  });

  describe("while the answer is on its way", () => {
    const answering = async (user: ReturnType<typeof userEvent.setup>) => {
      const reply = Promise.withResolvers<object>();

      posted.outcome.mockReturnValueOnce(reply.promise);
      await user.selectOptions(select(), "won");
      await user.click(key(w.mark.won));
      await waitFor(() => expect(key(w.saving)).toBeDefined());

      return reply;
    };

    it.each([
      ["saved", {}],
      ["refused", { error: "failed" }],
    ])("takes no second choice, and says of the first that it was %s", async (_what, answer) => {
      const user = userEvent.setup();
      const { rerender } = renderPicker(null, three, locale);
      const reply = await answering(user);

      select().focus();
      fireEvent.change(select(), { target: { value: "lost" } });
      expect(select().value).toBe("won");
      expect(select().getAttribute("aria-disabled")).toBe("true");
      expect(document.activeElement).toBe(select());
      expect(screen.getByRole("alert").textContent).toContain(asks("won"));
      expect(screen.queryByText(asks("lost"))).toBeNull();

      await act(async () => reply.resolve(answer));
      expect(screen.queryByText(asks("lost"))).toBeNull();
      if ("error" in answer) {
        expect(screen.getByText(asks("won"))).toBeDefined();
        expect(screen.getByText(language.tenders.error.failed)).toBeDefined();
      } else {
        rerender(picked("won", three, locale));
        expect(screen.queryByRole("alert")).toBeNull();
      }
      expect(select().value).toBe("won");
      expect(posted.outcome).toHaveBeenCalledTimes(1);

      // Answered, it can be changed again.
      await user.selectOptions(select(), "lost");
      expect(screen.getByText(asks("lost"))).toBeDefined();
      expect(key(w.cancel)).toBeDefined();
    });

    it.each(["failed", "news_changed"] as const)(
      "leaves the keyboard in the field somebody types in when it comes as %s",
      async (error) => {
        const user = userEvent.setup();
        const beside = (news: OutcomeNews) => (
          <>
            {picked(null, news, locale)}
            <input aria-label="Notes" />
          </>
        );
        const { rerender } = render(beside(three));
        const reply = await answering(user);
        const notes = screen.getByLabelText("Notes");

        await user.type(notes, "Ring ");
        await act(async () => reply.resolve({ error }));
        if (error === "news_changed") rerender(beside({ ...three, people: ["Nok"], mark: "nok,me" }));
        await waitFor(() => expect(key(w.cancel)).toBeDefined());
        await user.keyboard("Nid");
        expect(notes).toHaveProperty("value", "Ring Nid");
        expect(document.activeElement).toBe(notes);
      },
    );

    it("leaves it there too when the question only comes with the answer", async () => {
      const user = userEvent.setup();
      const reply = Promise.withResolvers<object>();
      const beside = (news: OutcomeNews) => (
        <>
          {picked(null, news, locale)}
          <input aria-label="Notes" />
        </>
      );
      const { rerender } = render(beside(nobody));

      posted.outcome.mockReturnValueOnce(reply.promise);
      await user.selectOptions(select(), "won");
      await user.type(screen.getByLabelText("Notes"), "Ring ");
      await act(async () => reply.resolve({ error: "news_changed" }));
      rerender(beside(three));
      await waitFor(() => expect(key(w.cancel)).toBeDefined());
      await user.keyboard("Nid");
      expect(screen.getByLabelText("Notes")).toHaveProperty("value", "Ring Nid");
    });

    it("gives the keyboard to the answer that costs nothing where nobody has moved on", async () => {
      const user = userEvent.setup();

      renderPicker(null, three, locale);

      const reply = await answering(user);

      await act(async () => reply.resolve({ error: "failed" }));
      expect(document.activeElement).toBe(key(w.cancel));
    });
  });

  describe("whatever comes in which order", () => {
    const unread: OutcomeNews = { ...three, people: null, mark: "unread" };
    const others: OutcomeNews = { ...three, people: ["Nok"], mark: "nok,me" };

    /** The page, with one step for each thing that can happen to it. */
    const drive = () => {
      const { rerender, unmount } = renderPicker(null, unread, locale);
      const press = (name: string) => {
        const button = screen.queryByRole("button", { name });

        if (button) fireEvent.click(button);
      };
      const refresh = (news: OutcomeNews, outcome: Outcome = null) => () =>
        rerender(picked(outcome, news, locale));
      const confirm = (answer: () => Promise<object>) => () => {
        posted.outcome.mockImplementation(answer);
        press(w.mark.won);
        press(w.mark.lost);
      };
      const pick = (value: string) => () => fireEvent.change(select(), { target: { value } });
      const steps = {
        "pick won": pick("won"),
        "pick lost": pick("lost"),
        "pick saved": pick(""),
        "others by now": confirm(async () => ({ error: "news_changed" })),
        "not allowed": confirm(async () => ({ error: "not_owner_outcome" })),
        "no reply": confirm(async () => {
          throw new TypeError("Failed to fetch");
        }),
        save: () => press(w.save),
        cancel: () => press(w.cancel),
        names: refresh(three),
        "other names": refresh(others),
        "no names": refresh(unread),
        "lost elsewhere": refresh(three, "lost"),
      };

      return { steps, unmount };
    };
    type Step = keyof ReturnType<typeof drive>["steps"];

    /** The answer the question names, which has to be its button's and the picker's too. */
    const agreed = () => {
      const named = (["won", "lost"] as const).filter((value) => screen.queryByText(asks(value)));
      const offered = (["won", "lost"] as const).filter((value) =>
        screen.queryByRole("button", { name: w.mark[value] }),
      );

      expect(offered).toEqual(named);
      expect(named.length).toBeLessThan(2);
      if (named.length === 1) expect(select().value).toBe(named[0]);

      return named[0] ?? null;
    };

    /** Does them in turn, and holds every post against what was asked and held before it. */
    const run = async (order: Step[]) => {
      const { steps, unmount } = drive();
      const sent: string[] = [];
      const answers: Step[] = ["others by now", "not allowed", "no reply"];

      for (const step of order) {
        const question = agreed();

        const before = posted.outcome.mock.calls.length;

        await act(async () => steps[step]());
        for (const [, formData] of posted.outcome.mock.calls.slice(before)) {
          const value = String(formData.get("outcome"));

          sent.push(value);
          if (answers.includes(step)) expect(value).toBe(question);
          // A win or a loss goes out from its question alone.
          else expect(["won", "lost"]).not.toContain(value);
        }
        agreed();
      }

      const end = { sent, asked: agreed(), held: select().value };

      unmount();

      return end;
    };

    it("sends Lost under the question about Lost, when names come after Won was refused", async () => {
      const { steps } = drive();

      for (const step of ["pick won", "others by now", "pick lost", "names"] as const) {
        await act(async () => steps[step]());
      }
      // The refresh changed who is told: shut, and nothing older stands there instead.
      expect(screen.queryByText(asks("won"))).toBeNull();
      expect(screen.queryByRole("button", { name: w.mark.won })).toBeNull();
      expect(select().value).toBe("");

      await act(async () => steps["pick lost"]());
      expect(screen.getByRole("alert").textContent).toContain(asks("lost"));
      expect(screen.getByRole("alert").textContent).toContain("Tawin");
      await act(async () => steps["not allowed"]());
      expect(posted.outcome).toHaveBeenCalledTimes(2);
      expect(lastPost(posted.outcome)).toEqual({
        tenderId: "a-tender",
        itemId: "an-item",
        outcome: "lost",
        shown: "",
        told: three.mark,
      });
    });

    it.each<[Step[], { sent: string[]; asked: string | null; held: string }]>([
      // Asked anew with the names, and again only by another refusal.
      [["pick won", "others by now", "names"], { sent: ["won"], asked: "won", held: "won" }],
      [["pick won", "others by now", "names", "other names"], { sent: ["won"], asked: null, held: "won" }],
      [["pick won", "others by now", "names", "others by now", "other names", "no reply"], { sent: ["won", "won", "won"], asked: "won", held: "won" }],
      [["pick won", "others by now", "no names", "names", "pick lost", "not allowed"], { sent: ["won", "lost"], asked: "lost", held: "lost" }],
      // Left or overtaken by another pick, it is over, whatever is read later.
      [["pick won", "others by now", "cancel", "names"], { sent: ["won"], asked: null, held: "" }],
      [["pick won", "others by now", "pick saved", "names"], { sent: ["won"], asked: null, held: "" }],
      [["pick won", "others by now", "pick lost", "names", "other names"], { sent: ["won"], asked: null, held: "" }],
      [["pick won", "others by now", "pick lost", "others by now", "names"], { sent: ["won", "lost"], asked: "lost", held: "lost" }],
      [["pick won", "others by now", "pick lost", "cancel", "names", "pick won"], { sent: ["won"], asked: "won", held: "won" }],
      // Refused for another reason: it stands there, and is asked about anew by a press.
      [["pick won", "not allowed", "names", "save"], { sent: ["won"], asked: "won", held: "won" }],
      [["pick won", "not allowed", "pick lost", "names"], { sent: ["won"], asked: null, held: "" }],
      [["pick won", "no reply", "names", "save", "others by now"], { sent: ["won", "won"], asked: "won", held: "won" }],
      [["pick won", "no reply", "pick lost", "names", "pick lost"], { sent: ["won"], asked: "lost", held: "lost" }],
      [["pick won", "no reply", "cancel", "names"], { sent: ["won"], asked: null, held: "" }],
      // Refreshed before it was answered, and back to what it said at first.
      [["pick won", "names", "no names"], { sent: [], asked: null, held: "" }],
      [["pick won", "others by now", "lost elsewhere"], { sent: ["won"], asked: "won", held: "won" }],
      [["pick lost", "others by now", "lost elsewhere"], { sent: ["lost"], asked: null, held: "lost" }],
    ])("names, offers, holds and sends one and the same answer: %j", async (order, end) => {
      expect(await run(order)).toEqual(end);
    });

    it("sends nothing where the picker holds another answer than the question names", async () => {
      const { steps } = drive();

      await act(async () => steps["pick won"]());
      select().value = "lost";
      await act(async () => steps["others by now"]());
      expect(posted.outcome).not.toHaveBeenCalled();
    });

  });

  it("ties the answers to their question for a screen reader", async () => {
    renderPicker(null, three, locale);
    await userEvent.selectOptions(select(), "won");
    expect(screen.getByRole("group", { name: asks("won") })).toBeDefined();
    for (const name of [w.mark.won, w.cancel]) {
      expect(screen.getByRole("button", { name, description: asks("won") })).toBeDefined();
    }
  });

  const five = ["Ploy", "Tawin", "Nok", "Anan", "Mali"];

  it.each<[string, Partial<OutcomeNews>, string[]]>([
    [
      "one colleague",
      { people: ["Ploy"], you: false },
      ["An email goes out at once to Ploy.", "系统会立即发邮件通知Ploy。"],
    ],
    ["only you", { people: [] }, ["An email goes out at once to you.", "系统会立即发邮件通知你。"]],
    [
      "one and you",
      { people: ["Ploy"] },
      ["An email goes out at once to Ploy and you.", "系统会立即发邮件通知Ploy和你。"],
    ],
    [
      "five, and the group",
      { people: five, you: false, group: true },
      [
        "An email goes out at once to Ploy, Tawin, Nok, Anan, and Mali.The news is also posted in your WeCom group.",
        "系统会立即发邮件通知Ploy、Tawin、Nok、Anan和Mali。消息也会发到企业微信群。",
      ],
    ],
    [
      "nobody but the group",
      { people: [], you: false, group: true },
      ["The news is posted at once in your WeCom group.", "消息会立即发到企业微信群。"],
    ],
    [
      "people who could not be read",
      { people: null, you: false },
      [w.tellsUnread, w.tellsUnread],
    ],
  ])("names %s", async (_name, news, says) => {
    renderPicker(null, { ...three, ...news }, locale);
    await userEvent.selectOptions(select(), "won");
    expect(screen.getByRole("alert").textContent).toBe(
      asks("won") + says[locale === "en" ? 0 : 1],
    );
  });

  it("asks nothing where nobody is told", async () => {
    // Everybody who gave a price has been disabled, and there is no group.
    renderPicker(null, { ...three, people: [], you: false }, locale);
    await userEvent.selectOptions(select(), "won");
    await waitFor(() => expect(posted.outcome).toHaveBeenCalledTimes(1));
  });
});
