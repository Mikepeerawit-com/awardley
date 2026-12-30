import type { Member } from "@/lib/org/members";

/**
 * What a list calls each colleague: their first name, as the drawings have it (ADR-0045).
 *
 * The whole name where two share a first one, because a list that says "Anan" of two people
 * has named neither, and where the name is not written with spaces, as a Chinese one is not.
 */
export function shortNames(members: Pick<Member, "id" | "name">[]): Map<string, string> {
  const first = (name: string) => name.trim().split(/\s+/)[0];
  const shared = new Map<string, number>();

  for (const { name } of members) {
    const key = first(name).toLocaleLowerCase();

    shared.set(key, (shared.get(key) ?? 0) + 1);
  }

  return new Map(
    members.map(({ id, name }) => [
      id,
      shared.get(first(name).toLocaleLowerCase()) === 1 ? first(name) : name.trim(),
    ]),
  );
}
