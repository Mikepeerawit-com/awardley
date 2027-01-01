import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { JoinState } from "@/app/auth/confirm/join/actions";

import { JoinForm } from "./join-form";
import { JoinScreen, type JoinMessage } from "./join-screen";
import { joinWording } from "./join-wording";

/**
 * What the Join button does to the page around it (#218). Whether the link is really
 * spent is proved against the auth server in `invite-join.test.ts`.
 *
 * No intl provider, on purpose: the page draws both languages from its own words, so it
 * must not need to know which one the app is in.
 */

const submitted: FormData[] = [];
let answer: Promise<JoinState> = Promise.resolve({});

vi.mock("@/app/auth/confirm/join/actions", () => ({
  joinAction: (_previous: JoinState, formData: FormData) => {
    submitted.push(formData);

    return answer;
  },
}));

// Imported by the shared frame and drawn by nothing here: this screen has no switcher.
vi.mock("@/app/actions/locale", () => ({ switchLocale: async () => ({}) }));

function draw() {
  render(
    <JoinScreen>
      <JoinForm tokenHash="a-made-up-token" />
    </JoinScreen>,
  );
}

/** Both languages say it, and each one is marked as the language it is in. */
function expectSaid(message: JoinMessage) {
  for (const [lang, join] of Object.entries(joinWording)) {
    const said = screen.getByText(message(join));

    expect(said.closest("[lang]")?.getAttribute("lang")).toBe(lang);
  }
}

const button = () => screen.getByRole<HTMLButtonElement>("button");
const fields = () => [
  screen.getByLabelText("New password / 新密码"),
  screen.getByLabelText("Repeat password / 重复密码"),
];

/** Chooses a password, as the form asks for one, and presses Join. */
async function press() {
  for (const field of fields()) await userEvent.type(field, "a-made-up-password");

  await userEvent.click(button());
}

beforeEach(() => {
  submitted.length = 0;
  answer = Promise.resolve({});
});

describe("the words", () => {
  it("never tell the reader to use a browser", () => {
    // There is no way out of the WeCom webview into one. `conventions.test.ts` holds the
    // message files to this and cannot see these.
    const said = JSON.stringify(joinWording);

    expect(said.toLowerCase()).not.toContain("browser");
    expect(said).not.toContain("浏览器");
  });
});

describe("the Join button", () => {
  it("is the only button at first, and posts the link's token with the password", async () => {
    draw();

    expect(screen.getAllByRole("button")).toHaveLength(1);
    expect(screen.queryByRole("link")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
    expectSaid((join) => join.title);
    expectSaid((join) => join.submit);

    await press();

    expect(submitted).toHaveLength(1);
    expect(submitted[0].get("token_hash")).toBe("a-made-up-token");
    expect(submitted[0].get("password")).toBe("a-made-up-password");
    expect(submitted[0].get("confirmation")).toBe("a-made-up-password");
  });

  it("says it is joining, and cannot be pressed twice, while it waits", async () => {
    let finish = () => {};
    answer = new Promise((resolve) => (finish = () => resolve({})));
    draw();

    await press();

    expect(button().disabled).toBe(true);
    expectSaid((join) => join.submitting);

    // Let it land. React holds every later action back behind one still in flight, so
    // leaving it would stall the tests below rather than this one.
    finish();
    await waitFor(() => expect(button().disabled).toBe(false));
  });

  it("gives way to the sign-in screen when the link no longer works", async () => {
    answer = Promise.resolve({ error: "link_invalid" });
    draw();

    await press();
    await screen.findByRole("alert");

    expectSaid((join) => join.error.link_invalid);
    expectSaid((join) => join.signIn);
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.getByRole("link").getAttribute("href")).toBe("/login");
  });

  it("stays, with the same token, when it should be tried again", async () => {
    answer = Promise.resolve({ error: "try_again" });
    draw();

    await press();
    await screen.findByRole("alert");

    expectSaid((join) => join.error.try_again);
    expect(screen.queryByRole("link")).toBeNull();
    expect(button().disabled).toBe(false);

    await press();

    expect(submitted.map((form) => form.get("token_hash"))).toEqual([
      "a-made-up-token",
      "a-made-up-token",
    ]);
  });
});
