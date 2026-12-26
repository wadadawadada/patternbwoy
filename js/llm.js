// "Bring your own AI": build a prompt the user pastes into any chat LLM, then parse the JSON it answers with.
import { PAD_KEY } from "./icons.js";
const BAR = 384, STEP = 24;
const KEYNAME = { n0: "0", n1: "1", n2: "2", n3: "3", n4: "4", n5: "5", n6: "6", n7: "7", n8: "8", n9: "9", dot: ".", enter: "ENTER" };
const pn = id => "p" + String(id + 1).padStart(2, "0");

export function filterLibrary(samples, filter, maxSeconds) {
  const words = String(filter || "").toLowerCase().split(/[,;\n]+/).map(w => w.trim()).filter(Boolean);
  return Object.values(samples).filter(s => (words.length ? words.some(w => s.name.toLowerCase().includes(w)) : s.seconds <= maxSeconds)).sort((a, b) => a.name.localeCompare(b.name));
}
export function buildPrompt({ idea, bars, group, count = 1, proj, samples, useLibrary, filter = "", maxSeconds = 4 }) {
  const grp = proj.groups[group];
  const pads = grp.pads.map(p => {
    const sm = samples[p.sound_id];
    return `- ${pn(p.id)} (key ${KEYNAME[PAD_KEY[p.id + 1]]}): ` + (p.empty ? "EMPTY" : sm ? `"${sm.name}"` : `sample #${p.sound_id}`);
  }).join("\n");
  const libList = useLibrary ? filterLibrary(samples, filter, maxSeconds) : [];
  const lib = libList.map(s => s.name).join(", ");
  const ex = Array.from({ length: count }, (_, k) => `    { "id": ${k + 1}, "title": "${k === 0 ? "main groove" : "variation " + k}", "bars": ${bars}, "hits": [ { "pad": 10, "bar": 1, "step": 1, "vel": 110 } ] }`).join(",\n");
  return `You are a music programmer writing parts for the Teenage Engineering EP-40 Riddim sampler-sequencer. Reply with ONE JSON object and nothing else (no explanation, no markdown outside a single \`\`\`json block).

# My request
${idea.trim() || "(no text given - make a good part)"}

# What to create
- Group ${group} of the project (tempo ${proj.tempo} BPM, 4/4). Create ${count} pattern${count > 1 ? "s (ids 1.." + count + ") that work together as one set" : " (id 1)"}${count > 1 ? ": e.g. 1 = main groove, then variations, a fill or break, an ending - follow my request" : ""}.
- Each pattern is ${bars} bar(s) long unless a pattern needs 1, 2 or 4 bars instead.
- The grid is 16 steps per bar. step 1 = beat 1, step 5 = beat 2, step 9 = beat 3, step 13 = beat 4. Off-beats ("and") are steps 3, 7, 11, 15.
- The group has 12 pads named p01..p12. Pads with a sample can play; EMPTY pads can only be used if you assign a sample to them.
${useLibrary ? `- IMPORTANT - the sounds: choose the instruments yourself from the sample library below, to match my request (for example if I ask for guitars, use guitar samples - NOT drums; if I ask for bass, use bass sounds). Do NOT just reuse what is on the pads now. Put EVERY pad you play into "assign" (one sample per pad, you may spread melodic notes over several pads), using the exact library names. Pads not used in any pattern keep their old sound.
- For reference only, these are the pads right now (you may replace all of them):` : "- Current pads of this group (use only these sounds, do not assign new ones):"}
${pads}

${useLibrary ? `# Sample library (${libList.length} samples; use these exact names)
${lib}

` : ""}# Output format (JSON)
{
  "title": "short description of the whole set",
  "assign": [ { "pad": 10, "sample": "exact name from the library" } ],   // ${useLibrary ? "every pad you use must be listed here" : "leave out, or only for EMPTY pads"}. Shared by all patterns.
  "patterns": [
${ex}
  ]
}
Rules for "hits": pad = number 1..12 (p10 -> 10); bar = 1..(that pattern's bars); step = 1..16 (decimals allowed, e.g. 2.5 = halfway between steps 2 and 3);
vel = 1..127 (accents 100-127, normal 70-99, ghost notes 30-60); optional "len" = length in steps (default 0.5); optional "shift" = micro timing in ticks (-11..11, 24 ticks = 1 step).
Use only pads that have a sample or that you assign in "assign". One object per note. Make it musical: vary velocities, use ghost notes and small fills at the end of a pattern where it fits the style.`;
}

function extractJson(text) {
  let t = text.trim();
  const fence = /```(?:json)?\s*([\s\S]*?)```/i.exec(t); if (fence) t = fence[1].trim();
  const a = t.indexOf("{"), b = t.lastIndexOf("}");
  if (a < 0 || b < a) throw new Error("No JSON object found in the pasted text.");
  t = t.slice(a, b + 1).replace(/\/\/[^\n"]*$/gm, "").replace(/,(\s*[}\]])/g, "$1");  // tolerate // comments and trailing commas
  try { return JSON.parse(t); } catch (e) { throw new Error("The pasted text is not valid JSON: " + e.message); }
}
function findSample(samples, ref) {
  if (ref === undefined || ref === null) return null;
  if (typeof ref === "number" || /^#?\d+$/.test(String(ref))) { const s = samples[+String(ref).replace("#", "")]; if (s) return s; }
  const q = String(ref).toLowerCase().trim(), all = Object.values(samples);
  return all.find(s => s.name.toLowerCase() === q) || (all.filter(s => s.name.toLowerCase().includes(q)).sort((a, b) => a.name.length - b.name.length)[0]) || null;
}
// -> a plan the UI can preview/accept (same shape as the offline agent). Throws Error(message) with a text the user can paste back to the AI.
export function importReply(text, scope, proj, samples) {
  const j = extractJson(text), g = scope.group, grp = proj.groups[g], problems = [];
  const ops = [], assigns = {}, usable = new Set(grp.pads.filter(p => !p.empty).map(p => p.id));
  for (const a of j.assign || []) {
    const id = Math.trunc(a.pad) - 1;
    if (!(id >= 0 && id < 12)) { problems.push(`assign: pad ${a.pad} is not p01..p12`); continue; }
    const smp = findSample(samples, a.sample);
    if (!smp) { problems.push(`assign: sample ${JSON.stringify(a.sample)} was not found in the library`); continue; }
    ops.push({ type: "assign_sample", group: g, pad: id, slot: smp.slot }); usable.add(id); assigns[id] = `${pn(id)} ${smp.name}`;
  }
  const list = Array.isArray(j.patterns) ? j.patterns : (Array.isArray(j.hits) ? [{ id: scope.pattern, bars: j.bars, hits: j.hits, title: j.title }] : []);
  if (!list.length) problems.push('"patterns" must be a non-empty list (each with "hits")');
  const written = [], seenIds = new Set(); let total = 0;
  for (const [n, P] of list.entries()) {
    const pid = Math.trunc(P.id ?? n + 1), tag = `pattern ${pid}`;
    if (!grp.patterns.some(p => p.id === pid)) { problems.push(`${tag}: this group has no pattern ${pid}`); continue; }
    if (seenIds.has(pid)) { problems.push(`${tag} appears twice`); continue; } seenIds.add(pid);
    const bars = [1, 2, 4].includes(+P.bars) ? +P.bars : (problems.push(`${tag}: "bars" must be 1, 2 or 4 (got ${JSON.stringify(P.bars)})`), 1);
    const events = [];
    if (!Array.isArray(P.hits) || !P.hits.length) problems.push(`${tag}: "hits" must be a non-empty list`);
    for (const h of P.hits || []) {
      const id = Math.trunc(h.pad) - 1, bar = Math.trunc(h.bar ?? 1), step = +h.step;
      if (!(id >= 0 && id < 12)) { problems.push(`${tag}: pad ${h.pad} is not p01..p12`); continue; }
      if (!usable.has(id)) { problems.push(`${tag}: ${pn(id)} has no sample (assign one or use another pad)`); continue; }
      if (!(bar >= 1 && bar <= bars)) { problems.push(`${tag}: bar ${h.bar} is outside 1..${bars}`); continue; }
      if (!(step >= 1 && step < 17)) { problems.push(`${tag}: step ${h.step} is outside 1..16`); continue; }
      const tick = Math.round((bar - 1) * BAR + (step - 1) * STEP + (+h.shift || 0));
      events.push({ pad: id, tick: Math.max(0, Math.min(bars * BAR - 1, tick)), dur: Math.max(1, Math.round((+h.len || 0.5) * STEP)), vel: Math.max(1, Math.min(127, Math.trunc(h.vel ?? 100))) });
    }
    const seen = new Set(), uniq = events.sort((a, b) => a.tick - b.tick || a.pad - b.pad).filter(e => { const k = e.pad + ":" + e.tick; if (seen.has(k)) return false; seen.add(k); return true; });
    ops.push({ type: "set_length", group: g, pattern: pid, bars }, { type: "replace_events", group: g, pattern: pid, events: uniq });
    written.push(pid); total += uniq.length;
  }
  if (problems.length) throw new Error("Problems in the AI answer:\n- " + [...new Set(problems)].slice(0, 12).join("\n- "));
  const na = Object.keys(assigns).length;
  return { action: "edit", summary: `AI ${written.length > 1 ? written.length + " patterns" : "pattern"}${j.title ? ' "' + String(j.title).slice(0, 60) + '"' : ""}: ${total} notes in ${written.map(p => g + String(p).padStart(2, "0")).join(", ")}` + (na ? `, ${na} sample(s) assigned` : ""), ops, assigns, wrote_patterns: written };
}
