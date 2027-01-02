import { afterAll, afterEach, beforeAll, expect, it, vi } from "vitest";

import { createServiceClient } from "@/lib/supabase/service-client";
import { damaged, jpeg, noRow, png, white } from "@/test/pictures";
import { quotationOrg, type QuotationOrg } from "@/test/quotation-org";

import { keepPaperPicture } from "./keep-picture";
import { plainPicture } from "./plain-picture";

/** A plain copy of a picture takes the place of the one before, if all of it can be read. */

const service = createServiceClient();
const bucket = service.storage.from("papers");
let its: QuotationOrg;

beforeAll(async () => {
  its = await quotationOrg();
});
afterEach(() => vi.restoreAllMocks());
afterAll(async () => {
  if (!its) return;

  const folder = `${its.orgId}/logo`;
  const { data } = await bucket.list(folder);

  if (data?.length) await bucket.remove(data.map(({ name }) => `${folder}/${name}`));
  await its.clean();
});

async function keep(
  bytes: Buffer,
  type: "png" | "jpg",
  contentType = type === "png" ? "image/png" : "image/jpeg",
) {
  const storagePath = `${its.orgId}/logo/${crypto.randomUUID()}.${type}`;
  const { error } = await bucket.upload(storagePath, bytes, { contentType });

  expect(error).toBeNull();

  return {
    storagePath,
    answer: await keepPaperPicture({ kind: "logo", storagePath }, its.owner),
  };
}

async function logoNow() {
  const { data } = await service
    .from("org_paper_details")
    .select("logo_path")
    .eq("org_id", its.orgId)
    .single();

  return data!.logo_path!;
}

it("keeps a plain copy, and neither the upload nor the one before", async () => {
  const first = await keep(png(white), "png");
  const before = await logoNow();
  const second = await keep(jpeg, "jpg");
  const now = await logoNow();

  try {
    expect([first.answer, second.answer]).toEqual([{ ok: true }, { ok: true }]);
    for (const gone of [first.storagePath, before, second.storagePath]) {
      expect((await bucket.download(gone)).data).toBeNull();
    }
    expect(now).toMatch(/\.png$/);
    expect((await bucket.info(now)).data!.contentType).toBe("image/png");
    expect(Buffer.from(await (await bucket.download(now)).data!.arrayBuffer())).toEqual(
      await plainPicture(jpeg),
    );
  } finally {
    await bucket.remove([now]);
  }
});

it("leaves the logo that is there when the new one can't be read", async () => {
  const good = await keep(png(white), "png");

  const kept = await logoNow();

  expect(good.answer).toEqual({ ok: true });

  try {
    for (const [bytes, type] of [
      // As from an upload that stopped.
      [png(white.subarray(0, 5)), "png"],
      [Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 4, 1, 1]), "jpg"],
      [Buffer.from("no picture"), "jpg"],
      [noRow, "png"],
      [damaged.otherColour, "jpg"],
      [damaged.swapped, "jpg"],
      [damaged.otherPart, "jpg"],
    ] as const) {
      const bad = await keep(bytes, type);

      expect(bad.answer).toEqual({ ok: false, reason: "unreadable" });
      expect((await bucket.download(bad.storagePath)).data).toBeNull();
    }

    expect(await logoNow()).toBe(kept);
    expect((await bucket.download(kept)).data).not.toBeNull();
  } finally {
    await bucket.remove([kept]);
  }
});

/** Storage's two ways of not removing a file, for the first `times` that it is asked to. */
const notRemoved = {
  "with an error": () => Response.json({ message: "no" }, { status: 500 }),
  "without a word": () => Response.json([]),
};

function failToRemove(answer: () => Response, times: number, isMade = false) {
  const real = globalThis.fetch;
  let asked = 0;

  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const isRemoval = init?.method === "DELETE" && String(input).endsWith("/object/papers");

    if (!isRemoval || (asked += 1) > times) return real(input, init);
    if (isMade) await real(input, init);

    return answer();
  });
}

const cases = (["with an error", "without a word"] as const).flatMap((how) => [
  { how, what: "a good file", bytes: jpeg, type: "jpg" as const, once: { ok: true } },
  {
    how,
    what: "a damaged file",
    bytes: damaged.swapped,
    type: "jpg" as const,
    once: { ok: false, reason: "unreadable" },
  },
]);

it.each(cases)("removes $what at the second try, after one $how", async (each) => {
  failToRemove(notRemoved[each.how], 1);

  const { answer, storagePath } = await keep(each.bytes, each.type);

  vi.restoreAllMocks();
  expect(answer).toEqual(each.once);
  expect((await bucket.download(storagePath)).data).toBeNull();
});

it("goes on when a removal was made, and only its answer was lost", async () => {
  failToRemove(notRemoved["with an error"], 1, true);

  expect((await keep(jpeg, "jpg")).answer).toEqual({ ok: true });
});

it.each([
  ...cases,
  {
    how: "with an error" as const,
    what: "a file of another type",
    bytes: png(white),
    type: "jpg" as const,
    contentType: "image/png",
  },
])("replaces nothing while $what can't be removed, $how", async (each) => {
  await keep(png(white), "png");

  const before = await logoNow();
  const folder = `${its.orgId}/logo`;
  const filesBefore = (await bucket.list(folder)).data!.map(({ name }) => name);

  failToRemove(notRemoved[each.how], Infinity);

  const { answer, storagePath } = await keep(
    each.bytes,
    each.type,
    "contentType" in each ? each.contentType : undefined,
  );

  vi.restoreAllMocks();

  const filesNow = (await bucket.list(folder)).data!.map(({ name }) => `${folder}/${name}`);

  await bucket.remove([storagePath]);
  expect(answer).toEqual({ ok: false, reason: "failed" });
  expect(await logoNow()).toBe(before);
  // What was there and the upload, and no copy of it.
  expect(filesNow.sort()).toEqual(
    [...filesBefore.map((name) => `${folder}/${name}`), storagePath].sort(),
  );
  expect(filesNow).toContain(before);
});
