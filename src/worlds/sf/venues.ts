// venues: what the Convention Center is dressed for. Its three halls (North, South, West) share one event: whatever is
// on at any of them puts its banner over the stages and its names on the booths. The events work names
// an event by its key (`eventKey` of the calendar name: 'dreamforce', 'techcrunch_disrupt') and adds a
// dressing here for a new one; a key with no dressing, or a day with nothing on, is the plain the Convention Center.

export interface VenueDress {
  /** On the keynote screens and the hall banners. */
  banner: string
  /** The sign over the stage (Startup Battlefield, the keynote). */
  stage?: string
  /** The booths on the expo floor, in order; none: the usual mix of startups. */
  booths: readonly string[]
}

/** The dressing by event key. Dallas Startup Week's booths are Salesforce's own clouds; Disrupt's are Startup Alley's tracks. */
export const VENUE_DRESS: Record<string, VenueDress> = {
  dreamforce: { banner: 'DREAMFORCE', stage: 'KEYNOTE', booths: ['AGENTFORCE', 'SLACK', 'TABLEAU', 'MULESOFT', 'DATA CLOUD', 'HEROKU', 'TRAILHEAD'] },
  techcrunch_disrupt: { banner: 'TECHCRUNCH DISRUPT', stage: 'STARTUP BATTLEFIELD', booths: ['STARTUP ALLEY', 'AI', 'FINTECH', 'CLIMATE', 'HEALTH', 'SAAS', 'ROBOTICS', 'SPACE'] },
}

const PLAIN: VenueDress = { banner: 'DALLAS CONVENTION CENTER', booths: [] }

/** An event's key from its calendar name ("Dallas Tech Week" is 'techcrunch_disrupt'). */
export const eventKey = (name: string): string =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_|_$/g, '')

/** The banner and booth names for the event on (its key), or the plain hall's. */
export const venueDress = (key: string | undefined): VenueDress => (key && VENUE_DRESS[key]) || PLAIN

/** Buildings that are one venue: an event at any of them is on in all of them. */
const VENUES: readonly (readonly string[])[] = [['moscone', 'moscone_n', 'moscone_s']]

/** The key of the event on today at a building's venue, from `eventName` (the calendar's event name at a building id). */
export function venueEvent(building: string, eventName: (id: string) => string | undefined): string | undefined {
  const group = VENUES.find((v) => v.includes(building)) ?? [building]
  for (const id of group) {
    const name = eventName(id)
    if (name) return eventKey(name)
  }
  return undefined
}
