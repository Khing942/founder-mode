// Optional crypto support: the public wallet addresses, the two one-time packs and their bonuses.
// Every payment is checked on-chain by the server (server/packs.ts); the game is fully playable
// without any of it.

export type CoinId = 'btc' | 'eth' | 'sol' | 'usdt'

export interface Wallet {
  id: CoinId
  coin: string
  name: string
  network: string
  address: string
  note: string
}

export const WALLETS: readonly Wallet[] = [
  {
    id: 'btc',
    coin: 'BTC',
    name: 'Bitcoin',
    network: 'Bitcoin network',
    address: 'bc1q07um4zxr83mztyjkcd8tn9kg9wxu4swc9wcu06',
    note: 'Send BTC only.',
  },
  {
    id: 'eth',
    coin: 'ETH',
    name: 'Ethereum',
    network: 'Ethereum mainnet',
    address: '0x344b9B221Bb3f08E18d49B4928185437a6bF3160',
    note: 'Send ETH on Ethereum only.',
  },
  {
    id: 'sol',
    coin: 'SOL',
    name: 'Solana',
    network: 'Solana',
    address: '2JjKLPGUvhjCURZ2CYE16YJv2heng9NQprnALZnAGGFf',
    note: 'Send SOL only.',
  },
  {
    id: 'usdt',
    coin: 'USDT',
    name: 'Tether',
    network: 'Ethereum · ERC-20',
    address: '0x344b9B221Bb3f08E18d49B4928185437a6bF3160',
    note: 'Send USDT on Ethereum (ERC-20) only. Not TRC-20.',
  },
]

export type PackId = 'start' | 'investors'

export interface PackDef {
  id: PackId
  name: string
  priceUsd: number
  /** One line: what it adds. */
  blurb: string
  /** A little more detail for the card. */
  detail: string
}

export const PACKS: readonly PackDef[] = [
  {
    id: 'start',
    name: 'Start with $10,000',
    priceUsd: 0.99,
    blurb: 'Adds $10,000 to your company cash, once.',
    detail: 'A one-time boost to your company account. Spend it on a home, a desk, hires or anything else.',
  },
  {
    id: 'investors',
    name: 'Big investors',
    priceUsd: 2.99,
    blurb: 'Every investor cheque is 25% bigger, for this company.',
    detail: 'A one-time unlock for this company. Funding rounds, pitches and term sheets from investors all pay 25% more.',
  },
]

export const PACK_BY_ID: Record<PackId, PackDef> = { start: PACKS[0]!, investors: PACKS[1]! }

/** The extra share Big investors adds to every cheque. */
export const INVESTOR_BONUS = 0.25

/** Whether a company has a pack unlock in its `ext.packs`. */
export function companyPack(ext: Record<string, unknown> | undefined, id: PackId): boolean {
  const packs = ext?.packs
  return !!packs && typeof packs === 'object' && !!(packs as Record<string, unknown>)[id]
}

/** 1.25 with Big investors, 1 without. */
export function investorBoost(c: { ext?: Record<string, unknown> } | null | undefined): number {
  return companyPack(c?.ext, 'investors') ? 1 + INVESTOR_BONUS : 1
}
