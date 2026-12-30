import { render, screen } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";

import { MoreTrigger, Pop } from "@/components/request/pop";

import { FrameOrgProvider, PageOrg } from "./page-org";

/** **The frame and the page in it are of one organisation**, or the page is loaded whole. */
const reload = vi.fn();

beforeEach(() => {
  reload.mockClear();
  vi.stubGlobal("location", { ...window.location, reload });
});

const page = (frame: string | null, orgId: string) => (
  <FrameOrgProvider value={frame}>
    <PageOrg orgId={orgId}>
      <button>Save</button>
    </PageOrg>
  </FrameOrgProvider>
);
const inert = () => screen.getByText("Save").closest("[inert]") !== null;

it("is left alone where the two are the same", () => {
  render(page("one", "one"));

  expect(inert()).toBe(false);
  expect(reload).not.toHaveBeenCalled();
});

it("is loaded again, once, and cannot be used meanwhile where they are not", () => {
  const { rerender } = render(page("one", "two"));

  expect(inert()).toBe(true);
  rerender(page("one", "two"));
  expect(reload).toHaveBeenCalledTimes(1);
});

it("is loaded again when a page kept from before is under a newer frame", () => {
  const { rerender } = render(page("one", "one"));

  rerender(page("two", "one"));
  expect(inert()).toBe(true);
  expect(reload).toHaveBeenCalledTimes(1);
});

it("has nothing used either that a page left open outside it", async () => {
  const withMenu = (orgId: string) => (
    <FrameOrgProvider value="one">
      <PageOrg orgId={orgId}>
        <Pop open onOpenChange={() => {}} label="Menu" trigger={<MoreTrigger label="More" />}>
          <button>Save</button>
        </Pop>
      </PageOrg>
    </FrameOrgProvider>
  );
  const { container, rerender, unmount } = render(withMenu("one"));

  await screen.findByText("Save");
  expect(container.contains(screen.getByText("Save"))).toBe(false);
  expect(inert()).toBe(false);
  rerender(withMenu("two"));
  expect(inert()).toBe(true);

  // Of one organisation again, or left, everything can be used as before.
  rerender(withMenu("one"));
  expect(inert()).toBe(false);
  rerender(withMenu("two"));
  unmount();
  expect(document.body.hasAttribute("inert")).toBe(false);
});

it("is left alone without a frame", () => {
  render(page(null, "one"));

  expect(inert()).toBe(false);
  expect(reload).not.toHaveBeenCalled();
});
