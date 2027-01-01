import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { WechatState } from "@/app/actions/wechat";
import { FrameOrgProvider } from "@/components/frame/page-org";
import en from "@/messages/en.json";
import zhHans from "@/messages/zh-Hans.json";

import { WechatCard } from "./wechat-card";

/** The WeChat section in Settings, in each of the things it can be saying (ADR-0046). */

const answers = vi.hoisted(() => ({
  connect: (async () => ({})) as (form: FormData) => Promise<object>,
  disconnect: (async () => ({})) as (form: FormData) => Promise<object>,
}));

const router = vi.hoisted(() => ({ refresh: vi.fn() }));

vi.mock("next/navigation", () => ({ useRouter: () => router }));
// The other rows of Settings, whose actions need a server.
vi.mock("@/app/actions/auth", () => ({ signOutAction: vi.fn() }));
vi.mock("@/app/actions/org", () => ({ switchOrg: vi.fn() }));
vi.mock("@/app/actions/locale", () => ({ switchLocale: vi.fn() }));
vi.mock("@/app/actions/theme", () => ({ switchTheme: vi.fn() }));
vi.mock("@/app/actions/wechat", () => ({
  connectWechatAction: (_state: object, form: FormData) => answers.connect(form),
  disconnectWechatAction: (_state: object, form: FormData) => answers.disconnect(form),
}));

const made: WechatState = { code: "AW-ABCD-2345", expiresAt: "2027-01-05T02:10:00.000Z" };

type Shown = {
  /** The organisation the layout was drawn for, which is the one the menu names. */
  layoutOrgId?: string;
  orgId?: string;
  connectedOn?: string | null;
  locale?: "en" | "zh-Hans";
};

/** The card inside the layout, which stays as it was when only the page under it is drawn anew. */
function page({
  layoutOrgId = "org-a",
  orgId = "org-a",
  connectedOn = null,
  locale = "en",
}: Shown = {}) {
  return (
    <NextIntlClientProvider locale={locale} messages={locale === "en" ? en : zhHans}>
      <FrameOrgProvider value={layoutOrgId}>
        <WechatCard orgId={orgId} connectedOn={connectedOn} />
      </FrameOrgProvider>
    </NextIntlClientProvider>
  );
}

function draw(connectedOn: string | null = null, locale: "en" | "zh-Hans" = "en") {
  return render(page({ connectedOn, locale }));
}

const button = (name: string) => screen.getByRole("button", { name });

beforeEach(() => {
  router.refresh.mockReset();
  // A new object each time, as every answer of a server is.
  answers.connect = () => Promise.resolve({ ...made });
  answers.disconnect = () => Promise.resolve({});
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("the WeChat section", () => {
  it("is one heading, one state and one button, with nothing announced yet", () => {
    draw();

    expect(screen.getByRole("heading", { name: en.wechat.title })).toBeTruthy();
    expect(screen.getByText(en.wechat.notConnected)).toBeTruthy();
    expect(screen.getAllByRole("button")).toHaveLength(1);
    // There before it has anything to say, or it would not be announced when it does.
    expect(screen.getByRole("status").textContent).toBe("");
  });

  it("gets a code by keyboard, and says it once, in the region that is read out", async () => {
    const user = userEvent.setup();

    draw();
    const region = screen.getByRole("status");

    await user.tab();
    expect(document.activeElement).toBe(button(en.wechat.connect));
    await user.keyboard("{Enter}");

    expect(await within(region).findByText(made.code!)).toBeTruthy();
    expect(screen.getAllByText(new RegExp(made.code!))).toHaveLength(1);
    expect(screen.getAllByRole("status")).toEqual([region]);
    expect(button(en.wechat.newCode)).toBeTruthy();
  });

  it.each([
    ["America/New_York", /9:10\sPM/],
    ["Asia/Bangkok", /9:10\sAM/],
  ])("says when it runs out on the reader's own clock, in %s", async (zone, time) => {
    vi.stubEnv("TZ", zone);
    draw();
    await userEvent.setup().click(button(en.wechat.connect));

    expect((await screen.findByText(/Send this to the bot/)).textContent).toMatch(time);
  });

  it("speaks Chinese to somebody who reads the app in Chinese", async () => {
    vi.stubEnv("TZ", "Asia/Bangkok");
    draw(null, "zh-Hans");
    await userEvent.setup().click(button(zhHans.wechat.connect));

    expect((await screen.findByText(/请在微信中/)).textContent).toContain("09:10");
  });

  it("puts the next code in place of the one before", async () => {
    const user = userEvent.setup();

    draw();
    await user.click(button(en.wechat.connect));
    await screen.findByText(made.code!);
    answers.connect = () => Promise.resolve({ ...made, code: "AW-WXYZ-6789" });
    await user.click(button(en.wechat.newCode));

    expect(await screen.findByText("AW-WXYZ-6789")).toBeTruthy();
    expect(screen.queryByText(made.code!)).toBeNull();
  });

  it("says since when it is connected, and offers only to end it", async () => {
    const user = userEvent.setup();
    const pressed = vi.fn(() => Promise.resolve({}));

    answers.disconnect = pressed;
    draw("5 Jan 2027");

    expect(screen.getByText("Connected 5 Jan 2027")).toBeTruthy();
    expect(screen.getAllByRole("button")).toHaveLength(1);
    await user.click(button(en.wechat.disconnect));
    await waitFor(() => expect(pressed).toHaveBeenCalledTimes(1));
  });

  it("stops showing a code once the page knows it is connected", async () => {
    const { rerender } = draw();

    await userEvent.setup().click(button(en.wechat.connect));
    await screen.findByText(made.code!);
    rerender(page({ connectedOn: "5 Jan 2027" }));

    expect(screen.queryByText(made.code!)).toBeNull();
  });

  describe("while the code is used in the chat", () => {
    const see = (state: DocumentVisibilityState) => {
      vi.spyOn(document, "visibilityState", "get").mockReturnValue(state);
      fireEvent(document, new Event("visibilitychange"));
    };
    const showCode = async () => {
      vi.useFakeTimers();
      const drawn = draw();

      await act(async () => {
        fireEvent.click(button(en.wechat.connect));
      });
      expect(screen.getByText(made.code!)).toBeTruthy();

      return drawn;
    };
    const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

    it("asks for the page again when the reader comes back to it", async () => {
      await showCode();
      see("hidden");
      await wait(60_000);
      expect(router.refresh).not.toHaveBeenCalled();

      see("visible");
      expect(router.refresh).toHaveBeenCalledTimes(1);
    });

    it("asks by itself when the code is sent from another device, until it runs out", async () => {
      await showCode();
      await wait(5_000);
      expect(router.refresh).toHaveBeenCalledTimes(1);

      await wait(10 * 60_000);
      const asked = router.refresh.mock.calls.length;

      expect(asked).toBeGreaterThan(100);

      await wait(60_000);
      expect(router.refresh).toHaveBeenCalledTimes(asked);
    });

    it("offers to disconnect once the page knows, and stops asking", async () => {
      const { rerender } = await showCode();

      rerender(page({ connectedOn: "5 Jan 2027" }));
      expect(button(en.wechat.disconnect)).toBeTruthy();

      see("visible");
      await wait(60_000);
      expect(router.refresh).not.toHaveBeenCalled();
    });

    it("asks nothing while there is no code", async () => {
      vi.useFakeTimers();
      draw();
      see("visible");
      await wait(60_000);

      expect(router.refresh).not.toHaveBeenCalled();
    });
  });

  it("does not show a used code again once the connection is ended somewhere else", async () => {
    const { rerender } = draw();

    await userEvent.setup().click(button(en.wechat.connect));
    await screen.findByText(made.code!);
    rerender(page({ connectedOn: "5 Jan 2027" }));
    rerender(page());

    expect(screen.queryByText(made.code!)).toBeNull();
    // The next press starts afresh.
    await userEvent.setup().click(button(en.wechat.connect));
    expect(await screen.findByText(made.code!)).toBeTruthy();
  });

  it("does what the button says each time, through a whole round on one page", async () => {
    const user = userEvent.setup();
    const connect = vi.fn(() => Promise.resolve({ ...made }));
    const disconnect = vi.fn(() => Promise.resolve({}));

    Object.assign(answers, { connect, disconnect });
    const { rerender } = draw();

    await user.click(button(en.wechat.connect));
    await screen.findByText(made.code!);
    rerender(page({ connectedOn: "5 Jan 2027" }));
    await user.click(button(en.wechat.disconnect));

    await waitFor(() => expect(disconnect).toHaveBeenCalledTimes(1));
    expect(connect).toHaveBeenCalledTimes(1);

    rerender(page());
    await user.click(button(en.wechat.connect));

    expect(await screen.findByText(made.code!)).toBeTruthy();
    expect(connect).toHaveBeenCalledTimes(2);
    expect(disconnect).toHaveBeenCalledTimes(1);
  });

  it("drops a fault once the connection has changed", async () => {
    answers.connect = () => Promise.resolve({ failed: true });
    const { rerender } = draw();

    await userEvent.setup().click(button(en.wechat.connect));
    await screen.findByText(en.wechat.failed);
    rerender(page({ connectedOn: "5 Jan 2027" }));

    expect(screen.queryByText(en.wechat.failed)).toBeNull();
  });

  it.each([
    ["connects", null, en.wechat.connect],
    ["disconnects", "5 Jan 2027", en.wechat.disconnect],
  ])("%s the organisation the page was drawn for", async (_what, connectedOn, name) => {
    const posted: unknown[] = [];
    const post = (form: FormData) => {
      posted.push(form.get("orgId"));

      return Promise.resolve({});
    };

    Object.assign(answers, { connect: post, disconnect: post });
    draw(connectedOn);
    await userEvent.setup().click(button(name));

    await waitFor(() => expect(posted).toEqual(["org-a"]));
  });

  it("stops showing a code once the page is another organisation's", async () => {
    const { rerender } = draw();

    await userEvent.setup().click(button(en.wechat.connect));
    await screen.findByText(made.code!);
    rerender(page({ layoutOrgId: "org-b", orgId: "org-b" }));

    expect(screen.queryByText(made.code!)).toBeNull();
    expect(button(en.wechat.connect)).toBeTruthy();
  });

  it.each([
    ["not connected", null, "en", en],
    ["connected", "5 Jan 2027", "en", en],
    ["not connected", null, "zh-Hans", zhHans],
    ["connected", "5 Jan 2027", "zh-Hans", zhHans],
  ] as const)(
    "asks for a reload, with nothing to press, when the layout still shows another organisation: %s, %s, %s",
    (_state, connectedOn, locale, texts) => {
      const { container, rerender } = render(page({ locale }));

      expect(button(texts.wechat.connect)).toBeTruthy();
      rerender(page({ orgId: "org-b", connectedOn, locale }));

      expect(screen.queryAllByRole("button")).toEqual([]);
      expect(container.querySelector("form")).toBeNull();
      // The one line, and nothing about the organisation the menu does not name.
      expect(container.textContent).toBe(texts.wechat.title + texts.wechat.outOfDate);

      // A reload draws the layout again too, and then there is something to press.
      rerender(page({ layoutOrgId: "org-b", orgId: "org-b", connectedOn, locale }));
      expect(
        button(connectedOn === null ? texts.wechat.connect : texts.wechat.disconnect),
      ).toBeTruthy();
      expect(screen.queryByText(texts.wechat.outOfDate)).toBeNull();
    },
  );

  it("says so, in the same region, when it did not work", async () => {
    answers.connect = () => Promise.resolve({ failed: true });
    draw();
    await userEvent.setup().click(button(en.wechat.connect));

    expect(await within(screen.getByRole("status")).findByText(en.wechat.failed)).toBeTruthy();
  });

  // Last, because an action that never settles would hold up the next one.
  it("says it is working on it, takes no second press, and keeps the keyboard's place", async () => {
    const user = userEvent.setup();
    const pressed = vi.fn(() => new Promise<object>(() => {}));

    answers.connect = pressed;
    draw();
    await user.tab();
    await user.keyboard("{Enter}");

    const working = button(en.wechat.connecting);

    // Not `disabled`: a browser takes the focus away from a button that is.
    expect(working).toHaveProperty("disabled", false);
    expect(working.getAttribute("aria-disabled")).toBe("true");
    expect(document.activeElement).toBe(working);
    await user.keyboard("{Enter}");
    await user.click(working);
    expect(pressed).toHaveBeenCalledTimes(1);
  });
});
