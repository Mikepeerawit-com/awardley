import { cleanup, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, describe, expect, it } from "vitest";
import { page, userEvent } from "vitest/browser";

import "@/app/globals.css";

import { HomeContent } from "@/components/home";
import en from "@/messages/en.json";
import zh from "@/messages/zh-Hans.json";
import { expectNoSidewaysScroll, phone } from "@/test/layout";

afterEach(async () => {
  cleanup();
  await page.viewport(phone.width, phone.height);
});

describe.each(["en", "zh-Hans"] as const)("playback in %s", (locale) => {
  it.each([360, 390, 768, 1024, 1440])("stops and replays without moving the form at %i px", async (width) => {
    await page.viewport(width, width === 390 ? 664 : 900);
    const messages = locale === "en" ? en : zh;
    render(
      <NextIntlClientProvider locale={locale} messages={messages}>
        <div lang={locale}><HomeContent /></div>
      </NextIntlClientProvider>,
    );

    const stop = screen.getByRole("button", { name: messages.home.stop });
    const top = () => document.querySelector("#waiting-list")!.getBoundingClientRect().top + window.scrollY;
    const before = top();
    const rows = document.querySelectorAll("[data-item]");
    const checkTarget = () => {
      expect(stop.offsetHeight).toBeGreaterThanOrEqual(44);
      expect(stop.offsetWidth).toBeGreaterThanOrEqual(44);
    };
    checkTarget();
    stop.click();
    checkTarget();
    expect(stop.textContent).toBe(messages.home.again);
    for (const row of rows) {
      expect(getComputedStyle(row.querySelector(".product")!).transform).toBe("none");
      expect(getComputedStyle(row.querySelector("[data-price]")!).opacity).toBe("1");
      expect(getComputedStyle(row.querySelector(".sale")!).opacity).toBe("1");
    }
    expect(getComputedStyle(document.querySelector(".amounts")!).opacity).toBe("1");
    stop.click();
    const price = rows[0].querySelectorAll("[data-price]")[2];
    const example = document.querySelector(".opening")!;
    const animations = example.getAnimations({ subtree: true });
    expect(animations.length).toBeGreaterThan(0);
    for (const animation of animations) {
      animation.pause();
      animation.currentTime = width < 1200 ? 7350 : 6900;
    }
    expect(getComputedStyle(price).opacity).toBe("1");
    if (width < 1200) {
      expect(price.getBoundingClientRect().bottom).toBeLessThanOrEqual(
        rows[1].getBoundingClientRect().top + 1,
      );
    }
    expectNoSidewaysScroll();
    stop.focus({ preventScroll: true });
    await userEvent.keyboard("{Enter}");
    expect(screen.getByRole("button", { name: messages.home.again })).toBe(stop);
    expect(getComputedStyle(price).opacity).toBe("0");
    expect(top()).toBeCloseTo(before, 0);
    expectNoSidewaysScroll();
    await userEvent.keyboard(" ");
    expect(screen.getByRole("button", { name: messages.home.stop })).toBe(stop);
    expect(top()).toBeCloseTo(before, 0);
  });
});
