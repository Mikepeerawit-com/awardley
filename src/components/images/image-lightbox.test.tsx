import { render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { expect, it } from "vitest";

import en from "@/messages/en.json";
import zhHans from "@/messages/zh-Hans.json";

import { ImageLightbox } from "./image-lightbox";

/**
 * The client's pictures and a supplier's photos open in the same box, which is not told
 * whose they are, so what it calls one may not say either.
 */
it.each([
  ["en", en, "Picture added by Nok"],
  ["zh-Hans", zhHans, "由 Nok 添加的图片"],
])("says who added a picture and nothing about whose it is, in %s", (locale, messages, name) => {
  render(
    <NextIntlClientProvider locale={locale} messages={messages} timeZone="Asia/Bangkok">
      <ImageLightbox
        images={[{ url: "/made-up.jpg", uploadedByName: "Nok" }]}
        at={0}
        onMove={() => {}}
        onClose={() => {}}
      />
    </NextIntlClientProvider>,
  );

  expect(screen.getByRole("img").getAttribute("alt")).toBe(name);
});
