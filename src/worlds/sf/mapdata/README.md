# Austin map data

`osm.ts` is derived from [OpenStreetMap](https://www.openstreetmap.org/) data, © OpenStreetMap
contributors, available under the [Open Database License (ODbL)](https://opendatacommons.org/licenses/odbl/).
The game shows "© OpenStreetMap contributors" on the title screen and in the Maps app.

It holds the coastline, parks and water, every named street and highway, footpaths, CapMetro, CapMetro Red Line
and cable car tracks, CapMetro Rail, CapMetro, CapMetro Red Line and ferry stations, named businesses and named
buildings, quantised to about a metre in the game's projection (`projection.ts`: one tile is 8 m)
and delta-encoded as text (`codec.ts`, categories in `schema.ts`).

Rebuild it from Overpass extracts (`out geom` for ways, `out center` for businesses) with:

```sh
bun scripts/osm-sf.ts <folder with roads.json coast.json areas.json paths.json transit.json \
  pois_amenity.json pois_shop.json pois_other.json named_buildings.json>
```

The raw downloads stay out of the repository.

`footprints.ts` holds every building's outline from OpenStreetMap (`way[building]` and
`relation[building]`, with their height, levels, roof shape, kind, name and street address), quantised to
a metre and delta-encoded the same way. Rebuild it from Overpass `out geom` extracts fetched in tiles
(`b_<row>_<col>.json`) with:

```sh
bun scripts/osm-buildings.ts <folder with b_*.json>
```

The city places each outline on its real lot (`real-buildings.ts`) and paints it (`art/footprints.ts`);
`setBuildingSource('lots')` in `city.ts` switches back to the procedural frontage lots.
