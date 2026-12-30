import { render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { expect, it } from "vitest";

import messages from "@/messages/en.json";

import { ItemBrief } from "./item-brief";

// How long codes wrap is `@/test/screens`'s to hold: the Item it draws carries two of them.
function draw(materialCode: string | null, clientRequestNumber: string | null) {
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <ItemBrief
        clientName="Laem Chabang Packaging"
        reference="T-1012"
        productName="Example apron"
        quantity={2500}
        unit="piece"
        description={null}
        materialCode={materialCode}
        clientRequestNumber={clientRequestNumber}
        internalQuoteDeadline="2026-08-20"
      />
    </NextIntlClientProvider>,
  );
}

it("says whose request the price is for, and which one", () => {
  draw(null, null);

  expect(screen.getByText("Laem Chabang Packaging · T-1012")).toBeDefined();
});

it("shows the client's own codes, each under its name", () => {
  draw("MAT-7741", "REQ-09");

  expect(screen.getByText("Material code: MAT-7741")).toBeDefined();
  expect(screen.getByText("Client's request number: REQ-09")).toBeDefined();
});

it.each([null, ""])("draws no row for a code that is %j", (none) => {
  draw(none, none);

  expect(screen.queryByText(/Material code|Client request number/)).toBeNull();
});
