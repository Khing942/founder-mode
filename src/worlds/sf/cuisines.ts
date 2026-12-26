// What each kind of restaurant serves: its cuisine (from the name, else the kind) and its dishes, each
// a generic item (for its price and boost) under the name this place gives it. DoorDash and a
// restaurant's own Eat menu read the same table, and the server sells exactly these.
import type { IconId } from '../../client/ui/icons'

export type Cuisine = 'mexican' | 'indian' | 'thai' | 'vietnamese' | 'ramen' | 'japanese' | 'chinese' | 'korean' | 'pizza' | 'italian' | 'mediterranean' | 'ethiopian' | 'burgers' | 'bbq' | 'seafood' | 'poke' | 'sandwich' | 'salad' | 'french' | 'bakery' | 'dessert' | 'boba' | 'coffee' | 'market' | 'restaurant'

/**
 * Each kind of food: its name, its picture, and its menu as the phone's delivery items (the item,
 * what it's called here, its picture). The map's businesses carry a name and a kind but no OSM
 * cuisine, so the cuisine comes from the name; a plain restaurant stays a plain restaurant.
 */
export const CUISINES: Record<Cuisine, { name: string; icon: IconId; menu: [string, string, IconId][] }> = {
  mexican: { name: 'Mexican', icon: 'burrito', menu: [['burrito', 'Dallas burrito', 'burrito'], ['tacos', 'Tacos al pastor', 'taco']] },
  indian: { name: 'Indian', icon: 'curry', menu: [['dinner', 'Chicken tikka masala', 'curry'], ['lunch_bowl', 'Chana masala and rice', 'curry']] },
  thai: { name: 'Thai', icon: 'noodles', menu: [['dinner', 'Pad thai', 'noodles'], ['lunch_bowl', 'Green curry', 'curry']] },
  vietnamese: { name: 'Vietnamese', icon: 'ramen', menu: [['ramen', 'Pho bo', 'ramen'], ['lunch_bowl', 'Banh mi bowl', 'sandwich']] },
  ramen: { name: 'Ramen', icon: 'ramen', menu: [['ramen', 'Tonkotsu ramen', 'ramen'], ['lunch_bowl', 'Karaage rice bowl', 'poke']] },
  japanese: { name: 'Japanese', icon: 'sushi', menu: [['dinner', 'Omakase box', 'sushi'], ['lunch_bowl', 'Salmon don', 'poke']] },
  chinese: { name: 'Chinese', icon: 'dimsum', menu: [['dinner', 'Dim sum basket', 'dimsum'], ['lunch_bowl', 'Dan dan noodles', 'noodles']] },
  korean: { name: 'Korean', icon: 'bibimbap', menu: [['lunch_bowl', 'Bibimbap', 'bibimbap'], ['dinner', 'Bulgogi plate', 'plate']] },
  pizza: { name: 'Pizza', icon: 'pizza', menu: [['pizza_slice', 'Slice', 'pizza'], ['dinner', 'Whole pie', 'pizza']] },
  italian: { name: 'Italian', icon: 'noodles', menu: [['dinner', 'Cacio e pepe', 'noodles'], ['pizza_slice', 'Margherita slice', 'pizza']] },
  mediterranean: { name: 'Mediterranean', icon: 'pita', menu: [['lunch_bowl', 'Falafel bowl', 'pita'], ['dinner', 'Shawarma plate', 'pita']] },
  ethiopian: { name: 'Ethiopian', icon: 'injera', menu: [['dinner', 'Combo on injera', 'injera']] },
  burgers: { name: 'Burgers', icon: 'burger', menu: [['dinner', 'Cheeseburger and fries', 'burger']] },
  bbq: { name: 'BBQ', icon: 'plate', menu: [['dinner', 'Brisket plate', 'plate']] },
  seafood: { name: 'Seafood', icon: 'fish', menu: [['dinner', 'Fish of the day', 'fish'], ['lunch_bowl', 'Cioppino', 'ramen']] },
  poke: { name: 'Poke', icon: 'poke', menu: [['lunch_bowl', 'Poke bowl', 'poke']] },
  sandwich: { name: 'Sandwiches', icon: 'sandwich', menu: [['lunch_bowl', 'Deli sandwich', 'sandwich'], ['coffee', 'Cold brew', 'coffee']] },
  salad: { name: 'Salads', icon: 'salad', menu: [['lunch_bowl', 'Harvest bowl', 'salad']] },
  french: { name: 'French', icon: 'plate', menu: [['dinner', 'Steak frites', 'plate'], ['coffee', 'Café au lait', 'coffee']] },
  bakery: { name: 'Bakery', icon: 'pastry', menu: [['coffee', 'Croissant and coffee', 'pastry']] },
  dessert: { name: 'Dessert', icon: 'icecream', menu: [['boba', 'Ice cream', 'icecream']] },
  boba: { name: 'Boba', icon: 'boba', menu: [['boba', 'Brown sugar boba', 'boba']] },
  coffee: { name: 'Coffee', icon: 'coffee', menu: [['coffee', 'Cold brew', 'coffee']] },
  market: { name: 'Market', icon: 'bread', menu: [['lunch_bowl', 'Market bowl', 'salad'], ['coffee', 'Coffee', 'coffee']] },
  restaurant: { name: 'Restaurant', icon: 'plate', menu: [['dinner', 'Dinner', 'plate'], ['lunch_bowl', 'Lunch bowl', 'salad']] },
}

/** Name keywords, most specific first ("Thai Café" is Thai, not coffee). */
const BY_NAME: [RegExp, Cuisine][] = [
  [/\bjapanese\b/i, 'japanese'],
  [/\b(india|indian|tandoor|curry|masala|biryani|punjab|himalaya|nepal|tikka|naan|dosa|chaat|mumbai|delhi|bombay|kathmandu)/i, 'indian'],
  [/\b(thai|siam|bangkok|lemongrass)/i, 'thai'],
  [/\b(pho|banh|vietnam\w*|saigon|hanoi)\b|t[uú] lan|turtle tower|slanted door|golden era|bodega bistro/i, 'vietnamese'],
  [/\b(ramen|noodle bar)/i, 'ramen'],
  [/\b(sushi|izakaya|japan|tokyo|kyoto|omakase|udon|soba|yakitori|teriyaki|katsu|bento|sake)/i, 'japanese'],
  [/\b(dim sum|dumpling|china|chinese|szechuan|sichuan|hunan|canton|wok|bao|mandarin|peking|shanghai|hong kong|panda|congee)/i, 'chinese'],
  [/\b(korea|seoul|bibimbap|bulgogi|kimchi|tofu house|k-?bbq)/i, 'korean'],
  [/\b(ethiopia|eritrea|injera|abyssinia)/i, 'ethiopian'],
  [/\b(mediterr|falafel|shawarma|kebab|kabob|greek|gyro|leban|turkish|persian|halal|hummus|mezze|pita|middle east)/i, 'mediterranean'],
  [/\b(taqueria|taco|burrito|mexic|cantina|tortill|azteca|el farolito|oaxac|mariscos)/i, 'mexican'],
  [/\b(pizz|slice)/i, 'pizza'],
  [/\b(italia|trattoria|osteria|pasta|ristorante|cucina|pizzeria)/i, 'italian'],
  [/\b(poke)\b/i, 'poke'],
  [/\b(bbq|barbecue|smokehouse|brisket)/i, 'bbq'],
  [/\b(seafood|fish|oyster|crab|lobster|clam)/i, 'seafood'],
  [/\b(burger|shake shack|diner|in-n-out)/i, 'burgers'],
  [/\b(sandwich|deli|bagel|subs?)\b/i, 'sandwich'],
  [/\b(salad|sweetgreen|juice|greens)/i, 'salad'],
  [/\b(bistro|brasserie|french|paris|crepe|creperie)/i, 'french'],
  [/\b(ice cream|gelato|creamery|dessert|cake|cookie|chocolate|donut|doughnut)/i, 'dessert'],
  [/\b(bakery|boulang|bread|tartine|arsicault|croissant|pastr|patisser)/i, 'bakery'],
  [/\b(boba|bubble tea|milk tea|teahouse|tea)\b/i, 'boba'],
  [/\b(coffee|café|cafe|espresso|roaster|blue bottle|philz|sightglass|starbucks|peet)/i, 'coffee'],
]
const BY_KIND: Record<string, Cuisine> = { taqueria: 'mexican', bakery: 'bakery', boba: 'boba', cafe: 'coffee', dessert: 'dessert', fine_dining: 'restaurant', market_hall: 'market', restaurant: 'restaurant' }
export const FOOD = new Set(Object.keys(BY_KIND))

export function cuisineOf(b: { name: string; kind: string }): Cuisine {
  for (const [re, c] of BY_NAME) if (re.test(b.name)) return c
  return BY_KIND[b.kind] ?? 'restaurant'
}

/** A food place's menu: [item id, dish name, picture]; null for a place that isn't one. */
export function menuOf(b: { name: string; kind: string }): [string, string, IconId][] | null {
  return FOOD.has(b.kind) ? CUISINES[cuisineOf(b)].menu : null
}
