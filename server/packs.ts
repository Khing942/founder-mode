// Optional crypto support packs. Payments go straight to the public wallet addresses in
// src/shared/packs.ts, and this module checks the transaction on-chain using public APIs
// (mempool.space / Blockstream, public Ethereum RPC, public Solana RPC). No wallet connection,
// no private keys, no account. Each transaction ID unlocks one pack once.

import { PACK_BY_ID, PACKS, WALLETS, type CoinId, type PackId, type Wallet, companyPack } from '../src/shared/packs'
import { store } from './fta-core'
import { type ActCtx, type Args, credit, fail, ok, registerModule, str } from './kit'

/** The most a payment may be under the listed USD price (a little room for price moves and rounding). */
const TOLERANCE = 0.95

const BTC_API = ['https://mempool.space/api', 'https://blockstream.info/api']
const ETH_RPC = ['https://ethereum-rpc.publicnode.com', 'https://eth.llamarpc.com']
const SOL_RPC = 'https://api.mainnet-beta.solana.com'
const USDT_CONTRACT = '0xdac17f958d2ee523a2206206994597c13d831ec7'
const TRANSFER_TOPIC = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef'

interface UsedPayment {
  pack: PackId
  player: string
  coin: CoinId
  at: number
}

const inflight = new Set<string>()
let priceCache: { at: number; rates: Record<Exclude<CoinId, 'usdt'>, number> } | null = null

async function fetchJson(url: string, init?: RequestInit): Promise<unknown> {
  const r = await fetch(url, { ...init, signal: AbortSignal.timeout(9000) })
  if (!r.ok) throw new Error(`http ${r.status}`)
  return r.json()
}

/** USD prices for BTC, ETH and SOL (CoinGecko, with Coinbase as a fallback). Cached for 45 seconds. */
async function rates(): Promise<Record<Exclude<CoinId, 'usdt'>, number>> {
  if (priceCache && Date.now() - priceCache.at < 45_000) return priceCache.rates
  const out: Partial<Record<Exclude<CoinId, 'usdt'>, number>> = {}
  try {
    const d = (await fetchJson('https://api.coingecko.com/api/v3/simple/price?ids=bitcoin,ethereum,solana&vs_currencies=usd')) as {
      bitcoin?: { usd?: number }
      ethereum?: { usd?: number }
      solana?: { usd?: number }
    }
    out.btc = Number(d.bitcoin?.usd)
    out.eth = Number(d.ethereum?.usd)
    out.sol = Number(d.solana?.usd)
  } catch {
    /* try Coinbase below */
  }
  for (const key of ['btc', 'eth', 'sol'] as const) {
    if (Number(out[key]) > 0) continue
    try {
      const d = (await fetchJson(`https://api.coinbase.com/v2/prices/${key.toUpperCase()}-USD/spot`)) as { data?: { amount?: string } }
      out[key] = Number(d.data?.amount)
    } catch {
      /* next */
    }
  }
  if (!(Number(out.btc) > 0 && Number(out.eth) > 0 && Number(out.sol) > 0)) throw new Error('rates unavailable')
  const fresh = { at: Date.now(), rates: { btc: out.btc!, eth: out.eth!, sol: out.sol! } }
  priceCache = fresh
  return fresh.rates
}

const DISPLAY_DECIMALS: Record<CoinId, number> = { btc: 8, eth: 6, sol: 5, usdt: 2 }

/** How much of the coin to ask for: the pack's USD price, rounded up to a sendable amount. */
function quote(pack: PackId, coin: CoinId, r: Record<Exclude<CoinId, 'usdt'>, number>): { amount: string; rate: number } {
  const rate = coin === 'usdt' ? 1 : r[coin]
  const unit = 10 ** DISPLAY_DECIMALS[coin]
  const amount = Math.ceil((PACK_BY_ID[pack].priceUsd / rate) * unit) / unit
  return { amount: amount.toFixed(DISPLAY_DECIMALS[coin]), rate }
}

function walletOf(coin: CoinId): Wallet {
  return WALLETS.find((w) => w.id === coin)!
}

// ---------------------------------------------------------------- on-chain checks

interface Check {
  ok: boolean
  msg: string
  /** The transaction is on its way but not confirmed yet. */
  pending?: boolean
}

const bad = (msg: string): Check => ({ ok: false, msg })
const good: Check = { ok: true, msg: '' }

async function btcTx(txid: string): Promise<Record<string, unknown> | null> {
  for (const base of BTC_API) {
    try {
      const r = await fetch(`${base}/tx/${txid}`, { signal: AbortSignal.timeout(9000) })
      if (r.status === 404) return null
      if (!r.ok) continue
      return (await r.json()) as Record<string, unknown>
    } catch {
      /* next explorer */
    }
  }
  throw new Error('bitcoin offline')
}

async function verifyBtc(txid: string, usd: number, rate: number): Promise<Check> {
  if (!/^[0-9a-fA-F]{64}$/.test(txid)) return bad('That does not look like a Bitcoin transaction ID.')
  const tx = await btcTx(txid.toLowerCase())
  if (!tx) return bad('No Bitcoin transaction with that ID yet. Wait a moment and try again.')
  const status = tx.status as { confirmed?: boolean } | undefined
  if (!status?.confirmed) return { ok: false, msg: 'Payment found. Wait for the Bitcoin network to confirm it, then try again.', pending: true }
  const wallet = walletOf('btc')
  let sats = 0
  for (const v of (tx.vout as { scriptpubkey_address?: string; value?: number }[] | undefined) ?? []) {
    if (v.scriptpubkey_address === wallet.address) sats += Number(v.value) || 0
  }
  if (!sats) return bad('That transaction does not pay our Bitcoin address.')
  if ((sats / 1e8) * rate < usd * TOLERANCE) return bad(`That Bitcoin payment is less than $${usd.toFixed(2)} worth at today's rate.`)
  return good
}

async function ethRpc(method: string, params: unknown[]): Promise<unknown> {
  for (const url of ETH_RPC) {
    try {
      const r = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
        signal: AbortSignal.timeout(9000),
      })
      if (!r.ok) continue
      const d = (await r.json()) as { result?: unknown; error?: { message?: string } }
      if (d.error) continue
      if (d.result !== undefined) return d.result
    } catch {
      /* next RPC */
    }
  }
  throw new Error('ethereum offline')
}

async function verifyEth(coin: 'eth' | 'usdt', txid: string, usd: number, rate: number): Promise<Check> {
  if (!/^0x[0-9a-fA-F]{64}$/.test(txid)) return bad('That does not look like an Ethereum transaction hash.')
  const hash = txid.toLowerCase()
  const [tx, receipt] = (await Promise.all([ethRpc('eth_getTransactionByHash', [hash]), ethRpc('eth_getTransactionReceipt', [hash])])) as [
    { to?: string | null; value?: string } | null,
    { status?: string; logs?: { address?: string; topics?: string[]; data?: string }[] } | null,
  ]
  if (!tx) return bad('No Ethereum transaction with that hash yet. Wait a moment and try again.')
  if (!receipt) return { ok: false, msg: 'Payment found. Wait for it to be included in a block, then try again.', pending: true }
  if (receipt.status !== '0x1') return bad('That Ethereum transaction failed, so no payment was made.')
  const wallet = walletOf(coin)
  if (coin === 'eth') {
    if ((tx.to ?? '').toLowerCase() !== wallet.address.toLowerCase()) return bad('That transaction does not pay our Ethereum address.')
    const wei = BigInt(tx.value ?? '0x0')
    const need = BigInt(Math.ceil(((usd * TOLERANCE) / rate) * 1e18))
    if (wei < need) return bad(`That ETH payment is less than $${usd.toFixed(2)} worth at today's rate.`)
    return good
  }
  // USDT on Ethereum (ERC-20): sum Transfer logs to our address from the Tether contract.
  let units = 0n
  for (const log of receipt.logs ?? []) {
    if ((log.address ?? '').toLowerCase() !== USDT_CONTRACT) continue
    if ((log.topics?.[0] ?? '').toLowerCase() !== TRANSFER_TOPIC) continue
    if (!(log.topics?.[2] ?? '').toLowerCase().endsWith(wallet.address.slice(2).toLowerCase())) continue
    try {
      units += BigInt(log.data ?? '0x0')
    } catch {
      /* not a token amount */
    }
  }
  if (units === 0n) return bad('That transaction does not send USDT (ERC-20) to our address.')
  const need = BigInt(Math.ceil(usd * TOLERANCE * 1e6))
  if (units < need) return bad(`That USDT payment is less than $${usd.toFixed(2)}.`)
  return good
}

async function solRpc(method: string, params: unknown[]): Promise<unknown> {
  const d = (await fetchJson(SOL_RPC, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  })) as { result?: unknown; error?: { message?: string } }
  if (d.error) throw new Error(d.error.message ?? 'solana error')
  return d.result ?? null
}

async function verifySol(txid: string, usd: number, rate: number): Promise<Check> {
  if (!/^[1-9A-HJ-NP-Za-km-z]{80,100}$/.test(txid)) return bad('That does not look like a Solana transaction signature.')
  const tx = (await solRpc('getTransaction', [txid, { encoding: 'jsonParsed', maxSupportedTransactionVersion: 0, commitment: 'confirmed' }])) as {
    meta?: { err?: unknown; preBalances?: number[]; postBalances?: number[] }
    transaction?: { message?: { accountKeys?: (string | { pubkey?: string })[] } }
  } | null
  if (!tx) return bad('No Solana transaction with that signature yet. Wait a moment and try again.')
  if (tx.meta?.err) return bad('That Solana transaction failed, so no payment was made.')
  const wallet = walletOf('sol')
  const keys = tx.transaction?.message?.accountKeys ?? []
  const i = keys.findIndex((k) => (typeof k === 'string' ? k : k.pubkey) === wallet.address)
  if (i < 0) return bad('That transaction does not pay our Solana address.')
  const delta = Number(tx.meta?.postBalances?.[i] ?? 0) - Number(tx.meta?.preBalances?.[i] ?? 0)
  if (delta <= 0) return bad('That transaction does not send SOL to our address.')
  if ((delta / 1e9) * rate < usd * TOLERANCE) return bad(`That SOL payment is less than $${usd.toFixed(2)} worth at today's rate.`)
  return good
}

// ---------------------------------------------------------------- state

type PackState = Record<string, unknown>

function playerPacks(ctx: ActCtx): PackState {
  const p = ctx.p
  p.ext ??= {}
  const existing = p.ext.packs
  const packs = existing && typeof existing === 'object' ? (existing as PackState) : {}
  p.ext.packs = packs
  return packs
}

function companyPacks(ctx: ActCtx): PackState {
  const c = ctx.c!
  c.ext ??= {}
  const existing = c.ext.packs
  const packs = existing && typeof existing === 'object' ? (existing as PackState) : {}
  c.ext.packs = packs
  return packs
}

function usedPayments(ctx: ActCtx): Record<string, UsedPayment> {
  const st = store(ctx.w)
  let used = st.get<Record<string, UsedPayment>>('packs:used')
  if (!used) {
    used = {}
    st.put('packs:used', used)
  }
  return used
}

// ---------------------------------------------------------------- actions

function view(ctx: ActCtx) {
  const own = playerPacks(ctx)
  return ok(undefined, {
    owned: { start: !!own.start, investors: companyPack(ctx.c?.ext, 'investors') },
    hasCompany: !!ctx.c,
  })
}

async function getQuote(_ctx: ActCtx, args: Args) {
  const pack = str(args.pack, 20) as PackId
  const coin = str(args.coin, 10).toLowerCase() as CoinId
  if (!PACK_BY_ID[pack] || !WALLETS.some((w) => w.id === coin)) return fail('Pick a pack and a coin.')
  try {
    const q = quote(pack, coin, await rates())
    return ok(undefined, { pack, coin, usd: PACK_BY_ID[pack].priceUsd, amount: q.amount, rate: q.rate, wallet: walletOf(coin) })
  } catch {
    return fail('Could not get today’s coin price. Try again in a minute.')
  }
}

async function claim(ctx: ActCtx, args: Args) {
  const pack = str(args.pack, 20) as PackId
  const coin = str(args.coin, 10).toLowerCase() as CoinId
  const def = PACK_BY_ID[pack]
  const wallet = WALLETS.find((w) => w.id === coin)
  if (!def || !wallet) return fail('Pick a pack and a coin.')
  if (!ctx.c) return fail('Found a company first: packs belong to your company.')
  const own = playerPacks(ctx)
  if (own[pack] || (pack === 'investors' && companyPack(ctx.c.ext, 'investors'))) return fail('You already own this pack.')
  const raw = str(args.txid, 140)
  if (!raw) return fail('Paste the transaction ID after you pay.')
  const txid = coin === 'sol' ? raw : raw.toLowerCase()
  const key = `${coin}:${txid}`
  const used = usedPayments(ctx)
  if (used[key]) return fail('That payment was already used.')
  if (inflight.has(key)) return fail('That payment is being checked already.')
  inflight.add(key)
  try {
    const r = await rates()
    const rate = coin === 'usdt' ? 1 : r[coin]
    const usd = def.priceUsd
    const check =
      coin === 'btc'
        ? await verifyBtc(txid, usd, rate)
        : coin === 'eth' || coin === 'usdt'
          ? await verifyEth(coin, txid, usd, rate)
          : await verifySol(txid, usd, rate)
    if (!check.ok) return fail(check.msg)
    // Re-check after the network calls: another request may have used the same payment.
    if (used[key]) return fail('That payment was already used.')
    used[key] = { pack, player: ctx.p.id, coin, at: Date.now() }
    store(ctx.w).put('packs:used', used)
    if (pack === 'start') {
      credit(ctx.w, ctx.p, 10_000, 'Support pack: Start with $10,000')
    } else {
      companyPacks(ctx)[pack] = { at: Date.now(), coin, txid }
      ctx.w.saveCompany(ctx.c)
      ctx.w.sendCompany(ctx.c)
    }
    own[pack] = { at: Date.now(), coin, txid }
    ctx.w.savePlayer(ctx.p)
    return ctx.done(ok(`Unlocked: ${def.name}. Thank you!`, { pack, owned: true }))
  } catch {
    const name = coin === 'btc' ? 'Bitcoin' : coin === 'sol' ? 'Solana' : 'Ethereum'
    return fail(`Could not check the ${name} network right now. Wait a moment and try again.`)
  } finally {
    inflight.delete(key)
  }
}

registerModule({
  name: 'packs',
  actions: { pack_view: view, pack_quote: getQuote, pack_claim: claim },
  guard(_ctx, action) {
    // Buying or claiming a pack works anywhere, like the tip jar.
    return action.startsWith('pack_') ? 'allow' : undefined
  },
})

export { PACKS }
