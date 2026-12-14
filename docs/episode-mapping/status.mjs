// Read-only. The two Markdown files remain usable without this helper.
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

function sections(text, marker) {
  return text.replace(/^```[^\n]*\n[\s\S]*?^```\s*$/gm, "")
    .split(new RegExp("^" + marker + " ", "m")).slice(1).map(section => section.trim());
}

export function status(tasks, progress) {
  const cards = new Map();
  for (const card of sections(tasks, "###")) {
    const [heading, needs] = card.split("\n");
    const id = heading.match(/^M\d\d(?= )/)?.[0];
    if (!id || cards.has(id) || !/^Needs (none|M\d\d(?: M\d\d)*)$/.test(needs))
      throw Error("Check the work card heading and Needs line for " + heading);
    const deps = needs === "Needs none" ? [] : needs.split(" ").slice(1);
    if (deps.some(dep => !cards.has(dep))) throw Error("Missing or out-of-order prerequisite of " + id);
    cards.set(id, { id, card, deps, state: "pending" });
  }
  const parts = progress.split("<!-- Append new checkpoint sections below. -->");
  if (!cards.size || parts.length !== 2)
    throw Error("Missing cards or progress log. Check for partial edits.");

  const log = parts[1].trim();
  if (log && !log.startsWith("## ")) throw Error("Incomplete first checkpoint in progress.md.");
  for (const entry of sections(log, "##")) {
    const [heading, ...lines] = entry.split("\n");
    const [, id, state] = /^(M\d\d) (active|blocked|verified|reopen)$/.exec(heading) ?? [];
    const item = cards.get(id);
    const fields = ["Context", "Work", "Evidence", "Risk", "Next"];
    if (!item || lines.pop() !== "<!-- end -->" || lines.length !== fields.length || fields.some((field, i) =>
      !lines[i].startsWith("- " + field + " — ") || !lines[i].split(" — ").slice(1).join("").trim()))
      throw Error("Incomplete or invalid checkpoint near " + heading + ". Reconcile with files before proceeding.");
    if (state === "verified" && item.deps.some(dep => cards.get(dep).state !== "verified"))
      throw Error("Check prerequisite evidence before verifying " + id);
    item.entry = entry;
    item.state = state;
    // Reopening a prerequisite also invalidates its transitive dependents.
    for (const other of cards.values()) {
      if (other.state === "verified" && other.deps.some(dep => cards.get(dep).state !== "verified"))
        other.state = "reopen";
    }
  }
  const all = [...cards.values()];
  const ready = all.filter(item => item.deps.every(dep => cards.get(dep).state === "verified"));
  const next = ["active", "reopen", "pending"].map(state => ready.find(item => item.state === state)).find(Boolean);
  const verified = all.filter(item => item.state === "verified").length;
  const summary = [verified + "/" + all.length + " cards recorded as verified."];
  for (const state of ["active", "reopen", "blocked"]) {
    const ids = all.filter(item => item.state === state).map(item => item.id);
    if (ids.length) summary.push(state + " · " + ids.join(", "));
  }
  if (next) {
    summary.push("Check ownership and actual files before continuing.", next.card);
    if (next.entry) summary.push("Last entry for " + next.id + " (current state " + next.state + ")", next.entry);
  } else summary.push(verified === all.length ? "Review final evidence and remaining approvals." :
    "No eligible card. Review blockers in progress.md.");
  return summary.join("\n\n");
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const read = name => readFileSync(new URL(name, import.meta.url), "utf8");
  try { console.log(status(read("tasks.md"), read("progress.md"))); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
