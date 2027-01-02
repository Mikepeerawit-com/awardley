import { expect, it } from "vitest";

import { chatSaid, chatTyped, waysOf } from "./reach";

it.each([
  ["LINE @sample-nid", "@sample-nid", ""],
  ["line: sample-nid", "sample-nid", ""],
  ["ไลน์ @sample-nid", "@sample-nid", ""],
  ["微信 sample-hengli", "", "sample-hengli"],
  ["微信号：sample-hengli", "", "sample-hengli"],
  ["微信号 sample-hengli", "", "sample-hengli"],
  ["微信号码: sample-hengli", "", "sample-hengli"],
  ["微信號sample-hengli, LINE @sample-nid", "@sample-nid", "sample-hengli"],
  ["sample-hengli（微信号）", "", "sample-hengli"],
  ["sample-hengli (WeChat)", "", "sample-hengli"],
  ["LINE @sample-nid, WeChat sample-hengli", "@sample-nid", "sample-hengli"],
  ["LINE @sample-nid WeChat sample-hengli", "@sample-nid", "sample-hengli"],
  ["LINE @sample-nid, @sample-ploy", "@sample-nid, @sample-ploy", ""],
  ["LINE ID: sample-nid", "sample-nid", ""],
  ["LINE id-tools, WeChat id.tools", "id-tools", "id.tools"],
  ["LINE ID: id, WeChat sample-hengli", "id", "sample-hengli"],
  ["", "", ""],
])("reads %j by the word in it, and says it again so that it reads the same", (typed, lineId, wechatId) => {
  expect(chatTyped(typed, null)).toEqual({ lineId, wechatId });
  expect(chatTyped(chatSaid({ lineId, wechatId }), null)).toEqual({ lineId, wechatId });
});

it.each([
  [{ lineId: "id shop", wechatId: "WeChat" }],
  [{ lineId: "", wechatId: "sample (LINE)" }],
])("leaves %j as it is in a box that nobody touched", (kept) => {
  expect(chatTyped(chatSaid(kept), null, kept)).toEqual(kept);
  // And takes what is typed over it.
  expect(chatTyped("LINE @sample-nid", null, kept)).toEqual({ lineId: "@sample-nid", wechatId: "" });
});

it("asks about an ID with no word, and does not take one for a word it begins with", () => {
  for (const typed of ["@sample-nid", "linear-parts", "sample-nid, WeChat sample-hengli"]) {
    expect(chatTyped(typed, null), typed).toBeNull();
  }
  expect(chatTyped("linear-parts", "wechat")).toEqual({ lineId: "", wechatId: "linear-parts" });
});

it("opens what is plainly an address, and says the rest as it was typed", () => {
  const ways = (phone: string, email = "") => waysOf({ phone, email, lineId: "", wechatId: "" });

  expect(ways("02-000-0001 ext 12")).toEqual([
    { kind: "phone", text: "02-000-0001 ext 12", href: "tel:020000001" },
  ]);
  expect(ways("ask for Ploy, or LINE")).toEqual([{ kind: "typed", text: "ask for Ploy, or LINE" }]);
  expect(ways("", "two@sample.example, one@sample.example")[0].href).toBeUndefined();
});
