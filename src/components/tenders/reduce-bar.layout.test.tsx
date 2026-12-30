import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { page } from "vitest/browser";

import { everything } from "@/lib/tenders/worklist-filter";
import { locales, Screen } from "@/test/screens";
import { desk, phone } from "@/test/layout";

import { ReduceBar } from "./reduce-bar";

afterEach(async () => {
  await page.viewport(phone.width, phone.height);
});

describe.each(locales)("the search field over the list, in %s", (locale, messages) => {
  it.each([phone, desk])("starts its words after the glass at $width px", async (size) => {
    await page.viewport(size.width, size.height);
    render(
      <Screen locale={locale} messages={messages}>
        <ReduceBar filter={everything} matched={8} onList={8} suppressedMissed={0} />
      </Screen>,
    );

    const field = screen.getByRole("searchbox");
    const glass = field.parentElement!.querySelector("svg")!.getBoundingClientRect();
    const words =
      field.getBoundingClientRect().left + parseFloat(getComputedStyle(field).paddingLeft);

    expect(words).toBeGreaterThan(glass.right + 4);
  });
});
