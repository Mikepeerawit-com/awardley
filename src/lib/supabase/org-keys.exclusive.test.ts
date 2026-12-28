import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import postgres from "postgres";
import { describe, expect, it } from "vitest";

import { reportUnlessRoutine } from "@/test/postgres-notices";

/**
 * What the migration for #226 does on a database that already holds a mismatched row.
 *
 * It must refuse, say where, and leave the row as it found it. Which Org the row really
 * belongs to is a person's call. Once the keys are on, nothing can write such a row, so
 * the only way to see the refusal is to take a key off, write one, and run the real file
 * again (ADR-0016).
 *
 * It all happens in one transaction that is always rolled back, so a killed worker leaves
 * nothing behind. It is an exclusive suite because dropping a key locks both tables for
 * everybody until then.
 */

const migration = readFileSync(
  fileURLToPath(
    new URL(
      "../../../supabase/migrations/20261226120000_a_child_row_belongs_to_its_parents_org.sql",
      import.meta.url,
    ),
  ),
  "utf8",
);

const run = crypto.randomUUID().slice(0, 8);

class RollBack extends Error {}

describe("the migration that ties a child row to its parent's Org", () => {
  it("fails on a row that does not fit, names it, and changes nothing", async () => {
    const sql = postgres(process.env.SUPABASE_DB_URL!, {
      max: 1,
      onnotice: reportUnlessRoutine,
    });

    let refusal: unknown;
    let rowAfter: unknown;

    try {
      await sql
        .begin(async (tx) => {
          const [ours] = await tx`insert into orgs (name) values (${`Ours ${run}`}) returning id`;
          const [theirs] = await tx`insert into orgs (name) values (${`Theirs ${run}`}) returning id`;
          const userId = crypto.randomUUID();

          await tx`insert into auth.users (id, email) values (${userId}, ${`keys-${run}@example.test`})`;
          await tx`
            insert into users (id, name, email)
            values (${userId}, 'Keys fixture', ${`keys-${run}@example.test`})
          `;
          await tx`insert into memberships (user_id, org_id) values (${userId}, ${theirs.id})`;

          const [tender] = await tx`
            insert into tenders (
              org_id, reference, client_name, title, date_received,
              internal_quote_deadline, client_submission_deadline, owner_user_id
            ) values (
              ${theirs.id}, ${`K-${run}`}, 'Bangkok General', 'Gloves', '2026-08-01',
              '2026-08-10', '2026-08-17', ${userId}
            ) returning id
          `;

          await tx`alter table tender_items drop constraint tender_items_tender_id_fkey`;

          const [item] = await tx`
            insert into tender_items (org_id, tender_id, product_name, quantity, unit, ordinal)
            values (${ours.id}, ${tender.id}, 'Nitrile gloves', 500, 'box', 0)
            returning id
          `;

          // A savepoint, so the refusal undoes the migration and not the fixture, and the
          // row can still be looked at afterwards.
          refusal = await tx
            .savepoint((attempt) => attempt.unsafe(migration))
            .then(() => null, (error: unknown) => error);

          [rowAfter] = await tx`
            select org_id = ${ours.id} and tender_id = ${tender.id} as untouched
            from tender_items where id = ${item.id}
          `;

          throw new RollBack();
        })
        .catch((error: unknown) => {
          if (!(error instanceof RollBack)) throw error;
        });

      expect(refusal).toMatchObject({ code: "23503" });
      expect((refusal as Error).message).toContain(
        "tender_items.tender_id: 1 row(s) with no match in tenders",
      );
      expect(rowAfter).toEqual({ untouched: true });

      const [key] = await sql`
        select 1 as present from pg_constraint where conname = 'tender_items_tender_id_fkey'
      `;

      expect(key).toEqual({ present: 1 });
    } finally {
      await sql.end();
    }
  });
});
