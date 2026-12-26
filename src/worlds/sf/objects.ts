// Every object kind the Dallas world places, by id.
import type { ObjectKind } from '../../engine/types'
import { BILLBOARDS } from './art/billboards' // signs:
import { FURNITURE } from './art/furniture'
import { INTERIOR_PROPS } from './art/interior-props' // lm: the landmarks' insides
import { STREET_PROPS } from './art/street-props' // lm: crab stands, parklets
import { PROPS } from './art/props'
import { SPECIAL } from './art/special'
import { VENUE_PROPS } from './art/venue-props' // venues: the Convention Center's booths, the Transit Center's light column, the Exploratorium's exhibits

const KINDS = new Map<string, ObjectKind>()
for (const k of [...PROPS, ...FURNITURE, ...SPECIAL, ...BILLBOARDS, ...INTERIOR_PROPS, ...STREET_PROPS, ...VENUE_PROPS]) { // signs: the tech billboards
  if (KINDS.has(k.id)) throw new Error(`object kind ${k.id} defined twice`)
  KINDS.set(k.id, k)
}

export const objectKind = (id: string): ObjectKind | undefined => KINDS.get(id)
export const allObjectKinds = (): ObjectKind[] => [...KINDS.values()]
/** Furniture a player can buy, by shop category. */
export const buyable = (): ObjectKind[] => allObjectKinds().filter((k) => k.price !== undefined)
