import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import postgres from "postgres";
import { describe, expect, it } from "vitest";

import { reportUnlessRoutine } from "@/test/postgres-notices";

/**
 * A migration that locks a table people are using gives up after three seconds, and puts
 * the session's own limits back when it is through.
 *
 * Every transaction here is rolled back. It is an exclusive suite because each run of a
 * migration locks its table for everybody until then.
 */

const migrations = [
  {
    file: "20261226000000_an_item_carries_the_clients_own_codes.sql",
    busy: "tender_items",
    // The schema as the file expects to find it.
    makeRoom: "select 1",
    undo: "alter table tender_items drop column material_code, drop column client_request_number",
  },
  {
    file: "20261227000000_an_organisation_sends_so_many_invites_a_day.sql",
    busy: "orgs",
    makeRoom: "alter table invite_sends rename to invite_sends_before",
    undo: "drop table invite_sends",
  },
  {
    file: "20261229020000_the_owner_records_the_outcome.sql",
    busy: "tenders",
    makeRoom:
      "alter function guard_outcome() rename to guard_outcome_before; " +
      "alter function keep_item_id() rename to keep_item_id_before",
    undo: "drop function guard_outcome(), keep_item_id() cascade",
  },
  {
    file: "20261229040000_an_unconfirmed_cost_follows_its_price.sql",
    busy: "tender_items",
    makeRoom: "select 1",
    undo: `drop trigger tender_items_landed_cost_follows on tender_items;
      drop trigger tender_items_landed_cost_follows_unit on tender_items;
      drop trigger quotes_landed_cost_follows on quotes`,
  },
  {
    file: "20270101020000_a_member_reads_their_list_in_a_chat.sql",
    busy: "memberships",
    makeRoom:
      "create schema before_chat_links; " +
      "alter table chat_links set schema before_chat_links; " +
      "alter table chat_link_codes set schema before_chat_links; " +
      "alter function redeem_chat_link_code set schema before_chat_links; " +
      "alter function find_chat_reader set schema before_chat_links",
    undo:
      "drop function redeem_chat_link_code, find_chat_reader; " +
      "drop table chat_links, chat_link_codes",
  },
  {
    file: "20270101030000_a_connection_has_a_secret_of_its_own.sql",
    busy: "chat_links",
    makeRoom: "select 1",
    // The two functions it takes the place of are there again, under what they were called with.
    undo: `drop function redeem_chat_link_code, find_chat_reader, count_chat_call;
      drop table chat_calls;
      alter table chat_links drop column secret_hash;
      create function redeem_chat_link_code(text, text, text, uuid[], timestamptz)
        returns void language sql as '';
      create function find_chat_reader(text, text, uuid[]) returns void language sql as ''`,
  },
];

const read = (file: string) =>
  readFileSync(
    fileURLToPath(new URL(`../../../supabase/migrations/${file}`, import.meta.url)),
    "utf8",
  );

class RollBack extends Error {}

const rolledBack = (error: unknown) => {
  if (!(error instanceof RollBack)) throw error;
};

describe.each(migrations)("$file", ({ file, busy, makeRoom, undo }) => {
  const connect = () =>
    postgres(process.env.SUPABASE_DB_URL!, { max: 1, onnotice: reportUnlessRoutine });

  it("gives up on a table somebody is writing to", async () => {
    const writer = connect();
    const migrator = connect();
    let refusal: unknown;

    try {
      await writer
        .begin(async (held) => {
          await held.unsafe(`lock table ${busy} in row exclusive mode`);
          refusal = await migrator
            .begin(async (tx) => {
              await tx.unsafe(makeRoom);
              // Ends the wait of a file with no limit of its own, under another code.
              await tx.unsafe("set local statement_timeout = '8s'");
              await tx.unsafe(read(file));
              throw new RollBack();
            })
            .catch((error: unknown) => error);

          throw new RollBack();
        })
        .catch(rolledBack);

      // lock_not_available
      expect(refusal).toMatchObject({ code: "55P03" });
    } finally {
      await Promise.all([writer.end(), migrator.end()]);
    }
  }, 20_000);

  it("limits the wait to three seconds, and then puts the old limits back", async () => {
    const sql = connect();
    let after: unknown;

    try {
      await sql
        .begin(async (tx) => {
          await tx.unsafe(undo);
          await tx.unsafe("set lock_timeout = '7s'; set statement_timeout = '11s'");
          await tx.unsafe(read(file));
          [after] = await tx`
            select current_setting('lock_timeout') as lock_timeout,
              current_setting('statement_timeout') as statement_timeout
          `;
          throw new RollBack();
        })
        .catch(rolledBack);

      expect(read(file)).toContain("set lock_timeout = '3s';");
      expect(after).toEqual({ lock_timeout: "7s", statement_timeout: "11s" });
    } finally {
      await sql.end();
    }
  });
});
