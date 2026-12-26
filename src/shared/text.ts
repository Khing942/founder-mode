// Small English helpers for generated copy.

/** "an engineer", "a doctor", "a user", "an hour". */
export function an(word: string): string {
  const w = word.trim()
  const vowel = /^(hour|honest|heir)/i.test(w) || (/^[aeiou]/i.test(w) && !/^(u[nr]i|use|usu|eu|one|once)/i.test(w))
  return `${vowel ? 'an' : 'a'} ${w}`
}

/**
 * What a rentable unit is called everywhere (Zillow's rows, the landlord's messages, the lease):
 * "Room in a shared house", "SRO room", "Studio", "1 bed", "2 bed", "Penthouse", "6 desks".
 */
export function unitSizeName(u: { size: string; label: string; kind: string; capacity: number }): string {
  if (u.kind === 'office') return `${u.capacity} desks`
  if (u.kind === 'room') return 'Room in a shared house'
  // A residential hotel's rooms (SRO): one room, a shared bath down the hall.
  if (u.label.startsWith('Room')) return 'SRO room'
  return ({ studio: 'Studio', one_bed: '1 bed', two_bed: '2 bed', penthouse: 'Penthouse' } as Record<string, string>)[u.size] ?? u.size
}
