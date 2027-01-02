import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ClientPictures } from "@/components/request/client-pictures";
import { ReferenceImageGallery } from "@/components/tenders/reference-image-gallery";
import en from "@/messages/en.json";
import zhHans from "@/messages/zh-Hans.json";

/** Removing a picture the client sent asks first, in both places it can be done. */
const remove = vi.hoisted(() => vi.fn());

vi.mock("@/app/actions/reference-images", () => ({
  assignReferenceImageAction: vi.fn(),
  recordReferenceImagesAction: vi.fn(),
  signReferenceImageUploadsAction: vi.fn(),
  removeReferenceImageAction: async (_previous: unknown, formData: FormData) =>
    remove(formData.get("imageId")),
}));

const images = ["one", "two"].map((id) => ({
  id,
  tenderItemId: null,
  url: "",
  uploadedAt: "2026-08-12T07:00:00Z",
  uploadedByName: "Nok",
}));

beforeEach(() => {
  remove.mockReset();
  remove.mockResolvedValue({});
});

const places = [
  [
    "on the client request",
    (shown: typeof images) => (
      <ClientPictures
        tenderId="t"
        pictures={shown.map((image) => ({ ...image, name: `Picture ${images.indexOf(image) + 1}` }))}
        items={[]}
        allowance={null}
      />
    ),
    ["Remove Picture 2?", "确定移除“Picture 2”吗？"],
  ],
  [
    "on its edit page",
    (shown: typeof images) => <ReferenceImageGallery tenderId="t" images={shown} items={[]} />,
    ["Remove Picture 2 (Not linked to an item)?", "确定移除“图片 2（尚未指定产品项）”吗？"],
  ],
] as const;

describe.each([
  ["en", en, 0],
  ["zh-Hans", zhHans, 1],
] as const)("read in %s", (locale, words, at) => {
  const key = (name: string) => screen.getByRole("button", { name });
  const second = () => document.querySelectorAll<HTMLElement>("[data-remove]")[1];

  describe.each(places)("a client picture %s", (_place, body, asks) => {
    const drawn = (shown = images) => (
      <NextIntlClientProvider locale={locale} messages={words}>
        {body(shown)}
      </NextIntlClientProvider>
    );

    it("is asked about, and stays until that is answered", async () => {
      const user = userEvent.setup();

      render(drawn());
      for (const leave of [
        () => user.click(key(words.ask.keep)),
        () => user.keyboard("{Escape}"),
      ]) {
        await user.dblClick(second());
        expect(screen.getByRole("alert").textContent).toBe(asks[at] + words.ask.undone);
        expect(document.activeElement).toBe(key(words.ask.keep));
        await leave();
        expect(screen.queryByRole("alert")).toBeNull();
        await waitFor(() => expect(document.activeElement).toBe(second()));
      }
      expect(remove).not.toHaveBeenCalled();

      await user.click(second());
      await user.click(key(words.ask.remove));
      await waitFor(() => expect(remove).toHaveBeenCalledExactlyOnceWith("two"));
    });

    it("says of each which one it is about, when two are asked about at once", async () => {
      render(drawn());

      const [first, other] = document.querySelectorAll<HTMLElement>("[data-remove]");

      await userEvent.click(first);
      await userEvent.click(other);

      const questions = screen.getAllByRole("group").filter((group) => group.querySelector("[data-answer]"));

      expect(questions).toHaveLength(2);
      expect(questions[1].getAttribute("aria-labelledby")).not.toBe(
        questions[0].getAttribute("aria-labelledby"),
      );
      for (const name of [words.ask.remove, words.ask.keep]) {
        expect(screen.getAllByRole("button", { name })).toHaveLength(2);
        expect(screen.getAllByRole("button", { name, description: asks[at] })).toHaveLength(1);
      }
    });

    it.each([
      ["was refused", () => remove.mockResolvedValue({ error: "failed" }), "failed"],
      ["got no answer", () => remove.mockRejectedValue(new TypeError("lost")), "unanswered"],
    ] as const)("says beside the question when it %s", async (_case, answer, reason) => {
      answer();
      render(drawn());
      await userEvent.click(second());
      await userEvent.click(key(words.ask.remove));
      expect(await screen.findByText(words.images.error[reason])).toBeDefined();
      expect(key(words.ask.keep)).toBeDefined();
    });
  });

  it("hands the keyboard to the picture beside the one that went", async () => {
    const body = (shown: typeof images) => (
      <NextIntlClientProvider locale={locale} messages={words}>
        {places[0][1](shown)}
      </NextIntlClientProvider>
    );
    const { rerender } = render(body(images));

    await userEvent.click(second());
    await userEvent.click(key(words.ask.remove));
    rerender(body(images.slice(0, 1)));
    await waitFor(() =>
      expect(document.activeElement).toBe(document.querySelector("[data-remove]")),
    );
  });
});
