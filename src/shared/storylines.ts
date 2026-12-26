// The cast and the side stories of Dallas, as real meetings the player can walk into.
// Each one unlocks at a chapter, happens at a fixed Dallas place, offers a choice, and saves that
// choice in the player's story flags (exported and restored with every save).
import type { Look } from '../engine/art/people'
import type { Player, Skill } from './model'

export type StoryEventKind = 'character' | 'side'

export interface StoryChoiceFx {
  cash?: number
  reputation?: number
  morale?: number
  xp?: Partial<Record<Skill, number>>
}

export interface StoryChoice {
  id: string
  label: string
  result: string
  fx?: StoryChoiceFx
}

export interface StoryEventDef {
  id: string
  kind: StoryEventKind
  /** Saved as player.story.flags[flag] = chosen choice id. */
  flag: string
  chapter: number
  act: number
  minStep: number
  title: string
  person: { name: string; title: string }
  place: { building: string; label: string }
  blurb: string
  opener: string
  choices: StoryChoice[]
}

export const STORY_EVENTS: readonly StoryEventDef[] = [
  {
    id: 'marcus',
    kind: 'character',
    flag: 'story_marcus',
    chapter: 1,
    act: 1,
    minStep: 0,
    title: 'Coffee with Marcus Reed',
    person: { name: 'Marcus Reed', title: 'The Cofounder' },
    place: { building: 'founder_club', label: 'Common Desk · Downtown' },
    blurb: 'The cofounder wants in.',
    opener: 'You’re the new founder everyone at Common Desk is talking about. I’m Marcus. I built one company and lost it. I’m looking for the next one.',
    choices: [
      { id: 'partner', label: 'Make him your cofounder. Split the equity.', result: 'Marcus grins and shakes your hand. “I’ll earn it.” He starts on the product today.', fx: { reputation: 2, xp: { leadership: 25 } } },
      { id: 'advisor', label: 'Keep him close as an advisor.', result: '“Smart. Keep your cap table clean. I’ll make introductions.”', fx: { reputation: 1, xp: { fundraising: 20 } } },
      { id: 'alone', label: 'Stay a solo founder.', result: '“I respect it. Call me if you change your mind.”', fx: { xp: { product: 15 } } },
    ],
  },
  {
    id: 'daniel',
    kind: 'character',
    flag: 'story_daniel',
    chapter: 2,
    act: 1,
    minStep: 4,
    title: 'A Bet on Daniel Brooks',
    person: { name: 'Daniel Brooks', title: 'The Loyal Employee' },
    place: { building: 'why_combinator', label: 'The DEC Network · Downtown' },
    blurb: 'Daniel wants a real role.',
    opener: 'I turned down a bigger salary to bet on you. I’m not asking for a title. I’m asking to matter.',
    choices: [
      { id: 'promote', label: 'Make him your first lead.', result: 'Daniel walks taller. The team sees that loyalty is paid back.', fx: { reputation: 2, morale: 5, xp: { leadership: 25 } } },
      { id: 'mentor', label: 'Give him a mentor and a plan.', result: 'He nods. “A plan is worth more than a title.”', fx: { reputation: 1, xp: { leadership: 15 } } },
      { id: 'wait', label: 'Tell him to wait.', result: '“Sure. I’ll wait.” His smile does not reach his eyes.', fx: { morale: -3, xp: { finance: 10 } } },
    ],
  },
  {
    id: 'love',
    kind: 'side',
    flag: 'side_love',
    chapter: 2,
    act: 1,
    minStep: 4,
    title: 'Coffee at La La Land',
    person: { name: 'Maya Chen', title: 'Someone new' },
    place: { building: 'fs_houndstooth', label: 'La La Land Kind Cafe · Uptown' },
    blurb: 'The Love Story starts with a coffee.',
    opener: 'You come here every morning to answer emails. I come here to read. I think you’re ignoring the best part of the city.',
    choices: [
      { id: 'date', label: 'Close the laptop. Go to dinner.', result: 'For one evening the company is not the whole world. You have plans again on Saturday.', fx: { morale: 4, xp: { charisma: 25 } } },
      { id: 'work', label: 'Ask for a rain check.', result: 'She writes her number on your cup. “For when you come back to earth.”', fx: { xp: { engineering: 20 } } },
      { id: 'friends', label: 'Invite her to your launch party instead.', result: '“Bold move. I’ll bring friends.” The room feels warmer.', fx: { reputation: 1, xp: { charisma: 15 } } },
    ],
  },
  {
    id: 'rivalry',
    kind: 'side',
    flag: 'side_rivalry',
    chapter: 2,
    act: 1,
    minStep: 4,
    title: 'Two Founders, One Cafe',
    person: { name: 'Jonah Kim', title: 'Founder of PatioPress' },
    place: { building: 'fs_mozart', label: 'White Rock Coffee · White Rock Lake' },
    blurb: 'A struggling founder needs an answer.',
    opener: 'PatioPress is going under. A big competitor is undercutting my prices and my landlord wants rent early. I’ve got two months.',
    choices: [
      { id: 'partner', label: 'Share customers and refer work.', result: 'Jonah exhales. “Together, then.” Your pipeline gets a little fuller tonight.', fx: { cash: 200, reputation: 2, xp: { sales: 25 } } },
      { id: 'crush', label: 'Buy his best leads. Let him fail.', result: 'You get the leads. Jonah closes his laptop and leaves without a word.', fx: { cash: 300, reputation: -2, xp: { sales: 30 } } },
      { id: 'advice', label: 'Teach him what you learned.', result: 'He takes notes like a student. Word travels that you help other founders.', fx: { reputation: 3, xp: { leadership: 20 } } },
    ],
  },
  {
    id: 'sophia',
    kind: 'character',
    flag: 'story_sophia',
    chapter: 3,
    act: 2,
    minStep: 9,
    title: 'Sophia Bennett Buys the First Round',
    person: { name: 'Sophia Bennett', title: 'The Rival' },
    place: { building: 'the_belmont', label: 'Katy Trail Ice House · Uptown' },
    blurb: 'Your rival wants to settle it.',
    opener: 'People keep comparing us. So let’s settle it: I’m building the company that will be ahead of you in two years. Or we can help each other get there faster.',
    choices: [
      { id: 'ally', label: 'Share a channel partnership.', result: 'You shake on it. Two competitors on the same stage look bigger than either one alone.', fx: { reputation: 2, xp: { sales: 25 } } },
      { id: 'race', label: 'Declare a race to the top.', result: '“Good. I hate boring. See you at the finish line.” She posts about it, and people start watching both of you.', fx: { reputation: 1, xp: { marketing: 25 } } },
      { id: 'date', label: 'Ask her out instead.', result: 'She laughs, surprised. “One drink. Then we go back to competing.”', fx: { reputation: 1, xp: { charisma: 25 } } },
    ],
  },
  {
    id: 'alex',
    kind: 'character',
    flag: 'story_alex',
    chapter: 3,
    act: 2,
    minStep: 9,
    title: 'The Wildcard',
    person: { name: 'Alex Morgan', title: 'The Wildcard' },
    place: { building: 'hh_casa_founder', label: 'Deep Ellum Hacker House · Deep Ellum' },
    blurb: 'Alex Morgan has files on everyone.',
    opener: 'I write code that makes people nervous. This address, this company, this city: I know where the bodies are buried. Want to see the files?',
    choices: [
      { id: 'look', label: 'Take a look at the files.', result: 'You read for ten minutes, then close the laptop. The knowledge is useful. The risk is real.', fx: { reputation: -1, xp: { product: 25 } } },
      { id: 'refuse', label: 'Refuse and keep a code of honor.', result: 'Alex nods slowly. “You’re one of the few.” They respect that.', fx: { reputation: 2, xp: { engineering: 20 } } },
      { id: 'hire', label: 'Hire them as a security consultant.', result: 'Alex smiles for the first time. “Now we’re talking.” Your systems get tighter.', fx: { reputation: 1, xp: { engineering: 30 } } },
    ],
  },
  {
    id: 'fallen',
    kind: 'side',
    flag: 'side_fallen',
    chapter: 3,
    act: 2,
    minStep: 9,
    title: 'The Fallen Founder',
    person: { name: 'Robert Vance', title: 'Former millionaire' },
    place: { building: 'fs_bookpeople', label: 'The Wild Detectives · Bishop Arts' },
    blurb: 'A former millionaire wants a second chance.',
    opener: 'I had a penthouse and a company worth millions. Now I have this book and a tab at the bar. I still know how to build. Give me a second chance.',
    choices: [
      { id: 'hire', label: 'Give him a contract and a desk.', result: 'He shows up early with a notebook full of ideas. Some of them are very good.', fx: { reputation: 2, morale: 3, xp: { leadership: 25 } } },
      { id: 'listen', label: 'Buy him lunch and listen.', result: 'He tells you exactly where he went wrong. The lesson costs him nothing and saves you plenty.', fx: { xp: { finance: 25 } } },
      { id: 'walk', label: 'Walk away.', result: 'You leave him with the book. Some lessons only work on your own.', fx: { xp: { engineering: 10 } } },
    ],
  },
  {
    id: 'legend',
    kind: 'side',
    flag: 'side_legend',
    chapter: 3,
    act: 2,
    minStep: 9,
    title: 'The Local Legend',
    person: { name: 'Dee Rivers', title: 'Deep Ellum musician' },
    place: { building: 'fs_waterloo', label: 'Good Records · Deep Ellum' },
    blurb: 'Help a Deep Ellum musician find a stage.',
    opener: 'I’ve got a new album and a venue that won’t call me back. You know people with money. Help me get on stage.',
    choices: [
      { id: 'invest', label: 'Pay $150 for the show.', result: 'You put up the money. Dee plays a sold-out room and says your name from the stage.', fx: { cash: -150, reputation: 2, xp: { marketing: 20 } } },
      { id: 'intro', label: 'Introduce Dee to a promoter.', result: 'The promoter listens and offers a Friday slot. Dee hugs you.', fx: { reputation: 1, xp: { charisma: 20 } } },
      { id: 'pass', label: 'Wish Dee luck.', result: '“No worries. I’ll keep playing the porch.” You still hear the song later in your head.', fx: { xp: { product: 10 } } },
    ],
  },
  {
    id: 'underground',
    kind: 'side',
    flag: 'side_underground',
    chapter: 3,
    act: 2,
    minStep: 9,
    title: 'The Underground Network',
    person: { name: 'Nia Okafor', title: 'Fixer from Oak Cliff' },
    place: { building: 'fs_capital_pawn', label: 'Oak Cliff Pawn & Loan · Oak Cliff' },
    blurb: 'A fixer offers quick cash and real risk.',
    opener: 'A delivery driver in Deep Ellum has a car full of new laptops and a buyer who paid in cash. I need a clean business to move them. You need a distribution deal. Interested?',
    choices: [
      { id: 'job', label: 'Take the job.', result: 'The laptops vanish and your account grows. Nia gives you a number for next time.', fx: { cash: 600, reputation: -3, xp: { sales: 25 } } },
      { id: 'refuse', label: 'Refuse.', result: '“Honest. Smart or scared?” She doesn’t wait for an answer.', fx: { reputation: 2, xp: { charisma: 15 } } },
      { id: 'report', label: 'Report it to a contact at City Hall.', result: 'Nia vanishes before anyone arrives. A detective remembers your name: one day you’ll call in the favor.', fx: { reputation: 3, xp: { finance: 15 } } },
    ],
  },
  {
    id: 'victoria',
    kind: 'character',
    flag: 'story_victoria',
    chapter: 5,
    act: 3,
    minStep: 12,
    title: 'Dinner with Victoria Hayes',
    person: { name: 'Victoria Hayes', title: 'The Power Player' },
    place: { building: 'fs_uchi', label: 'Nick & Sam’s · Uptown' },
    blurb: 'Victoria Hayes sends an invitation.',
    opener: 'I’ve been watching you from across every room in Dallas. I gather people who matter. Tonight you’re my guest. Accept my check and you’ll never worry about rent again, but you’ll answer when I call.',
    choices: [
      { id: 'accept', label: 'Take her investment.', result: 'She slides the term sheet across the table. You are in her debt now, and everyone knows it.', fx: { cash: 5000, reputation: 3, xp: { fundraising: 30 } } },
      { id: 'decline', label: 'Refuse with a smile.', result: '“Interesting. Most people say yes faster.” She respects you. She will also test you again. Your company stays yours.', fx: { reputation: 2, xp: { leadership: 30 } } },
      { id: 'learn', label: 'Ask her to be your mentor.', result: 'She studies you. “I don’t mentor. I invest. But I’ll make an introduction.”', fx: { reputation: 2, xp: { fundraising: 25 } } },
    ],
  },
  {
    id: 'richard',
    kind: 'character',
    flag: 'story_richard',
    chapter: 5,
    act: 3,
    minStep: 12,
    title: 'A Word with Richard Cole',
    person: { name: 'Richard Cole', title: 'The Billionaire' },
    place: { building: 'zilker_club', label: 'The Rustic · Uptown' },
    blurb: 'The billionaire wants the measure of you.',
    opener: 'Victoria says you’re interesting. I don’t invest in interesting. I invest in companies with a future. Tell me: what do you want from this city?',
    choices: [
      { id: 'ally', label: 'Ask for his backing.', result: 'He nods, slow. “Then you’ll do. But don’t mention this to Victoria yet.”', fx: { reputation: 3, xp: { fundraising: 25 } } },
      { id: 'neutral', label: 'Stay neutral.', result: '“A careful answer. I’ll remember it.” He taps the table twice and leaves.', fx: { reputation: 1, xp: { finance: 20 } } },
      { id: 'challenge', label: 'Say you will not be owned.', result: 'His eyes widen. “Good.” He leaves his card. “We’ll speak when you’re ready.”', fx: { reputation: 2, xp: { leadership: 25 } } },
    ],
  },
  {
    id: 'realestate',
    kind: 'side',
    flag: 'side_realestate',
    chapter: 5,
    act: 3,
    minStep: 12,
    title: 'The Real Estate Game',
    person: { name: 'Clara Winslow', title: 'Property investor' },
    place: { building: 'hq_cloudfare', label: 'CBRE · Downtown' },
    blurb: 'A property investor has a deal for you.',
    opener: 'Dallas is growing south and east. Small buildings are cheap now. Buy one, rent it to a startup, and it pays for itself. Are you a player?',
    choices: [
      { id: 'buy', label: 'Put in for a small rental.', result: 'You sign the papers. By the end of the month a tenant has paid first month’s rent.', fx: { cash: 400, reputation: 1, xp: { finance: 25 } } },
      { id: 'renovate', label: 'Offer to renovate it instead.', result: 'Clara grins. “You know how to add value.” She keeps your number.', fx: { xp: { finance: 20, sales: 15 } } },
      { id: 'pass', label: 'Focus on software.', result: '“Software people. Always.” She laughs and hands you her card anyway.', fx: { xp: { product: 15 } } },
    ],
  },
  {
    id: 'politics',
    kind: 'side',
    flag: 'side_politics',
    chapter: 5,
    act: 3,
    minStep: 12,
    title: 'A Favor for City Hall',
    person: { name: 'Councilmember Diane Park', title: 'Dallas City Hall' },
    place: { building: 'city_hall', label: 'Dallas City Hall · Downtown' },
    blurb: 'A councilmember wants the business community.',
    opener: 'The council is voting on a small-business fund next month. I need supporters who can fill a room. You need a city contract. Help me, and I’ll make sure your name is on the list.',
    choices: [
      { id: 'back', label: 'Back her publicly.', result: 'You stand behind her at the press conference. The room applauds. A city email lands in your inbox that afternoon.', fx: { reputation: 3, cash: 500, xp: { sales: 20 } } },
      { id: 'neutral', label: 'Stay neutral.', result: '“Smart. I won’t forget, either way.” Her aide takes your number.', fx: { reputation: 1, xp: { finance: 20 } } },
      { id: 'expose', label: 'Ask who else is paying.', result: 'Her face hardens. “Careful with accusations.” You keep your name clean, and make an enemy in City Hall.', fx: { reputation: 2, xp: { leadership: 20 } } },
    ],
  },
]

export const STORY_EVENT_BY_ID: Record<string, StoryEventDef> = Object.fromEntries(STORY_EVENTS.map((e) => [e.id, e]))

/** What the map, HUD and story journal show about one meeting. */
export interface StoryMissionView {
  id: string
  kind: StoryEventKind
  flag: string
  chapter: number
  act: number
  title: string
  personName: string
  role: string
  place: { building: string; label: string }
  blurb: string
  /** Chapter unlocked and not yet played. */
  available: boolean
  done: boolean
  choice: string | null
  choiceLabel: string | null
}

export interface StoryLine {
  who: 'you' | 'them'
  text: string
}

export interface StoryLive {
  event: string
  title: string
  kind: StoryEventKind
  chapter: number
  person: { name: string; title: string; look: Look }
  place: string
  lines: StoryLine[]
  choices: { id: string; label: string }[] | null
  result: { choice: string; lines: string[] } | null
  flag: string
}

/** The meetings for a player, with those unlocked and still open marked available. */
export function storyMissions(p: Player, step = p.story.step): StoryMissionView[] {
  const landed = p.intro.phase === 'done'
  return STORY_EVENTS.map((e) => {
    const raw = p.story.flags[e.flag]
    const choice = typeof raw === 'string' ? e.choices.find((c) => c.id === raw) : undefined
    const done = !!choice
    const unlocked = landed && Math.floor(step) >= e.minStep
    return {
      id: e.id,
      kind: e.kind,
      flag: e.flag,
      chapter: e.chapter,
      act: e.act,
      title: e.title,
      personName: e.person.name,
      role: e.person.title,
      place: e.place,
      blurb: e.blurb,
      available: unlocked && !done,
      done,
      choice: choice?.id ?? null,
      choiceLabel: choice?.label ?? null,
    }
  })
}
