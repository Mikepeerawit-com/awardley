import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import ts from "typescript";
import { describe, expect, it } from "vitest";

/**
 * No app code may name one of the seven columns no member's session may read
 * (ADR-0044): not to read it, not to filter by it and not to sort by it.
 *
 * supabase-js takes all three as strings, so any string that names one is refused. Writing
 * one is a key in an object, and so is the answer of the functions that may tell a reader,
 * so neither is.
 */

const hidden =
  /\b(selected_quote_id|landed_cost_per_unit|landed_cost_confirmed_at|selling_price_per_unit|ruled_out_by_user_id|ruled_out_at|ruled_out_note)\b/;

/** Read as the service role, and show nobody a price. */
const asServiceRole = [
  "src/lib/quotes/standing-decision.ts",
  "src/lib/tenders/outcome-news.ts",
];

/** The `*` that asks a spreadsheet's XML for a tag in any namespace, and no database. */
const isXmlNamespace = ({ parent }: ts.Node) =>
  ts.isCallExpression(parent) &&
  ts.isPropertyAccessExpression(parent.expression) &&
  parent.expression.name.text === "getElementsByTagNameNS";

function readsIn(path: string, source: string): string[] {
  const file = ts.createSourceFile(
    path,
    source,
    ts.ScriptTarget.Latest,
    true,
    path.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );
  const found: string[] = [];
  const report = (node: ts.Node) => {
    const { line } = file.getLineAndCharacterOfPosition(node.getStart());

    found.push(`${path}:${line + 1} ${node.getText().slice(0, 80)}`);
  };

  const visit = (node: ts.Node) => {
    const isText = ts.isStringLiteralLike(node) || ts.isTemplateHead(node) ||
      ts.isTemplateMiddleOrTemplateTail(node);

    // `*` on its own is every column, and so is an embed's `quotes(*)`.
    if (isText && !isXmlNamespace(node) && (hidden.test(node.text) || /^\s*\*\s*(,|$)|[(,]\s*\*\s*[,)]/.test(node.text))) {
      report(node);
    }

    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
      const [first] = node.arguments;
      const name = node.expression.name.text;

      // A bare `.select()` is `*` too, and `.match({ … })` filters by its keys.
      if (name === "select" && first === undefined) report(node);
      if (name === "match" && first && hidden.test(first.getText())) report(node);
    }

    ts.forEachChild(node, visit);
  };

  visit(file);

  return found;
}

const appFiles = readdirSync("src", { recursive: true, encoding: "utf8" })
  .map((name) => join("src", name))
  .filter((name) => /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name))
  // Neither is shipped: the tests' own helpers, and the walk-throughs.
  .filter((name) => !name.startsWith(join("src", "test")))
  .filter((name) => !name.startsWith(join("src", "journeys")));

describe("the columns no member's session may read", () => {
  it("are named by no read, filter or sort in the app", () => {
    expect(appFiles.length).toBeGreaterThan(100);
    expect(
      appFiles
        .filter((path) => !asServiceRole.includes(path))
        .flatMap((path) => readsIn(path, readFileSync(path, "utf8"))),
    ).toEqual([]);
  });

  it.each(asServiceRole)("are read in %s by the service role and nobody's session", (path) => {
    const source = readFileSync(path, "utf8");

    expect(readsIn(path, source)).not.toEqual([]);
    expect(source).toContain("createServiceClient()");
    expect(source).not.toMatch(/createSessionClient|createStorageClient|createClient\(/);
  });

  it.each([
    'db.from("tender_items").select("id, selected_quote_id")',
    "db.from('tender_items').select(`${some}, landed_cost_per_unit, ${more}`)",
    'db.from("tender_items").select("id").gt("selling_price_per_unit", 5)',
    'db.from("quotes").select("id").order("ruled_out_at")',
    'db.from("quotes").select("id").match({ ruled_out_note: "x" })',
    'db.from("quotes").select("*")',
    'db.from("tenders").select("id, quotes(*)")',
    'db.from("quotes").update({}).select()',
  ])("would be caught in %s", (source) => {
    expect(readsIn("example.ts", source)).toHaveLength(1);
  });

  it("are not what an XML tag in any namespace asks for", () => {
    expect(readsIn("example.ts", 'sheet.getElementsByTagNameNS("*", "row")')).toEqual([]);
  });

  it("may still be written, with only the id asked back", () => {
    const write = 'db.from("quotes").update({ ruled_out_note: null }).eq("id", x).select("id")';

    expect(readsIn("example.ts", write)).toEqual([]);
  });
});
