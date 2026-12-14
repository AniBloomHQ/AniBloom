import { timingSafeEqual } from "node:crypto";
import { BASE_URL } from "./config.js";
import { createHostedProfileStore } from "../lib/addon-profile-store.js";
import { createAniListClient } from "../lib/anilist-profile.js";
import { loadTrackingMappings } from "../lib/anibridge-mapping.js";
import { createTrackerRetryRunner } from "../lib/tracker-retries.js";

export function createTrackerRetriesHandler({ run, secret = () => process.env.CRON_SECRET }) {
  return async request => {
    const headers = { "Cache-Control": "no-store" };
    if (request.method !== "GET") return new Response(null, { status: 405, headers: { ...headers, Allow: "GET" } });
    const expected = secret();
    const provided = request.headers.get("authorization") ?? "";
    const authorization = "Bearer " + expected;
    if (!expected || Buffer.byteLength(provided) !== Buffer.byteLength(authorization)
      || !timingSafeEqual(Buffer.from(provided), Buffer.from(authorization))) {
      return new Response(null, { status: 401, headers });
    }
    try { return Response.json(await run(), { headers }); }
    catch { return Response.json({ error: "Tracking retries temporarily unavailable." }, { status: 503, headers }); }
  };
}

const run = createTrackerRetryRunner({ store: createHostedProfileStore(), aniList: createAniListClient({ origin: BASE_URL }),
  loadMappings: loadTrackingMappings });
export const maxDuration = 60;
export default { fetch: createTrackerRetriesHandler({ run }) };
