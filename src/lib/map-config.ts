import type { LayerSpecification, SymbolLayerSpecification } from "maplibre-gl";

/** Centralized visual configuration for the GEOM globe.
 *  Basemaps, atmosphere, and semantic-zoom thresholds live here so the
 *  map component stays free of magic numbers. */

/** NASA GIBS Blue Marble (shaded relief + bathymetry), public domain,
 *  no API key, max native zoom 8. A licensed provider (Esri, MapTiler,
 *  Mapbox satellite) can be configured via env without code changes. */
export const SATELLITE_TILE_URL =
  process.env.NEXT_PUBLIC_SATELLITE_TILE_URL ||
  "https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/BlueMarble_ShadedRelief_Bathymetry/default/GoogleMapsCompatible_Level8/{z}/{y}/{x}.jpeg";

export const SATELLITE_ATTRIBUTION =
  process.env.NEXT_PUBLIC_SATELLITE_ATTRIBUTION ||
  "imagery © <a href='https://earthdata.nasa.gov/gibs'>NASA EOSDIS GIBS</a>";

export const SATELLITE_TILE_SIZE = Number(
  process.env.NEXT_PUBLIC_SATELLITE_TILE_SIZE || 256
);

/** Native zoom ceiling of the configured satellite source. Above this the
 *  satellite layer fades out and the dark minimal base takes over. */
export const SATELLITE_MAX_ZOOM = Number(
  process.env.NEXT_PUBLIC_SATELLITE_MAX_ZOOM || 8
);

/** Raster paint treatment that turns daytime Blue Marble into the GEOM
 *  "dark satellite" look: desaturated, dimmed, slight contrast lift so
 *  deserts/ice/topography stay legible without a bright blue-marble feel. */
export const DARK_SATELLITE_PAINT = {
  "raster-saturation": -0.55,
  "raster-brightness-max": 0.52,
  "raster-brightness-min": 0.03,
  "raster-contrast": 0.16,
} as const;

/** Native MapLibre sky/atmosphere. Rendered by the engine, so the rim is
 *  always aligned with the globe silhouette at any pitch/zoom/resize. */
export const ATMOSPHERE = {
  /* Transparent space: lets the page's strata background show behind the
     globe while the horizon rim glow stays engine-rendered. */
  "sky-color": "rgba(11, 26, 36, 0)",
  "horizon-color": "#274b5e",
  "fog-color": "#0c1519",
  "sky-horizon-blend": 0.7,
  "horizon-fog-blend": 0.55,
  "fog-ground-blend": 0.85,
} as const;

/** Country context over satellite imagery. */
export const BOUNDARY_STYLE = {
  color: "#7e97a6",
  opacity: 0.28,
  width: 0.7,
} as const;

// Draw geography locally from vector features. A raster provider's error
// image can otherwise cover the entire globe, even on an HTTP 200 response.
export const BASEMAP_LAYERS: LayerSpecification[] = [
  { id: "land", type: "background", paint: { "background-color": "#1b2b32" } },
  {
    id: "landcover", type: "fill", source: "geography", "source-layer": "landcover",
    minzoom: 7,
    paint: {
      "fill-color": ["match", ["get", "class"], "wood", "#1a3534", "ice", "#374d56", "#22353b"],
    },
  },
  {
    id: "water", type: "fill", source: "geography", "source-layer": "water",
    paint: { "fill-color": "#091820" },
  },
  {
    id: "rivers", type: "line", source: "geography", "source-layer": "waterway",
    minzoom: 8,
    paint: { "line-color": "#0e202e", "line-width": 1.4 },
  },
  {
    id: "roads", type: "line", source: "geography", "source-layer": "transportation",
    minzoom: 8,
    filter: ["in", "class", "motorway", "trunk", "primary", "secondary", "tertiary", "minor"],
    paint: {
      "line-color": "#495a62",
      "line-width": ["interpolate", ["linear"], ["zoom"], 8, 0.5, 12, 1.5],
    },
  },
];

const placeLayout: SymbolLayerSpecification["layout"] = {
  "text-field": ["coalesce", ["get", "name:en"], ["get", "name:latin"], ["get", "name"]],
  "text-font": ["Noto Sans Regular"],
  "symbol-sort-key": ["coalesce", ["get", "rank"], 100],
  "text-padding": 6,
};

const placePaint: SymbolLayerSpecification["paint"] = {
  "text-color": "#d2dee5", "text-halo-color": "#0c1519", "text-halo-width": 1.4,
};

export const PLACE_LAYERS: SymbolLayerSpecification[] = [
  {
    id: "settlements", type: "symbol", source: "geography", "source-layer": "place",
    minzoom: 4,
    filter: ["in", "class", "city", "town", "village"],
    layout: {
      ...placeLayout,
      "text-size": ["interpolate", ["linear"], ["zoom"], 4, 11, 12, 14],
    },
    paint: placePaint,
  },
  {
    id: "countries", type: "symbol", source: "geography", "source-layer": "place",
    maxzoom: 8,
    filter: ["==", "class", "country"],
    layout: {
      ...placeLayout,
      "text-transform": "uppercase", "text-letter-spacing": 0.12,
      "text-size": ["interpolate", ["linear"], ["zoom"], 1, 10, 6, 15],
    },
    paint: placePaint,
  },
];

/** Not consumed yet, reserved for the planned semantic-zoom system
 *  (global / regional / local display modes). Safe to build against. */
export type SemanticZoomMode = "global" | "regional" | "local";
export const SEMANTIC_ZOOM = {
  globalMaxZoom: 2.8,
  regionalMaxZoom: 6.5,
} as const;

export function semanticMode(zoom: number): SemanticZoomMode {
  if (zoom <= SEMANTIC_ZOOM.globalMaxZoom) return "global";
  if (zoom <= SEMANTIC_ZOOM.regionalMaxZoom) return "regional";
  return "local";
}
