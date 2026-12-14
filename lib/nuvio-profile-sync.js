import { randomUUID } from "node:crypto";
import { NuvioError, watchedKey } from "./nuvio-account.js";
import { buildBatchPlan, fingerprint, mediaState } from "./nuvio-batch-plan.js";

const TTL = 10 * 60 * 1000;
const stale = () => new NuvioError("New activity or settings changed this preview. Create a fresh preview; newer changes take priority.");
function episodeDetails(row) {
  return [...(row.push ?? []).map(item => ({ ...item, label: "Mark watched" })),
    ...(row.remove ?? []).map(item => ({ ...item, label: "Mark unwatched" }))].map(item => item.content_type === "movie"
    ? `${item.label}: movie` : item.episode == null ? "Remove series summary; the badge will refresh from episode marks."
      : `${item.label}: season ${item.season}, episode ${item.episode}`);
}
function safeResume(previous, next) {
  const remaining = previous.rows.slice(previous.next);
  const operations = new Set(remaining.flatMap(row => [
    ...(row.push ?? []).map(item => `${row.mediaId}:push:${watchedKey(item)}`),
    ...(row.remove ?? []).map(item => `${row.mediaId}:remove:${watchedKey(item)}`),
  ]));
  return next.rows.every(row => row.change
    ? remaining.some(old => old.change?.mediaId === row.change.mediaId && old.change.progress === row.change.progress && old.change.status === row.change.status)
    : (row.push ?? []).every(item => operations.has(`${row.mediaId}:push:${watchedKey(item)}`))
      && (row.remove ?? []).every(item => operations.has(`${row.mediaId}:remove:${watchedKey(item)}`)));
}
export function nuvioPublicState(state, available = true) {
  return { available, connected: !!state.session, selected: state.profile,
    profiles: state.profiles ?? [], pending: state.flow ? { url: state.flow.url, code: state.flow.userCode,
      expiresAt: state.flow.expiresAt, interval: state.flow.interval } : null,
    preview: state.preview ? { id: state.preview.id, direction: state.preview.direction, reductions: state.preview.reductions,
      expiresAt: state.preview.expiresAt, rows: state.preview.rows.map(row => ({ title: row.title, description: row.description,
        details: episodeDetails(row), outcome: row.outcome })),
      skipped: state.preview.skipped, skippedCount: state.preview.skippedCount, next: state.preview.next,
      resumeSafe: state.preview.resumeSafe } : null };
}

export async function handleNuvioSync({ id, sessionSignature, action, form, store, client, aniList, loadMappings }) {
  if (!client || !store.getNuvio || !store.updateNuvio) throw new NuvioError("Nuvio linking is unavailable on this instance.", 503);
  const record = await store.getNuvio(id);
  let state = record?.encrypted ? client.open(id, record.encrypted) : {};
  if (action === "status") return nuvioPublicState(state);
  if (record?.busyUntil > Date.now()) throw new NuvioError("Another Nuvio request is running. Try again shortly.");
  let revision = randomUUID();
  if (!await store.updateNuvio(id, record?.revision ?? null, { ...record, revision, busyUntil: Date.now() + 120000 })) throw stale();
  async function checkpoint() {
    const next = randomUUID();
    if (!await store.updateNuvio(id, revision, { revision: next, busyUntil: Date.now() + 120000, encrypted: client.seal(id, state) })) throw stale();
    revision = next;
  }
  let release;
  try {
    if (action === "connect") {
      if (form.get("consent") !== "yes") throw new NuvioError("Confirm Nuvio account access before connecting.", 400);
      if (state.session) throw new NuvioError("Disconnect the current Nuvio account before connecting another.");
      state = { flow: { ...await client.start(), owner: sessionSignature } };
    } else if (action === "poll") {
      if (!state.flow || state.flow.owner !== sessionSignature) throw new NuvioError("Start Nuvio sign-in in this browser session.");
      const tokens = await client.poll(state.flow);
      if (tokens) {
        state = { session: tokens };
        await checkpoint(); // Persist rotated/exchanged tokens before any later read can fail.
        state.profiles = await client.profiles(tokens);
      }
    } else if (action === "disconnect") {
      let error;
      try { await client.disconnect(state.session); } catch { error = true; }
      state = {};
      if (error) throw new NuvioError("Connection removed from AniBloom. Nuvio could not confirm sign-out; revoke the AniBloom session in Nuvio if needed.");
    } else {
      if (!state.session) throw new NuvioError("Connect Nuvio first.");
      state.session = await client.refresh(state.session);
      await checkpoint();
      if (action === "profiles") state.profiles = await client.profiles(state.session);
      else if (action === "select") {
        state.profiles = await client.profiles(state.session);
        const profile = state.profiles.find(row => row.index === Number(form.get("profile")));
        if (!profile || profile.locked) throw new NuvioError("Choose an unlocked Nuvio profile. PIN-protected profiles are not supported.");
        state.profile = profile; delete state.preview;
      } else if (action === "preview" || action === "apply") {
        if (!state.profile) throw new NuvioError("Choose a Nuvio profile first.");
        const selected = (await client.profiles(state.session)).find(profile => profile.index === state.profile.index);
        if (!selected || selected.locked) throw new NuvioError("This Nuvio profile changed or is PIN protected. Choose an unlocked profile again.");
        const connection = await store.getAniList(id);
        if (!aniList || !connection?.encryptedToken || connection.expiresAt <= Date.now()) throw new NuvioError("Connect AniList before syncing.");
        if (action === "preview") {
          const direction = form.get("direction");
          if (!["nuvio-to-anilist", "anilist-to-nuvio"].includes(direction)) throw new NuvioError("Choose a sync direction.", 400);
          const resume = form.get("resume");
          const previous = state.preview;
          if (resume && (!previous || previous.id !== resume || previous.direction !== direction
            || previous.reductions !== (form.get("reductions") === "yes") || previous.connectionRevision !== connection.revision)) throw stale();
          const baseline = fingerprint({ revision: connection.revision, sequence: connection.tracker?.sequence ?? 0,
            version: connection.tracker?.version ?? "" });
          const history = await client.snapshot(state.session, state.profile.index);
          const library = await aniList.trackingLibrary(id, connection);
          const mappings = await loadMappings();
          const plan = await buildBatchPlan({ direction, reductions: form.get("reductions") === "yes", history: history.rows,
            library, mappings, loadMedia: ids => aniList.trackingMedia(id, connection, ids) });
          if (resume) plan.resumeSafe = safeResume(previous, plan);
          if (Buffer.byteLength(JSON.stringify(plan)) > 2_000_000) {
            throw new NuvioError("This preview exceeds the safe storage limit. No batch changes were applied.");
          }
          const current = await store.getAniList(id);
          if (fingerprint({ revision: current?.revision, sequence: current?.tracker?.sequence ?? 0,
            version: current?.tracker?.version ?? "" }) !== baseline
            || await client.cursor(state.session, state.profile.index) !== history.cursor) throw stale();
          state.preview = { ...plan, id: randomUUID(), direction, reductions: form.get("reductions") === "yes",
            expiresAt: Date.now() + TTL, connectionRevision: connection.revision,
            trackerSequence: connection.tracker?.sequence ?? 0, trackerVersion: connection.tracker?.version ?? "",
            cursor: history.cursor, next: 0, profile: state.profile.index };
        } else {
          const plan = state.preview;
          if (!plan || plan.id !== form.get("preview") || plan.expiresAt <= Date.now() || plan.profile !== state.profile.index
            || plan.connectionRevision !== connection.revision) throw stale();
          if (plan.reductions && form.get("confirmReductions") !== "yes") {
            throw new NuvioError("Confirm the previewed progress reductions before applying.", 400);
          }
          const row = plan.rows[plan.next];
          if (!row) return nuvioPublicState(state);
          if ((connection.tracker?.sequence ?? 0) !== plan.trackerSequence
            || (connection.tracker?.version ?? "") !== plan.trackerVersion || connection.tracker?.lease?.until > Date.now()) throw stale();
          const owner = randomUUID(), reserved = plan.trackerSequence + 1;
          const leased = { ...connection, tracker: { items: [], pending: [], ...connection.tracker,
            sequence: reserved, version: randomUUID(), lease: { owner, until: Date.now() + 90000 } } };
          if (!await store.updateAniList(id, connection.revision, leased, plan.trackerVersion)) throw stale();
          let attempted = false;
          release = async () => {
            for (let tries = 0; tries < 12; tries++) {
              const current = await store.getAniList(id);
              if (current?.revision !== connection.revision || current.tracker?.lease?.owner !== owner) return;
              const tracker = { ...current.tracker, version: randomUUID() };
              delete tracker.lease;
              if (attempted) {
                tracker.journal = [...(tracker.journal ?? []), { eventId: randomUUID(), sequence: reserved,
                  media: `anilist:${row.mediaId}`, type: row.before.format === "MOVIE" ? "movie" : "series", action: "watched",
                  at: Date.now(), batch: true, targets: [{ id: row.mediaId }] }].sort((a, b) => a.sequence - b.sequence).slice(-500);
              }
              const next = { ...current, tracker, ...(attempted && { listCacheRevision: randomUUID() }) };
              if (await store.updateAniList(id, current.revision, next, current.tracker.version)) {
                plan.trackerSequence = tracker.sequence;
                plan.trackerVersion = tracker.version;
                // A concurrent callback invalidates the remaining batch even if
                // this row completed. Never advance its preview boundary past it.
                if (tracker.sequence !== reserved) plan.expiresAt = 0;
                return;
              }
            }
            throw stale();
          };
          try {
            const source = (await aniList.trackingMedia(id, connection, [row.mediaId]))[0];
            if (fingerprint(mediaState(source)) !== fingerprint(row.before)) throw stale();
            if (await client.cursor(state.session, state.profile.index) !== plan.cursor) throw stale();
            const latest = await store.getAniList(id);
            if (latest?.revision !== connection.revision || latest.tracker?.lease?.owner !== owner
              || latest.tracker.lease.until <= Date.now() || latest.tracker.sequence !== reserved
              || latest.tracker.version !== leased.tracker.version) throw stale();
            // A failed/ambiguous upstream write is never replayed automatically.
            // Expire first, restore only after confirmed readback and checkpoint.
            const expires = plan.expiresAt;
            plan.expiresAt = 0;
            await checkpoint();
            attempted = true;
            if (plan.direction === "nuvio-to-anilist") {
              await aniList.saveTrackingEntry(id, latest, row.change, { batch: true });
              const saved = (await aniList.trackingMedia(id, latest, [row.mediaId]))[0];
              if (saved?.mediaListEntry?.status !== row.change.status || saved.mediaListEntry.progress !== row.change.progress) throw stale();
              // Other rows are independent titles; same-title reverse chunks
              // retain the unchanged AniList source fingerprint.
            } else {
              if (row.remove.length) await client.remove(state.session, state.profile.index, row.remove);
              if (row.push.length) await client.push(state.session, state.profile.index, row.push);
              const saved = await client.snapshot(state.session, state.profile.index);
              const keys = new Set(saved.rows.map(watchedKey));
              if (row.push.some(item => !keys.has(watchedKey(item))) || row.remove.some(item => keys.has(watchedKey(item)))) throw stale();
              // Verify that only our mutations occurred across the cursor change.
              const delta = await client.delta(state.session, state.profile.index, plan.cursor);
              const expected = new Map([...row.remove.map(item => [watchedKey(item), "delete"]), ...row.push.map(item => [watchedKey(item), "upsert"])]);
              if (delta.length !== expected.size || delta.some(item => expected.get(watchedKey(item)) !== item.operation)
                || (delta.at(-1)?.event_id ?? plan.cursor) !== saved.cursor) throw stale();
              plan.cursor = saved.cursor;
            }
            row.outcome = "Applied and verified"; plan.next++; plan.expiresAt = expires;
          } finally { await release(); release = null; }
        }
      } else throw new NuvioError("Unknown Nuvio action.", 400);
    }
    return nuvioPublicState(state);
  } finally {
    if (release) await release();
    await store.updateNuvio(id, revision, { revision: randomUUID(), busyUntil: 0, encrypted: client.seal(id, state) });
  }
}
