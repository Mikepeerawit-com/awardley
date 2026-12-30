import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { page, userEvent } from "vitest/browser";

import { TenderSections } from "@/components/tenders/tender-sections";
import { Section } from "@/components/ui/section";
import { desk, phone } from "@/test/layout";
import { Body, everySection, locales, Screen, tenderTop } from "@/test/screens";

/**
 * **A jump ends with the heading in sight**, on the request that has the most parts.
 *
 * Four links take two rows on a phone, and what a `Section` keeps free above itself has to
 * be as tall as the top line and both of them. So each link is pressed, and where its
 * heading comes to rest is measured against whatever is still drawn over the page.
 */
const widths = [{ width: 360, height: 740 }, phone, { width: 1024, height: 768 }, desk];

afterEach(async () => {
  cleanup();
  history.replaceState(null, "", location.pathname + location.search);
  await page.viewport(phone.width, phone.height);
});

describe.each(widths)("the links of a request at $width px", ({ width, height }) => {
  it.each(locales)("bring each heading into sight, in %s", async (locale, messages) => {
    await page.viewport(width, height);

    const words = (key: string) =>
      key.split(".").reduce<unknown>((from, part) => (from as never)[part], messages) as string;

    render(
      <Screen locale={locale} messages={messages}>
        <Body top={tenderTop(messages)}>
          <TenderSections sections={everySection} />
          {everySection.map(({ id, label }) => (
            <Section key={id} id={id} title={words(label)}>
              <div style={{ height: 1200 }} />
            </Section>
          ))}
        </Body>
      </Screen>,
    );

    const bar = screen.getByRole("navigation", { name: messages.tenders.sections.jump });

    for (const { label } of everySection) {
      await userEvent.click(screen.getByRole("link", { name: words(label) }));

      const heading = screen.getByRole("heading", { name: words(label) });
      const { top, bottom } = heading.getBoundingClientRect();

      await expect.poll(() => heading.getBoundingClientRect().top).toBeLessThan(height / 2);
      expect(top, `${words(label)} is under the links`).toBeGreaterThanOrEqual(
        bar.getBoundingClientRect().bottom,
      );
      expect(bottom).toBeLessThanOrEqual(height);
    }
  });
});
