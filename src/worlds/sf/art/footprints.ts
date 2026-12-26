// Real buildings painted from their footprints (real-buildings.ts): the outline raised by the
// building's height the way landmarks are (landmarks.ts: from above, a little from the south), so the
// roof is the outline lifted and the walls that face the viewer hang below it, each at its true angle
// with windows in rows along it, the door on the street side. Conventions are in ./ART.md.
//
// How a building looks is an art format: a style per kind of building (Victorian, Sunset stucco,
// glass tower, brick warehouse...), each a set of treatments (wall material, windows, ground floor,
// cornice, roof) and colours. SF_FORMAT is Dallas's; setArtFormat swaps the whole city's look.

import { type Color, Pix, hex, hueShade, mix, rgb, shade } from '../../../engine/art/pix'
import { hash, hashStr } from '../../../engine/math'
import { TILE } from '../../../engine/types'
import type { Building, City } from '../city'
import { DISTRICTS, type District } from '../geo'
import { BIG_TECH, HACKER_HOUSES, PLACES } from '../places'
import { type BillboardSpot, billboardFor, buildingBillboard } from './billboards'
import { zpx } from './landmarks'
import { inPublic } from '../streets'
import { signage, signCat } from './signs'
import { isFounderSpot } from '../founder-spots' // lm:
import { isMainSpot } from '../main-streets' // lm:

// ---------------------------------------------------------------- the art format

export type FootStyle =
  | 'victorian'
  | 'edwardian'
  | 'sunset'
  | 'marina'
  | 'cottage'
  | 'mansion'
  | 'modern'
  | 'apartment'
  | 'sro'
  | 'chinatown'
  | 'storefront'
  | 'warehouse'
  | 'industrial'
  | 'glass'
  | 'tower'
  | 'stone'
  | 'civic'
  | 'church'
  | 'garage'
  | 'shed'
  | 'canopy'
  | 'construction'
  | 'pavilion'

export type Texture = 'siding' | 'stucco' | 'brick' | 'stone' | 'shingle' | 'glass' | 'concrete' | 'corrugated' | 'plain'

/** One style's treatments. Sizes are art pixels (a metre is about 4). */
export interface StyleDef {
  tex: Texture
  /** What the street floor shows: a front door, a garage under the house, shop windows, a lobby, loading doors. */
  ground: 'door' | 'garage' | 'shop' | 'lobby' | 'loading'
  /** Ground floor height. */
  gf: number
  /** Window width, height and spacing along the wall. */
  win: readonly [number, number, number]
  /** The band along the top of the walls. */
  cornice: 'none' | 'parapet' | 'box' | 'ornate'
  roof: 'flat' | 'gable' | 'hip' | 'tile'
  /** Trim around every window (painted ladies). */
  frames?: boolean
  fireEscape?: boolean
  /** Wall colours of its own; otherwise the neighbourhood's palette. */
  walls?: readonly string[]
  trims: readonly string[]
  roofs: readonly string[]
}

export interface ArtFormat {
  id: string
  styles: Record<FootStyle, StyleDef>
  /** The style a building gets, from its kind, size and neighbourhood. */
  choose(b: Building, d: District | undefined, r: number): FootStyle
}

/** Flat roofs are a patchwork: tar, gravel, white membrane, weathered grey. */
const FLAT_ROOFS = ['#8e8a84', '#9c968c', '#7d7872', '#a8a296', '#6f6b68', '#b4b0a8', '#cfcdc6', '#5c595b', '#bdb6a8']
const DARK_ROOFS = ['#4b4656', '#5a4a48', '#3e4a52', '#58565c', '#6a4e44']
const TILE_ROOFS = ['#b5553a', '#a8482f', '#c0643e', '#b8603e']
const TRIM = ['#f3ecdc', '#f6f2e8', '#ece4d2', '#efe8d8']
const BRICK = ['#9c4a3a', '#a5583f', '#8a4636', '#b0643f', '#7d3f35', '#94503c']
const STONE = ['#d8cfbd', '#c8bea8', '#e0d8c4', '#b8ae98', '#cfc6b0']
const CONCRETE = ['#c9c4b8', '#b9b4aa', '#d6d1c6', '#aeaaa2']
const GLASS = ['#5f7f98', '#6f8fa8', '#4f6f88', '#7a9ab8', '#557590']
const METAL = ['#a8b0b4', '#98a4a8', '#b8bcb4', '#8a9a9a', '#b4a890']

const STYLES: Record<FootStyle, StyleDef> = {
  victorian: { tex: 'siding', ground: 'door', gf: 17, win: [4, 9, 9], cornice: 'ornate', roof: 'gable', frames: true, trims: TRIM, roofs: DARK_ROOFS },
  edwardian: { tex: 'siding', ground: 'garage', gf: 15, win: [5, 8, 9], cornice: 'box', roof: 'flat', frames: true, trims: TRIM, roofs: FLAT_ROOFS },
  sunset: { tex: 'stucco', ground: 'garage', gf: 14, win: [9, 7, 13], cornice: 'parapet', roof: 'flat', trims: TRIM, roofs: FLAT_ROOFS },
  marina: { tex: 'stucco', ground: 'garage', gf: 14, win: [6, 8, 11], cornice: 'none', roof: 'tile', trims: TRIM, roofs: TILE_ROOFS },
  cottage: { tex: 'shingle', ground: 'door', gf: 15, win: [5, 7, 10], cornice: 'none', roof: 'gable', frames: true, trims: TRIM, roofs: ['#6a5e58', '#7a6a5e', '#5e6268', '#8a6a52'] },
  mansion: { tex: 'stucco', ground: 'door', gf: 18, win: [5, 10, 10], cornice: 'ornate', roof: 'hip', frames: true, trims: TRIM, roofs: ['#4e5866', '#5a5e66', '#4a4e56'] },
  modern: { tex: 'plain', ground: 'garage', gf: 15, win: [12, 9, 16], cornice: 'none', roof: 'flat', walls: ['#3a3a40', '#d8d4cc', '#8a6a4a', '#f0ece4', '#5a6066'], trims: ['#2a2a2e', '#e8e4dc'], roofs: FLAT_ROOFS },
  apartment: { tex: 'stucco', ground: 'lobby', gf: 17, win: [5, 8, 9], cornice: 'box', roof: 'flat', fireEscape: true, trims: TRIM, roofs: FLAT_ROOFS },
  sro: { tex: 'brick', ground: 'shop', gf: 17, win: [4, 8, 8], cornice: 'box', roof: 'flat', fireEscape: true, walls: BRICK, trims: ['#d8cfbb', '#c8bea8'], roofs: FLAT_ROOFS },
  chinatown: { tex: 'stucco', ground: 'shop', gf: 17, win: [5, 8, 10], cornice: 'ornate', roof: 'flat', walls: ['#c8463a', '#e6c26a', '#5f9a7a', '#d8d0bc', '#e8dcc0'], trims: ['#2f6a4a', '#e0b040', '#c8463a'], roofs: FLAT_ROOFS },
  storefront: { tex: 'stucco', ground: 'shop', gf: 18, win: [6, 8, 11], cornice: 'parapet', roof: 'flat', trims: TRIM, roofs: FLAT_ROOFS },
  warehouse: { tex: 'brick', ground: 'loading', gf: 18, win: [7, 10, 13], cornice: 'parapet', roof: 'flat', walls: BRICK, trims: ['#d9cfbb', '#cfc6b4'], roofs: FLAT_ROOFS },
  industrial: { tex: 'corrugated', ground: 'loading', gf: 20, win: [10, 4, 30], cornice: 'none', roof: 'flat', walls: METAL, trims: ['#d0d4d8', '#8a8f95'], roofs: ['#9aa0a4', '#8a8f95', '#a8aaa4'] },
  glass: { tex: 'glass', ground: 'lobby', gf: 16, win: [4, 9, 6], cornice: 'parapet', roof: 'flat', walls: GLASS, trims: ['#c8d0d8', '#b8c0c8'], roofs: ['#8a8e94', '#a8aaae', '#7a7e84'] },
  tower: { tex: 'concrete', ground: 'lobby', gf: 18, win: [3, 7, 6], cornice: 'box', roof: 'flat', walls: [...CONCRETE, ...STONE], trims: ['#c9c3b6', '#e0dcd0'], roofs: ['#6e6c6a', '#7a7e84', '#5e6a72'] },
  stone: { tex: 'stone', ground: 'lobby', gf: 19, win: [4, 9, 8], cornice: 'ornate', roof: 'flat', walls: STONE, trims: ['#f0e8d6', '#e6dcc6'], roofs: FLAT_ROOFS },
  civic: { tex: 'stone', ground: 'lobby', gf: 20, win: [4, 11, 9], cornice: 'ornate', roof: 'flat', walls: ['#e0d8c4', '#d8cfbd', '#e8e0cc'], trims: ['#f6f0e0'], roofs: ['#8a9a94', '#9c968c'] },
  church: { tex: 'stone', ground: 'lobby', gf: 22, win: [5, 18, 12], cornice: 'box', roof: 'gable', walls: ['#d8cfbd', '#e6dcc6', '#c8b8a0', '#f0e8d8'], trims: ['#f6f0e0'], roofs: ['#4e525a', '#5a4a48'] },
  garage: { tex: 'plain', ground: 'garage', gf: 14, win: [0, 0, 99], cornice: 'none', roof: 'flat', walls: ['#c8c2b6', '#b8b2a6', '#d4cec2', '#a8a296'], trims: ['#e8e2d6'], roofs: FLAT_ROOFS },
  shed: { tex: 'plain', ground: 'door', gf: 12, win: [0, 0, 99], cornice: 'none', roof: 'flat', walls: ['#a89a84', '#8a7a64', '#c8beaa', '#9a9a8a'], trims: ['#e8e2d6'], roofs: ['#6a625a', '#7a7268', '#5a5a5e'] },
  canopy: { tex: 'plain', ground: 'door', gf: 0, win: [0, 0, 99], cornice: 'none', roof: 'flat', walls: ['#d0ccc4'], trims: ['#e8e4dc'], roofs: ['#d8d4cc', '#c8c4bc', '#b8b4ac'] },
  construction: { tex: 'plain', ground: 'door', gf: 0, win: [0, 0, 99], cornice: 'none', roof: 'flat', walls: ['#c89a5a'], trims: ['#e8e2d6'], roofs: ['#8a6a4a'] },
  pavilion: { tex: 'plain', ground: 'door', gf: 0, win: [0, 0, 99], cornice: 'none', roof: 'hip', walls: ['#f0ece2'], trims: ['#e8e2d6'], roofs: ['#5e6a72', '#6a5e58'] },
}

const HOME_STYLES = new Set<FootStyle>(['victorian', 'edwardian', 'sunset', 'marina', 'cottage', 'mansion', 'modern'])
const FROM_DISTRICT: Record<string, FootStyle> = {
  victorian: 'victorian', edwardian: 'edwardian', sunset: 'sunset', marina: 'marina', cottage: 'cottage', mansion: 'mansion', modern_house: 'modern',
  apartment: 'apartment', sro: 'sro', chinatown: 'chinatown', storefront: 'storefront', warehouse: 'warehouse', industrial: 'industrial', glass: 'glass', tower: 'tower', stone: 'stone',
}
const CIVIC = new Set(['government', 'school', 'university', 'library', 'museum', 'police', 'fire_station', 'courthouse', 'city_hall', 'community_center', 'post_office', 'theater', 'cinema'])

/** A neighbourhood's styles (first most common), sorted into what each kind of building may take. */
interface HoodStyles {
  homes: FootStyle[]
  mansions: FootStyle[]
  flats: FootStyle[]
  offices: FootStyle[]
  over: FootStyle[]
}
const hoodStyles = new Map<District | undefined, HoodStyles>()
function stylesOf(d: District | undefined): HoodStyles {
  let h = hoodStyles.get(d)
  if (h) return h
  const ds = (d?.styles ?? ['edwardian']).map((s) => FROM_DISTRICT[s]).filter((s): s is FootStyle => !!s)
  h = {
    homes: ds.filter((s) => HOME_STYLES.has(s) && s !== 'mansion'),
    mansions: ds.filter((s) => HOME_STYLES.has(s)),
    flats: ds.filter((s) => s === 'victorian' || s === 'edwardian'),
    offices: ds.filter((s) => s !== 'sunset' && !HOME_STYLES.has(s)),
    over: ds.filter((s) => s === 'victorian' || s === 'edwardian' || s === 'apartment' || s === 'sro'),
  }
  hoodStyles.set(d, h)
  return h
}

/** The real hacker house a building is (its look: style and facade colour). */
const hackerHouse = (b: Building) => HACKER_HOUSES.find((h) => `hh_${h.slug}` === b.id)

const pick = (list: readonly FootStyle[], fallback: FootStyle, r: number) => (list.length ? list[Math.floor(r * list.length) % list.length]! : fallback)

/** Open-sided garden buildings: pavilions, gazebos, bandstands, pagodas. */
const PAVILION = /pavil+ion|gazebo|bandstand|pagoda|tea house/i

function chooseSF(b: Building, d: District | undefined, r: number): FootStyle {
  const ds = stylesOf(d)
  const area = b.w * b.d
  const tall = b.floors
  if (b.name && PAVILION.test(b.name) && area <= 9 && b.kind !== 'cafe' && b.kind !== 'restaurant') return 'pavilion'
  switch (b.fcat) {
    case 'garage':
      return 'garage'
    case 'shed':
    case 'transport':
      return b.fcat === 'transport' ? 'industrial' : 'shed'
    case 'roof':
      return 'canopy'
    case 'construction':
      return 'construction'
  }
  const kind = b.kind
  // A park's restroom or clubhouse: plain civic stucco, not a house dropped on the lawn.
  if (kind === 'annex' && area <= 8) return 'civic'
  const hh = kind === 'hacker_house' ? hackerHouse(b) : undefined
  if (hh?.style && FROM_DISTRICT[hh.style]) return FROM_DISTRICT[hh.style]!
  if (kind === 'church') return 'church'
  if (kind === 'hospital' || kind === 'clinic') return tall >= 6 ? 'glass' : 'civic'
  if (CIVIC.has(kind)) return tall >= 8 ? 'stone' : 'civic'
  if (kind === 'house' || kind === 'hacker_house') {
    return pick(area >= 4 ? ds.mansions : ds.homes, d?.character === 'industrial' || d?.character === 'soma' ? 'cottage' : 'edwardian', r)
  }
  if (kind === 'factory' || kind === 'shipping') return r < 0.55 ? 'warehouse' : 'industrial'
  // Glass curtain walls only where the city builds them: a 1960s apartment tower in Highland Park is concrete. lm:
  const dense = d?.character === 'soma' || d?.character === 'campus' || d?.character === 'downtown'
  const homes = kind === 'apartments' || kind === 'hotel'
  if (tall >= 14 || (b.hm ?? 0) >= 50) return r < 0.5 && (dense || !homes) ? 'glass' : 'tower'
  if (homes) {
    if (b.housing === 'sketchy' || d?.id === 'eastriverside') return 'sro'
    if (d?.id === 'chinatown') return 'chinatown'
    if (tall >= 8) return r < 0.6 || !dense ? 'tower' : 'glass'
    if (ds.flats.length && tall <= 4 && r < 0.6) return pick(ds.flats, 'edwardian', r / 0.6)
    if (d?.character === 'soma' || d?.character === 'campus' || d?.character === 'downtown') return r < 0.5 ? 'glass' : 'apartment'
    return 'apartment'
  }
  if (kind === 'office' || kind === 'startup_loft' || kind === 'coworking' || kind === 'agency' || kind === 'law_firm' || kind === 'bank' || kind === 'vc_firm' || kind === 'recruiter' || kind === 'real_estate') {
    if (tall >= 6) return r < 0.55 ? 'glass' : 'stone'
    if (d?.character === 'soma' || d?.character === 'industrial' || d?.id === 'jacksonsq') return 'warehouse'
    if (d?.character === 'downtown') return 'stone'
    return tall <= 2 ? 'storefront' : pick(ds.offices, 'storefront', r)
  }
  // A shop, a cafe, a bar: a storefront, or flats over a shop.
  if (d?.id === 'chinatown') return 'chinatown'
  if (tall <= 2) return 'storefront'
  return pick(ds.over, 'apartment', r)
}

/** Dallas's own look. */
export const SF_FORMAT: ArtFormat = { id: 'sf', styles: STYLES, choose: chooseSF }

let format: ArtFormat = SF_FORMAT
const looks = new WeakMap<Building, FootLook>()

/** Swaps the art format every real building is painted in (sprites already painted stay until the page reloads). */
export function setArtFormat(f: ArtFormat): void {
  format = f
}

// ---------------------------------------------------------------- a building's look

export interface FootLook {
  style: FootStyle
  def: StyleDef
  wall: Color
  trim: Color
  roof: Color
  accent: Color
  /** Height in pixels. */
  z: number
  floors: number
  seed: number
  /** Ground floor is shop windows (a business) or what the style says. */
  ground: StyleDef['ground']
  /** The door's outside point, tile coordinates. */
  door: [number, number] | null
  /** The name on its sign (a business, a company, a named tower): signs.ts paints it. */
  title?: string
  /** A place people know: outlined. */
  icon: boolean
  /** One everyone knows (a favourite, a tech HQ): still shown on the zoomed-out map. */
  far: boolean
  /** A rooftop ad (billboards.ts). */
  billboard?: BillboardSpot
  /** Mortar between bricks; sky reflected in glass, strong and faint. */
  mortar: Color
  sky: Color
  sky2: Color
  /** The roof as built: the style's, or a variant (a Sunset house under red tile). */
  roofKind: StyleDef['roof']
  /** A Victorian's false gable over its front. */
  gable: boolean
  /** A red tile pent roof along the top of a Sunset or Marina front. */
  tileFront: boolean
  /** A wooden deck on a flat roof. */
  deck: boolean
  /** A pagoda's roofs (1: a pavilion's one). */
  tiers: number
}

const byName = new Map(DISTRICTS.map((d) => [d.name, d]))
const SIGN_KINDS = new Set(PLACES.filter((p) => p.sign && !['apartments', 'hacker_house', 'office', 'annex', 'house'].includes(p.id)).map((p) => p.id))
const ACCENTS = ['#7a3b5a', '#2f5d62', '#b5473a', '#d8a93b', '#3e4f7a', '#5b7a3a', '#8a4a8a', '#2a6a8a', '#c0362c']

/** Places everyone knows on sight: their buildings get an outline and a big sign on the roof. */
const ICONIC = /^(La Casita Bakeshop|Arsicault|Ascension Coffee|Ascension Coffee|Bi-Rite|Dandelion|Mi Cocina|Swan Oyster|City Lights|Vesuvio|Tosca|Bennett’s Coffee|Ritual|Four Barrel|La Casita Bakeshop|Fuel City Tacos|Fuel City Tacos|Foreign Cinema|Golden Boy|Perry’s Steakhouse|Hog Island|Boudin|In-N-Out|Apple |Amoeba|Green Apple|Twin Peaks Tavern|Trees Dallas|Paramount Theatre|Paramount Theatre|Roxie|Texas Theatre|Central Market|Costco|Target|Whole Foods|Trader Joe|H-E-B|Mitchell's Ice Cream|Jeni’s Splendid Ice Creams|Anchor|Fort Point Beer|Mission Chinese|State Bird|Al Biernat’s|Liholiho|Al Biernat’s|Tadich|Sam's Grill|Uptown Bakeworks|Stonestown|Westfield|Metreon|Orpheum|Bill Graham|Davies Symphony|War Memorial|SFJAZZ|Exploratorium|Dallas Museum of Art|Yerba Buena|American Airlines Center|Oracle Park|SMU Southwestern|Zuckerberg Dallas General|Kaiser|CPMC|The Statler|Fairmont|The Adolphus|St\. Regis|Four Seasons|Ritz|Westin|Hilton|Hyatt|Marriott)/

const TECH = new Set<string>(BIG_TECH.map((c) => c.name))

const hexes = new Map<string, Color>()
const hexOf = (s: string) => hexes.get(s) ?? (hexes.set(s, hex(s)), hexes.get(s)!)

/** Painted-lady accents: the deep colours a Victorian street saves for one or two houses. */
const LADY_ACCENTS = ['#2f5d62', '#7a3b5a', '#d8a93b', '#3e4f7a', '#8a3a3a', '#4f6a3a', '#b5603a', '#5a4a7a']
/** Dark trim some Victorian blocks pick instead of cream. */
const DARK_TRIMS = ['#3a2e3e', '#2e3e46', '#4a2e2e']

/**
 * The block face a building stands on (its street and hundred, odd or even side), so a block's
 * houses share a colour family. Without an address, the stretch of map around it.
 */
function blockFace(b: Building): number {
  const m = b.address ? /^(\d+)\s+(.+)$/.exec(b.address) : null
  if (m) {
    const num = Number(m[1])
    return hash(hashStr(m[2]!), Math.floor(num / 100), num % 2)
  }
  return hash(hashStr(b.district), Math.floor(b.x / 8), Math.floor(b.y / 8))
}

/** A building's style and colours (cheap: the zoomed-out map asks for every building's). */
function colorsOf(b: Building, d: District | undefined): { style: FootStyle; def: StyleDef; seed: number; wall: Color; trim: Color; roof: Color; roofKind: StyleDef['roof']; gable: boolean } {
  const seed = hashStr(b.id)
  const r = (hash(seed, 1) % 1000) / 1000
  const style = format.choose(b, d, r)
  const def = format.styles[style]
  const palette = def.walls ?? d?.palette ?? ['#c9c2b0']
  // A block face picks a colour family from the neighbourhood's palette: most of its houses take that
  // colour or the one beside it, and a few stand out (more on a Victorian street, few on a stucco one).
  const face = blockFace(b)
  const base = face % palette.length
  const roll = (hash(seed, 2) % 1000) / 1000
  const accentRate = style === 'victorian' ? 0.3 : style === 'sunset' || style === 'marina' || style === 'cottage' ? 0.16 : 0.1
  const own = b.kind === 'hacker_house' ? hackerHouse(b)?.color : undefined
  let pick: string
  if (own) pick = own
  else if (roll < accentRate) pick = style === 'victorian' || style === 'edwardian' ? LADY_ACCENTS[hash(seed, 3) % LADY_ACCENTS.length]! : palette[hash(seed, 3) % palette.length]!
  else if (roll < accentRate + (1 - accentRate) * 0.6) pick = palette[base]!
  else pick = palette[(base + (hash(seed, 3) & 1 ? 1 : palette.length - 1)) % palette.length]!
  // Trim is the block's too: cream almost everywhere, dark on some Victorian blocks.
  const darkTrim = style === 'victorian' && hash(face, 9) % 5 === 0
  const trim = darkTrim ? DARK_TRIMS[hash(face, 10) % DARK_TRIMS.length]! : def.trims[(hash(face, 11) + (hash(seed, 5) % 6 === 0 ? 1 : 0)) % def.trims.length]!
  const wall = hexOf(pick)
  // Roofs vary within a style: Italianate Victorians are flat behind their cornices, some Sunset
  // houses wear a Mediterranean tile hip.
  const gable = style === 'victorian' && hash(seed, 12) % 10 < 6
  const roofKind: StyleDef['roof'] = style === 'victorian' ? (gable ? 'gable' : 'flat') : style === 'sunset' && hash(seed, 13) % 10 < 2 ? 'tile' : def.roof
  const roofs = roofKind === def.roof ? def.roofs : roofKind === 'flat' ? FLAT_ROOFS : TILE_ROOFS
  if (style === 'pavilion' && /chin|pagoda|japan|tea/i.test(b.name ?? '')) {
    // Red columns, green glazed tile, gold trim: the Main Street Pavilion, the Tea Garden's pagoda.
    return { style, def, seed, wall: hexOf('#b8322c'), trim: hexOf('#e0b040'), roof: hexOf('#3f7a5a'), roofKind, gable }
  }
  return { style, def, seed, wall: own ? wall : shade(wall, 0.96 + (hash(seed, 4) % 9) / 100), trim: hexOf(trim), roof: hexOf(roofs[hash(seed, 6) % roofs.length]!), roofKind, gable }
}

export function lookFor(b: Building, city?: City): FootLook {
  let l = looks.get(b)
  if (l) return l
  const d = byName.get(b.district)
  const { style, def, seed, wall, trim, roof, roofKind, gable } = colorsOf(b, d)
  const business = SIGN_KINDS.has(b.kind) && !!b.name
  let door: [number, number] | null = null
  if (b.door) {
    const f = b.face ?? 'S'
    door = [b.door.x + 0.5 + (f === 'E' ? 0.5 : f === 'W' ? -0.5 : 0), b.door.y + 0.5 + (f === 'S' ? 0.5 : f === 'N' ? -0.5 : 0)]
  }
  const known = !!b.name && (b.kind === 'hacker_house' || ICONIC.test(b.name) || isFounderSpot(b.name) || // lm: founder spots
    (!!b.company && TECH.has(b.company.name)) || b.kind === 'supermarket' || b.kind === 'theater' || b.kind === 'museum' || b.kind === 'university' || (b.kind === 'hospital' && b.floors >= 4) || (b.kind === 'hotel' && b.floors >= 8))
  const title = b.company?.name ?? (b.name && b.name !== b.address && b.kind !== 'annex' ? b.name : undefined)
  const flat = roofKind === 'flat' && style !== 'canopy' && style !== 'construction'
  const roadNear = (x: number, y: number) => {
    const r = city?.ground.roadOfTile(x, y)
    return r?.name === 'King Street' ? r.name : r?.kind
  }
  const ad = flat && city && !title ? billboardFor(b, d?.id, roadNear) : undefined
  l = {
    style,
    def,
    wall,
    trim,
    roof,
    accent: hex(ACCENTS[hash(seed, 7) % ACCENTS.length]!),
    z: style === 'pavilion' && !/pagoda/i.test(b.name ?? '') ? 24 : Math.max(style === 'construction' ? 8 : 12, Math.round(zpx(b.hm ?? 8))),
    floors: Math.max(1, b.floors),
    seed,
    ground: business && style !== 'glass' && style !== 'tower' ? 'shop' : def.ground,
    door,
    title: signCat(b.kind) || b.kind === 'hacker_house' ? title : undefined,
    icon: known,
    far: !!b.name && (b.kind === 'hacker_house' || ICONIC.test(b.name) || isFounderSpot(b.name) || (!!b.company && TECH.has(b.company.name))),
    billboard: ad ? { ad: ad.ad, on: 'roof' } : undefined,
    mortar: mix(wall, MORTAR, 0.4),
    sky: mix(wall, SKY, 0.45),
    sky2: mix(wall, SKY, 0.2),
    roofKind,
    gable,
    tileFront: style === 'marina' || (style === 'sunset' && roofKind === 'flat' && hash(seed, 13) % 10 >= 6),
    deck: flat && (style === 'edwardian' || style === 'modern' || style === 'victorian' || (style === 'apartment' && b.floors <= 4)) && hash(seed, 14) % 10 < 3,
    tiers: style === 'pavilion' && /pagoda/i.test(b.name ?? '') ? ((b.hm ?? 0) >= 15 ? 5 : 3) : 1,
  }
  looks.set(b, l)
  return l
}

/** Roof and wall colours for the zoomed-out map. */
export function footColors(b: Building): { roof: Color; wall: Color } {
  const l = looks.get(b) ?? colorsOf(b, byName.get(b.district))
  return { roof: l.roof, wall: l.wall }
}

// ---------------------------------------------------------------- the sprite

export interface FootSprite {
  /** Sprite top-left and size, map pixels. */
  x: number
  y: number
  w: number
  h: number
  /** Vertical slices for drawing order: sprite columns x0..x1 and the map y they meet the ground at. */
  strips: [number, number, number][]
  /** Whether the door is painted on a wall you can see (else it needs a doorway of its own). */
  doorShown: boolean
  paint(p: Pix): void
  glow(p: Pix): void
}

const PAD = 2
const SHADOW = rgb(0, 0, 0, 52)
const SKY = hex('#9fb9d2')
const GLASS_C = hex('#34445a')
const GLASS_TOP = hex('#4c6584')
const LIT = [hex('#ffd77e'), hex('#ffe29a'), hex('#ffca66'), hex('#fff0b8')]
const COOL = hex('#e8f0ff')
const DOOR_C = [hex('#7a2430'), hex('#2f4f5f'), hex('#1f2a36'), hex('#6b4a2e'), hex('#3f5f3a')]
const IRON = hex('#26262c')
const GARAGE = hex('#d8d4cc')
const ICON_LINE = hex('#ffd23f')
const FENCE_FOOT = hex('#6a5a44')
const DIRT_DARK = hex('#7a5a3a')
const DIRT = hex('#8a6a4a')
const ROLLUP_DARK = hex('#a4a49c')
const PLYWOOD_SEAM = hex('#a87a44')
const STEP = hex('#a9a397')
const ROLLUP = hex('#b8b8b0')
const PLYWOOD = hex('#c89a5a')
const MORTAR = hex('#cfc6b4')
const SAFETY_ORANGE = hex('#e07a2a')

/** The narrowest a business's sign is drawn (a row-house shop's front can be half that), and the widest it grows. */
const SIGN_W = 72
const SIGN_W_MAX = 116
/** The places founders know (founder-spots.ts), each main street's locals' favourites (main-streets.ts) and the tech HQs get a sign big enough to read from down the block. */
const bigSign = (b: Building) => isFounderSpot(b.name) || isMainSpot(b.name) || (!!b.company && TECH.has(b.company.name))

/**
 * Room for a business's sign. `w`, pixels: as wide as big letters want, but no further than halfway to the
 * next building along the street that has a sign of its own (or is a landmark), so neighbours' signs don't
 * run into each other; never narrower than it was (SIGN_W, 128 for the big ones). `low`: a signed building
 * stands right behind it (row houses up a north-south street), so its board stays one line of big letters
 * high instead of covering that one's sign.
 */
function signRoom(b: Building, city: City | undefined): { w: number; low: boolean } { // lm:
  const big = bigSign(b)
  const lo = big ? 128 : SIGN_W
  const hi = big ? 176 : SIGN_W_MAX
  if (!city) return { w: lo, low: false }
  const signed = (tx: number, ty: number) => {
    const o = tx >= 0 && ty >= 0 && tx < city.w && ty < city.h ? city.owner[ty * city.w + tx]! : 0
    const ob = o ? city.buildings[o - 1] : undefined
    return ob && ob !== b && (ob.landmark || (ob.poly && lookFor(ob, city).title)) ? ob : undefined
  }
  const cx = b.x + b.w / 2
  let room = hi
  for (const dir of [-1, 1])
    for (let i = 1; i <= 7; i++) {
      const tx = dir < 0 ? b.x - i : b.x + b.w - 1 + i
      const nb = signed(tx, b.y + b.d - 1) ?? signed(tx, b.y + b.d - 2)
      if (!nb) continue
      room = Math.min(room, Math.abs(nb.x + nb.w / 2 - cx) * TILE - 4)
      break
    }
  let low = false
  for (let tx = b.x; tx < b.x + b.w && !low; tx++) low = !!(signed(tx, b.y - 1) ?? signed(tx, b.y - 2))
  return { w: Math.max(lo, Math.min(hi, Math.floor(room))), low }
}

/** Pixels above the roof a building may paint (signs, rooftop boxes). */
const headroom = (l: FootLook) => (l.billboard ? 90 : l.title ? 52 : 12)

/** A tower's stage: its outline (tile coordinates) from one height to the next, pixels. */
interface Tier {
  ring: Float32Array
  z0: number
  z1: number
}

/** What a building adds to its outline: a corner turret, a tower's setbacks and crown, a pagoda's roofs. */
interface Decor {
  /** A round turret on a street corner: its centre on the ground (tile coordinates) and radius (pixels). */
  turret: { x: number; y: number; r: number } | null
  /** A tower's stages above the first (setbacks), lowest first. */
  tiers: Tier[]
  crown: 'none' | 'box' | 'spire' | 'band'
  /** Pixels it paints above the roof. */
  above: number
}

const NO_DECOR: Decor = { turret: null, tiers: [], crown: 'none', above: 0 }

/** An outline drawn in toward its middle (scale 0..1), for a tower's upper stages. */
function inset(ring: Float32Array, k: number): Float32Array {
  let cx = 0
  let cy = 0
  const n = ring.length / 2
  for (let i = 0; i < ring.length; i += 2) ((cx += ring[i]!), (cy += ring[i + 1]!))
  cx /= n
  cy /= n
  const out = new Float32Array(ring.length)
  for (let i = 0; i < ring.length; i += 2) ((out[i] = cx + (ring[i]! - cx) * k), (out[i + 1] = cy + (ring[i + 1]! - cy) * k))
  return out
}

/** Styles that put a turret on a corner, and how often. */
const TURRETS: Partial<Record<FootStyle, number>> = { victorian: 0.6, mansion: 0.45, edwardian: 0.3, apartment: 0.25, stone: 0.15 }

/**
 * A building's extras. Towers (50 m and up) step back once or twice and end in a crown: a plant room,
 * a lit band or a spire. Houses and flats on a corner of two streets may carry a round turret there.
 */
function decorOf(b: Building, l: FootLook, city?: City): Decor {
  const poly = b.poly!
  const hm = b.hm ?? 0
  if (hm >= 50 && (l.style === 'glass' || l.style === 'tower' || l.style === 'stone')) {
    const r = h01(l.seed, 40)
    const tiers: Tier[] = []
    if (r < 0.7) {
      // A setback a third to two thirds up, and on stone and concrete towers a second near the top.
      const z1 = Math.round(l.z * (0.3 + 0.35 * h01(l.seed, 41)))
      const k1 = 0.78 + 0.1 * h01(l.seed, 42)
      const ring1 = inset(poly, k1)
      if (l.style !== 'glass' && r < 0.45) {
        const z2 = Math.round(l.z * (0.82 + 0.08 * h01(l.seed, 43)))
        tiers.push({ ring: ring1, z0: z1, z1: z2 }, { ring: inset(poly, k1 * 0.84), z0: z2, z1: l.z })
      } else tiers.push({ ring: ring1, z0: z1, z1: l.z })
    }
    const c = h01(l.seed, 44)
    const crown: Decor['crown'] = c < 0.2 ? 'spire' : c < 0.6 ? 'box' : 'band'
    return { turret: null, tiers, crown, above: crown === 'spire' ? 42 : crown === 'box' ? 14 : 0 }
  }
  const odds = TURRETS[l.style]
  if (!odds || !city || b.floors < 2 || h01(l.seed, 45) >= odds) return NO_DECOR
  // A corner: a vertex between two roughly square edges that each have a street outside them.
  const n = poly.length / 2
  const outside = (i: number) => {
    const j = (i + 1) % n
    const ax = poly[i * 2]!
    const ay = poly[i * 2 + 1]!
    const bx = poly[j * 2]!
    const by = poly[j * 2 + 1]!
    const len = Math.hypot(bx - ax, by - ay)
    if (len < 0.6) return null
    const nx = (by - ay) / len
    const ny = -(bx - ax) / len
    const mx = (ax + bx) / 2 + nx * 0.9
    const my = (ay + by) / 2 + ny * 0.9
    return inPublic(city.ground, mx, my) ? { nx, ny } : null
  }
  let best: Decor['turret'] = null
  let bestScore = -Infinity
  for (let i = 0; i < n; i++) {
    const prev = outside((i + n - 1) % n)
    const next = outside(i)
    if (!prev || !next || Math.abs(prev.nx * next.nx + prev.ny * next.ny) > 0.35) continue
    // The corner the viewer sees best: the most southern.
    const score = poly[i * 2 + 1]!
    if (score <= bestScore) continue
    const r = b.floors >= 4 ? 8 : 7
    const back = (r * 0.55) / TILE
    bestScore = score
    best = { x: poly[i * 2]! - (prev.nx + next.nx) * back, y: poly[i * 2 + 1]! - (prev.ny + next.ny) * back, r }
  }
  return best ? { turret: best, tiers: [], crown: 'none', above: 22 } : NO_DECOR
}

const sprites = new WeakMap<Building, FootSprite>()

export function footSprite(b: Building, city?: City): FootSprite {
  const hit = sprites.get(b)
  if (hit) return hit
  const l = lookFor(b, city)
  const poly = b.poly!
  let x0 = Infinity
  let y0 = Infinity
  let x1 = -Infinity
  let y1 = -Infinity
  for (let i = 0; i < poly.length; i += 2) {
    x0 = Math.min(x0, poly[i]!)
    x1 = Math.max(x1, poly[i]!)
    y0 = Math.min(y0, poly[i + 1]!)
    y1 = Math.max(y1, poly[i + 1]!)
  }
  const deco = l.style === 'pavilion' ? { ...NO_DECOR, above: l.tiers > 1 ? 16 : 6 } : decorOf(b, l, city)
  const top = l.z + headroom(l) + deco.above
  // A sign may be wider than a narrow shop's front: room for one centred on it.
  const room = l.title ? signRoom(b, city) : { w: 0, low: false }
  const extra = l.title ? Math.max(0, Math.ceil((room.w - (x1 - x0) * TILE) / 2)) : 0
  const ox = Math.floor(x0 * TILE) - PAD - extra
  const oy = Math.floor(y0 * TILE) - top - PAD
  const w = Math.ceil(x1 * TILE) - ox + PAD + 6 + extra
  const h = Math.ceil(y1 * TILE) - oy + PAD + 4
  // The ground line under each column: the southern edge of the outline.
  const ground = new Float32Array(w).fill(-1)
  const n = poly.length / 2
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n
    const ax = poly[i * 2]! * TILE - ox
    const ay = poly[i * 2 + 1]! * TILE - oy
    const bx = poly[j * 2]! * TILE - ox
    const by = poly[j * 2 + 1]! * TILE - oy
    const lo = Math.max(0, Math.floor(Math.min(ax, bx)))
    const hi = Math.min(w - 1, Math.ceil(Math.max(ax, bx)))
    for (let x = lo; x <= hi; x++) {
      const t = bx === ax ? 0 : Math.max(0, Math.min(1, (x + 0.5 - ax) / (bx - ax)))
      const y = bx === ax ? Math.max(ay, by) : ay + (by - ay) * t
      if (y > ground[x]!) ground[x] = y
    }
  }
  // Slices 16 px wide, merged where the ground line is level, so a square building is one drawable.
  const strips: [number, number, number][] = []
  for (let sx = 0; sx < w; sx += 16) {
    let base = -1
    for (let x = sx; x < Math.min(w, sx + 16); x++) base = Math.max(base, ground[x]!)
    if (base < 0) base = ground.reduce((a, v) => Math.max(a, v), 0)
    const mb = Math.round(oy + base + 2)
    const last = strips[strips.length - 1]
    if (last && Math.abs(last[2] - mb) <= 2) {
      last[1] = Math.min(w, sx + 16)
      last[2] = Math.max(last[2], mb)
    } else strips.push([sx, Math.min(w, sx + 16), mb])
  }
  const geo: Geo = { b, l, ox, oy, w, h, city, deco, sign: room }
  const doorEdge = l.door ? findDoorEdge(geo) : -1
  geo.front = frontEdge(geo, doorEdge)
  const s: FootSprite = {
    x: ox,
    y: oy,
    w,
    h,
    strips,
    doorShown: doorEdge >= 0,
    paint: (p) => draw(p, geo, doorEdge, false),
    glow: (p) => draw(p, geo, doorEdge, true),
  }
  sprites.set(b, s)
  return s
}

interface Geo {
  b: Building
  l: FootLook
  ox: number
  oy: number
  w: number
  h: number
  /** The street front, sprite pixels: its ground line (for signs). */
  front?: [number, number, number, number]
  city?: City
  deco: Decor
  /** The street front (the wall nearest the door, facing any way), sprite pixels on the ground. */
  street?: StreetEdge | null
  /** Room for its sign (signRoom). */
  sign: { w: number; low: boolean }
}

interface StreetEdge {
  i: number
  ax: number
  ay: number
  bx: number
  by: number
  /** Outward normal (y down the screen: positive faces the viewer). */
  nx: number
  ny: number
}

/** The wall a sign goes over: the door's if you can see it, else the widest wall facing the viewer. */
function frontEdge(g: Geo, doorEdge: number): Geo['front'] {
  const poly = g.b.poly!
  const n = poly.length / 2
  let best = -1
  let score = 0
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n
    const dx = (poly[j * 2]! - poly[i * 2]!) * TILE
    const dy = (poly[j * 2 + 1]! - poly[i * 2 + 1]!) * TILE
    const len = Math.hypot(dx, dy)
    if (len < 1 || -dx / len < 0.3) continue
    const sc = -dx + (i === doorEdge ? 1e4 : 0)
    if (sc > score) ((score = sc), (best = i))
  }
  if (best < 0) return undefined
  const j = (best + 1) % n
  const ax = poly[best * 2]! * TILE - g.ox
  const ay = poly[best * 2 + 1]! * TILE - g.oy
  const bx = poly[j * 2]! * TILE - g.ox
  const by = poly[j * 2 + 1]! * TILE - g.oy
  return ax < bx ? [ax, ay, bx, by] : [bx, by, ax, ay]
}

/** Paints signs.ts's sign (and a rooftop ad) over a building's street front, as it does for the city's other buildings. */
function frontSigns(p: Pix, g: Geo, glowOnly: boolean): void {
  const { l } = g
  if (!g.front || (!l.title && !l.billboard)) return
  const [ax0, ay, bx0, by] = g.front
  // Centred on the front, at least as wide as its room says (within the sprite).
  const mid = (ax0 + bx0) / 2
  const half = Math.max((bx0 - ax0) / 2, g.sign.w / 2)
  const ax = Math.max(0, mid - half)
  const bx = Math.min(p.w, mid + half)
  const W = Math.round(bx - ax)
  const H = Math.round(Math.max(ay, by))
  const T = Math.round(Math.min(ay, by) - l.z)
  if (W < 20 || T < 4) return
  const tmp = new Pix(W, H + 1)
  const glows: ((q: Pix) => void)[] = []
  if (l.billboard) buildingBillboard(tmp, glows, l.billboard, W, T, l.z)
  // A hacker house says its name the way a named home does.
  const cat = signCat(g.b.kind) ?? (g.b.kind === 'hacker_house' ? 'home' : null)
  if (cat && l.title) signage(tmp, glows, { name: l.title, cat, W, H, T, floors: l.floors, seed: l.seed, low: g.sign.low })
  const x0 = Math.round(ax)
  if (glowOnly) {
    const gl = new Pix(W, H + 1)
    for (const f of glows) f(gl)
    p.blit(gl, x0, 0)
  } else p.blit(tmp, x0, 0)
}

/** The visible wall the door is on (nearest its outside point), or -1. */
function findDoorEdge(g: Geo): number {
  const poly = g.b.poly!
  const [dx, dy] = g.l.door!
  const n = poly.length / 2
  let best = -1
  let bestD = 0.9
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n
    const ax = poly[i * 2]!
    const ay = poly[i * 2 + 1]!
    const bx = poly[j * 2]!
    const by = poly[j * 2 + 1]!
    const len = Math.hypot(bx - ax, by - ay)
    if (len < 0.2) continue
    // The outward normal of a clockwise outline.
    const onx = (by - ay) / len
    const ony = -(bx - ax) / len
    if (ony < 0.2) continue
    const t = Math.max(0, Math.min(1, ((dx - ax) * (bx - ax) + (dy - ay) * (by - ay)) / (len * len)))
    const d = Math.hypot(ax + (bx - ax) * t - dx, ay + (by - ay) * t - dy)
    if (d < bestD && Math.abs(onx) < 0.95) ((bestD = d), (best = i))
  }
  return best
}

const shades = new Map<number, Color>()
function lit(c: Color, f: number): Color {
  const k = c * 64 + Math.round(f * 40)
  let v = shades.get(k)
  if (v === undefined) {
    v = hueShade(c, Math.round(f * 40) / 40)
    if (shades.size > 60000) shades.clear()
    shades.set(k, v)
  }
  return v
}

const h01 = (...n: number[]) => hash(...n) / 4294967296

/** Three integers to [0, 1), with no allocation: walls and roofs call it for every pixel. */
function h3(a: number, b: number, c: number): number {
  let h = Math.imul(a ^ 0x9e3779b9, 0x85ebca6b)
  h ^= Math.imul((b | 0) + 0x632be59b, 0xc2b2ae35)
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d)
  h ^= Math.imul((c | 0) + 0x7f4a7c15, 0x297a2d39)
  h ^= h >>> 16
  h = Math.imul(h, 0x7feb352d)
  h ^= h >>> 15
  return (h >>> 0) / 4294967296
}

const shaded = new Map<number, Color>()
/** shade, remembered. */
function shd(c: Color, f: number): Color {
  const k = c * 64 + Math.round(f * 40)
  let v = shaded.get(k)
  if (v === undefined) {
    v = shade(c, Math.round(f * 40) / 40)
    if (shaded.size > 60000) shaded.clear()
    shaded.set(k, v)
  }
  return v
}


/** One wall as the shader sees it. */
interface Wall {
  len: number
  z: number
  /** The wall's top, pixels above the ground (a tower's lower stage stops at its setback). */
  zt: number
  k: number
  front: boolean
  /** The street front, a side wall (often against a neighbour) or the back. */
  role: 'front' | 'side' | 'back'
  doorU: number
  nx: number
  /** The storeys as drawn (the same for every wall of a building). */
  f: Floors
  /** A tower's top stage: a lit crown band along its top. */
  crown?: boolean
}

/** Styles with a house's front: bays, a stoop, a garage. */
const HOUSE_FRONT = new Set<FootStyle>(['victorian', 'edwardian', 'sunset', 'marina', 'cottage', 'mansion', 'modern'])
/**
 * Styles whose street front is shown as a facade card when it faces away from the viewer (a house on a
 * north-south street): low buildings with a front worth seeing.
 */
const CARD_STYLES = new Set<FootStyle>(['victorian', 'edwardian', 'sunset', 'marina', 'cottage', 'mansion', 'modern', 'apartment', 'sro', 'chinatown', 'storefront', 'warehouse', 'stone'])

/** The wall nearest the door, facing any way (the house's real front), in sprite pixels. */
function streetEdgeOf(g: Geo): StreetEdge | null {
  if (g.street !== undefined) return g.street
  const { l } = g
  const poly = g.b.poly!
  const n = poly.length / 2
  let best = -1
  let bestD = Infinity
  if (!l.door) {
    // No door: the shortest wall with the street outside it (a row house's front is its narrow end).
    const city = g.city
    if (!city || !HOUSE_FRONT.has(l.style)) return (g.street = null)
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n
      const ax = poly[i * 2]!
      const ay = poly[i * 2 + 1]!
      const bx = poly[j * 2]!
      const by = poly[j * 2 + 1]!
      const len = Math.hypot(bx - ax, by - ay)
      if (len < 0.5 || len >= bestD) continue
      const mx = (ax + bx) / 2 + ((by - ay) / len) * 0.8
      const my = (ay + by) / 2 - ((bx - ax) / len) * 0.8
      if (inPublic(city.ground, mx, my)) ((bestD = len), (best = i))
    }
    if (best < 0) return (g.street = null)
    bestD = 0
  } else for (let i = 0; i < n; i++) {
    const j = (i + 1) % n
    const ax = poly[i * 2]!
    const ay = poly[i * 2 + 1]!
    const bx = poly[j * 2]!
    const by = poly[j * 2 + 1]!
    const L2 = (bx - ax) ** 2 + (by - ay) ** 2
    if (L2 < 0.04) continue
    const t = Math.max(0, Math.min(1, ((l.door[0] - ax) * (bx - ax) + (l.door[1] - ay) * (by - ay)) / L2))
    const d = Math.hypot(ax + (bx - ax) * t - l.door[0], ay + (by - ay) * t - l.door[1])
    if (d < bestD) ((bestD = d), (best = i))
  }
  if (best < 0 || bestD > 1.2) return (g.street = null)
  const j = (best + 1) % n
  const ax = poly[best * 2]! * TILE - g.ox
  const ay = poly[best * 2 + 1]! * TILE - g.oy
  const bx = poly[j * 2]! * TILE - g.ox
  const by = poly[j * 2 + 1]! * TILE - g.oy
  const len = Math.hypot(bx - ax, by - ay)
  return (g.street = { i: best, ax, ay, bx, by, nx: (by - ay) / len, ny: -(bx - ax) / len })
}

/** Whether a building's front is shown as a card: it faces away or sideways, and it is low enough. */
function cardable(g: Geo, st: StreetEdge | null): boolean {
  return !!st && st.ny < 0.35 && CARD_STYLES.has(g.l.style) && (g.b.hm ?? 0) < 26 && !g.deco.tiers.length
}

function draw(p: Pix, g: Geo, doorEdge: number, glowOnly: boolean): void {
  const { b, l, ox, oy } = g
  const poly = b.poly!
  const X = (tx: number) => tx * TILE - ox
  const Y = (ty: number) => ty * TILE - oy
  const rings: Float32Array[] = [poly, ...(b.holes ?? [])]
  const floors = floorsOf(l)
  const st = streetEdgeOf(g)
  const tiers = g.deco.tiers
  const firstTop = tiers.length ? tiers[0]!.z0 : l.z

  if (!glowOnly && l.style !== 'canopy') fillRings(p, rings, X, Y, 6, 4, () => SHADOW)
  walls(p, g, rings, 0, firstTop, doorEdge, st, floors, glowOnly, tiers.length === 0)
  if (l.style === 'pavilion') {
    // Small enough to stand whole over a path behind it.
    if (!glowOnly) pavilionRoofs(p, g)
    return
  }
  // The roof (a tower's setback terraces first, then each stage above them).
  let mark = glowOnly ? null : roof(p, g, rings, firstTop)
  tiers.forEach((t, k) => {
    walls(p, g, [t.ring], t.z0, t.z1, -1, null, floors, glowOnly, k === tiers.length - 1)
    if (!glowOnly) mark = roof(p, g, [t.ring], t.z1)
  })
  const card = cardable(g, st)
  if (card && st) cards(p, g, st, floors, mark ?? roofMask(p, rings, X, Y, l.z), glowOnly)
  if (!glowOnly) {
    if (st && !card && st.ny >= 0.35 && l.gable) gable(p, g, st)
    if (!card && ((l.door && HOME_STYLES.has(l.style)) || l.style === 'apartment' || l.style === 'sro' || l.style === 'storefront' || l.style === 'chinatown')) parapet(p, g, mark!)
    if (l.style === 'construction') construction(p, g, mark!)
    else if (l.style === 'canopy') canopyPosts(p, g)
    else roofThings(p, g, mark!)
  }
  if (g.deco.turret) turret(p, g, floors, glowOnly)
  if (g.deco.crown !== 'none') crown(p, g, glowOnly)
  // A founder spot's or tech HQ's big sign goes on after the outline, unringed. lm:
  const late = bigSign(g.b)
  if (!late) frontSigns(p, g, glowOnly)
  if (!glowOnly && l.icon) outlineIcon(p)
  if (late) frontSigns(p, g, glowOnly)
}

/** The walls of `rings` that face the viewer, from height zLo to zHi (pixels), back to front. */
function walls(p: Pix, g: Geo, rings: readonly Float32Array[], zLo: number, zHi: number, doorEdge: number, st: StreetEdge | null, floors: Floors, glowOnly: boolean, topStage: boolean): void {
  const { l, ox, oy } = g
  const edges: { ax: number; ay: number; bx: number; by: number; w: Wall }[] = []
  rings.forEach((ring, ri) => {
    const m = ring.length / 2
    for (let i = 0; i < m; i++) {
      const j = (i + 1) % m
      const ax = ring[i * 2]! * TILE - ox
      const ay = ring[i * 2 + 1]! * TILE - oy
      const bx = ring[j * 2]! * TILE - ox
      const by = ring[j * 2 + 1]! * TILE - oy
      const len = Math.hypot(bx - ax, by - ay)
      if (len < 0.5) continue
      const nx = (by - ay) / len
      const ny = -(bx - ax) / len
      if (ny < 0.03 || Math.abs(bx - ax) < 0.6) continue
      let doorU = -99
      if (ri === 0 && zLo === 0 && i === doorEdge && l.door) {
        const dx = l.door[0] * TILE - ox - ax
        const dy = l.door[1] * TILE - oy - ay
        doorU = Math.max(5, Math.min(len - 5, (dx * (bx - ax) + dy * (by - ay)) / len))
      }
      const role: Wall['role'] = !st || zLo > 0 ? (ny > 0.5 ? 'front' : 'side') : ri === 0 && i === st.i ? 'front' : nx * st.nx + ny * st.ny < -0.6 ? 'back' : 'side'
      edges.push({ ax, ay, bx, by, w: { len, z: l.z, zt: zHi, k: ri * 1000 + i + zLo * 7, front: ny > 0.5 || i === doorEdge, role, doorU, nx, f: floors, crown: topStage && g.deco.crown === 'band' } })
    }
  })
  edges.sort((a, b) => Math.max(a.ay, a.by) - Math.max(b.ay, b.by))
  const PW = p.w
  const data = p.data
  for (const e of edges) {
    const light = 0.94 - 0.2 * e.w.nx
    const x0 = Math.min(e.ax, e.bx)
    const x1 = Math.max(e.ax, e.bx)
    // Most of a wall is a handful of colours: remember the last one shaded.
    let lastIn = -1
    let lastOut = 0
    for (let x = Math.floor(x0); x < Math.ceil(x1); x++) {
      const xc = x + 0.5
      if (xc < x0 || xc > x1 || x < 0 || x >= PW) continue
      const t = (xc - e.ax) / (e.bx - e.ax)
      const gy = e.ay + t * (e.by - e.ay)
      const u = Math.max(0, Math.min(1, t)) * e.w.len
      for (let y = Math.max(0, Math.floor(gy - zHi)); y < Math.min(p.h, Math.floor(gy - zLo)); y++) {
        const v = gy - (y + 0.5)
        if (glowOnly) {
          const c = wallGlow(l, e.w, u, v)
          if (c) p.set(x, y, c)
        } else {
          const c = wallColor(l, e.w, u, v)
          if (!(c >>> 24)) continue
          if (c !== lastIn) ((lastIn = c), (lastOut = lit(c, light)))
          data[y * PW + x] = lastOut
        }
      }
    }
  }
}

/** Paints a roof: `rings` lifted by z, with a rim where it meets the sky. Returns which pixels are roof. */
function roof(p: Pix, g: Geo, rings: readonly Float32Array[], z: number): Uint8Array {
  const { l } = g
  const X = (tx: number) => tx * TILE - g.ox
  const Y = (ty: number) => ty * TILE - g.oy
  const mark = new Uint8Array(p.w * p.h)
  let rx0 = p.w
  let rx1 = 0
  let ry0 = p.h
  let ry1 = 0
  fillRings(p, rings, X, Y, 0, -z, (x, y) => {
    mark[y * p.w + x] = 1
    rx0 = Math.min(rx0, x)
    rx1 = Math.max(rx1, x)
    ry0 = Math.min(ry0, y)
    ry1 = Math.max(ry1, y)
    return roofColor(g, x, y + z)
  })
  const W = p.w
  const rim = l.roofKind === 'flat' ? mix(l.roof, l.trim, 0.5) : hueShade(l.roof, 0.7)
  const lip = hueShade(l.roof, 0.78)
  for (let y = ry0; y <= ry1; y++)
    for (let x = rx0; x <= rx1; x++) {
      const i = y * W + x
      if (!mark[i]) continue
      const edge = x === 0 || y === 0 || !mark[i - 1] || !mark[i + 1] || !mark[i - W] || !mark[i + W]
      if (edge) p.data[i] = rim
      else if (l.roofKind === 'flat' && (!mark[i - W - W] || !mark[i - 2]) && l.style !== 'canopy') p.data[i] = lip
    }
  return mark
}

/** Which pixels a roof covers, without painting it (the night pass needs it for the facade cards). */
function roofMask(p: Pix, rings: readonly Float32Array[], X: (t: number) => number, Y: (t: number) => number, z: number): Uint8Array {
  const mark = new Uint8Array(p.w * p.h)
  const tmp = new Pix(p.w, p.h)
  fillRings(tmp, rings, X, Y, 0, -z, (x, y) => ((mark[y * p.w + x] = 1), 0))
  return mark
}

/**
 * A street front that faces away from the viewer or sideways, shown as a facade card: the front
 * elevation stood up facing the viewer along the roof's street edge, one card per house-width of
 * front. A row of houses on a north-south street reads as a row of painted fronts, each with its
 * garage, stoop, bays and cornice, casting a little shade on the roof behind.
 */
function cards(p: Pix, g: Geo, st: StreetEdge, floors: Floors, mark: Uint8Array, glowOnly: boolean): void {
  const { l } = g
  const z = l.z
  const ax = st.ax
  const ay = st.ay - z
  const len = Math.hypot(st.bx - st.ax, st.by - st.ay)
  if (len < 10) return
  const ex = (st.bx - st.ax) / len
  const ey = (st.by - st.ay) / len
  const inx = -st.nx
  const iny = -st.ny
  const vertical = Math.abs(ey) > Math.abs(ex)
  const k = Math.max(1, Math.round(len / 36))
  const seg = len / k
  // How deep the roof is behind the front: a card takes at most part of it.
  const W = p.w
  let depth = 0
  const mx = ax + (ex * len) / 2
  const my = ay + (ey * len) / 2
  for (let t = 1; t < 240; t++) {
    const x = Math.round(mx + inx * t)
    const y = Math.round(my + iny * t)
    if (x < 0 || y < 0 || x >= W || y >= p.h || !mark[y * W + x]) break
    depth = t
  }
  // A card keeps the front's proportions (squeezed a little where the roof is shallow).
  const D = Math.min(vertical ? 34 : 44, depth * 0.6, Math.max(12, vertical ? Math.max((seg * seg) / z, seg * 0.8) : z * 0.85))
  if (D < 8) return
  const house = HOUSE_FRONT.has(l.style)
  const ws: Wall[] = []
  for (let j = 0; j < k; j++) ws.push({ len: seg, z, zt: z, k: 5000 + j, front: true, role: 'front', doorU: house ? -99 : j === Math.floor(k / 2) ? seg / 2 : -99, nx: 0, f: floors })
  const reach = D + 2.5
  const xs = [ax, ax + ex * len, ax + ex * len + inx * reach, ax + inx * reach]
  const ys = [ay, ay + ey * len, ay + ey * len + iny * reach, ay + iny * reach]
  const data = p.data
  for (let y = Math.max(0, Math.floor(Math.min(...ys))); y <= Math.min(p.h - 1, Math.ceil(Math.max(...ys))); y++)
    for (let x = Math.max(0, Math.floor(Math.min(...xs))); x <= Math.min(W - 1, Math.ceil(Math.max(...xs))); x++) {
      const i = y * W + x
      if (!mark[i]) continue
      const rx = x + 0.5 - ax
      const ry = y + 0.5 - ay
      const along = rx * ex + ry * ey
      const t = rx * inx + ry * iny
      if (along < 0 || along > len || t < 0 || t > reach) continue
      if (t > D) {
        // The card's shade on the roof behind it.
        if (!glowOnly && data[i]! >>> 24) data[i] = shd(data[i]!, 0.8)
        continue
      }
      const j = Math.min(k - 1, Math.floor(along / seg))
      const sl = along - j * seg
      const u = vertical ? (t / D) * seg : ex > 0 ? sl : seg - sl
      const v = vertical ? ((ey > 0 ? seg - sl : sl) / seg) * z : (1 - t / D) * z
      const w = ws[j]!
      if (glowOnly) {
        const c = wallGlow(l, w, u, v)
        if (c) data[i] = c
        continue
      }
      const c = wallColor(l, w, u, v)
      if (!(c >>> 24)) continue
      // A hairline between neighbouring fronts, and the card's lit face.
      data[i] = lit(c, vertical && sl < 0.9 && j > 0 ? 0.72 : 0.98)
    }
}

/** A Victorian's false gable rising over its front wall (the front faces the viewer). */
function gable(p: Pix, g: Geo, st: StreetEdge): void {
  const { l } = g
  const len = Math.hypot(st.bx - st.ax, st.by - st.ay)
  if (len < 14) return
  const gh = Math.min(12, l.z * 0.24, len * 0.4)
  const x0 = Math.min(st.ax, st.bx)
  const x1 = Math.max(st.ax, st.bx)
  const half = len / 2
  for (let x = Math.max(0, Math.floor(x0)); x < Math.min(p.w, Math.ceil(x1)); x++) {
    const t = (x + 0.5 - st.ax) / (st.bx - st.ax)
    if (t < 0 || t > 1) continue
    const u = t * len
    const yTop = st.ay + t * (st.by - st.ay) - l.z
    const reachUp = gh * (1 - Math.abs(u - half) / half)
    for (let y = Math.max(0, Math.floor(yTop - reachUp)); y < Math.min(p.h, Math.floor(yTop)); y++) {
      const up = yTop - (y + 0.5)
      const edge = up > reachUp - 1.3
      // Fish-scale shingles in the gable, a raked trim along its edges.
      const c = edge ? l.trim : (Math.floor(u / 3) + Math.floor(up / 2)) % 2 ? lit(l.wall, 0.88) : l.wall
      p.data[y * p.w + x] = lit(c, 0.98)
    }
  }
}

/** A round corner turret: a drum with a window on every floor and a conical roof with a finial. */
function turret(p: Pix, g: Geo, floors: Floors, glowOnly: boolean): void {
  const { l } = g
  const t = g.deco.turret!
  const cx = t.x * TILE - g.ox
  const cy = t.y * TILE - g.oy
  const r = t.r
  const zt = l.z + 6
  const capH = 13
  const fl = Math.max(9, floors.fl || 10)
  const data = p.data
  const W = p.w
  for (let x = Math.floor(cx - r); x <= Math.ceil(cx + r); x++) {
    if (x < 0 || x >= W) continue
    const dx = (x + 0.5 - cx) / r
    if (Math.abs(dx) > 1) continue
    const base = cy + Math.sqrt(1 - dx * dx) * r * 0.4
    const light = 1.1 - 0.3 * ((dx + 1) / 2)
    const wincol = Math.abs(dx) < 0.82 && Math.floor((dx + 1) * 2.6) % 2 === 1
    for (let y = Math.max(0, Math.floor(base - zt)); y < Math.min(p.h, Math.floor(base)); y++) {
      const v = base - (y + 0.5)
      const top = zt - v
      const k = v < floors.gf ? -1 : Math.floor((v - floors.gf) / fl)
      const fv = v - floors.gf - k * fl
      const win = k >= 0 && wincol && fv >= 2 && fv < fl - 2.5 && top >= 3
      if (glowOnly) {
        if (win && h3(l.seed, k, 77) < 0.45) data[y * W + x] = LIT[k % LIT.length]!
        continue
      }
      let c: Color
      if (top < 1.2) c = l.trim
      else if (top < 3) c = Math.floor(x) % 2 ? lit(l.trim, 0.8) : l.trim
      else if (v < 1) c = lit(l.wall, 0.62)
      else if (win) c = glassAt(x, y, fv >= fl - 4.5)
      else if (k >= 0 && wincol && (fv >= 1 && fv < fl - 1.5)) c = l.trim
      else c = l.wall
      data[y * W + x] = lit(c, light)
    }
    if (glowOnly) continue
    // The cone: as wide as the drum at its foot, a point at the top.
    const foot = base - zt
    for (let y = Math.max(0, Math.floor(foot - capH)); y < Math.min(p.h, Math.floor(foot) + 1); y++) {
      const f = (y + 0.5 - (foot - capH)) / capH
      if (Math.abs(dx) > f) continue
      const c = lit(l.roof, (dx < 0 ? 1.08 : 0.82) - (Math.floor(y * 0.7 + Math.abs(dx) * 3) % 3 === 0 ? 0.08 : 0))
      data[y * W + x] = c
    }
  }
  if (!glowOnly) {
    const fx = Math.round(cx - 0.5)
    const fy = Math.round(cy - zt - capH)
    p.rect(fx, fy - 4, 1, 4, hex('#d8b040'))
  }
}

/** A tower's crown: a plant room on the roof or a spire (the lit band is in its walls). */
function crown(p: Pix, g: Geo, glowOnly: boolean): void {
  const { l } = g
  const d = g.deco
  const ring = d.tiers.length ? d.tiers[d.tiers.length - 1]!.ring : g.b.poly!
  let cx = 0
  let cy = 0
  for (let i = 0; i < ring.length; i += 2) ((cx += ring[i]!), (cy += ring[i + 1]!))
  cx = (cx / (ring.length / 2)) * TILE - g.ox
  cy = (cy / (ring.length / 2)) * TILE - g.oy - l.z
  if (d.crown === 'spire') {
    const hgt = 38
    if (glowOnly) {
      p.rect(Math.round(cx) - 1, Math.round(cy - hgt) - 1, 3, 3, hex('#ff4a3a'))
      return
    }
    p.rect(Math.round(cx) - 1, Math.round(cy - hgt), 3, hgt, hex('#9aa0a6'))
    p.rect(Math.round(cx) - 1, Math.round(cy - hgt), 1, hgt, hex('#d8dcdc'))
    p.rect(Math.round(cx), Math.round(cy - hgt) - 2, 1, 2, hex('#c83a2c'))
    return
  }
  if (d.crown !== 'box' || glowOnly) return
  // A plant room: louvred walls and a flat roof, inset from the top.
  const box = inset(ring, 0.5)
  const X = (tx: number) => tx * TILE - g.ox
  const Y = (ty: number) => ty * TILE - g.oy - l.z
  const bh = 11
  const n = box.length / 2
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n
    const ax = X(box[i * 2]!)
    const ay = Y(box[i * 2 + 1]!)
    const bx = X(box[j * 2]!)
    const by = Y(box[j * 2 + 1]!)
    if (Math.abs(bx - ax) < 0.6 || -(bx - ax) / Math.hypot(bx - ax, by - ay) < 0.03) continue
    for (let x = Math.max(0, Math.floor(Math.min(ax, bx))); x < Math.min(p.w, Math.ceil(Math.max(ax, bx))); x++) {
      const tt = (x + 0.5 - ax) / (bx - ax)
      if (tt < 0 || tt > 1) continue
      const gy = ay + tt * (by - ay)
      for (let y = Math.max(0, Math.floor(gy - bh)); y < Math.min(p.h, Math.floor(gy)); y++) p.data[y * p.w + x] = Math.floor(gy - y) % 2 ? hex('#8a8e92') : hex('#6e7276')
    }
  }
  fillRings(p, [box], X, Y, 0, -bh, () => hex('#7a7e84'))
}

/** A pavilion's or pagoda's roofs: hipped, overhanging the posts, with a finial on top. */
function pavilionRoofs(p: Pix, g: Geo): void {
  const { l } = g
  const poly = g.b.poly!
  const T = l.tiers
  const X = (tx: number) => tx * TILE - g.ox
  const Y = (ty: number) => ty * TILE - g.oy
  let cx = 0
  let cy = 0
  for (let i = 0; i < poly.length; i += 2) ((cx += poly[i]!), (cy += poly[i + 1]!))
  cx = (cx / (poly.length / 2)) * TILE - g.ox
  cy = (cy / (poly.length / 2)) * TILE - g.oy
  const ridge = hex('#d8a83a')
  for (let k = 0; k < T; k++) {
    const z = Math.round((l.z * (k + 1)) / T)
    // Each roof overhangs; a pagoda's roofs get smaller as they rise.
    const ring = inset(poly, (T > 1 ? 1.45 - (0.55 * k) / (T - 1) : 1.4))
    if (T > 1 && k > 0) {
      // A short storey between roofs.
      const body = inset(poly, 0.7 - (0.3 * k) / T)
      fillRings(p, [body], X, Y, 0, -z + 3, () => lit(l.wall, 0.9))
    }
    let minY = Infinity
    fillRings(p, [ring], X, Y, 0, -z, (x, y) => {
      minY = Math.min(minY, y)
      const dx = x + 0.5 - cx
      const dy = y + 0.5 - (cy - z)
      // Four slopes meeting at the middle, lit from the upper left; tile courses across them.
      const slope = Math.abs(dx) * 0.8 > Math.abs(dy) ? (dx < 0 ? 1.08 : 0.84) : dy < 0 ? 1.02 : 0.9
      const course = Math.floor(Math.max(Math.abs(dx) * 0.8, Math.abs(dy))) % 3 === 0 ? 0.88 : 1
      return lit(l.roof, slope * course)
    })
    // Upturned eaves: the roof's corners catch the light.
    const m = ring.length / 2
    for (let i = 0; i < m; i++) p.rect(Math.round(X(ring[i * 2]!)) - 1, Math.round(Y(ring[i * 2 + 1]!) - z) - 2, 2, 2, lit(l.roof, 1.25))
    if (Number.isFinite(minY)) p.rect(Math.round(cx) - 1, Math.round(cy - z) - 1, 2, 2, ridge)
  }
  p.rect(Math.round(cx) - 1, Math.round(cy - l.z) - (T > 1 ? 14 : 6), 1, T > 1 ? 14 : 6, ridge)
}

/** Fills rings (even-odd: courtyards stay open) offset by (dx, dy) pixels, colour per pixel. */
function fillRings(p: Pix, rings: readonly Float32Array[], X: (t: number) => number, Y: (t: number) => number, dx: number, dy: number, col: (x: number, y: number) => Color): void {
  const segs: number[] = []
  let minY = Infinity
  let maxY = -Infinity
  for (const r of rings) {
    const m = r.length / 2
    for (let i = 0; i < m; i++) {
      const j = (i + 1) % m
      const ax = X(r[i * 2]!) + dx
      const ay = Y(r[i * 2 + 1]!) + dy
      const bx = X(r[j * 2]!) + dx
      const by = Y(r[j * 2 + 1]!) + dy
      segs.push(ax, ay, bx, by)
      minY = Math.min(minY, ay, by)
      maxY = Math.max(maxY, ay, by)
    }
  }
  const xs: number[] = []
  for (let y = Math.max(0, Math.floor(minY)); y <= Math.min(p.h - 1, Math.ceil(maxY)); y++) {
    const py = y + 0.5
    xs.length = 0
    for (let s = 0; s < segs.length; s += 4) {
      const ay = segs[s + 1]!
      const by = segs[s + 3]!
      if (ay > py !== by > py) xs.push(segs[s]! + ((py - ay) / (by - ay)) * (segs[s + 2]! - segs[s]!))
    }
    xs.sort((a, b) => a - b)
    for (let k = 0; k + 1 < xs.length; k += 2)
      for (let x = Math.max(0, Math.round(xs[k]!)); x < Math.min(p.w, Math.round(xs[k + 1]!)); x++) {
        const c = col(x, y)
        if (c >>> 24) p.set(x, y, c)
      }
  }
}

// ---------------------------------------------------------------- walls

interface Floors {
  gf: number
  fl: number
  n: number
  corn: number
}

/** Storeys as drawn: the ground floor, then even floors up to the cornice. */
function floorsOf(l: FootLook): Floors {
  const corn = l.def.cornice === 'none' ? 0 : l.def.cornice === 'parapet' ? 2 : 3
  const gf = Math.min(l.def.gf, l.z - corn)
  const up = l.z - gf - corn
  let n = Math.max(0, l.floors - 1)
  if (n && up / n < 9) n = Math.floor(up / 9)
  if (!n && up >= 9) n = Math.max(1, Math.floor(up / 14))
  return { gf, fl: n ? up / n : 0, n, corn }
}

/** Whether (u) is in a window column of a wall, and which one. */
function winCol(len: number, ww: number, pitch: number, u: number): number {
  if (ww <= 0) return -1
  const n = len < pitch ? (len >= ww + 3 ? 1 : 0) : Math.floor((len - 2) / pitch)
  if (!n) return -1
  const off = (len - n * pitch) / 2
  const k = Math.floor((u - off) / pitch)
  if (k < 0 || k >= n) return -1
  const w0 = off + k * pitch + (pitch - ww) / 2
  return u >= w0 && u < w0 + ww ? k : -1
}

function texture(l: FootLook, u: number, v: number): Color {
  const c = l.wall
  switch (l.def.tex) {
    case 'siding':
      return (Math.floor(v) % 3 === 0 ? lit(c, 0.86) : c) as Color
    case 'stucco':
      return h3(l.seed, Math.floor(u), Math.floor(v)) < 0.08 ? shd(c, 0.94) : c
    case 'brick': {
      const row = Math.floor(v / 3)
      const mortar = Math.floor(v) % 3 === 0 || Math.floor(u + (row % 2) * 3) % 6 === 0
      return mortar ? l.mortar : h3(l.seed, row, Math.floor((u + (row % 2) * 3) / 6)) < 0.25 ? shd(c, 0.9) : c
    }
    case 'stone':
      return Math.floor(v) % 6 === 0 || Math.floor(u + (Math.floor(v / 6) % 2) * 7) % 14 === 0 ? lit(c, 0.88) : c
    case 'shingle':
      return Math.floor(v) % 4 === 0 || (Math.floor(u + (Math.floor(v / 4) % 2) * 3) % 6 === 0 && Math.floor(v) % 4 === 1) ? lit(c, 0.82) : c
    case 'concrete':
      return Math.floor(u) % 16 === 15 ? lit(c, 0.88) : c
    case 'corrugated':
      return Math.floor(u) % 4 === 0 ? lit(c, 1.12) : Math.floor(u) % 4 === 2 ? lit(c, 0.84) : c
    case 'glass':
      return c
    default:
      return c
  }
}

function glassAt(u: number, v: number, top: boolean): Color {
  if (top) return GLASS_TOP
  return (Math.floor(u + v * 0.6) % 23) < 3 ? SKY : GLASS_C
}

function wallColor(l: FootLook, w: Wall, u: number, v: number): Color {
  const def = l.def
  const { gf, fl, n, corn } = w.f
  if (l.style === 'construction') return fence(u, v)
  if (l.style === 'canopy') return 0
  if (l.style === 'pavilion') return pavilionPosts(l, w, u, v)
  if (v < 1) return lit(l.wall, 0.62)
  const top = w.zt - v
  // A house's street front; its side walls (mostly against a neighbour) and back are plainer.
  if (HOUSE_FRONT.has(l.style)) {
    if (w.role === 'front' && w.len >= 14) return houseFront(l, w, u, v, false)
    if (w.role !== 'front') return houseRear(l, w, u, v)
  }
  // A tower's crown: a lit band along the top of its last stage.
  if (w.crown && top < 5) return top < 1 ? l.trim : lit(l.trim, 1.08)
  // Cornice or parapet along the top.
  if (top < corn) {
    if (def.cornice === 'ornate') return top < 1 ? l.trim : top < 2 ? (Math.floor(u) % 2 ? lit(l.trim, 0.8) : l.trim) : lit(l.trim, 0.7)
    return top < corn - 1 ? l.trim : lit(l.trim, 0.78)
  }
  // Glass towers: a curtain wall, mullions and a spandrel per floor.
  if (def.tex === 'glass' && v >= gf) {
    const flh = Math.max(8, fl || 10)
    const fv = (v - gf) % flh
    if (fv < 1.2) return lit(l.wall, 0.78)
    if (Math.floor(u) % 6 === 0) return lit(l.wall, 0.86)
    return (Math.floor(u + v * 0.6) % 70) < 9 ? l.sky : fv > flh - 3 ? l.sky2 : l.wall
  }
  // The street floor.
  if (v < gf) return groundFloor(l, w, u, v, gf)
  // Floors above: windows in rows along the wall.
  if (!n || !fl) return texture(l, u, v)
  const k = Math.floor((v - gf) / fl)
  const fv = v - gf - k * fl
  const [ww, wh0, pitch] = def.win
  const wh = Math.min(wh0, fl - 4)
  const col = winCol(w.len, ww, pitch, u)
  const wb = 2
  if (col >= 0 && fv >= wb && fv < wb + wh) {
    if (def.frames && (fv < wb + 1 || fv >= wb + wh - 1)) return l.trim
    return glassAt(u, v, fv >= wb + wh - 2)
  }
  if (def.frames && fv >= wb - 1 && fv < wb + wh + 1 && winCol(w.len, ww + 2, pitch, u) >= 0) return fv < wb ? lit(l.trim, 0.85) : l.trim
  if (col >= 0 && fv >= wb - 1 && fv < wb) return lit(l.trim, 1.05)
  if (def.fireEscape && w.front && w.len >= 24 && l.floors >= 3) {
    const fu = u - (w.len - 14) / 2
    if (fu >= 0 && fu < 14) {
      if (fv < 1.2) return IRON
      if ((fv < 6 && Math.floor(fu) % 3 === 0 && fv < 4) || Math.abs(fu - (fv / fl) * 14) < 0.7) return IRON
    }
  }
  return texture(l, u, v)
}

function groundFloor(l: FootLook, w: Wall, u: number, v: number, gf: number): Color {
  const door = w.doorU > -50 && Math.abs(u - w.doorU) < (l.ground === 'lobby' ? 5 : 3)
  if (door && v < Math.min(gf - 3, 13)) {
    const du = Math.abs(u - w.doorU)
    const edge = du >= (l.ground === 'lobby' ? 4 : 2)
    if (v < 1.5) return STEP
    if (edge) return l.ground === 'lobby' ? lit(l.trim, 0.7) : lit(l.trim, 0.85)
    return l.ground === 'lobby' || l.ground === 'shop' ? glassAt(u, v, v > 10) : DOOR_C[l.seed % DOOR_C.length]!
  }
  switch (l.ground) {
    case 'shop': {
      if (!w.front) break
      // A sign band over display windows between pilasters.
      if (v >= gf - 5) return v >= gf - 1 ? lit(l.accent, 0.7) : l.accent
      const pu = u % 14
      if (pu < 2) return lit(l.trim, 0.85)
      if (v < 3) return lit(l.wall, 0.75)
      return glassAt(u, v, v > gf - 8)
    }
    case 'garage': {
      if (!w.front) break
      const gw = Math.min(16, w.len * 0.55)
      const g0 = w.doorU > -50 ? (w.doorU < w.len / 2 ? w.len - gw - 3 : 3) : (w.len - gw) / 2
      if (u >= g0 && u < g0 + gw && v < 11) return v >= 10 || u < g0 + 1 || u >= g0 + gw - 1 ? lit(l.trim, 0.8) : Math.floor(v) % 3 === 0 ? shd(GARAGE, 0.86) : GARAGE
      break
    }
    case 'loading': {
      if (!w.front) break
      const bay = u % 26
      if (bay >= 4 && bay < 20 && v < 14) return v >= 13 ? IRON : Math.floor(v) % 2 ? ROLLUP : ROLLUP_DARK
      break
    }
    case 'lobby': {
      if (!w.front) break
      const col = winCol(w.len, 7, 10, u)
      if (col >= 0 && v >= 3 && v < gf - 4) return glassAt(u, v, v > gf - 7)
      break
    }
  }
  // Otherwise windows on the street floor too.
  const [ww, wh, pitch] = l.def.win
  if (gf >= 12 && winCol(w.len, ww, pitch, u) >= 0 && v >= gf - 3 - Math.min(wh, gf - 6) && v < gf - 3) return glassAt(u, v, v >= gf - 5)
  return texture(l, u, v)
}

const STOOP = hex('#b8b2a6')
const STOOP_EDGE = hex('#8e887e')
const BAY_SHADE = 0.86
const BAY_LIT = 1.08

/**
 * A Dallas house front, u along it and v up it (pixels), as seen or as a facade card. The
 * door is on one side, up a stoop on a Victorian or Edwardian; the other side carries the bay (a
 * slanted Italianate bay, an Edwardian box bay, a Sunset picture window) over a garage on the
 * houses that have one. Tops: a bracketed cornice, a false gable, or a red tile pent roof.
 * With `glow`, only the lit windows (or 0).
 */
function houseFront(l: FootLook, w: Wall, u: number, v: number, glow: boolean): Color {
  const { gf, fl, n } = w.f
  const len = w.len
  const zt = w.zt
  const top = zt - v
  const st = l.style
  const vic = st === 'victorian'
  const edw = st === 'edwardian'
  const sun = st === 'sunset' || st === 'marina'
  const mod = st === 'modern'
  const right = (l.seed & 1) === 1
  // The door's side and the bay's side.
  const dw = Math.min(8, Math.max(5, len * 0.22))
  const d0 = right ? len - dw - 2 : 2
  const inDoor = u >= d0 && u < d0 + dw
  const bw = Math.max(10, len * 0.5)
  const b0 = right ? 2 : len - bw - 2
  const inBay = u >= b0 && u < b0 + bw
  if (glow) {
    if (v < gf || top < 3) return inDoor && v > 6 && v < gf - 2 && h3(l.seed, 3, 9) < 0.5 ? LIT[1]! : 0
    if (!n || !fl) return 0
    const k = Math.floor((v - gf) / fl)
    const fv = v - gf - k * fl
    if (fv < 2.5 || fv > fl - 2.5) return 0
    if (inBay || (Math.abs(u - (d0 + dw / 2)) < 2.2 && !sun && !mod)) return h3(l.seed ^ w.k, k, inBay ? 1 : 2) < 0.4 ? LIT[(l.seed + k) % LIT.length]! : 0
    return 0
  }
  // The top: a red tile pent roof, a parapet, a box cornice on brackets or an ornate one.
  if (l.tileFront && top < 4) return top < 1 ? TILE_EDGE : (Math.floor(u) + (Math.floor(top) % 2) * 2) % 4 === 0 ? TILE_SHADE : TILE_RED
  const corn = vic ? 4 : edw ? 4 : sun ? 2 : mod ? 1 : 3
  if (top < corn) {
    if (top < 1) return l.trim
    if (vic || edw || st === 'mansion') {
      // Brackets (modillions) under the cornice.
      if (top >= corn - 1.5) return Math.floor(u) % (vic ? 4 : 5) < 1 ? lit(l.trim, 0.72) : lit(l.trim, 0.86)
      return Math.floor(u) % 2 ? lit(l.trim, 0.92) : l.trim
    }
    return lit(l.trim, 0.9)
  }
  // A frieze under the cornice on Victorians.
  if (vic && top < corn + 1.5) return lit(l.wall, 0.82)
  // The street floor.
  if (v < gf) {
    if (v < 1) return lit(l.wall, 0.62)
    const raised = vic || edw || st === 'mansion' || st === 'cottage'
    // The stoop: steps up to a raised entry, a rail on its outer side.
    if (raised && inDoor && v < 5) {
      if (u < d0 + 0.8 || u >= d0 + dw - 0.8) return IRON
      return Math.floor(v) % 2 ? STOOP : STOOP_EDGE
    }
    const doorTop = Math.min(gf - 2, raised ? 18 : 13)
    if (inDoor && v >= (raised ? 5 : 1) && v < doorTop) {
      const du = u - d0
      if (du < 1 || du >= dw - 1) return l.trim
      // A transom over the door, panels below.
      if (v >= doorTop - 2) return glassAt(u, v, true)
      return Math.floor(v) % 5 === 0 ? lit(DOOR_C[l.seed % DOOR_C.length]!, 0.8) : DOOR_C[l.seed % DOOR_C.length]!
    }
    if (inDoor && v >= doorTop && v < doorTop + 1.5) return lit(l.trim, 0.8)
    // A garage under the bay, or a window there.
    const garage = l.ground === 'garage' || (sun && len >= 18)
    if (inBay && garage) {
      const g0 = b0 + 1
      const g1 = b0 + bw - 1
      if (u >= g0 && u < g1 && v < Math.min(12, gf - 2)) return v >= Math.min(12, gf - 2) - 1 || u < g0 + 1 || u >= g1 - 1 ? lit(l.trim, 0.8) : Math.floor(v) % 3 === 0 ? shd(GARAGE, 0.86) : GARAGE
    }
    if (inBay && !garage && v >= gf - 10 && v < gf - 3 && u > b0 + 2 && u < b0 + bw - 2) return glassAt(u, v, v >= gf - 5)
    return texture(l, u, v)
  }
  if (!n || !fl) return texture(l, u, v)
  const k = Math.floor((v - gf) / fl)
  const fv = v - gf - k * fl
  // The bay: three lights over every floor; an Italianate bay's sides slant away from the light.
  if (inBay) {
    const f = (u - b0) / bw
    const panel = f < 0.24 ? 0 : f > 0.76 ? 2 : 1
    const shadeK = vic || st === 'mansion' ? (panel === 0 ? BAY_LIT : panel === 2 ? BAY_SHADE : 1) : 1
    if (u < b0 + 0.8 || u >= b0 + bw - 0.8) return lit(l.trim, 0.78)
    if (sun || mod) {
      // A picture window, mullioned.
      if (fv >= 2 && fv < fl - 2) return Math.floor(u - b0) % (mod ? 8 : 6) === 0 ? l.trim : glassAt(u, v, fv >= fl - 4)
      return fv < 2 ? lit(l.trim, 0.9) : texture(l, u, v)
    }
    const edge = Math.abs(f - 0.24) < 0.03 || Math.abs(f - 0.76) < 0.03
    let c: Color
    if (edge) c = l.trim
    else if (fv >= 2 && fv < fl - 2) c = fv >= fl - 3 || fv < 3 ? l.trim : glassAt(u, v, fv >= fl - 4.5)
    else c = fv < 2 ? lit(l.trim, 0.94) : l.trim
    return lit(c, shadeK)
  }
  // The door side above: one tall window per floor, with a hood over it.
  const wc = d0 + dw / 2
  const ww = sun || mod ? 5 : 3.5
  if (Math.abs(u - wc) < ww / 2 + 1) {
    const inW = Math.abs(u - wc) < ww / 2
    if (fv >= 2 && fv < fl - 2.5) return inW ? glassAt(u, v, fv >= fl - 5) : l.trim
    if (fv >= fl - 2.5 && fv < fl - 1.2) return lit(l.trim, 0.8)
  }
  return texture(l, u, v)
}

const BACK_STAIRS = hex('#6a4e36')
const TILE_RED = hex('#b5553a')
const TILE_SHADE = hex('#8f3f2a')
const TILE_EDGE = hex('#6e3022')

/** A house's side or back: a few plain windows (none on most walls against a neighbour), back stairs. */
function houseRear(l: FootLook, w: Wall, u: number, v: number): Color {
  const { gf, fl, n } = w.f
  const top = w.zt - v
  if (top < 1) return lit(l.trim, 0.85)
  if (w.role === 'back') {
    // Wooden back stairs zig-zag down one side.
    if (w.len >= 20 && v < w.zt - 2) {
      const su = (l.seed & 1 ? w.len - 9 : 2)
      const fu = u - su
      if (fu >= 0 && fu < 7) {
        const f = Math.max(8, fl || 10)
        const lv = v % f
        if (lv < 1.1 || Math.abs(fu - (lv / f) * 7) < 0.8) return BACK_STAIRS
      }
    }
  } else if (w.len < 30 || h3(l.seed, w.k, 5) < 0.6) return texture(l, u, v)
  if (v < gf || !n || !fl) return texture(l, u, v)
  const k = Math.floor((v - gf) / fl)
  const fv = v - gf - k * fl
  const col = winCol(w.len, 5, 14, u)
  if (col >= 0 && fv >= 2.5 && fv < fl - 2.5) return glassAt(u, v, fv >= fl - 4.5)
  return texture(l, u, v)
}

function houseRearGlow(l: FootLook, w: Wall, u: number, v: number): Color {
  const { gf, fl, n } = w.f
  if (w.role !== 'back' || v < gf || !n || !fl) return 0
  const k = Math.floor((v - gf) / fl)
  const fv = v - gf - k * fl
  const col = winCol(w.len, 5, 14, u)
  return col >= 0 && fv >= 3 && fv < fl - 3 && h3(l.seed ^ w.k, col, k) < 0.3 ? LIT[(col + k) % LIT.length]! : 0
}

/** A pavilion's open sides: posts at its corners and between, a low rail, the eaves' shadow above. */
function pavilionPosts(l: FootLook, w: Wall, u: number, v: number): Color {
  const top = w.zt - v
  if (top < 2) return lit(l.roof, 0.55)
  const post = u < 1.6 || u > w.len - 1.6 || (w.len > 18 && Math.abs(u - w.len / 2) < 0.9)
  if (post) return v < 1 ? lit(l.wall, 0.6) : l.wall
  if (v >= 3 && v < 4.4) return l.trim
  return 0
}

function wallGlow(l: FootLook, w: Wall, u: number, v: number): Color {
  const { gf, fl, n } = w.f
  if (l.style === 'construction' || l.style === 'canopy' || l.style === 'shed' || l.style === 'garage' || l.style === 'pavilion') return 0
  if (HOUSE_FRONT.has(l.style)) return w.role === 'front' && w.len >= 14 ? houseFront(l, w, u, v, true) : houseRearGlow(l, w, u, v)
  if (w.crown && w.zt - v < 5 && w.zt - v >= 1) return COOL
  if (v < gf) {
    if (l.ground === 'shop' && w.front && v >= 3 && v < gf - 5 && u % 14 >= 2) return LIT[l.seed % LIT.length]!
    if (w.doorU > -50 && Math.abs(u - w.doorU) < 2 && v < 12 && v > 2) return LIT[1]!
    return 0
  }
  if (l.def.tex === 'glass') {
    const flh = Math.max(8, fl || 10)
    const fv = (v - gf) % flh
    if (fv < 1.6 || Math.floor(u) % 6 === 0) return 0
    return h3(l.seed ^ (w.k * 7919), Math.floor(u / 12), Math.floor((v - gf) / flh)) < 0.3 ? (h3(l.seed, Math.floor(v / flh), 7) < 0.6 ? COOL : LIT[0]!) : 0
  }
  if (!n || !fl) return 0
  const k = Math.floor((v - gf) / fl)
  const fv = v - gf - k * fl
  const [ww, wh0, pitch] = l.def.win
  const wh = Math.min(wh0, fl - 4)
  const col = winCol(w.len, ww, pitch, u)
  if (col < 0 || fv < 3 || fv >= 2 + wh - 1) return 0
  return h3(l.seed ^ (w.k * 7919), col, k) < 0.36 ? LIT[Math.floor(h3(l.seed, col * 31 + 5, k) * LIT.length)]! : 0
}

/** A building site's hoarding: plywood with a band of safety orange. */
function fence(u: number, v: number): Color {
  if (v > 8) return 0
  if (v < 1) return FENCE_FOOT
  if (v > 7) return SAFETY_ORANGE
  return Math.floor(u) % 10 === 0 ? PLYWOOD_SEAM : PLYWOOD
}

// ---------------------------------------------------------------- roofs

/** Flat roofs that are working roofs: gravel, tar seams, plant. */
const COMMERCIAL = new Set<FootStyle>(['storefront', 'warehouse', 'industrial', 'stone', 'apartment', 'sro', 'chinatown', 'glass', 'tower', 'civic', 'church'])

/** The roof's colour at a ground point (sprite pixel x, y on the ground). */
function roofColor(g: Geo, x: number, y: number): Color {
  const { l } = g
  if (l.style === 'construction') return h3(l.seed, x >> 1, y >> 1) < 0.15 ? DIRT_DARK : DIRT
  if (l.roofKind === 'flat') {
    const r = h3(l.seed, x, y)
    if (COMMERCIAL.has(l.style)) {
      // Gravel, with the tar seams of the membrane underneath.
      if ((x + g.ox) % 24 === 0 && l.style !== 'glass') return shd(l.roof, 0.86)
      return r < 0.16 ? shd(l.roof, 0.88) : r < 0.24 ? shd(l.roof, 1.08) : l.roof
    }
    return r < 0.1 ? shd(l.roof, 0.92) : h3(l.seed, x + 1, y) < 0.05 ? shd(l.roof, 1.06) : l.roof
  }
  const o = obb(g)
  const px = x + g.ox
  const py = y + g.oy
  const s = (px - o.cx) * o.ux + (py - o.cy) * o.uy
  const t = -(px - o.cx) * o.uy + (py - o.cy) * o.ux
  const hipEnd = l.roofKind !== 'gable' && Math.abs(s) > o.hl - Math.abs(t)
  // Which way this slope faces decides its light (from the upper left).
  let fx: number
  let fy: number
  if (hipEnd) ((fx = Math.sign(s) * o.ux), (fy = Math.sign(s) * o.uy))
  else ((fx = -Math.sign(t) * o.uy), (fy = Math.sign(t) * o.ux))
  const light = 1 - 0.14 * fx - 0.1 * fy
  if (Math.abs(t) < 0.8 && !hipEnd) return lit(l.roof, 0.72)
  let c = lit(l.roof, light)
  if (l.roofKind === 'tile' && Math.floor(Math.abs(hipEnd ? s : t)) % 3 === 0) c = lit(c, 0.86)
  else if (Math.floor(Math.abs(hipEnd ? s : t)) % 4 === 0) c = lit(c, 0.93)
  return c
}

const obbs = new WeakMap<Geo, { cx: number; cy: number; ux: number; uy: number; hl: number; hw: number }>()
/** The narrowest box around the outline (map pixels): the roof's ridge runs along its length. */
function obb(g: Geo) {
  let o = obbs.get(g)
  if (o) return o
  const poly = g.b.poly!
  let best = { cx: 0, cy: 0, ux: 1, uy: 0, hl: 0, hw: 0, area: Infinity }
  for (let deg = 0; deg < 180; deg += 3) {
    const a = (deg * Math.PI) / 180
    const c = Math.cos(a)
    const s = Math.sin(a)
    let u0 = Infinity
    let u1 = -Infinity
    let v0 = Infinity
    let v1 = -Infinity
    for (let i = 0; i < poly.length; i += 2) {
      const x = poly[i]! * TILE
      const y = poly[i + 1]! * TILE
      const u = x * c + y * s
      const v = -x * s + y * c
      u0 = Math.min(u0, u)
      u1 = Math.max(u1, u)
      v0 = Math.min(v0, v)
      v1 = Math.max(v1, v)
    }
    const area = (u1 - u0) * (v1 - v0)
    if (area < best.area - 1e-6) {
      const cu = (u0 + u1) / 2
      const cv = (v0 + v1) / 2
      const long = u1 - u0 >= v1 - v0
      best = { cx: cu * c - cv * s, cy: cu * s + cv * c, ux: long ? c : -s, uy: long ? s : c, hl: Math.max(u1 - u0, v1 - v0) / 2, hw: Math.min(u1 - u0, v1 - v0) / 2, area }
    }
  }
  o = best
  obbs.set(g, o)
  return o
}

/**
 * The top of the street front seen from above: a band of the facade's colour along the roof's edge on
 * the door's side, so each house in a row shows its own colour even where its facade faces sideways.
 */
function parapet(p: Pix, g: Geo, mark: Uint8Array): void {
  const { l } = g
  if (!l.door) return
  const poly = g.b.poly!
  const n = poly.length / 2
  // The outline edge nearest the door's outside point.
  let best = -1
  let bestD = Infinity
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n
    const ax = poly[i * 2]!
    const ay = poly[i * 2 + 1]!
    const bx = poly[j * 2]!
    const by = poly[j * 2 + 1]!
    const L2 = (bx - ax) ** 2 + (by - ay) ** 2
    if (L2 < 0.01) continue
    const t = Math.max(0, Math.min(1, ((l.door[0] - ax) * (bx - ax) + (l.door[1] - ay) * (by - ay)) / L2))
    const d = Math.hypot(ax + (bx - ax) * t - l.door[0], ay + (by - ay) * t - l.door[1])
    if (d < bestD) ((bestD = d), (best = i))
  }
  if (best < 0 || bestD > 1.2) return
  const j = (best + 1) % n
  const ax = poly[best * 2]! * TILE - g.ox
  const ay = poly[best * 2 + 1]! * TILE - g.oy - l.z
  const bx = poly[j * 2]! * TILE - g.ox
  const by = poly[j * 2 + 1]! * TILE - g.oy - l.z
  const len = Math.hypot(bx - ax, by - ay)
  const ux = (bx - ax) / len
  const uy = (by - ay) / len
  const band = lit(l.wall, 1.04)
  const edge = l.trim
  const W = p.w
  for (let y = Math.max(0, Math.floor(Math.min(ay, by) - 4)); y <= Math.min(p.h - 1, Math.ceil(Math.max(ay, by) + 4)); y++)
    for (let x = Math.max(0, Math.floor(Math.min(ax, bx) - 4)); x <= Math.min(W - 1, Math.ceil(Math.max(ax, bx) + 4)); x++) {
      if (!mark[y * W + x]) continue
      const px = x + 0.5 - ax
      const py = y + 0.5 - ay
      const t = px * ux + py * uy
      if (t < 0 || t > len) continue
      const d = Math.abs(px * uy - py * ux)
      if (d < 3.2) p.data[y * W + x] = d < 1.2 ? edge : band
    }
}

const HVAC = hex('#b8bcc0')
const HVAC_TOP = hex('#d8dcdc')
const HVAC_SIDE = hex('#8a8e92')
const FAN = hex('#4e5256')
const DECK = hex('#a8794a')
const DECK_SEAM = hex('#8a5e38')

/** Rooftop plant, skylights, solar panels, decks and chimneys, only where the roof is. */
function roofThings(p: Pix, g: Geo, mark: Uint8Array): void {
  const { l } = g
  const fits = (x: number, y: number, w: number, h: number) => {
    for (let yy = y - 1; yy <= y + h; yy++)
      for (let xx = x - 1; xx <= x + w; xx++) if (xx < 0 || yy < 0 || xx >= p.w || yy >= p.h || !mark[yy * p.w + xx]) return false
    return true
  }
  const o = obb(g)
  const area = (o.hl * o.hw * 4) / (TILE * TILE)
  const spot = (k: number, w: number, h: number): [number, number] | null => {
    for (let tries = 0; tries < 12; tries++) {
      const s = (h01(l.seed, k, tries, 1) * 2 - 1) * Math.max(0, o.hl - 6)
      const t = (h01(l.seed, k, tries, 2) * 2 - 1) * Math.max(0, o.hw - 5)
      const x = Math.round(o.cx + o.ux * s - o.uy * t - g.ox - w / 2)
      const y = Math.round(o.cy + o.uy * s + o.ux * t - g.oy - l.z - h / 2)
      if (fits(x, y, w, h)) return [x, y]
    }
    return null
  }
  if (l.roofKind === 'flat') {
    if (COMMERCIAL.has(l.style)) {
      // Air handlers with their fans, joined by ducts, and the odd skylight.
      const units = Math.min(6, Math.max(l.style === 'apartment' || l.style === 'sro' ? 0 : 1, Math.floor(area / 8)))
      let prev: [number, number] | null = null
      for (let k = 0; k < units; k++) {
        const big = h01(l.seed, k, 3) < 0.4
        const w = big ? 10 : 7
        const h = big ? 7 : 5
        const at = spot(k, w, h)
        if (!at) continue
        const [x, y] = at
        if (prev && h01(l.seed, k, 4) < 0.6) {
          p.rect(Math.min(prev[0], x) + 2, prev[1] + 2, Math.abs(prev[0] - x) + 1, 1, HVAC_SIDE)
          p.rect(x + 2, Math.min(prev[1], y) + 2, 1, Math.abs(prev[1] - y) + 1, HVAC_SIDE)
        }
        p.rect(x + 1, y + 2, w, h - 1, rgb(0, 0, 0, 60))
        p.rect(x, y, w, h, HVAC)
        p.rect(x, y, w, 1, HVAC_TOP)
        p.rect(x, y + h - 1, w, 1, HVAC_SIDE)
        // The fan: a dark disc with a hub.
        const fx = x + Math.floor(w / 2) - 1
        const fy = y + 1
        p.rect(fx - 1, fy, 4, h - 3, FAN)
        p.rect(fx, fy - (h > 5 ? 0 : 0), 2, 1, FAN)
        p.rect(fx + 1, fy + Math.floor((h - 3) / 2), 1, 1, HVAC_TOP)
        prev = [x, y]
      }
      if (area > 12 && h01(l.seed, 8) < 0.5) {
        const at = spot(30, 8, 5)
        if (at) {
          p.rect(at[0], at[1], 8, 5, hex('#a8c8e0'))
          p.rect(at[0], at[1], 8, 1, hex('#e0f0ff'))
          for (let xx = at[0] + 2; xx < at[0] + 8; xx += 3) p.rect(xx, at[1], 1, 5, hex('#7a9ab0'))
        }
      }
    }
    if (l.deck) {
      // A roof deck: boards, a rail around them, a couple of chairs.
      const at = spot(40, 14, 9)
      if (at) {
        const [x, y] = at
        p.rect(x, y, 14, 9, DECK)
        for (let yy = y + 1; yy < y + 9; yy += 2) p.rect(x, yy, 14, 1, DECK_SEAM)
        p.rect(x, y, 14, 1, hex('#4a3a2e'))
        p.rect(x, y, 1, 9, hex('#4a3a2e'))
        p.rect(x + 13, y, 1, 9, hex('#4a3a2e'))
        p.rect(x + 3, y + 3, 2, 2, ACCENT_CHAIR[l.seed % ACCENT_CHAIR.length]!)
        p.rect(x + 8, y + 4, 2, 2, ACCENT_CHAIR[(l.seed + 1) % ACCENT_CHAIR.length]!)
        if (l.seed % 3 === 0) p.rect(x + 11, y + 2, 2, 2, hex('#4f7a3a'))
      }
    }
    if (l.style === 'sunset' || l.style === 'edwardian' || l.style === 'modern' || l.style === 'storefront' || l.style === 'victorian') {
      const r = h01(l.seed, 9)
      if (r < 0.22) {
        const at = spot(20, 10, 7)
        if (at) {
          const [x, y] = at
          p.rect(x, y, 10, 7, hex('#24304a'))
          for (let yy = y + 1; yy < y + 7; yy += 2) p.rect(x, yy, 10, 1, hex('#3a4a6e'))
          for (let xx = x + 3; xx < x + 10; xx += 4) p.rect(xx, y, 1, 7, hex('#18203a'))
        }
      } else if (r < 0.45) {
        const at = spot(21, 4, 3)
        if (at) {
          p.rect(at[0], at[1], 4, 3, hex('#a8c8e0'))
          p.rect(at[0], at[1], 4, 1, hex('#e0f0ff'))
        }
      }
    }
  } else if (l.style === 'victorian' || l.style === 'cottage' || l.style === 'mansion') {
    if (h01(l.seed, 11) < 0.6) {
      const at = spot(30, 3, 4)
      if (at) {
        p.rect(at[0], at[1] - 3, 3, 5, hex('#8a4636'))
        p.rect(at[0], at[1] - 3, 3, 1, hex('#5a3a30'))
      }
    }
  }
}

const ACCENT_CHAIR = [hex('#d8483a'), hex('#e8c040'), hex('#3a7ab0'), hex('#f0ece4')]

/** Posts under a canopy (a gas station's roof, a carport). */
function canopyPosts(p: Pix, g: Geo): void {
  const poly = g.b.poly!
  const n = poly.length / 2
  for (let i = 0; i < n; i++) {
    const x = Math.round(poly[i * 2]! * TILE - g.ox)
    const y = Math.round(poly[i * 2 + 1]! * TILE - g.oy)
    p.rect(x - 1, y - g.l.z, 2, g.l.z, hex('#8a8e92'))
  }
}

/** A building site: dirt, a stack of materials, and a crane on the big ones. */
function construction(p: Pix, g: Geo, mark: Uint8Array): void {
  const o = obb(g)
  const cx = Math.round(o.cx - g.ox)
  const cy = Math.round(o.cy - g.oy - g.l.z)
  if (mark[cy * p.w + cx]) {
    p.rect(cx - 6, cy - 2, 12, 4, hex('#9a9a96'))
    p.rect(cx - 6, cy - 2, 12, 1, hex('#c8c8c4'))
  }
  if (o.hl * o.hw * 4 > 25 * TILE * TILE) {
    const mh = 120
    const mx = cx + 10
    p.rect(mx, cy - mh, 3, mh, hex('#e8b030'))
    for (let y = cy - mh; y < cy; y += 6) p.rect(mx, y, 3, 1, hex('#a87a20'))
    p.rect(mx - 30, cy - mh, 60, 3, hex('#e8b030'))
    p.rect(mx + 22, cy - mh + 3, 8, 5, hex('#6a6a6e'))
    p.line(mx - 26, cy - mh + 3, mx - 26, cy - mh + 30, hex('#3a3a40'))
  }
}

function outlineIcon(p: Pix): void {
  const copy = p.data.slice()
  const W = p.w
  const at = (x: number, y: number) => (x < 0 || y < 0 || x >= W || y >= p.h ? 0 : copy[y * W + x]! >>> 24 > 200 ? 1 : 0)
  for (let y = 0; y < p.h; y++)
    for (let x = 0; x < W; x++) {
      if (at(x, y)) continue
      if (at(x - 1, y) || at(x + 1, y) || at(x, y - 1) || at(x, y + 1)) p.data[y * W + x] = ICON_LINE
    }
}
