import { inflateSync } from "node:zlib";

/**
 * What a PDF that PDFKit made says, page by page, read back through the fonts' own tables. Each
 * piece that was put down on its own is a line. Thai is as Unicode takes it apart (NFKC).
 */
export function pdfPages(bytes: Uint8Array): string[] {
  const file = Buffer.from(bytes).toString("latin1");
  const objects = new Map<string, string>();

  for (const [, id, body] of file.matchAll(/(?:^|\n)(\d+) 0 obj\n([\s\S]*?)\nendobj/g)) {
    objects.set(id, body);
  }

  const streamOf = (id: string) => {
    const body = objects.get(id)!;
    const start = body.indexOf("stream\n") + "stream\n".length;
    const raw = Buffer.from(body.slice(start, body.lastIndexOf("\nendstream")), "latin1");

    return body.includes("/FlateDecode")
      ? inflateSync(raw).toString("latin1")
      : raw.toString("latin1");
  };
  const refIn = (text: string, name: string) =>
    new RegExp(`/${name} (\\d+) 0 R`).exec(text)![1];
  const pages = [...objects.values()].find((body) => /\/Type \/Pages\b/.test(body))!;

  return [.../\/Kids \[([^\]]*)\]/.exec(pages)![1].matchAll(/(\d+) 0 R/g)].map(([, id]) => {
    const page = objects.get(id)!;
    const resources = objects.get(refIn(page, "Resources"))!;
    const fonts = new Map(
      [...resources.matchAll(/\/(F\d+) (\d+) 0 R/g)].map(([, name, font]) => [
        name,
        lettersOf(streamOf(refIn(objects.get(font)!, "ToUnicode"))),
      ]),
    );

    return [...streamOf(refIn(page, "Contents")).matchAll(/BT\n([\s\S]*?)\nET/g)]
      .map(([, text]) => {
        const letters = fonts.get(/\/(F\d+) /.exec(text)![1])!;

        return [...text.matchAll(/<([0-9a-f]+)>/g)]
          .flatMap(([, codes]) => codes.match(/.{4}/g)!)
          .map((code) => letters[parseInt(code, 16)] ?? "\ufffd")
          .join("");
      })
      .join("\n")
      .normalize("NFKC");
  });
}

/** The letters of a font by their number in the file. */
function lettersOf(table: string): string[] {
  return [...table.matchAll(/\[([^\]]*)\]/g)].flatMap(([, list]) =>
    [...list.matchAll(/<([0-9a-f ]*)>/g)].map(([, codes]) =>
      (codes.replaceAll(" ", "").match(/.{4}/g) ?? [])
        .map((code) => String.fromCharCode(parseInt(code, 16)))
        .join(""),
    ),
  );
}
