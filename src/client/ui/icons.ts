// The HUD's own pixel icons (stats, rewards, item kinds), drawn from character maps: each letter
// is a palette colour, '.' is clear. Page only: they come back as data URLs for <img className="pix">.
import { pixToDataUrl } from '../../engine/art/canvas'
import { hex, Pix } from '../../engine/art/pix'
import { itemDef } from '../../worlds/sf/items'
import { objectKind } from '../../worlds/sf/objects'

const PAL: Record<string, string> = {
  K: '#1c1622',
  R: '#e8333f',
  r: '#9e1c2a',
  P: '#ffb3b8',
  W: '#fbf6ea',
  w: '#cfc6b4',
  B: '#c8763a',
  b: '#8a4a22',
  Y: '#ff9a4d',
  y: '#c65f2a',
  O: '#ff9a3a',
  G: '#5fd6a4',
  g: '#2f8a52',
  U: '#3e6fb0',
  u: '#8ecbff',
  S: '#8a8f99',
  s: '#4a4e58',
  C: '#6b4b8a',
  c: '#b48fd6',
  // food
  T: '#e9c98a',
  t: '#b8904f',
  N: '#f4e7b0',
  M: '#7a4a2a',
  L: '#7cc95a',
  l: '#3f8a34',
  E: '#ff7a5a',
  e: '#ffd0a0',
  D: '#2b1d14',
  V: '#f2f2ee',
  v: '#c9c9c0',
  H: '#d9533a',
  F: '#ffb84a',
  Q: '#5a3a8a',
}

const ART: Record<string, string[]> = {
  health: ['.KK...KK.', 'KRRK.KRRK', 'KRPRKRRRK', 'KRRRRRRRK', 'KRRRRRRrK', '.KRRRRrK.', '..KRRrK..', '...KrK...', '....K....'],
  food: ['......KKKK..', '....KKBBBBK.', '...KBBBPPBBK', '..KBBBBBPBBK', '..KBBBBBBBBK', '..KBBBBBBBbK', '..KBBBBBBbK.', '...KBBBbbK..', '..KWKKKKK...', '.KWK........', 'KWWWK.......', '.KWK........', '..K.........'],
  energy: ['....KKK.', '...KYYK.', '..KYYK..', '.KYYK...', 'KYYYYYK.', '.KKYYK..', '..KYYK..', '..KYK...', '.KYK....', '.KK.....'],
  cash: ['...KKKK...', '.KKYYYYKK.', '.KYYWWYYK.', 'KYYWYYYYyK', 'KYYWYYYYyK', 'KYYYYYYYyK', 'KYYYYYYyyK', '.KYYYYyyK.', '.KKyyyyKK.', '...KKKK...'],
  watch: ['....KKKK....', '..KKWWWWKK..', '.KWWWUUWWWK.', 'KWWWUKKUWWWK', '.KWWWUUWWWK.', '..KKWWWWKK..', '....KKKK....'],
  debt: ['..KKKKK..', '..KRRRK..', 'KKKRRRKKK', 'KRRRRRRRK', 'KRRRRRRRK', 'KKKRRRKKK', '..KRRRK..', '..KKKKK..'],
  star: ['.....K.....', '....KYK....', '....KYK....', 'KKKKYYYKKKK', '.KYYYYYYYK.', '..KYYYYYK..', '..KYYKYYK..', '.KYYK.KYYK.', '.KKK...KKK.'],
  mission: ['..KKKKKKK..', '.KFFFFFFFK.', '.KFFKKKFFK.', '.KFFKKKFFK.', '.KFFFFFFFK.', '.KFFKKKFFK.', '.KFFKKKFFK.', '.KFFKKKFFK.', '.KKKKKKKKK.'],
  heart: ['.KK...KK.', 'KPPK.KPPK', 'KPPPPPPPK', 'KPPPPPPPK', '.KPPPPPK.', '..KPPPK..', '...KPK...', '....K....'],
  trophy: ['KKKKKKKKKK', 'KYKYYYYKYK', 'KYKYYYYKYK', '.KKYYYYKK.', '...KYYK...', '....KK....', '....KK....', '..KKKKKK..', '..KyyyyK..', '..KKKKKK..'],
  team: ['..KK...KK..', '.KBBK.KBBK.', '.KBBK.KBBK.', '..KK...KK..', '.KUUK.KGGK.', 'KUUUUKGGGGK', 'KUUUUKGGGGK', 'KKKKKKKKKKK'],
  chart: ['.........K', '........KG', '.......KGK', '..K...KGK.', '.KGK.KGK..', 'KGKGKGK...', 'GK.KGK....', 'K...K.....', 'KKKKKKKKKK'],
  clock: ['..KKKKK..', '.KWWWWWK.', 'KWWWKWWWK', 'KWWWKWWWK', 'KWWWKKKWK', 'KWWWWWWWK', 'KWWWWWWWK', '.KWWWWWK.', '..KKKKK..'],
  bolt: ['...KK', '..KY.', '.KYK.', 'KYYYK', '.KYK.', '.KY..', 'KK...'],
  lock: ['..KKKK..', '.KSssSK.', '.KS..SK.', 'KKKKKKKK', 'KYYYYYYK', 'KYYKKYYK', 'KYYKKYYK', 'KYYYYYYK', 'KKKKKKKK'],
  alert: ['....K....', '...KYK...', '...KYK...', '..KYKYK..', '..KYKYK..', '.KYYKYYK.', '.KYYYYYK.', 'KYYYKYYYK', 'KKKKKKKKK'],
  // item kinds
  drink: ['.KKKKKKK..', '.KWWWWWKKK', '.KBBBBBK.K', '.KBBBBBK.K', '.KBBBBBKKK', '.KBBBBBK..', '..KBBBK...', '..KKKKK...'],
  wear: ['.KKK..KKK.', 'KCCCKKCCCK', 'KCCCCCCCCK', 'KKKCCCCKKK', '..KCCCCK..', '..KCCCCK..', '..KCCCCK..', '..KKKKKK..'],
  laptop: ['.KKKKKKKK.', '.KuuuuuuK.', '.KuUuuuuK.', '.KuuuuuuK.', '.KKKKKKKK.', 'KSSSSSSSSK', 'KKKKKKKKKK'],
  book: ['KKKKKKKK', 'KRRRRRRK', 'KRWWWWRK', 'KRRRRRRK', 'KRRRRRRK', 'KRRRRRRK', 'KWWWWWWK', 'KKKKKKKK'],
  gadget: ['....K.....', '....K.....', '.KKKKKKK..', '.KSSSSSK..', '.KSuuuSK..', '.KSuuuSK..', '.KSSSSSK..', '.KSKSKSK..', '.KKKKKKK..'],
  ticket: ['KKKKKKKKKK', 'KYYYKYYYYK', 'KYYY.YYYYK', 'KYYYKYYYYK', 'KYYY.YYYYK', 'KYYYKYYYYK', 'KKKKKKKKKK'],
  key: ['.KKK......', 'KYYYK.....', 'KY.YKKKKKK', 'KYYYYYYYYK', '.KKK.KYKYK', '......K.K.'],
  card: ['KKKKKKKKKK', 'KUUUUUUUUK', 'KKKKKKKKKK', 'KUUUUUUUUK', 'KUWWUUUUUK', 'KUUUUUUUUK', 'KKKKKKKKKK'],
  loot: ['...KKKK...', '..KsKKsK..', '.KSSSSSSK.', 'KSSSYSSSSK', 'KSSYSYSSSK', 'KSSSYSSSSK', 'KSSYSYSSSK', 'KSSSYSSSSK', '.KSSSSSSK.', '..KKKKKK..'],
  car: ['...KKKKK....', '..KUUUUUK...', '.KUUUUUUUKK.', 'KRRRRRRRRRRK', 'KRWRRRRRRWRK', 'KKKKKKKKKKKK', '.KSK....KSK.', '..K......K..'],
  // dishes, for DoorDash and restaurants
  burrito: ['....KKKKK...', '..KKVVVVVKK.', '.KVVvVVVVVVK', 'KVVVVVVvVVVK', 'KTTTTTTTTTTK', 'KTtTLEMTtTTK', 'KTTTTTTTTtTK', '.KTtTTTTTTK.', '..KKTTTtKK..', '....KKKK....'],
  taco: ['............', '...KKKKKK...', '..KFFFFFFK..', '.KFLELELEFK.', '.KFMMMMMMFK.', 'KFFFFFFFFFFK', 'KFtFFFFFFtFK', '.KKKKKKKKKK.'],
  ramen: ['..K...K.....', '...K...K....', '.KKKKKKKKKK.', 'KNEeNLNNMNNK', 'KNNNNNNeNNNK', 'KHHHHHHHHHHK', '.KHHHHHHHHK.', '..KHHHHHHK..', '...KKKKKK...'],
  pizza: ['KKKKKKKKKKK.', 'KtttttttttK.', '.KFFRFFFRFK.', '.KFFFFRFFK..', '..KFRFFFK...', '..KFFFRK....', '...KFFK.....', '...KFK......', '....K.......'],
  sushi: ['............', '.KKKK..KKKK.', 'KDDDDKKDDDDK', 'KDVVDKKDVVDK', 'KDVEDKKDVLDK', 'KDVVDKKDVVDK', 'KDDDDKKDDDDK', '.KKKK..KKKK.'],
  dimsum: ['............', '..KKKKKKKK..', '.KMMMMMMMMK.', 'KMVVKVVKVVMK', 'KMVVVVVVVVMK', 'KMVvVVVvVVMK', 'KMMMMMMMMMMK', '.KKKKKKKKKK.'],
  salad: ['...KKKKKK...', '..KLLELlLLK.', '.KLlLLLeLLLK', 'KLLLELlLLELK', 'KVVVVVVVVVVK', '.KVvVVVVvVK.', '..KKVVVVKK..', '....KKKK....'],
  poke: ['...KKKKKK...', '..KEELLNNK..', '.KEEELLNNNK.', 'KEEEELLNNNNK', 'KUUUUUUUUUUK', '.KUuUUUUuUK.', '..KKUUUUKK..', '....KKKK....'],
  burger: ['...KKKKKK...', '..KTTTTTTK..', '.KTNTTNTTTK.', 'KLLLLLLLLLLK', 'KMMMMMMMMMMK', 'KYYYYYYYYYYK', 'KTTTTTTTTTTK', '.KKKKKKKKKK.'],
  coffee: ['...K.K.K....', '..K.K.K.....', '.KKKKKKKK...', '.KVVVVVVKKK.', '.KVMMMMVK.K.', '.KVVVVVVK.K.', '.KVVVVVVKKK.', '..KVVVVK....', '.KKKKKKKK...'],
  pastry: ['............', '...KKKKK....', '..KFFtFFKK..', '.KFtFFtFFFK.', 'KFFFtFFtFFFK', 'KtFFFtFFFtFK', '.KKtFFFtFKK.', '...KKKKKK...'],
  boba: ['....KK......', '.....KK.....', '.KKKKKKKKK..', '.KVVVVVVVK..', '.KeeeeeeeK..', '..KeeeeeK...', '..KeDeDeK...', '..KDeDeDK...', '...KKKKK....'],
  plate: ['............', '...KKKKKK...', '.KKvvvvvvKK.', 'KvVMMLLEEVvK', 'KvVMMLLEEVvK', 'KvVVVVVVVVvK', '.KKvvvvvvKK.', '...KKKKKK...'],
  curry: ['............', '..KKKKKKKK..', '.KVVVVFFFFK.', 'KVVVVFHHFFFK', 'KVVvVFFHFFFK', 'KHHHHHHHHHHK', '.KHHHHHHHHK.', '..KKKKKKKK..'],
  noodles: ['..K..K..K...', '.KKKKKKKKKK.', 'KvVFNFNFNVvK', 'KVNFNLNFNEVK', 'KVFNFNFNFNVK', 'KvVVVVVVVVvK', '.KKvvvvvvKK.', '...KKKKKK...'],
  pita: ['............', '..KKKKKKKK..', '.KTTTTTTTTK.', 'KTLLMMEEMMTK', 'KTLLMMEEMLTK', 'KTTTTTTTTTTK', '.KtTTTTTTtK.', '..KKKKKKKK..'],
  bibimbap: ['...KKKKKK...', '..KLLVVEEK..', '.KLLVYYVEEK.', 'KMMLVYYVLLMK', 'KHHHHHHHHHHK', '.KHHHHHHHHK.', '..KKHHHHKK..', '....KKKK....'],
  injera: ['..KKKKKKKK..', '.KTTTTTTTTK.', 'KTHHTLLTMMTK', 'KTHHTLLTMMTK', 'KTTTEETFFTTK', 'KTTTEETFFTTK', '.KTTTTTTTTK.', '..KKKKKKKK..'],
  fish: ['............', '.......KK...', '..KKKKKUuK..', '.KuUUUUUUUKK', 'KUWKUUUUUUUK', '.KuUUUUUUUKK', '..KKKKKUuK..', '.......KK...'],
  sandwich: ['............', '..KKKKKKKK..', '.KTTTTTTTTK.', 'KLLLLLLLLLLK', 'KEEEEEEEEEEK', 'KNNNNNNNNNNK', 'KTTTTTTTTTTK', '.KKKKKKKKKK.'],
  icecream: ['...KKKK.....', '..KPPPPK....', '.KPPWPPPK...', '.KPPPPPPK...', '.KKKKKKKK...', '..KTtTtK....', '...KtTK.....', '...KTtK.....', '....KK......'],
  bread: ['............', '..KKKKKKKK..', '.KTtTTtTTtK.', 'KTTTtTTtTTTK', 'KTTTTTTTTTTK', 'KtTTTTTTTTtK', '.KKKKKKKKKK.'],
  scooter: ['.......KK.', '........K.', '........K.', '........K.', '........K.', '.......LK.', 'KKKKKKLLK.', 'KLLLLLLLK.', '.KK....KK.', 'KDDK..KDDK', '.KK....KK.'],
  bike: ['....KKK...', '.....K....', '...KKKK...', '..KQQQQK..', '.KKK..KKK.', 'K..KKK...K', 'K.K.K.K..K', '.KKK..KKK.'],
  house: ['....KK....', '...KGGK...', '..KGGGGK..', '.KGGGGGGK.', 'KKKKKKKKKK', '.KWWKKWWK.', '.KWWKBWWK.', '.KKKKBKKK.'],
  briefcase: ['...KKKK...', '...K..K...', 'KKKKKKKKKK', 'KBBBBBBBBK', 'KBBBYYBBBK', 'KbbbYYbbbK', 'KBBBBBBBBK', 'KKKKKKKKKK'],
  pin: ['..KKKK..', '.KRRRRK.', 'KRRWWRRK', 'KRRWWRRK', '.KRRRRK.', '..KRRK..', '...KK...'],
  leave: ['KKKKKK....', 'KbBBbK....', 'KbBBbK.K..', 'KbBBbKKGK.', 'KbBYbGGGGK', 'KbBBbKKGK.', 'KbBBbK.K..', 'KbBBbK....', 'KKKKKK....'],
  box: ['.KKKKKKKK.', 'KBBBBBBBBK', 'KbbbbbbbbK', 'KBBBKKBBBK', 'KBBBBBBBBK', 'KBBBBBBBBK', 'KKKKKKKKKK'],
}

/** A pixel icon as rows of palette letters. */
function paintArt(rows: string[]): Pix {
  const w = Math.max(...rows.map((r) => r.length))
  const p = new Pix(w, rows.length)
  rows.forEach((row, y) => {
    for (let x = 0; x < row.length; x++) {
      const c = PAL[row[x]!]
      if (c) p.set(x, y, hex(c))
    }
  })
  return p
}

const cache = new Map<string, string>()

export type IconId = keyof typeof ART

/** A HUD icon as a data URL, each art pixel `scale` x `scale`. */
export function icon(id: IconId, scale = 2): string {
  const k = `${id}|${scale}`
  let url = cache.get(k)
  if (!url) {
    url = pixToDataUrl(paintArt(ART[id]!), scale)
    cache.set(k, url)
  }
  return url
}

const KIND_ICON: Record<string, IconId> = {
  food: 'food',
  drink: 'drink',
  consumable: 'drink',
  wear: 'wear',
  laptop: 'laptop',
  book: 'book',
  gadget: 'gadget',
  vehicle: 'gadget',
  ticket: 'ticket',
  stay: 'key',
  key: 'key',
  membership: 'card',
  service: 'card',
  collectible: 'star',
  stolen: 'loot',
  campaign: 'chart',
}

/** An inventory item's icon: furniture is drawn as itself, everything else by its kind. */
export function itemIcon(id: string): string {
  const k = `item|${id}`
  let url = cache.get(k)
  if (url) return url
  if (id.startsWith('furn:')) {
    const kind = objectKind(id.slice(5))
    if (kind) {
      const p = new Pix(kind.size[0], kind.size[1])
      kind.paint(p, 0, 0)
      url = pixToDataUrl(p, 2)
    }
  }
  url ??= icon(KIND_ICON[itemDef(id)?.kind ?? ''] ?? 'box', 3)
  cache.set(k, url)
  return url
}
