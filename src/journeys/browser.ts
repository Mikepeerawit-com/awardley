import { mkdir } from "node:fs/promises";
import path from "node:path";

import {
  chromium,
  type APIResponse,
  type Browser,
  type BrowserContext,
  type Locator,
  type Page,
} from "playwright";
import { inject } from "vitest";

import type { Locale } from "@/i18n/config";
import en from "@/messages/en.json";
import zhHans from "@/messages/zh-Hans.json";
import { phone } from "@/test/phone.mts";

/**
 * Browser harness for end-to-end journeys.
 *
 * Every session opens at the 390×844 phone viewport (`@/test/phone.mts`), finds controls
 * by ARIA role and visible text as a person does, waits for what a person would see
 * (never fixed sleeps), and saves a full-page screenshot into the gitignored
 * `src/journeys/__screenshots__/` folder whenever a step fails.
 */

export type Messages = typeof en;

const screenshotsDir = path.join(process.cwd(), "src", "journeys", "__screenshots__");
const allowedLoopbackHosts = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);
const allowedLocalSchemes = new Set(["about:", "data:", "blob:"]);

function isAllowedBrowserUrl(rawUrl: string): boolean {
  let parsed: URL;

  try {
    parsed = new URL(rawUrl);
  } catch {
    return false;
  }

  if (allowedLocalSchemes.has(parsed.protocol)) return true;

  if (
    parsed.protocol === "http:" ||
    parsed.protocol === "https:" ||
    parsed.protocol === "ws:" ||
    parsed.protocol === "wss:"
  ) {
    return allowedLoopbackHosts.has(parsed.hostname.toLowerCase());
  }

  return false;
}

type CaptureSink = {
  baseUrl: string;
  captured: CapturedResponse[];
  unreadable: string[];
};

type SessionNetworkControl = {
  inflight: Set<Promise<void>>;
  sinks: CaptureSink[];
};

const sessionControls = new WeakMap<Page, SessionNetworkControl>();

export function messagesFor(locale: Locale): Messages {
  return locale === "zh-Hans" ? zhHans : en;
}

export function journeyBaseUrl(): string {
  return inject("journeyBaseUrl");
}

export async function launchJourneyBrowser(): Promise<Browser> {
  return chromium.launch({
    headless: true,
    // Belt-and-suspenders DNS block alongside the context route allowlist so no
    // non-loopback hostname can be resolved even via beacons, workers, or redirects.
    args: [
      "--no-proxy-server",
      "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1, EXCLUDE ::1",
    ],
  });
}

export async function withPhoneSession<T>(
  browser: Browser,
  screenshotName: string,
  run: (page: Page, context: BrowserContext) => Promise<T>,
): Promise<T> {
  const context = await browser.newContext({ viewport: phone });
  const blockedExternal: string[] = [];
  const inflight = new Set<Promise<void>>();
  const sinks: CaptureSink[] = [];
  let closed = false;

  context.on("close", () => {
    closed = true;
  });

  context.on("page", (openedPage) => {
    openedPage.on("websocket", (ws) => {
      if (!isAllowedBrowserUrl(ws.url())) {
        blockedExternal.push(`WS ${ws.url()}`);
      }
    });
  });

  context.on("response", (response) => {
    const status = response.status();
    const location = response.headers()["location"];

    if (status >= 300 && status < 400 && location) {
      let targetHref: string;

      try {
        targetHref = new URL(location, response.url()).href;
      } catch {
        targetHref = location;
      }

      if (!isAllowedBrowserUrl(targetHref)) {
        blockedExternal.push(`REDIRECT ${response.url()} -> ${targetHref}`);
      }
    }
  });

  await context.route("**/*", async (route) => {
    const request = route.request();
    const url = request.url();

    if (!isAllowedBrowserUrl(url)) {
      blockedExternal.push(`${request.method()} ${url}`);
      await route.abort("blockedbyclient").catch(() => {});

      return;
    }

    const parsed = new URL(url);

    if (
      allowedLocalSchemes.has(parsed.protocol) ||
      parsed.pathname.startsWith("/_next/static/") ||
      parsed.pathname === "/favicon.ico"
    ) {
      await route.continue().catch(() => {});

      return;
    }

    const task = (async () => {
      let response: APIResponse;

      try {
        response = await route.fetch({ maxRedirects: 0 });
      } catch (cause) {
        if (!closed) {
          const reason = cause instanceof Error ? cause.message : String(cause);

          for (const sink of sinks) {
            if (url.startsWith(sink.baseUrl)) {
              sink.unreadable.push(`${url} (fetch failed): ${reason}`);
            }
          }
        }

        await route.abort().catch(() => {});

        return;
      }

      const status = response.status();
      const location = response.headers()["location"];

      if (status >= 300 && status < 400 && location) {
        let targetHref: string;

        try {
          targetHref = new URL(location, response.url()).href;
        } catch {
          targetHref = location;
        }

        if (!isAllowedBrowserUrl(targetHref)) {
          blockedExternal.push(`REDIRECT ${response.url()} -> ${targetHref}`);
          await route.abort("blockedbyclient").catch(() => {});

          return;
        }
      }

      let body: Buffer;

      try {
        body = await response.body();
      } catch (cause) {
        if (!closed) {
          const reason = cause instanceof Error ? cause.message : String(cause);

          for (const sink of sinks) {
            if (response.url().startsWith(sink.baseUrl)) {
              sink.unreadable.push(
                `${response.url()} (${status}, ${response.headers()["content-type"] ?? ""}): ${reason}`,
              );
            }
          }
        }

        await route.abort().catch(() => {});

        return;
      }

      const contentType = response.headers()["content-type"] ?? "";
      const isRedirect = status >= 300 && status < 400;
      const isTextual =
        isRedirect ||
        contentType.startsWith("text/") ||
        contentType.includes("json") ||
        contentType.includes("x-component");

      if (isTextual && sinks.length > 0) {
        const responseUrl = response.url();
        const pathname = new URL(responseUrl).pathname;
        const text = body.toString("utf8");

        for (const sink of sinks) {
          if (responseUrl.startsWith(sink.baseUrl)) {
            sink.captured.push({
              url: responseUrl,
              pathname,
              status,
              contentType,
              body: text,
            });
          }
        }
      }

      try {
        await route.fulfill({ response, body });
      } catch {
        // Page/context closed or request cancelled after the server responded; the
        // server bytes were already inspected and captured above.
      }
    })();

    inflight.add(task);

    try {
      await task;
    } finally {
      inflight.delete(task);
    }
  });

  const page = await context.newPage();

  sessionControls.set(page, { inflight, sinks });
  page.setDefaultTimeout(15_000);
  page.setDefaultNavigationTimeout(15_000);

  try {
    const result = await run(page, context);

    await Promise.all([...inflight]);

    if (blockedExternal.length > 0) {
      throw new Error(
        `Blocked non-loopback browser request(s):\n- ${blockedExternal.join("\n- ")}`,
      );
    }

    return result;
  } catch (error) {
    await saveFailureScreenshot(page, screenshotName);

    if (blockedExternal.length > 0) {
      const details = `Blocked non-loopback browser request(s):\n- ${blockedExternal.join("\n- ")}`;
      const original = error instanceof Error ? error.message : String(error);

      if (!original.includes("Blocked non-loopback browser request(s)")) {
        throw new Error(`${details}\nOriginal error: ${original}`, { cause: error });
      }
    }

    throw error;
  } finally {
    closed = true;
    await context.close();
  }
}

async function saveFailureScreenshot(page: Page, name: string): Promise<void> {
  try {
    await mkdir(screenshotsDir, { recursive: true });
    const slug = name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "");
    const file = path.join(screenshotsDir, `${slug || "journey-failure"}.png`);

    await page.screenshot({ path: file, fullPage: true });
  } catch {
    // Never mask the original assertion failure if the page was already closed.
  }
}

export async function waitVisible(locator: Locator): Promise<void> {
  await locator.waitFor({ state: "visible" });
}

export async function waitHidden(locator: Locator): Promise<void> {
  await locator.waitFor({ state: "hidden" });
}

/**
 * Signs in through the real `/login` screen. For `zh-Hans` journeys, flips the
 * signed-out language switcher to 简体中文 first so the login form itself is also
 * exercised in Simplified Chinese. `landsOn` is the title of the first page, where that is not
 * the client requests.
 */
export async function signInInBrowser(
  page: Page,
  baseUrl: string,
  {
    email,
    password,
    locale = "en",
    landsOn,
  }: { email: string; password: string; locale?: Locale; landsOn?: string },
): Promise<void> {
  const t = messagesFor(locale);

  await page.goto(`${baseUrl}/login`);

  if (locale === "zh-Hans") {
    await page.getByRole("button", { name: zhHans.localeSwitcher["zh-Hans"] }).click();
    await waitVisible(page.getByRole("heading", { level: 1, name: zhHans.login.title }));
  } else {
    await waitVisible(page.getByRole("heading", { level: 1, name: en.login.title }));
  }

  await page.getByLabel(t.login.email).fill(email);
  await page.getByLabel(t.login.password).fill(password);
  await page.getByRole("button", { name: t.login.submit }).click();

  await waitVisible(page.getByRole("heading", { level: 1, name: landsOn ?? t.tenders.title }));
}

export async function signOutInBrowser(page: Page, locale: Locale): Promise<void> {
  const t = messagesFor(locale);

  // On a phone the way out is on Settings, which is one of the three tabs.
  await openSettings(page, t);
  await page.getByRole("button", { name: t.nav.signOut }).click();
  await waitVisible(page.getByRole("heading", { level: 1, name: t.login.title }));
}

/** Settings, from the bar at the bottom of a phone. */
export async function openSettings(page: Page, t: Messages): Promise<void> {
  await page
    .getByRole("navigation", { name: t.nav.destinations })
    .getByRole("link", { name: t.nav.settings })
    .click();
  await waitVisible(page.getByRole("heading", { level: 1, name: t.nav.settings }));
}

/** The way back in a page's top line, whatever it is back to. */
export async function goBack(page: Page, t: Messages): Promise<void> {
  await page.getByRole("navigation", { name: t.nav.here }).getByRole("link").click();
}

/** The list's views and finer choices, which a phone keeps behind the search in the top line. */
export async function openListTools(page: Page, t: Messages): Promise<Locator> {
  // A phone with a search in use has them beside the search, and the usual ones out of sight.
  const tools = page
    .locator("details")
    .filter({ hasText: t.tenders.filter.progressLabel, visible: true });

  await tools.locator("summary").click();

  return tools;
}

/** One line of the "···" at the top of a client request. */
export async function openRequestMenu(page: Page, t: Messages): Promise<Locator> {
  await page.getByRole("button", { name: t.tenders.request.more, exact: true }).click();

  return page.getByRole("dialog");
}

/** An Item's row on the client request, and whatever stands open under it. */
export function itemRow(page: Page, productName: string): Locator {
  return page
    .locator("#items li.item")
    .filter({ has: page.getByRole("button", { name: productName, exact: true }) });
}

/** The panel a price is added or corrected in, over the page it was opened from (ADR-0045). */
export function pricePanel(page: Page, title: string): Locator {
  return page.getByRole("dialog", { name: title, exact: true });
}

export function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export type CapturedResponse = {
  url: string;
  pathname: string;
  status: number;
  contentType: string;
  body: string;
};

/**
 * Records the body of every same-origin non-static HTTP response — including HTML
 * documents, Next.js RSC Flight payloads, prefetches, Server Actions, JSON, and 3xx
 * redirects. Attach before the first navigation so data sent only in Flight or redirect
 * payloads cannot slip past DOM checks.
 *
 * Uses the `withPhoneSession` context route (`route.fetch({ maxRedirects: 0 })`) so the
 * full response body is read directly from the server before Chromium can evict or abort
 * a streaming RSC fetch buffer. Any unreadable server response causes `all()` to fail.
 */
export function captureAppResponses(page: Page, baseUrl: string) {
  const control = sessionControls.get(page);

  if (!control) {
    throw new Error("captureAppResponses must be called on a page from withPhoneSession");
  }

  const sink: CaptureSink = {
    baseUrl,
    captured: [],
    unreadable: [],
  };

  control.sinks.push(sink);

  return {
    async all(): Promise<CapturedResponse[]> {
      await Promise.all([...control.inflight]);

      if (sink.unreadable.length > 0) {
        throw new Error(
          `Unreadable completed app responses during wire inspection:\n- ${sink.unreadable.join("\n- ")}`,
        );
      }

      return [...sink.captured];
    },
  };
}

export type JourneyFile = {
  name: string;
  /** What the browser says the file is. */
  type: string;
  /** The file's bytes, or how many zeros to make one of when only its size matters. */
  content: Uint8Array | { zeros: number };
};

/**
 * Lets go of `files` over `target` as a person dragging them from a folder does: one
 * `drop` event carrying real `File` objects, all together.
 */
export async function dropFiles(
  page: Page,
  target: Locator,
  files: JourneyFile[],
): Promise<void> {
  const dataTransfer = await page.evaluateHandle(
    (dropped) => {
      const transfer = new DataTransfer();

      for (const { name, type, base64, zeros } of dropped) {
        const bytes =
          base64 === null
            ? new Uint8Array(zeros)
            : Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));

        transfer.items.add(new File([bytes], name, { type }));
      }

      return transfer;
    },
    files.map(({ name, type, content }) =>
      content instanceof Uint8Array
        ? { name, type, base64: Buffer.from(content).toString("base64"), zeros: 0 }
        : { name, type, base64: null, zeros: content.zeros },
    ),
  );

  await target.dispatchEvent("dragover", { dataTransfer });
  await target.dispatchEvent("drop", { dataTransfer });
  await dataTransfer.dispose();
}

/**
 * Asks for an address from inside the signed-in page, as pasting it into the address bar
 * would, and says what came back. Redirects are followed within the loopback allowlist.
 */
export async function fetchFromPage(
  page: Page,
  url: string,
): Promise<{ status: number; body: string; disposition: string | null }> {
  return page.evaluate(async (address) => {
    const response = await fetch(address);
    const bytes = new Uint8Array(await response.arrayBuffer());

    return {
      status: response.status,
      // One character per byte, so a file's bytes can be compared as they are.
      body: Array.from(bytes, (byte) => String.fromCharCode(byte)).join(""),
      disposition: response.headers.get("content-disposition"),
    };
  }, url);
}
