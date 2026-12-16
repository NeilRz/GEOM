"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import maplibregl, { Map as MLMap } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import reserves from "@/data/reserves.json";
import fields from "@/data/fields.json";
import Flag from "@/components/Flag";
import type { MapFocusRequest } from "@/components/app/GeomApp";
import "./resource-map.css";
import sites from "@/data/sites.json";
import pipelines from "@/data/pipelines.json";
import {
  SATELLITE_TILE_URL,
  SATELLITE_ATTRIBUTION,
  SATELLITE_TILE_SIZE,
  SATELLITE_MAX_ZOOM,
  DARK_SATELLITE_PAINT,
  BASEMAP_LAYERS,
  PLACE_LAYERS,
  ATMOSPHERE,
  BOUNDARY_STYLE,
} from "@/lib/map-config";
import { registerMapIcons } from "@/lib/map-icons";

const GROUPS = {
  oilgas: { color: "#e8a33d", label: "Oil & gas fields", hint: "droplet · supergiants, shale, LNG" },
  goget: { color: "#e8873c", label: "Extraction assets", hint: "derrick clusters · GEM GOGET, CC BY 4.0" },
  pipelines: { color: "#c67c1b", label: "Trunk pipelines", hint: "approximate routes" },
  goit: { color: "#b5773a", label: "Routed oil pipelines", hint: "surveyed lines · GEM GOIT, CC BY 4.0" },
  base: { color: "#b26a4e", label: "Industrial metals", hint: "hammer · copper, iron, zinc" },
  precious: { color: "#cbc3b1", label: "Precious metals", hint: "diamond · gold, silver, PGM" },
  battery: { color: "#2ba57e", label: "Battery metals", hint: "bolt · lithium, nickel, cobalt" },
  ree: { color: "#8a75e8", label: "Rare earths", hint: "crystal · NdPr, heavy REE" },
  nuclear: { color: "#8fb4c9", label: "Nuclear", hint: "atom = plant · trefoil = U mine" },
  plants: { color: "#5fd4ae", label: "Power plants", hint: "typed clusters by fuel · GEM GIPT" },
  reserves: { color: "#5e8ba6", label: "Proven oil reserves", hint: "circle area = billion bbl" },
  arctic: { color: "#6fd4c3", label: "Arctic highlight", hint: "assets above 66°33′N" },
} as const;

type GroupKey = keyof typeof GROUPS;

/** Typed power-plant groups, each gets its own clustered source so its
 *  clusters carry the category's icon and color instead of a generic
 *  number circle. */
const PLANT_GROUPS = [
  { id: "fossil", icon: "i-fossil", color: "#c67c1b", label: "Fossil" },
  { id: "renewable", icon: "i-renewable", color: "#2ba57e", label: "Renewables" },
  { id: "hydro", icon: "i-hydro", color: "#3e90cb", label: "Hydro" },
  { id: "nuclear", icon: "i-nuclear-fuel", color: "#8fb4c9", label: "Nuclear" },
  { id: "other", icon: "i-other", color: "#7e97a6", label: "Other" },
] as const;

const CURATED_ICON: Record<string, string | unknown[]> = {
  oilgas: "i-oilgas",
  base: "i-base",
  precious: "i-precious",
  battery: "i-battery",
  ree: "i-ree",
  nuclear: ["case", ["==", ["get", "kind"], "plant"], "i-nuclear-plant", "i-uranium"],
};

const FUEL_GROUP: Record<string, string> = {
  Coal: "fossil", Gas: "fossil", Oil: "fossil", Petcoke: "fossil", Cogeneration: "fossil",
  Hydro: "hydro",
  Nuclear: "nuclear",
  Solar: "renewable", Wind: "renewable", Geothermal: "renewable", Biomass: "renewable",
  Waste: "renewable", "Wave and Tidal": "renewable",
  Storage: "other", Other: "other",
};

const FUEL_CHIPS = [
  { id: "all", label: "All" },
  ...PLANT_GROUPS.filter((g) => g.id !== "other").map((g) => ({ id: g.id, label: g.label })),
];

const SPOTLIGHT = [
  { name: "Ghawar", zoom: 6 },
  { name: "North Field / South Pars", zoom: 6 },
  { name: "Permian Basin", zoom: 5.5 },
  { name: "Escondida", zoom: 7 },
  { name: "Carajás (Serra Norte)", zoom: 7 },
  { name: "Greenbushes", zoom: 7 },
  { name: "Bayan Obo", zoom: 6.5 },
  { name: "Tanbreez (Kringlerne)", zoom: 6.5 },
  { name: "Cigar Lake", zoom: 6 },
  { name: "Kashiwazaki-Kariwa", zoom: 7 },
  { name: "Norilsk", zoom: 5.5 },
  { name: "Red Dog", zoom: 5.5 },
];

const STATUS_COLOR: Record<string, string> = {
  producing: "#2ba57e", operating: "#2ba57e",
  development: "#8fb4c9", construction: "#8fb4c9", "restart-pending": "#8fb4c9",
  "in development": "#8fb4c9", proposed: "#8fb4c9",
  constrained: "#c4a469", declining: "#c4a469", moratorium: "#c4a469", dormant: "#c4a469",
  discovered: "#c4a469", idle: "#c4a469", mothballed: "#c4a469", shelved: "#c4a469",
  blocked: "#cc4a57", inactive: "#cc4a57", defunct: "#cc4a57",
  "shut in": "#cc4a57", cancelled: "#cc4a57", retired: "#cc4a57",
};

function fc(features: GeoJSON.Feature[]): GeoJSON.FeatureCollection {
  return { type: "FeatureCollection", features };
}

function point(lng: number, lat: number, properties: Record<string, unknown>): GeoJSON.Feature {
  return { type: "Feature", geometry: { type: "Point", coordinates: [lng, lat] }, properties };
}

function fieldFeatures(): GeoJSON.Feature[] {
  return fields.fields.map((f) =>
    point(f.lng, f.lat, {
      name: f.name, country: f.country, commodity: f.type, figure: f.figure,
      operator: "", status: f.status, note: f.note, arctic: f.arctic,
    })
  );
}

function siteFeatures(group: string): GeoJSON.Feature[] {
  return sites.sites
    .filter((s) => s.group === group)
    .map((s) =>
      point(s.lng, s.lat, {
        name: s.name, country: s.country, commodity: s.commodity, figure: s.figure,
        operator: s.operator, status: s.status, note: s.note, arctic: s.arctic,
        kind: s.commodity.startsWith("Nuclear plant") ? "plant" : "mine",
      })
    );
}

function pipelineFeatures(): GeoJSON.Feature[] {
  return pipelines.pipelines.map((p) => ({
    type: "Feature",
    geometry: { type: "LineString", coordinates: p.coords as [number, number][] },
    properties: {
      name: p.name, country: "", commodity: `${p.kind} pipeline`, figure: p.figure,
      operator: "", status: p.status, note: p.note, kind: p.kind,
    },
  }));
}

function arcticFeatures(): GeoJSON.Feature[] {
  return [
    ...fields.fields.filter((f) => f.arctic).map((f) => point(f.lng, f.lat, { name: f.name })),
    ...sites.sites.filter((s) => s.arctic).map((s) => point(s.lng, s.lat, { name: s.name })),
  ];
}

function reservesFeatures(): GeoJSON.Feature[] {
  return reserves.countries
    .filter((c) => c.reserves > 0)
    .map((c) =>
      point(c.lng, c.lat, {
        name: c.name, country: "", commodity: "proven crude reserves",
        figure: `${c.reserves} billion bbl`, operator: "", status: c.status,
        note: c.note, reserves: c.reserves,
      })
    );
}

function arcticCircle(): GeoJSON.Feature {
  const coords: [number, number][] = [];
  for (let lng = -180; lng <= 180; lng += 2) coords.push([lng, 66.5628]);
  return { type: "Feature", geometry: { type: "LineString", coordinates: coords }, properties: {} };
}


type Selection = {
  dataset: string;
  record: Record<string, unknown>;
  lngLat: [number, number];
};
type SearchItem = Selection & { name: string; sub: string; group: GroupKey };
type Layers = Record<GroupKey, boolean>;
const GROUP_KEYS = Object.keys(GROUPS) as GroupKey[];
const SECTORS: { title: string; keys: GroupKey[] }[] = [
  { title: "Oil & gas", keys: ["oilgas", "goget", "pipelines", "goit", "reserves"] },
  { title: "Minerals", keys: ["base", "precious", "battery", "ree"] },
  { title: "Power", keys: ["nuclear", "plants"] },
  { title: "Polar", keys: ["arctic"] },
];
const OVERVIEW: GroupKey[] = ["oilgas", "pipelines", "base", "precious", "battery", "ree", "nuclear"];
const enabledLayers = (keys: GroupKey[]) =>
  Object.fromEntries(GROUP_KEYS.map(k => [k, keys.includes(k)])) as Layers;
const HOME: [number, number] = [22, 32];
const PANEL_WIDTH = 300;

function globeZoom(el: HTMLElement, inset: number) {
  const diameter = Math.min(el.clientWidth - inset - 44, el.clientHeight - 106);
  return Math.max(0.55, Math.min(2.6, Math.log2(Math.max(200, diameter) / 168)));
}

function coords([lng, lat]: [number, number]) {
  const lon = ((lng + 540) % 360 + 360) % 360 - 180;
  return `${Math.abs(lat).toFixed(2)}°${lat < 0 ? "S" : "N"}  ${Math.abs(lon).toFixed(2)}°${lon < 0 ? "W" : "E"}`;
}

function AssetCard({ selection, close, locate }: {
  selection: Selection; close: () => void; locate: () => void;
}) {
  const p = selection.record;
  const country = String(p.country ?? p.c ?? "");
  const status = String(p.status ?? "");
  const figure = p.mw != null ? Number(p.mw).toLocaleString("en-US") + " MW" : String(p.figure ?? "");
  return (
    <section className="atlas-detail" aria-label="Selected asset" aria-live="polite">
      <button className="atlas-close" aria-label="Close asset details" onClick={close}>×</button>
      <div className="atlas-meta">{country && <Flag country={country} />}{[country, p.commodity ?? p.f].filter(Boolean).join(" · ")}</div>
      <h2>{String(p.name ?? p.n)}</h2>
      <div className="atlas-stats">
        {figure && <strong>{figure}</strong>}
        {status && <span><i style={{ background: STATUS_COLOR[status] ?? "#8fb4c9" }} />{status}</span>}
      </div>
      {!!p.operator && <p>{String(p.operator)}</p>}
      {!!p.note && <p>{String(p.note)}</p>}
      {selection.dataset === "plants" && <p>Global Energy Monitor · GIPT · CC BY 4.0</p>}
      <footer>
        <button onClick={locate} title="Center and zoom in">{coords(selection.lngLat)} ⌖</button>
        <button onClick={() => window.dispatchEvent(new CustomEvent("geom:open-oracle", { detail: selection }))}>View attestation ↗</button>
      </footer>
    </section>
  );
}

/* Which attested dataset each interactive layer's features belong to. */
const LAYER_DATASET: Record<string, string> = {
  oilgas: "fields",
  base: "sites",
  precious: "sites",
  battery: "sites",
  ree: "sites",
  nuclear: "sites",
  reserves: "reserves",
  pipelines: "pipelines",
  "pipelines-idle": "pipelines",
  goit: "goit",
  "goit-idle": "goit",
};

const POINT_LAYERS = [
  "oilgas", "base", "precious", "battery", "ree", "nuclear",
] as const;
function asItem(f: GeoJSON.Feature, dataset: string, group: GroupKey): SearchItem {
  const p = f.properties!;
  const geom = f.geometry;
  const line = geom.type === "MultiLineString" ? geom.coordinates[0] :
    geom.type === "LineString" ? geom.coordinates : null;
  const lngLat = (line ? line[Math.floor(line.length / 2)] : (geom as GeoJSON.Point).coordinates) as [number, number];
  return { dataset, group, lngLat, record: p, name: p.name ?? p.n,
    sub: [p.country ?? p.c, p.commodity ?? p.f].filter(Boolean).join(" · ") };
}

function syncLayers(map: MLMap, layers: Layers, fuel: string) {
  for (const id of map.getLayersOrder()) {
    const group = id.startsWith("pl-") ? "plants" : id.startsWith("gx-") ? "goget"
      : id.replace(/-(idle|dot|circle)$/, "") as GroupKey;
    if (!Object.hasOwn(layers, group)) continue;
    const on = layers[group] && (group !== "plants" || fuel === "all" || id.startsWith(`pl-${fuel}-`));
    const visibility = on ? "visible" : "none";
    if ((map.getLayoutProperty(id, "visibility") ?? "visible") !== visibility) {
      map.setLayoutProperty(id, "visibility", visibility);
    }
  }
}

export default function ReserveMap({ focusRequest }: { focusRequest: MapFocusRequest | null }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MLMap | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const [selected, setSelected] = useState<Selection | null>(null);
  const [visible, setVisible] = useState(() => enabledLayers(GROUP_KEYS));
  const [tab, setTab] = useState<"Layers" | "Explore">("Layers");
  const [satellite, setSatellite] = useState(true);
  const [fallback, setFallback] = useState(false);
  const [ready, setReady] = useState(false);
  const [view, setView] = useState({ center: HOME, zoom: 1 });
  const [gemIndex, setGemIndex] = useState<SearchItem[]>([]);
  const [plantIndex, setPlantIndex] = useState<SearchItem[]>([]);
  const [routeIndex, setRouteIndex] = useState<SearchItem[]>([]);
  const [failed, setFailed] = useState<string[]>([]);
  const [terrain3d, setTerrain3d] = useState(false);
  const [fuel, setFuel] = useState("all");
  const [query, setQuery] = useState("");
  const [panelOpen, setPanelOpen] = useState(() => window.innerWidth > 760);
  const [compact, setCompact] = useState(() => window.innerWidth <= 760);
  const inset = panelOpen && !compact ? PANEL_WIDTH : 0;
  const searchIndex = useMemo<SearchItem[]>(() => [
    ...fieldFeatures().map(f => asItem(f, "fields", "oilgas")),
    ...POINT_LAYERS.filter(g => g !== "oilgas")
      .flatMap(g => siteFeatures(g).map(f => asItem(f, "sites", g))),
    ...reservesFeatures().map(f => asItem(f, "reserves", "reserves")),
    ...pipelineFeatures().map(f => asItem(f, "pipelines", "pipelines")),
  ], []);
  const counts: Partial<Record<GroupKey, number>> = {
    plants: plantIndex.length, goit: routeIndex.length, goget: gemIndex.length,
    arctic: arcticFeatures().length,
  };
  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (q.length < 2) return [];
    const matches: SearchItem[] = [];
    const partial: SearchItem[] = [];
    for (const source of [searchIndex, gemIndex, routeIndex, plantIndex]) {
      for (const item of source) {
        const name = item.name.toLowerCase();
        if (name.startsWith(q)) matches.push(item);
        else if (partial.length < 15 && (name.includes(q) || item.sub.toLowerCase().includes(q))) partial.push(item);
        if (matches.length === 15) return matches;
      }
    }
    return [...matches, ...partial].slice(0, 15);
  }, [query, searchIndex, gemIndex, routeIndex, plantIndex]);

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const el = containerRef.current;
    const controller = new AbortController();
    const initialInset = window.innerWidth > 760 ? PANEL_WIDTH : 0;
    const map = new maplibregl.Map({
      container: containerRef.current,
      attributionControl: false,
      style: {
        version: 8,
        projection: { type: "globe" },
        glyphs: "https://demotiles.maplibre.org/font/{fontstack}/{range}.pbf",
        sky: { ...ATMOSPHERE },
        sources: {
          // TileJSON supplies current tile URLs and OpenMapTiles / OSM credits.
          geography: { type: "vector", url: "https://tiles.openfreemap.org/planet" },
          satellite: {
            type: "raster",
            tiles: [SATELLITE_TILE_URL],
            tileSize: SATELLITE_TILE_SIZE,
            maxzoom: SATELLITE_MAX_ZOOM,
            attribution: SATELLITE_ATTRIBUTION,
          },
          // MapLibre needs an absolute URL for geojson source strings, a
          // bare path throws Invalid URL and aborts the entire style load.
          boundaries: {
            type: "geojson",
            data: `${window.location.origin}/data/boundaries.geojson`,
            attribution:
              "boundaries © Natural Earth · terrain © <a href='https://registry.opendata.aws/terrain-tiles/'>Mapzen/AWS</a> · plants © <a href='https://globalenergymonitor.org/projects/global-integrated-power-tracker/'>GEM GIPT</a>",
          },
          dem: {
            type: "raster-dem",
            tiles: ["https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png"],
            encoding: "terrarium", tileSize: 256, maxzoom: 10,
          },
        },
        layers: [
          ...BASEMAP_LAYERS,
          {
            id: "satellite",
            type: "raster",
            source: "satellite",
            paint: {
              ...DARK_SATELLITE_PAINT,
              // Fade to the dark minimal base past the imagery's native zoom.
              "raster-opacity": [
                "interpolate", ["linear"], ["zoom"],
                SATELLITE_MAX_ZOOM + 0.2, 1,
                SATELLITE_MAX_ZOOM + 1.4, 0,
              ],
            },
          },
          {
            id: "boundaries",
            type: "line",
            source: "boundaries",
            paint: {
              "line-color": BOUNDARY_STYLE.color,
              "line-opacity": BOUNDARY_STYLE.opacity,
              "line-width": BOUNDARY_STYLE.width,
            },
          },
          ...PLACE_LAYERS,
        ],
      },
      center: HOME,
      zoom: globeZoom(el, initialInset),
      minZoom: 0.55,
      maxZoom: 12,
    });
    mapRef.current = map;
    map.setPadding({ left: initialInset, right: 0, top: 0, bottom: 0 });
    map.addControl(new maplibregl.AttributionControl({ compact: true }), "bottom-right");
    // The attribution can wrap to several lines and its height changes on drag.
    const credits = el.querySelector(".maplibregl-ctrl-bottom-right");
    const creditsObserver = new ResizeObserver(([entry]) => {
      el.parentElement?.style.setProperty("--credit-height", Math.ceil(entry.contentRect.height) + "px");
    });
    if (credits) creditsObserver.observe(credits);
    const reportView = () => setView({ center: map.getCenter().toArray(), zoom: map.getZoom() });
    map.on("moveend", reportView);
    const phone = window.matchMedia("(max-width: 760px)");
    const resize = () => {
      setCompact(phone.matches);
      setPanelOpen(!phone.matches);
    };
    phone.addEventListener("change", resize);
    (window as unknown as Record<string, unknown>).__geomMap = map;
    let satelliteFallback = false;
    map.on("error", (e) => {
      // Keep imagery visible at street zoom if vector geography is unavailable.
      if (!satelliteFallback && "sourceId" in e && e.sourceId === "geography" && map.getLayer("satellite")) {
        satelliteFallback = true;
        setFallback(true);
        setSatellite(true);
        map.setLayoutProperty("satellite", "visibility", "visible");
        map.setPaintProperty("satellite", "raster-opacity", 1);
      }
      const w = window as unknown as { __geomMapErrors?: string[] };
      (w.__geomMapErrors ??= []).push(String(e.error?.stack ?? e.error?.message ?? e));
      console.error("[GEOM map]", e.error?.message ?? e);
    });
    map.addControl(new maplibregl.NavigationControl({ showCompass: true, visualizePitch: true }), "top-right");
    map.addControl(new maplibregl.GlobeControl(), "top-right");

    // One hit test means the topmost marker wins over an underlying route.
    const tip = new maplibregl.Popup({ closeButton: false, closeOnClick: true, offset: 13, className: "atlas-tip" });
    const interactive = (pt: maplibregl.Point, r = 2) => map.queryRenderedFeatures([
      [pt.x - r, pt.y - r], [pt.x + r, pt.y + r],
    ]).find(f =>
      LAYER_DATASET[f.layer.id.replace(/-dot$/, "")] || /^(gx|pl-\w+)-(pt|cs)$/.test(f.layer.id)
    );
    map.on("mousemove", e => {
      if (map.isMoving() || e.originalEvent.buttons) return;
      const f = interactive(e.point);
      map.getCanvas().style.cursor = f ? "pointer" : "";
      if (!f) { tip.remove(); return; }
      const p = f.properties;
      const group = PLANT_GROUPS.find(g => f.layer.id === `pl-${g.id}-cs`);
      const label = p.point_count
        ? `${p.point_count.toLocaleString("en-US")} ${group ? group.label.toLowerCase() + " plants" : "extraction assets"} · Zoom in`
        : [p.name ?? p.n, p.country ?? p.c].filter(Boolean).join(" · ");
      tip.setLngLat(e.lngLat).setText(label);
      if (!tip.isOpen()) tip.addTo(map);
    });
    const hideTip = () => tip.remove();
    el.addEventListener("mouseleave", hideTip);
    map.on("movestart", hideTip);
    map.on("click", async e => {
      const f = interactive(e.point) ?? interactive(e.point, 7);
      if (!f) { setSelected(null); return; }
      const lngLat = f.geometry.type === "Point" ? f.geometry.coordinates as [number, number] : e.lngLat.toArray();
      if (f.properties.cluster) {
        const src = map.getSource(f.source) as maplibregl.GeoJSONSource;
        const zoom = await src.getClusterExpansionZoom(f.properties.cluster_id);
        if (!controller.signal.aborted) map.easeTo({ center: lngLat, zoom: Math.max(map.getZoom() + 1, zoom) });
        return;
      }
      const dataset = LAYER_DATASET[f.layer.id.replace(/-dot$/, "")] ?? (f.source === "gx" ? "goget" : "plants");
      setSelected({ dataset, record: f.properties, lngLat });
      if (window.innerWidth <= 760) setPanelOpen(false);
      map.easeTo({ center: lngLat, duration: 500, offset: [0, -Math.min(90, el.clientHeight / 7)] });
    });
    const loadFailure = (group: GroupKey, e: unknown) => {
      if (controller.signal.aborted) return;
      setFailed(prev => [...prev, group]);
      console.error("[GEOM map]", group, e);
    };
    map.on("load", () => {
      registerMapIcons(map);
      map.addSource("arctic-circle", { type: "geojson", data: arcticCircle() });
      map.addLayer({
        id: "arctic-circle", type: "line", source: "arctic-circle",
        paint: { "line-color": "#5e8ba6", "line-width": 1, "line-dasharray": [2, 3], "line-opacity": 0.65 },
      });

      map.addSource("pipelines", { type: "geojson", data: fc(pipelineFeatures()) });
      // line-dasharray is not data-driven in MapLibre, two layers instead.
      map.addLayer({
        id: "pipelines", type: "line", source: "pipelines",
        filter: ["==", ["get", "status"], "operating"],
        layout: { "line-cap": "round", "line-join": "round" },
        paint: {
          "line-color": ["match", ["get", "kind"], "gas", "#8fb4c9", "products", "#cbc3b1", "#c67c1b"],
          "line-width": ["interpolate", ["linear"], ["zoom"], 1, 1.2, 6, 2.6],
          "line-opacity": 0.85,
        },
      });
      map.addLayer({
        id: "pipelines-idle", type: "line", source: "pipelines",
        filter: ["!=", ["get", "status"], "operating"],
        layout: { "line-cap": "round", "line-join": "round" },
        paint: {
          "line-color": ["match", ["get", "kind"], "gas", "#8fb4c9", "products", "#cbc3b1", "#c67c1b"],
          "line-width": ["interpolate", ["linear"], ["zoom"], 1, 1.2, 6, 2.6],
          "line-opacity": 0.7,
          "line-dasharray": [2, 1.6],
        },
      });

      map.addSource("reserves", { type: "geojson", data: fc(reservesFeatures()) });
      map.addLayer({
        id: "reserves", type: "circle", source: "reserves",
        paint: {
          "circle-color": GROUPS.reserves.color, "circle-opacity": 0.22,
          "circle-stroke-color": GROUPS.reserves.color, "circle-stroke-width": 1.2,
          "circle-radius": ["interpolate", ["linear"], ["sqrt", ["get", "reserves"]], 0, 3, 17.5, 34],
        },
      });

      map.addSource("arctic", { type: "geojson", data: fc(arcticFeatures()) });
      map.addLayer({
        id: "arctic", type: "circle", source: "arctic",
        paint: {
          "circle-color": "transparent", "circle-radius": 10,
          "circle-stroke-color": GROUPS.arctic.color, "circle-stroke-width": 1.4, "circle-stroke-opacity": 0.85,
        },
      });

      const sourcesByLayer: Record<string, GeoJSON.Feature[]> = {
        oilgas: fieldFeatures(), base: siteFeatures("base"), precious: siteFeatures("precious"),
        battery: siteFeatures("battery"), ree: siteFeatures("ree"), nuclear: siteFeatures("nuclear"),
      };

      for (const id of POINT_LAYERS) {
        map.addSource(id, { type: "geojson", data: fc(sourcesByLayer[id]) });
        map.addLayer({
          id: id + "-dot", type: "circle", source: id, maxzoom: 4.5,
          paint: {
            "circle-radius": ["interpolate", ["linear"], ["zoom"], 1, 3.2, 4.5, 5],
            "circle-color": GROUPS[id].color, "circle-stroke-width": 1.4,
            "circle-stroke-color": "#08121a", "circle-opacity": 0.98,
          },
        });
        map.addLayer({
          id, type: "symbol", source: id, minzoom: 4.5,
          layout: {
            "icon-image": CURATED_ICON[id] as string,
            "icon-size": ["interpolate", ["linear"], ["zoom"], 1, 0.42, 6, 0.8],
            "icon-allow-overlap": true,
            "icon-ignore-placement": true,
          },
        });
      }

      reportView();
      setReady(true);

      // Power plants: lazy-load the signed dataset (same bytes the oracle
      // attests, /data/plants.json is the CDN copy of /api/datasets/plants),
      // split into typed clustered sources so every cluster carries its
      // category icon + color.
      fetch("/data/plants.json", { signal: controller.signal })
        .then((r) => r.json())
        .then(
          (ds: {
            plants: Array<{ name: string; country: string; fuel: string; mw: number; lat: number; lng: number }>;
          }) => {
          const data = fc(
            ds.plants.map((p) =>
              point(p.lng, p.lat, { n: p.name, c: p.country, f: p.fuel, mw: p.mw })
            )
          );
          if (controller.signal.aborted) return;

          const byGroup: Record<string, GeoJSON.Feature[]> = {};
          for (const g of PLANT_GROUPS) byGroup[g.id] = [];
          for (const f of data.features) {
            const grp = FUEL_GROUP[(f.properties as { f: string }).f] ?? "other";
            byGroup[grp].push(f);
          }

          for (const g of PLANT_GROUPS) {
            const srcId = `pl-${g.id}`;
            map.addSource(srcId, {
              type: "geojson",
              data: fc(byGroup[g.id]),
              cluster: true,
              clusterMaxZoom: 6,
              clusterRadius: 46,
              clusterProperties: { mw_sum: ["+", ["coalesce", ["get", "mw"], 0]] },
            });
            map.addLayer({
              id: `pl-${g.id}-cs`, type: "symbol", source: srcId,
              filter: ["has", "point_count"],
              layout: {
                "icon-image": g.icon + "-cluster",
                "icon-size": ["step", ["get", "point_count"], 0.63, 100, 0.8, 1000, 0.95],
                "icon-padding": 2,
                "text-field": ["get", "point_count_abbreviated"],
                "text-font": ["Noto Sans Regular"],
                "text-size": 11,
              },
              paint: {
                "text-color": "#edf1f3",
                "text-halo-color": "#0c1519",
                "text-halo-width": 1.1,
              },
            }, "oilgas");
            map.addLayer({
              id: `pl-${g.id}-pt`, type: "symbol", source: srcId,
              filter: ["!", ["has", "point_count"]],
              layout: {
                "icon-image": g.icon,
                "icon-size": ["interpolate", ["linear"], ["zoom"], 4, 0.28, 8, 0.48, 11, 0.62],
                "icon-allow-overlap": false,
              },
            }, "oilgas");

          }
          setPlantIndex(data.features.map(f => asItem(f, "plants", "plants")));
        })
        .catch(e => loadFailure("plants", e));

      // GEM extraction assets (GOGET): lazy-load the signed dataset,
      // clustered like plants, derrick glyph per asset.
      fetch("/data/goget.json", { signal: controller.signal })
        .then((r) => r.json())
        .then(
          (ds: {
            assets: Array<{
              project: string; country: string; status: string; fuel: string;
              type: string; operator?: string; parent?: string; lat?: number; lng?: number;
            }>;
          }) => {
            const feats: GeoJSON.Feature[] = [];
            for (const a of ds.assets) {
              if (a.lat === undefined || a.lng === undefined) continue;
              const props = {
                name: a.project, country: a.country,
                commodity: `${a.fuel} ${a.type}`, figure: "",
                operator: a.operator ?? "", status: a.status,
                note: "Global Energy Monitor GOGET · CC BY 4.0",
              };
              feats.push(point(a.lng, a.lat, props));

            }
            if (controller.signal.aborted) return;

            map.addSource("gx", {
              type: "geojson", data: fc(feats),
              cluster: true, clusterMaxZoom: 6, clusterRadius: 42,
            });
            map.addLayer({
              id: "gx-cs", type: "symbol", source: "gx",
              filter: ["has", "point_count"],
              layout: {
                "icon-image": "i-derrick-cluster",
                "icon-size": ["step", ["get", "point_count"], 0.63, 100, 0.8, 1000, 0.95],
                "icon-padding": 2,
                "text-field": ["get", "point_count_abbreviated"],
                "text-font": ["Noto Sans Regular"],
                "text-size": 11,
              },
              paint: {
                "text-color": "#edf1f3",
                "text-halo-color": "#0c1519",
                "text-halo-width": 1.1,
              },
            }, "oilgas");
            map.addLayer({
              id: "gx-pt", type: "symbol", source: "gx",
              filter: ["!", ["has", "point_count"]],
              layout: {
                "icon-image": "i-derrick",
                "icon-size": ["interpolate", ["linear"], ["zoom"], 4, 0.3, 8, 0.5, 11, 0.62],
                "icon-allow-overlap": false,
              },
            }, "oilgas");

            setGemIndex(feats.map(f => asItem(f, "goget", "goget")));
          }
        )
        .catch(e => loadFailure("goget", e));

      // GEM routed oil & NGL pipelines (GOIT): surveyed waypoint chains,
      // drawn under the curated trunk lines.
      fetch("/data/goit.json", { signal: controller.signal })
        .then((r) => r.json())
        .then(
          (ds: {
            pipelines: Array<{
              project: string; unit?: string; type: string; parent?: string;
              countries: string; status: string; capacity?: number; route?: string;
            }>;
          }) => {
            const feats: GeoJSON.Feature[] = [];
            for (const p of ds.pipelines) {
              if (!p.route) continue;
              // Route format: "lat,lng:lat,lng:…", branches separated by ";".
              const lines: [number, number][][] = [];
              for (const part of p.route.split(";")) {
                const pts = part
                  .split(":")
                  .map((seg) => seg.split(",").map(Number))
                  .filter((a) => a.length === 2 && a.every(Number.isFinite))
                  .map(([lat, lng]) => [lng, lat] as [number, number]);
                if (pts.length >= 2) lines.push(pts);
              }
              if (!lines.length) continue;
              feats.push({
                type: "Feature",
                geometry:
                  lines.length === 1
                    ? { type: "LineString", coordinates: lines[0] }
                    : { type: "MultiLineString", coordinates: lines },
                properties: {
                  name: p.unit ? `${p.project} · ${p.unit}` : p.project,
                  country: p.countries,
                  commodity: p.type.replace(/_/g, " ").replace(/s$/, ""),
                  figure: p.capacity ? `capacity ${p.capacity.toLocaleString("en-US")} (as published)` : "",
                  operator: p.parent ?? "", status: p.status,
                  note: "Global Energy Monitor GOIT · CC BY 4.0",
                  kind: p.type,
                },
              });
            }
            if (controller.signal.aborted) return;
            map.addSource("goit", { type: "geojson", data: fc(feats) });
            map.addLayer({
              id: "goit", type: "line", source: "goit",
              filter: ["==", ["get", "status"], "operating"],
              layout: { "line-cap": "round", "line-join": "round" },
              paint: {
                "line-color": ["match", ["get", "kind"], "ngl_pipelines", "#cbc3b1", "#b5773a"],
                "line-width": ["interpolate", ["linear"], ["zoom"], 1, 0.8, 6, 2],
                "line-opacity": 0.65,
              },
            }, "pipelines");
            map.addLayer({
              id: "goit-idle", type: "line", source: "goit",
              filter: ["!=", ["get", "status"], "operating"],
              layout: { "line-cap": "round", "line-join": "round" },
              paint: {
                "line-color": ["match", ["get", "kind"], "ngl_pipelines", "#cbc3b1", "#b5773a"],
                "line-width": ["interpolate", ["linear"], ["zoom"], 1, 0.8, 6, 2],
                "line-opacity": 0.45,
                "line-dasharray": [2, 1.6],
              },
            }, "pipelines");
            setRouteIndex(feats.map(f => asItem(f, "goit", "goit")));
          }
        )
        .catch(e => loadFailure("goit", e));
    });

    return () => {
      controller.abort();
      creditsObserver.disconnect();
      phone.removeEventListener("change", resize);
      el.removeEventListener("mouseleave", hideTip);
      tip.remove();
      map.remove();
      mapRef.current = null;
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    syncLayers(map, visible, fuel);
  }, [ready, visible, fuel, plantIndex, gemIndex, routeIndex]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    map.setLayoutProperty("satellite", "visibility", satellite ? "visible" : "none");
  }, [ready, satellite]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    map.setPadding({ left: inset });
    // Keep an untouched globe framed after rotation or panel collapse.
    const reframe = () => {
      const el = map.getContainer();
      if (!el.clientWidth || map.isMoving() || map.getZoom() > 2.6 || map.getPitch()) return;
      if (map.getCenter().distanceTo(maplibregl.LngLat.convert(HOME)) < 1000) {
        map.setZoom(globeZoom(el, inset));
      }
    };
    const observer = new ResizeObserver(reframe);
    observer.observe(map.getContainer());
    return () => observer.disconnect();
  }, [inset, ready]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !selected) return;
    const ring = document.createElement("div");
    ring.className = "atlas-ring";
    const marker = new maplibregl.Marker({ element: ring }).setLngLat(selected.lngLat).addTo(map);
    return () => { marker.remove(); };
  }, [selected]);

  useEffect(() => {
    if (!focusRequest || !ready) return;
    const { lngLat, zoom, props, dataset } = focusRequest;
    const frame = requestAnimationFrame(() => {
      mapRef.current?.flyTo({ center: lngLat, zoom, duration: 1300, offset: [0, -85] });
      if (props && dataset) setSelected({ dataset, record: props, lngLat });
      if (window.innerWidth <= 760) setPanelOpen(false);
    });
    return () => cancelAnimationFrame(frame);
  }, [focusRequest, ready]);

  const setTerrainEnabled = (on: boolean) => {
    const map = mapRef.current;
    if (!map) return;
    if (!ready) return;
    setTerrain3d(on);
    if (on) {
      map.easeTo({ pitch: 45, duration: 600 });
      map.setTerrain({ source: "dem", exaggeration: 1.35 });
      if (!map.getLayer("hillshade")) {
        map.addLayer(
          {
            id: "hillshade", type: "hillshade", source: "dem", minzoom: 3.5,
            paint: {
              "hillshade-shadow-color": "#04080c", "hillshade-highlight-color": "#2a4552",
              "hillshade-accent-color": "#0c1519", "hillshade-exaggeration": 0.55,
            },
          },
          // Before load the data layers don't exist yet; top of stack is fine.
          map.getLayer("arctic-circle") ? "arctic-circle" : undefined
        );
      }
    } else {
      map.setTerrain(null);
      if (map.getLayer("hillshade")) map.removeLayer("hillshade");
      if (map.getPitch() > 0) map.easeTo({ pitch: 0, duration: 600 });
    }
  };


  const fly = (lngLat: [number, number], zoom: number) => {
    mapRef.current?.flyTo({ center: lngLat, zoom, duration: 1500, offset: [0, -85] });
  };

  const inspect = (item: SearchItem, zoom = 8) => {
    setQuery("");
    setVisible(v => ({ ...v, [item.group]: true }));
    if (item.group === "plants") setFuel("all");
    setSelected({ dataset: item.dataset, record: item.record, lngLat: item.lngLat });
    if (compact) setPanelOpen(false);
    fly(item.lngLat, zoom);
  };

  const reset = () => {
    const map = mapRef.current;
    if (!map) return;
    setSelected(null);
    setQuery("");
    setTerrainEnabled(false);
    map.setProjection({ type: "globe" });
    map.flyTo({ center: HOME, zoom: globeZoom(map.getContainer(), inset), pitch: 0, bearing: 0, duration: 1200 });
  };

  const preset = (keys: GroupKey[]) => {
    setSelected(null);
    setFuel("all");
    setVisible(enabledLayers(keys));
  };
  const enabled = GROUP_KEYS.filter(k => visible[k]).length;
  const searching = query.trim().length >= 2;
  const places = SPOTLIGHT.flatMap(place => {
    const item = searchIndex.find(x => x.name === place.name);
    return item ? [{ ...item, zoom: place.zoom }] : [];
  });
  const resultRows = searching ? results : places;
  return (
    <div className={`map-shell atlas ${panelOpen ? "atlas-open" : ""}`}
      onKeyDown={e => {
        if (e.key !== "Escape") return;
        if (query) setQuery("");
        else if (selected) setSelected(null);
        else setPanelOpen(false);
      }}>
      <div ref={containerRef} className="map-canvas" />
      <aside className="atlas-panel" aria-label="Map controls">
        <button className="atlas-heading" onClick={() => setPanelOpen(v => !v)} aria-expanded={panelOpen} aria-controls="atlas-panel-body">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
            <path d="M2 7l10-5 10 5-10 5zM2 12l10 5 10-5M2 17l10 5 10-5"/>
          </svg>
          <span>{panelOpen ? "Resource atlas" : "Layers"}</span>
          <small>{enabled}/{GROUP_KEYS.length}</small>
          <svg width="14" height="14" viewBox="0 0 14 14" stroke="currentColor" fill="none" aria-hidden="true"><path d={panelOpen ? "M2 9l5-5 5 5" : "M2 5l5 5 5-5"}/></svg>
        </button>
        {panelOpen && <div id="atlas-panel-body">
          <div className="atlas-search">
            <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true"><circle cx="8" cy="8" r="6"/><path d="M13 13l5 5"/></svg>
            <input ref={searchRef} placeholder="Find an asset or country" aria-label="Search assets"
              value={query} onChange={e => setQuery(e.target.value)}
              onKeyDown={e => { if (e.key === "Enter" && results[0]) inspect(results[0]); }}/>
            {query && <button aria-label="Clear search" onClick={() => { setQuery(""); searchRef.current?.focus(); }}>×</button>}
          </div>
          {!searching && <div className="atlas-tabs">
            {(["Layers", "Explore"] as const).map(t => <button key={t} aria-pressed={tab === t}
              onClick={() => setTab(t)}>{t}</button>)}
          </div>}
          <div className="atlas-scroll" key={searching ? query : tab}>
            {searching || tab === "Explore" ? <>
              <div className="atlas-sub">{searching ? "Search results" : "Featured locations"}</div>
              {!resultRows.length && <p role="status">No matching assets. Try a country or commodity.</p>}
              {resultRows.map((item, i) => <button className="atlas-result" key={item.name + i}
                onClick={() => inspect(item, !searching ? places[i].zoom : 8)}>
                <i style={{ background: GROUPS[item.group].color }} />
                <span>{item.name}<small>{item.sub}</small></span><b>↗</b>
              </button>)}
            </> : <>
              <div className="atlas-presets">
                <button aria-pressed={enabled === OVERVIEW.length && OVERVIEW.every(k => visible[k])}
                  onClick={() => preset(OVERVIEW)}>Overview</button>
                <button aria-pressed={enabled === GROUP_KEYS.length && fuel === "all"}
                  onClick={() => preset(GROUP_KEYS)}>Show all</button>
                <button aria-pressed={enabled === 0} onClick={() => preset([])}>Clear</button>
              </div>
              {SECTORS.map(sector => <section key={sector.title}>
                <div className="atlas-sub">{sector.title}
                  <button title={"Show only " + sector.title} aria-label={"Show only " + sector.title}
                    onClick={() => preset(sector.keys)}>Only</button>
                </div>
                {sector.keys.map(key => <div key={key}>
                  <button className="atlas-layer" onClick={() => {
                    setVisible(prev => ({ ...prev, [key]: !prev[key] }));
                    setSelected(null);
                  }} aria-pressed={visible[key]} title={GROUPS[key].hint}>
                    <i style={{ background: GROUPS[key].color }}/>
                    <span>{GROUPS[key].label}</span>
                    <small>{failed.includes(key) ? "Error" : counts[key] === 0 ? "…" : (counts[key] ?? searchIndex.filter(x => x.group === key).length).toLocaleString("en-US")}</small>
                    <b aria-hidden="true" />
                  </button>
                  {key === "plants" && visible.plants && <div className="atlas-fuels">
                    {FUEL_CHIPS.map(c => <button key={c.id} aria-pressed={fuel === c.id} onClick={() => { setFuel(c.id); setSelected(null); }}>{c.label}</button>)}
                  </div>}
                </div>)}
              </section>)}
              <details><summary>Legend &amp; sources</summary>
                <p>Hover for names. Select a marker or route for details. Numbered clusters zoom in.</p>
                <p>Reserve circles scale with billion barrels. Dashed pipeline segments are non-operating. The dashed polar line marks the Arctic Circle.</p>
                <p>Curated layers are seed data. Verify before publication. Trunk pipeline routes are schematic.</p>
                <p>Plants, extraction and routed pipelines © Global Energy Monitor · GIPT, GOGET, GOIT · CC BY 4.0</p>
              </details>
            </>}
          </div>
        </div>}
      </aside>

      <div className="atlas-tools" aria-label="Map appearance">
        <button disabled={!ready || fallback} aria-pressed={satellite} onClick={() => setSatellite(true)}>Satellite</button>
        <button disabled={!ready || fallback} aria-pressed={!satellite} onClick={() => setSatellite(false)}>Dark</button>
        <button disabled={!ready} aria-pressed={terrain3d} title="Toggle 3D terrain" aria-label="3D terrain"
          onClick={() => setTerrainEnabled(!terrain3d)}>
          <svg width="17" height="16" viewBox="0 0 20 16" stroke="currentColor" fill="none" strokeWidth="1.4" aria-hidden="true"><path d="M1 14L8 2l4 7 3-4 4 9H1z"/></svg>3D
        </button>
      </div>
      <button className="atlas-reset" onClick={reset} disabled={!ready} title="Reset globe view" aria-label="Reset globe view">
        <svg width="18" height="18" viewBox="0 0 20 20" stroke="currentColor" fill="none" strokeWidth="1.5" aria-hidden="true"><circle cx="10" cy="10" r="6.5"/><path d="M10 0v6m0 8v6M0 10h6m8 0h6"/></svg>
      </button>
      <div className="atlas-stage">
        {selected ? <AssetCard selection={selected} close={() => setSelected(null)}
          locate={() => fly(selected.lngLat, Math.min(12, Math.max(7, view.zoom + 1)))}/> :
          <div className="atlas-position">
            {fallback ? "Satellite fallback" : !ready ? "Loading map…" : <>{coords(view.center)} <span>Z {view.zoom.toFixed(1)}</span></>}
          </div>}
      </div>
    </div>
  );
}
