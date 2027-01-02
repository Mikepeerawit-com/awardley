/** The draft a page was filled in from, as of when. Null before the first save, which numbers it. */
export type KnownDraft = { id: string; version: number } | null;
