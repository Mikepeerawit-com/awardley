import { StorageClient } from "@supabase/storage-js";

/**
 * A Supabase client for Storage and nothing else — the one client this codebase builds
 * for the browser.
 *
 * **Only the Storage part of the library, because every screen that can upload sends this to
 * the browser.** The whole of `supabase-js` brings sign-in, live updates and table reads
 * along, which was about 47 kB on those screens for nothing.
 *
 * It holds no session, and that is the point. There is no sign-in in it, so nothing is
 * written to `localStorage`, which is the storage class WebKit's Tracking Prevention
 * deletes after seven idle days and the whole reason this app's session lives in a
 * server-set cookie instead. Nothing here authenticates as anybody: a signed upload URL
 * carries its own token, minted server-side against the caller's real session, and that
 * token is the entire authorisation for the one request this client makes.
 *
 * It lives in `src/lib/supabase/` because that is where clients get built.
 *
 * Used for `uploadToSignedUrl()` only. Reads never come through it: they are signed URLs
 * the browser shows or opens itself, which needs no client at all.
 *
 * The two variables are read as literals rather than through `requiredEnv`, because only
 * a literal `process.env.NEXT_PUBLIC_…` is inlined into the client bundle — a dynamic
 * lookup compiles to `undefined` in the browser.
 */
export function createStorageClient(): { storage: StorageClient } {
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "";
  // A setting typed with a space or a slash at its end works everywhere else, so it does here.
  const url = (process.env.NEXT_PUBLIC_SUPABASE_URL ?? "").trim().replace(/\/+$/, "");

  return {
    storage: new StorageClient(`${url}/storage/v1`, {
      apikey: key,
      Authorization: `Bearer ${key}`,
    }),
  };
}
