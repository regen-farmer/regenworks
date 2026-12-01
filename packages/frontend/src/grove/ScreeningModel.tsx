// Model screening: frost, water, waterlogging and wind for a field (project page) or for a
// scenario's design (layout page), from grove-twin's screening service via /internal/screening.
// Grove team only. Nothing is saved: the suggested decision only fills the checklist's form.
import maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { createEffect, createMemo, createResource, createSignal, For, onCleanup, Show } from "solid-js";
import { apiFetch } from "~/util/apiFetch.ts";
import { GoogleSatStyle } from "~/util/map_styles/google-sat-style.ts";

type CultivarGroup = { cultivars: string[]; days_vs_ref: number; budbreak?: string; frost: number; frost_coldest_5pct?: number | null; heat_cool_year?: number | null; band: string };
type Decision = { topic: string; decision: string; statement: string; measure?: string; measured?: boolean; robust: boolean; range: number[]; cultivars?: CultivarGroup[] };
const pct = (v: number | null | undefined) => (typeof v === "number" ? `${Math.round(v * 100)}%` : "–");
type Layer = { id: string; title: string; species: string | null; topic: string; png: string; corners: [number, number][]; legend: { min: number; max: number; unit: string } };
type Result = {
  site: string;
  name: string;
  field?: string;
  field_covered: number;
  species: Record<string, { overall: string; decisions: Decision[]; missing: string[] }>;
  layers: Layer[];
  notCovered?: string[];
  rowsSent?: number;
  design?: Design | null;
  suitability?: Suitability | null;
  model: string;
};
type Suitability = {
  jb: number | null;
  measured?: Record<string, number | null> | null;
  species: { species: string; screened: boolean; status: string; words: string; soil_tests: { test: string; p_change: number; could_be: string[] }[]; cultivars?: { cultivar: string; ripening: string; share: number }[] }[];
  soil_test_sentence: string;
};
const SUIT_TONE: Record<string, string> = {
  go: "bg-emerald-700 text-white",
  "go with measures": "bg-amber-600 text-white",
  doubtful: "bg-amber-200 text-black",
  no: "bg-red-700 text-white",
};
const SOIL_TEST_HOW: Record<string, string> = {
  texture: "Texture: finger test on the visit, or lab clay content",
  ph: "pH: kit on the visit, or the lab's Rt (ask for existing soil analyses first)",
  auger: "Auger to about 1 m: rust mottling shows how wet it gets, and how deep roots can go",
};
type Field = { _id: string; name: string; size?: number; geometry: any };
type KeyNumbers = { frost_share_median: number | null; wind_growth_factor: number | null; water_lost_median: number | null; young_growth_index: number | null };
type Design = {
  rows: { rows: number; area_ha?: number | null; height_m?: [number, number] | null; age_years?: number | null };
  compare: Record<string, { today: KeyNumbers; with_design: KeyNumbers; statement: string; verdict: string | null }>;
  layers: Layer[];
  note: string;
};

// the checklist's sections the findings belong to
const SECTIONS: [string, string[]][] = [
  ["B. Landscape, climate and hydrology", ["frost", "wind", "waterlogging"]],
  ["D. Soil and water", ["water", "establishment"]],
];
const TOPIC: Record<string, string> = { frost: "Spring frost", wind: "Wind", waterlogging: "Waterlogging", water: "Drought and irrigation", establishment: "Establishment" };
const GROUPS: Record<string, [string, string[]]> = {
  nuts: ["Nut trees", ["walnut", "sweet chestnut", "euro-japanese chestnut", "heartnut", "hazel"]],
  fruit: ["Fruit trees", ["apple", "pear", "plum", "sweet cherry", "sour cherry", "mulberry"]],
  berries: ["Berry shrubs", ["aronia", "blackcurrant", "redcurrant", "gooseberry", "elderberry", "blueberry", "serviceberry", "haskap"]],
  support: ["Nitrogen fixers, timber, biomass", ["sea buckthorn", "autumn olive", "black alder", "oak", "hybrid larch", "willow", "poplar"]],
};

const tone = (d: string) =>
  /don't plant|wrong species/.test(d) ? "bg-red-700 text-white" : /^(fine|plant into grass|no irrigation needed|no shelter row needed|plant)$/.test(d) ? "bg-emerald-700 text-white" : "bg-amber-600 text-white";

/** A suggested checklist decision from the model's findings for the species chosen. */
export function suggestDecision(r: Result, species: string[]): { result: string; conditions: string } {
  const sp = species.filter((s) => r.species[s]);
  if (!sp.length) return { result: "", conditions: "" };
  const ok = sp.filter((s) => r.species[s].overall !== "don't plant");
  if (!ok.length) return { result: "no-go", conditions: `Model screening (${r.name}): ${sp.join(", ")}: don't plant (${sp.map((s) => r.species[s].decisions.filter((d) => /don't plant|wrong species/.test(d.decision)).map((d) => TOPIC[d.topic] ?? d.topic).join(", ")).join("; ")}).` };
  const measures: string[] = [];
  for (const s of ok) for (const d of r.species[s].decisions) if (d.measure) measures.push(`${s}: ${d.measure}`);
  const dropped = sp.filter((s) => !ok.includes(s));
  const parts = [...measures, ...dropped.map((s) => `leave out ${s}`)];
  return parts.length ? { result: "go-conditions", conditions: parts.join("; ") } : { result: "go", conditions: "" };
}

function MiniMap(props: { layer: () => Layer | undefined; outline: () => any }) {
  let el!: HTMLDivElement;
  let map: maplibregl.Map | undefined;
  const [ready, setReady] = createSignal(false);
  createEffect(() => {
    if (map) return;
    map = new maplibregl.Map({ container: el, style: GoogleSatStyle as any, center: [9.5, 56.1], zoom: 6, maxZoom: 19 });
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");
    map.on("load", () => setReady(true));
  });
  onCleanup(() => map?.remove());
  createEffect(() => {
    const l = props.layer();
    const o = props.outline();
    if (!ready() || !map) return;
    const m = map;
    if (m.getLayer("screen-img")) m.removeLayer("screen-img");
    if (m.getSource("screen-img")) m.removeSource("screen-img");
    if (l) {
      m.addSource("screen-img", { type: "image", url: l.png, coordinates: l.corners as any });
      m.addLayer({ id: "screen-img", type: "raster", source: "screen-img", paint: { "raster-opacity": 0.85, "raster-resampling": "nearest" } });
    }
    const data = o ? { type: "Feature", properties: {}, geometry: o } : { type: "FeatureCollection", features: [] };
    if (m.getSource("screen-field")) (m.getSource("screen-field") as maplibregl.GeoJSONSource).setData(data as any);
    else {
      m.addSource("screen-field", { type: "geojson", data: data as any });
      m.addLayer({ id: "screen-field", type: "line", source: "screen-field", paint: { "line-color": "#00a0ff", "line-width": 2 } });
    }
    if (m.getLayer("screen-field")) m.moveLayer("screen-field");
    const pts: [number, number][] = l ? l.corners : [];
    if (o) {
      const walk = (c: any): void => (typeof c?.[0] === "number" ? void pts.push(c as [number, number]) : c?.forEach(walk));
      walk(o.coordinates);
    }
    if (pts.length) {
      const b = pts.reduce((bb, p) => bb.extend(p), new maplibregl.LngLatBounds(pts[0], pts[0]));
      m.fitBounds(b, { padding: 20, duration: 0, maxZoom: 17 });
    }
  });
  // maplibre's own CSS sets position: relative on the container; keep an explicit height
  return <div ref={el} style={{ height: "360px", width: "100%", position: "relative" }} class="rounded-sm overflow-hidden" />;
}

type FieldSoil = { jb?: number | null; ph?: number | null; wetDepthM?: number | null; wetFound?: boolean | null; rootDepthM?: number | null; source?: string; sampledOn?: string | null; notes?: string; updatedAt?: string };
const SOIL_INPUTS: [string, string, string][] = [
  ["jb", "Soil class (JB 1–12)", "1"],
  ["ph", "pH", "0.1"],
  ["wetDepthM", "Auger depth (m): wet soil found at, or dry down to", "0.05"],
  ["rootDepthM", "Roots can reach (m)", "0.05"],
];

/** Soil measured on the field (visit, lab, farmer's analyses). The screening uses it instead of the maps. */
function MeasuredSoil(props: { layerId: string }) {
  const [saved, { mutate }] = createResource(
    () => props.layerId,
    (id) => apiFetch<{ soil: FieldSoil | null }>(`/internal/field-soil/${id}`).then((r) => r.soil),
  );
  // the form keeps what is typed as text; save() sends it and the backend reads numbers (6,4 too)
  const [draft, setDraft] = createSignal<Record<string, string>>({});
  const [msg, setMsg] = createSignal("");
  const [open, setOpen] = createSignal(false);
  function startEdit() {
    const s = saved();
    const text = (v: unknown) => (v === null || v === undefined ? "" : String(v));
    setDraft({
      jb: text(s?.jb), ph: text(s?.ph), wetDepthM: text(s?.wetDepthM), wetFound: s?.wetFound === false ? "no" : "yes", rootDepthM: text(s?.rootDepthM),
      source: s?.source ?? "visit", sampledOn: s?.sampledOn ? s.sampledOn.slice(0, 10) : "", notes: s?.notes ?? "",
    });
    setMsg("");
    setOpen(true);
  }
  const set = (k: string, v: string) => setDraft({ ...draft(), [k]: v });
  async function save() {
    setMsg("");
    const d = draft();
    const body: Record<string, unknown> = { source: d.source || "visit", sampledOn: d.sampledOn || null, notes: d.notes ?? "" };
    for (const [k] of SOIL_INPUTS) body[k] = d[k]?.trim() ? d[k].trim() : null;
    body.wetFound = body.wetDepthM === null ? null : d.wetFound !== "no";
    try {
      const r = await apiFetch<{ soil: FieldSoil }>(`/internal/field-soil/${props.layerId}`, { method: "PUT", body: JSON.stringify(body) });
      mutate(r.soil);
      setOpen(false);
      setMsg("Saved. Run the screening again to use it.");
    } catch (e: any) {
      setMsg(e?.message ?? "Could not save");
    }
  }
  async function clear() {
    setMsg("");
    try {
      await apiFetch(`/internal/field-soil/${props.layerId}`, { method: "DELETE" });
      mutate(null);
      setOpen(false);
      setMsg("Cleared. The screening uses the maps again.");
    } catch (e: any) {
      setMsg(e?.message ?? "Could not clear");
    }
  }
  const summary = () => {
    const s = saved();
    if (!s) return "none yet: the screening uses the national maps";
    // records always hold at least one measured value
    return [s.jb ? `JB${s.jb}` : "", s.ph ? `pH ${s.ph}` : "", s.wetDepthM != null ? (s.wetFound === false ? `dry to ${s.wetDepthM} m` : `wet at ${s.wetDepthM} m`) : "", s.rootDepthM != null ? `roots to ${s.rootDepthM} m` : ""]
      .filter(Boolean).join(", ") + (s.source ? ` (${s.source}${s.sampledOn ? `, ${s.sampledOn.slice(0, 10)}` : ""})` : "");
  };
  return (
    <div class="border border-zinc-400 dark:border-slate-600 rounded-sm p-2 flex flex-col gap-1 text-sm">
      <div class="flex items-center gap-2 flex-wrap">
        <span class="font-semibold">Measured soil:</span>
        <span class="opacity-80">{saved.loading ? "Loading…" : summary()}</span>
        <button type="button" class="text-xs underline ml-auto" disabled={saved.loading} onClick={() => (open() ? setOpen(false) : startEdit())}>{open() ? "Close" : saved() ? "Edit" : "Add"}</button>
      </div>
      <Show when={open()}>
        <div class="grid grid-cols-2 sm:grid-cols-4 gap-2">
          <For each={SOIL_INPUTS}>
            {([k, label, step]) => (
              <label class="flex flex-col text-xs gap-0.5">
                {label}
                <input type="text" inputMode="decimal" class="p-1 rounded-sm border border-zinc-300 dark:border-slate-600 bg-transparent text-sm" value={draft()[k] ?? ""}
                  placeholder={step === "1" ? "e.g. 6" : "e.g. 0.6"} onInput={(e) => set(k, e.currentTarget.value)} />
              </label>
            )}
          </For>
          <label class="flex flex-col text-xs gap-0.5">
            In the auger hole
            <select class="p-1 rounded-sm border border-zinc-300 dark:border-slate-600 bg-transparent text-sm" value={draft().wetFound || "yes"} onChange={(e) => set("wetFound", e.currentTarget.value)}>
              <option value="yes">Rust mottling or water found</option>
              <option value="no">Dry all the way down</option>
            </select>
          </label>
          <label class="flex flex-col text-xs gap-0.5">
            Source
            <select class="p-1 rounded-sm border border-zinc-300 dark:border-slate-600 bg-transparent text-sm" value={draft().source || "visit"} onChange={(e) => set("source", e.currentTarget.value)}>
              <option value="visit">Farm visit</option>
              <option value="lab">Lab analysis</option>
              <option value="farmer analysis">Farmer's analysis</option>
            </select>
          </label>
          <label class="flex flex-col text-xs gap-0.5">
            Sampled on
            <input type="date" class="p-1 rounded-sm border border-zinc-300 dark:border-slate-600 bg-transparent text-sm" value={draft().sampledOn ?? ""} onInput={(e) => set("sampledOn", e.currentTarget.value)} />
          </label>
          <label class="flex flex-col text-xs gap-0.5 col-span-2">
            Notes
            <input type="text" maxLength={2000} class="p-1 rounded-sm border border-zinc-300 dark:border-slate-600 bg-transparent text-sm" value={draft().notes ?? ""} onInput={(e) => set("notes", e.currentTarget.value)} />
          </label>
        </div>
        <p class="text-xs opacity-70">Leave a box empty if it wasn't measured. Auger in the field's wettest spot: the lowest point, or where the screening flags waterlogging. The auger depth then decides the waterlogging verdict, and soil, wet ground and drought use these values; winter cold, heat and frost still come from the weather.</p>
        <div class="flex items-center gap-2">
          <button type="button" class="rounded-sm px-2 py-1 btn-default text-xs" onClick={save}>Save measured soil</button>
          <Show when={saved()}>
            <button type="button" class="text-xs underline" onClick={clear}>Clear</button>
          </Show>
        </div>
      </Show>
      <Show when={msg()}>
        <span class="text-xs">{msg()}</span>
      </Show>
    </div>
  );
}

type NewStatus = {
  site: string;
  status: "queued" | "running" | "done" | "failed";
  steps: { name: string; status: string; seconds: number | null; note: string }[];
  error: string | null;
  area_ha: number | null;
};

export function ScreeningModel(props: { projectId?: string; scenarioId?: string; onSuggestion?: (s: { result: string; conditions: string }) => void }) {
  const [fields] = createResource(
    () => props.projectId,
    (id) => apiFetch<{ farm: { name: string } | null; fields: Field[]; configured: boolean }>(`/internal/screening/project/${id}/fields`),
  );
  const [fieldId, setFieldId] = createSignal<string>("");
  const [scenarioField] = createResource(
    () => props.scenarioId,
    (id) => apiFetch<{ layerId: string }>(`/internal/field-soil/scenario/${id}`).then((r) => r.layerId).catch(() => ""),
  );
  createEffect(() => {
    const f = fields()?.fields;
    if (f?.length && !fieldId()) setFieldId(f[0]._id);
  });
  const [group, setGroup] = createSignal<string>("nuts");
  const [busy, setBusy] = createSignal(false);
  const [error, setError] = createSignal("");
  const [result, setResult] = createSignal<Result | null>(null);
  const [species, setSpecies] = createSignal<string>("");
  const [layerId, setLayerId] = createSignal<string>("");
  // a field no screened site covers: screen it on demand (fetch its data, run the maps; ~10-20 min)
  const [canScreenNew, setCanScreenNew] = createSignal(false);
  const [newStatus, setNewStatus] = createSignal<NewStatus | null>(null);
  const [starting, setStarting] = createSignal(false);
  let pollTimer: ReturnType<typeof setTimeout> | undefined;
  let pollRun = 0; // bumped when the field changes or the panel closes: a poll in flight then stops
  let pollStarted = 0;
  onCleanup(() => {
    pollRun++;
    clearTimeout(pollTimer);
  });
  createEffect(() => {
    fieldId(); // another field: forget the last field's offer and progress
    pollRun++;
    setCanScreenNew(false);
    setNewStatus(null);
    clearTimeout(pollTimer);
  });

  async function poll(site: string, run_ = pollRun) {
    if (run_ !== pollRun) return;
    // give up after 2 hours (the service marks an interrupted field as failed; this is a last resort)
    if (Date.now() - pollStarted > 2 * 3600_000) {
      setNewStatus((st) => (st ? { ...st, status: "failed", error: "No answer for 2 hours. Try again." } : st));
      return;
    }
    try {
      const st = await apiFetch<NewStatus>(`/internal/screening/new/${site}`);
      if (run_ !== pollRun) return;
      setNewStatus(st);
      if (st.status === "done") {
        setCanScreenNew(false);
        await run();
        return;
      }
      if (st.status === "failed") return;
    } catch {
      // the service restarts now and then: keep asking
    }
    if (run_ === pollRun) pollTimer = setTimeout(() => poll(site, run_), 15_000);
  }

  async function screenNew() {
    if (starting()) return;
    setStarting(true);
    setError("");
    const run_ = ++pollRun;
    try {
      const body = props.scenarioId ? { scenarioId: props.scenarioId } : { fieldId: fieldId() };
      const st = await apiFetch<NewStatus>("/internal/screening/new", { method: "POST", body: JSON.stringify(body) });
      if (run_ !== pollRun) return;
      setNewStatus(st);
      if (st.status === "done") {
        setCanScreenNew(false);
        await run();
      } else if (st.site) {
        clearTimeout(pollTimer);
        pollStarted = Date.now();
        pollTimer = setTimeout(() => poll(st.site, run_), 10_000);
      }
    } catch (e: any) {
      setError(e?.message ?? "Couldn't start the screening");
    } finally {
      setStarting(false);
    }
  }

  async function run() {
    setBusy(true);
    setError("");
    try {
      const body = props.scenarioId ? { scenarioId: props.scenarioId } : { fieldId: fieldId(), species: GROUPS[group()][1] };
      const r = await apiFetch<Result>("/internal/screening/run", { method: "POST", body: JSON.stringify(body) });
      // the design's layers sit next to today's in one list
      if (r.design?.layers?.length) r.layers = [...r.layers, ...r.design.layers];
      setResult(r);
      const first = Object.keys(r.species)[0] ?? "";
      setSpecies(first);
      setLayerId(r.layers.find((l) => l.species === first)?.id ?? r.layers[0]?.id ?? "");
    } catch (e: any) {
      setResult(null);
      if (e?.status === 404 && /screened yet/i.test(e?.message ?? "")) {
        setCanScreenNew(true);
        setError("");
      } else setError(e?.message ?? "Screening failed");
    } finally {
      setBusy(false);
    }
  }

  const outline = createMemo(() => fields()?.fields.find((f) => f._id === fieldId())?.geometry ?? null);
  const layer = createMemo(() => result()?.layers.find((l) => l.id === layerId()));
  const speciesLayers = createMemo(() => (result()?.layers ?? []).filter((l) => l.species === species() || l.species === null));
  const findings = (topics: string[]) => (result()?.species[species()]?.decisions ?? []).filter((d) => topics.includes(d.topic));
  const [allSpecies, setAllSpecies] = createSignal(false);
  const pct = (v: number | null | undefined) => (v === null || v === undefined ? "–" : `${Math.round(v * 100)}%`);

  return (
    <section class="flex flex-col gap-2">
      <div class="flex items-center gap-2 flex-wrap">
        <h2 class="text-xl font-semibold mr-auto">Model screening</h2>
        <Show when={props.projectId}>
          <Show when={fields()?.fields.length} fallback={<span class="text-sm opacity-70">{fields.loading ? "Loading fields…" : "Link a farm with drawn fields to this project to screen them."}</span>}>
            <select class="p-1 rounded-sm border border-zinc-300 dark:border-slate-600 bg-transparent text-sm" value={fieldId()} onChange={(e) => setFieldId(e.currentTarget.value)}>
              <For each={fields()!.fields}>{(f) => <option value={f._id}>{f.name}{f.size ? ` (${(Number(f.size) / 10000).toFixed(1)} ha)` : ""}</option>}</For>
            </select>
            <select class="p-1 rounded-sm border border-zinc-300 dark:border-slate-600 bg-transparent text-sm" value={group()} onChange={(e) => setGroup(e.currentTarget.value as any)}>
              <For each={Object.entries(GROUPS)}>{([k, [label]]) => <option value={k}>{label}</option>}</For>
            </select>
          </Show>
        </Show>
        <button class="rounded-sm px-2 py-1 btn-default text-sm" disabled={busy() || (!!props.projectId && !fieldId())} onClick={run}>
          {busy() ? "Screening…" : props.scenarioId ? "Screen this design" : "Run screening"}
        </button>
      </div>
      <Show when={props.projectId ? fieldId() : scenarioField()} keyed>
        {(id) => <MeasuredSoil layerId={id} />}
      </Show>
      <p class="text-xs opacity-70">
        Frost, drought, establishment, waterlogging and wind for young trees, with Grove's thresholds. A run saves nothing; a field screened for the first time keeps its maps on the screening service.
        {props.scenarioId ? " Uses the trees in this design and, where the layout has rows, screens the field with them standing (about a minute)." : ""}
      </p>
      <Show when={fields()?.configured === false && props.projectId}>
        <p class="text-sm text-amber-600">The screening service isn't set up on this server yet.</p>
      </Show>
      <Show when={error()}>
        <p class="text-sm text-red-600">{error()}</p>
      </Show>
      <Show when={canScreenNew() && !newStatus()}>
        <div class="flex items-center gap-2 flex-wrap text-sm rounded-sm border border-amber-400 p-2">
          <span class="mr-auto">This field hasn't been screened yet. Screening it fetches its terrain, soil, groundwater, wind and weather and runs all the maps, which takes about 10–20 minutes. You can leave the page; the result is kept.</span>
          <button class="rounded-sm px-2 py-1 btn-default text-sm" disabled={starting()} onClick={screenNew}>{starting() ? "Starting…" : "Screen this field"}</button>
        </div>
      </Show>
      <Show when={newStatus()}>
        {(st) => (
          <div class="text-sm rounded-sm border border-zinc-300 dark:border-slate-600 p-2 flex flex-col gap-1">
            <p>
              <b>Screening a new field: </b>
              {st().status === "queued" ? "waiting for another field to finish" : st().status === "running" ? "running (checked every 15 seconds)" : st().status === "done" ? "done" : "failed"}
              {st().area_ha ? ` · ${st().area_ha} ha` : ""}
            </p>
            <ul class="text-xs flex flex-wrap gap-x-3">
              <For each={st().steps}>
                {(x) => (
                  <li title={x.note || undefined} class={x.status === "failed" ? "text-amber-600" : x.status === "done" ? "" : "opacity-60"}>
                    {x.status === "done" ? "✓" : x.status === "failed" ? "✗" : x.status === "running" ? "…" : "·"} {x.name}
                  </li>
                )}
              </For>
            </ul>
            <Show when={st().status === "failed"}>
              <p class="text-red-600 text-xs">{st().error}</p>
              <button class="self-start rounded-sm px-2 py-1 btn-default text-xs" disabled={starting()} onClick={screenNew}>Try again</button>
            </Show>
            <Show when={st().status === "done" && st().steps.some((x) => x.status === "failed")}>
              <p class="text-xs opacity-70">A step marked ✗ had no data for this field; its map is left out (hover over it for the reason).</p>
            </Show>
          </div>
        )}
      </Show>
      <Show when={result()}>
        {(r) => (
          <div class="flex flex-col gap-2">
            <p class="text-sm">
              Screened as <b>{r().name}</b>
              {r().field_covered < 0.95 ? ` (covers ${Math.round(r().field_covered * 100)}% of the field)` : ""}.
              <Show when={r().notCovered?.length}> Not in the model yet: {r().notCovered!.join(", ")}.</Show>
            </p>
            <div class="flex gap-1 flex-wrap">
              <For each={Object.entries(r().species)}>
                {([sp, v]) => (
                  <button
                    class="rounded-sm px-2 py-0.5 text-sm border"
                    classList={{ "border-sky-500": species() === sp, "border-transparent opacity-80": species() !== sp }}
                    onClick={() => {
                      setSpecies(sp);
                      setLayerId(r().layers.find((l) => l.species === sp && l.topic === layer()?.topic)?.id ?? r().layers.find((l) => l.species === sp)?.id ?? layerId());
                    }}
                  >
                    {sp} <span class={`rounded-sm px-1 text-xs ${tone(v.overall)}`}>{v.overall}</span>
                  </button>
                )}
              </For>
            </div>
            <div class="flex gap-1 flex-wrap text-xs">
              <For each={speciesLayers()}>
                {(l) => (
                  <label class="flex items-center gap-1 rounded-sm px-1 border border-zinc-300 dark:border-slate-600">
                    <input type="radio" name="screen-layer" checked={layerId() === l.id} onChange={() => setLayerId(l.id)} />
                    {l.title.split(":")[0]}
                    {l.id.startsWith("design-") ? " · with design" : ""}
                  </label>
                )}
              </For>
            </div>
            <MiniMap layer={layer} outline={outline} />
            <Show when={layer()}>
              <p class="text-xs opacity-70">{layer()!.title}: light {layer()!.legend.min} → dark {layer()!.legend.max} ({layer()!.legend.unit}).</p>
            </Show>
            <Show when={r().suitability}>
              {(su) => (
                <div class="border border-zinc-400 dark:border-slate-600 rounded-sm p-2 flex flex-col gap-1">
                  <h3 class="font-semibold text-sm">Species suitability on this farm{su().jb ? ` (soil JB${su().jb} ${su().measured?.jb ? "measured" : "on the map"})` : ""}</h3>
                  <Show when={su().measured}>
                    <p class="text-xs">Uses the soil measured on the field for soil, wet ground and drought.</p>
                  </Show>
                  <p class="text-xs opacity-70">
                    Winter cold, summer warmth to ripen, spring frost, soil, wet winters and drought, for {su().species.length} phase-1 species, with the deciding risk in words. The screened species come first.
                  </p>
                  <table class="text-xs w-full">
                    <tbody>
                      <For each={su().species.filter((x) => allSpecies() || x.screened)}>
                        {(x) => (
                          <tr class="border-t border-zinc-300 dark:border-slate-700 align-top">
                            <td class="py-0.5 pr-2 whitespace-nowrap">{x.species}</td>
                            <td class="py-0.5 pr-2 whitespace-nowrap">
                              <span class={`rounded-sm px-1 ${SUIT_TONE[x.status] ?? ""}`}>{x.status}</span>
                            </td>
                            <td class="py-0.5">
                              {x.words}
                              <Show when={x.cultivars?.length}>
                                <span class="block opacity-80">ripens here: {x.cultivars!.map((c) => `${c.cultivar} ${Math.round(c.share * 100)}% of years`).join(", ")}</span>
                              </Show>
                              <Show when={x.soil_tests.length}>
                                <span class="opacity-70"> · soil test could change it ({x.soil_tests.map((t) => `${t.test === "ph" ? "pH" : t.test} ${Math.round(t.p_change * 100)}%`).join(", ")})</span>
                              </Show>
                            </td>
                          </tr>
                        )}
                      </For>
                    </tbody>
                  </table>
                  <button type="button" class="text-xs underline self-start" onClick={() => setAllSpecies(!allSpecies())}>
                    {allSpecies() ? "Show the screened species only" : `Show all ${su().species.length} species`}
                  </button>
                  <div class="mt-1">
                    <p class="text-sm font-semibold">Soil test</p>
                    <p class="text-sm">{su().soil_test_sentence}</p>
                    <ul class="text-xs list-disc pl-4">
                      <For each={[...new Set(su().species.filter((x) => x.screened).flatMap((x) => x.soil_tests.map((t) => t.test)))]}>
                        {(t) => <li>{SOIL_TEST_HOW[t] ?? t}</li>}
                      </For>
                    </ul>
                  </div>
                </div>
              )}
            </Show>
            <Show when={props.scenarioId}>
              <div class="border border-sky-600 rounded-sm p-2 flex flex-col gap-1">
                <h3 class="font-semibold text-sm">With this design's rows</h3>
                <Show
                  when={r().design?.compare?.[species()]}
                  fallback={
                    <p class="text-xs opacity-70">
                      {r().design?.note ?? (r().rowsSent ? "The design's rows weren't screened." : "This scenario has no laid-out rows yet; generate the layout to screen the design with its rows.")}
                    </p>
                  }
                >
                  {(c) => (
                    <>
                      <p class="text-xs opacity-80">
                        {r().design?.rows?.rows ?? 0} rows
                        {r().design?.rows?.height_m ? `, ${r().design!.rows.height_m![0]}–${r().design!.rows.height_m![1]} m tall` : ""} after {r().design?.rows?.age_years ?? 5} years.
                      </p>
                      <Show when={c().verdict}>
                        <p class="text-sm font-semibold">{c().verdict!.charAt(0).toUpperCase() + c().verdict!.slice(1)}.</p>
                      </Show>
                      <p class="text-sm">{c().statement}</p>
                      <table class="text-xs w-full max-w-md">
                        <thead>
                          <tr class="opacity-70"><th class="text-left font-normal" /><th class="text-right font-normal">Today</th><th class="text-right font-normal">With the rows</th></tr>
                        </thead>
                        <tbody>
                          <tr><td>Growth lost to wind (young trees)</td><td class="text-right">{c().today?.wind_growth_factor == null ? "–" : pct(1 - c().today.wind_growth_factor!)}</td><td class="text-right">{c().with_design?.wind_growth_factor == null ? "–" : pct(1 - c().with_design.wind_growth_factor!)}</td></tr>
                          <tr><td>Springs with damaging frost (field median)</td><td class="text-right">{pct(c().today?.frost_share_median)}</td><td class="text-right">{pct(c().with_design?.frost_share_median)}</td></tr>
                          <tr><td>Growth lost to drought, median year</td><td class="text-right">{pct(c().today?.water_lost_median)}</td><td class="text-right">{pct(c().with_design?.water_lost_median)}</td></tr>
                        </tbody>
                      </table>
                      <p class="text-xs opacity-70">{r().design?.note}</p>
                    </>
                  )}
                </Show>
              </div>
            </Show>
            <For each={SECTIONS}>
              {([title, topics]) => (
                <div class="border border-zinc-300 dark:border-slate-600 rounded-sm p-2 flex flex-col gap-1">
                  <h3 class="font-semibold text-sm">{title}</h3>
                  <For each={findings(topics)} fallback={<p class="text-xs opacity-70">No model findings for this section.</p>}>
                    {(d) => (
                      <div class="text-sm">
                        <span class="font-semibold">{TOPIC[d.topic] ?? d.topic}: </span>
                        <span class={`rounded-sm px-1 text-xs ${tone(d.decision)}`}>{d.decision}</span>
                        <Show when={d.measured}>
                          <span class="ml-1 text-xs opacity-70">(measured)</span>
                        </Show>
                        <Show when={!d.robust}>
                          <span class="text-xs opacity-70"> (close to the threshold: could go either way)</span>
                        </Show>
                        <div class="text-xs opacity-90">{d.statement}</div>
                        <Show when={d.measure}>
                          <div class="text-xs">Measure: {d.measure}</div>
                        </Show>
                        <Show when={d.cultivars?.length}>
                          <details class="text-xs mt-1">
                            <summary class="cursor-pointer">Frost by cultivar on this field (earliest budbreak first)</summary>
                            <div class="overflow-x-auto">
                              <table class="mt-1 text-xs tabular-nums">
                                <thead>
                                  <tr class="text-left opacity-70">
                                    <th class="pr-3 font-normal">Cultivars</th>
                                    <th class="pr-3 font-normal">Budbreak</th>
                                    <th class="pr-3 font-normal">Frost springs</th>
                                    <th class="pr-3 font-normal">Coldest 5%</th>
                                    <th class="pr-3 font-normal">Heat to ripen, cool year</th>
                                  </tr>
                                </thead>
                                <tbody>
                                  <For each={d.cultivars}>
                                    {(g) => (
                                      <tr>
                                        <td class="pr-3">{g.cultivars.join(", ")}</td>
                                        <td class="pr-3">{g.budbreak ?? "–"}</td>
                                        <td class="pr-3"><span class={`rounded-sm px-1 ${tone(g.band)}`}>{pct(g.frost)}</span></td>
                                        <td class="pr-3">{pct(g.frost_coldest_5pct)}</td>
                                        <td class="pr-3">{typeof g.heat_cool_year === "number" ? `${Math.round(g.heat_cool_year)} °C-days` : "–"}</td>
                                      </tr>
                                    )}
                                  </For>
                                </tbody>
                              </table>
                            </div>
                            <p class="opacity-70 mt-1">Heat: degree-days above 10 °C from budbreak to 10 October in a cool year (1 in 10). Ripening needs per cultivar aren't known for Denmark yet, so compare cultivars rather than read it as a verdict.</p>
                          </details>
                        </Show>
                      </div>
                    )}
                  </For>
                </div>
              )}
            </For>
            <Show when={props.onSuggestion}>
              <button class="rounded-sm px-2 py-1 btn-default text-sm self-start" onClick={() => props.onSuggestion!(suggestDecision(r(), Object.keys(r().species)))}>
                Use as suggested decision (fills the checklist; you save it)
              </button>
            </Show>
            <p class="text-xs opacity-60">{r().model}</p>
          </div>
        )}
      </Show>
    </section>
  );
}
