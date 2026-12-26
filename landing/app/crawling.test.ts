import { describe, expect, it } from "vitest";

import robots from "@/app/robots";
import sitemap from "@/app/sitemap";

/**
 * What a search engine is told about this site. The addresses are written out rather
 * than built from the constant the code uses, so a wrong constant fails here.
 */
describe("robots.txt", () => {
  it("lets every crawler in and says where the sitemap is", () => {
    expect(robots()).toEqual({
      rules: { userAgent: "*", allow: "/" },
      sitemap: "https://awardley.com/sitemap.xml",
    });
  });
});

describe("sitemap.xml", () => {
  it("lists the public pages, and neither the confirm page nor the app", () => {
    expect(sitemap().map(({ url }) => url)).toEqual([
      "https://awardley.com/",
      "https://awardley.com/privacy",
    ]);
  });
});
