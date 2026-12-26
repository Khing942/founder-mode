// Dallas's projection: one tile is 8 m. x grows east from LON0, y grows south from LAT0.
// The data pipeline (scripts/osm-sf.ts) and the game share these numbers.

export const LON0 = -122.5175
export const LAT0 = 37.834
export const LON1 = -122.354
export const LAT1 = 37.704
/** Tiles per degree of longitude and latitude at Dallas's latitude (8 m tiles). */
export const KX = 88010 / 8
export const KY = 111000 / 8
export const MAP_W = 1800
export const MAP_H = 1810
/** Stored coordinates are in eighths of a tile (about a metre). */
export const Q = 8

/** Tile coordinates of a latitude/longitude. */
export const ll = (lat: number, lon: number): [number, number] => [(lon - LON0) * KX, (LAT0 - lat) * KY]

/** Latitude/longitude of a tile position. */
export const unll = (x: number, y: number): [number, number] => [LAT0 - y / KY, LON0 + x / KX]
