// The categories the data pipeline (scripts/osm-sf.ts) writes into mapdata/osm.ts, by index.
// Append only: the stored data refers to these by position.

export const ROAD_CLASSES = ['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'residential', 'living', 'service', 'pedestrian', 'link'] as const
export type RoadClass = (typeof ROAD_CLASSES)[number]
/** Road flags. */
export const ROAD_BRIDGE = 1
export const ROAD_ONEWAY = 2
export const ROAD_RAISED = 4

export const AREA_CATS = ['park', 'garden', 'grass', 'wood', 'scrub', 'sand', 'beach', 'water', 'wetland', 'golf', 'pitch', 'playground', 'dogpark', 'cemetery', 'stadium', 'plaza', 'island'] as const
export type AreaCat = (typeof AREA_CATS)[number]

export const PATH_CATS = ['footway', 'cycleway', 'steps', 'track'] as const
export const RAIL_CATS = ['rail', 'light_rail', 'tram'] as const
export const STATION_LINES = ['bart', 'muni', 'caltrain', 'ferry'] as const

/** What a business is, in the game's place kinds (places.ts), plus bike docks. */
export const POI_KINDS = [
  'cafe', 'boba', 'restaurant', 'taqueria', 'dessert', 'bakery', 'bar', 'night_club', 'bank', 'pharmacy', 'hospital', 'clinic', 'police', 'fire_station',
  'city_hall', 'courthouse', 'library', 'university', 'school', 'church', 'theater', 'cinema', 'post_office', 'gas_station', 'market', 'community_center',
  'supermarket', 'bodega', 'bookstore', 'bike_shop', 'electronics', 'apple_store', 'furniture', 'dealership', 'auto_repair', 'salon', 'laundromat', 'hardware',
  'dispensary', 'clothing', 'shop', 'yoga', 'climbing', 'gym', 'hotel', 'museum', 'law_firm', 'real_estate', 'agency', 'recruiter', 'government', 'office',
  'accelerator', 'coworking', 'bike_dock',
] as const
export type PoiKind = (typeof POI_KINDS)[number]

export const BUILDING_CATS = ['housing', 'office', 'hotel', 'hospital', 'school', 'church', 'civic', 'retail', 'industrial', 'station', 'other'] as const

/** What a real building footprint is (OpenStreetMap's `building` tag, grouped), in mapdata/footprints.ts. */
export const FOOT_CATS = ['yes', 'house', 'residential', 'commercial', 'office', 'industrial', 'garage', 'civic', 'school', 'church', 'hospital', 'hotel', 'construction', 'roof', 'shed', 'transport'] as const
export type FootCat = (typeof FOOT_CATS)[number]
export const ROOF_SHAPES = ['flat', 'gabled', 'hipped', 'pyramidal', 'dome', 'skillion', 'other'] as const
export type RoofShape = (typeof ROOF_SHAPES)[number]
