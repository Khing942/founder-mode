// Optional support for Founder Mode: two one-time packs paid in crypto (checked on-chain by the
// server) and a plain tip jar. Packs add their listed bonus to this character/company; tips change
// nothing. Nothing here is required, and the game never asks for a wallet connection or a private key.
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { toDataURL } from 'qrcode'
import { PACKS, WALLETS, type CoinId, type PackId, type Wallet } from '../../shared/packs'
import { act } from './act'
import { useUi } from '../store'
import { copyText } from './Share'

interface PackView {
  owned: Record<PackId, boolean>
  hasCompany: boolean
}

interface Quote {
  pack: PackId
  coin: CoinId
  usd: number
  amount: string
  rate: number
  wallet: Wallet
}

interface ClaimData {
  pack: PackId
  owned: boolean
}

type Tab = 'packs' | 'tip'

function SupportDialog({ onClose, initialTab = 'packs' }: { onClose: () => void; initialTab?: Tab }) {
  const me = useUi((s) => s.me)
  const [tab, setTab] = useState<Tab>(initialTab)
  const [coin, setCoin] = useState<CoinId>('btc')
  const [owned, setOwned] = useState<Record<PackId, boolean>>({ start: false, investors: false })
  const [hasCompany, setHasCompany] = useState(!!me?.companyId)
  const [pack, setPack] = useState<PackId | null>(null)
  const [qr, setQr] = useState('')
  const [copied, setCopied] = useState<'idle' | 'ok' | 'fail'>('idle')
  const [quote, setQuote] = useState<Quote | null>(null)
  const [quoteErr, setQuoteErr] = useState<string | null>(null)
  const [txid, setTxid] = useState('')
  const [checking, setChecking] = useState(false)
  const [done, setDone] = useState<string | null>(null)
  const [payMsg, setPayMsg] = useState<string | null>(null)
  const addrRef = useRef<HTMLElement>(null)
  const payRef = useRef<HTMLDivElement>(null)
  const w = WALLETS.find((x) => x.id === coin) ?? WALLETS[0]!
  const def = pack ? PACKS.find((p) => p.id === pack) : null

  // What is already unlocked for this character/company.
  useEffect(() => {
    if (!me) return
    let live = true
    void act<PackView>('pack_view', {}, true).then((r) => {
      if (!live || !r.ok || !r.data) return
      setOwned(r.data.owned)
      setHasCompany(r.data.hasCompany)
    })
    return () => {
      live = false
    }
  }, [me?.id])

  // The QR code is for the public address: the same for a pack and for a tip.
  useEffect(() => {
    let live = true
    setQr('')
    toDataURL(w.address, { errorCorrectionLevel: 'M', margin: 1, width: 320, color: { dark: '#071411ff', light: '#fff6e9ff' } })
      .then((url) => live && setQr(url))
      .catch(() => live && setQr(''))
    return () => {
      live = false
    }
  }, [w.address])

  useEffect(() => {
    setCopied('idle')
  }, [coin, tab])

  // On a phone the payment panel sits below the cards: bring it into view when a pack is picked.
  useEffect(() => {
    if (tab === 'packs' && pack && !owned[pack]) payRef.current?.scrollIntoView({ block: 'start' })
  }, [tab, pack])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  // Today's coin amount for the selected pack.
  useEffect(() => {
    if (tab !== 'packs' || !pack) {
      setQuote(null)
      setQuoteErr(null)
      return
    }
    let live = true
    setQuote(null)
    setQuoteErr(null)
    void act<Quote>('pack_quote', { pack, coin }, true).then((r) => {
      if (!live) return
      if (r.ok && r.data) setQuote(r.data)
      else setQuoteErr(r.msg ?? 'Could not get today’s coin price.')
    })
    return () => {
      live = false
    }
  }, [tab, pack, coin])

  const copy = async () => {
    const ok = await copyText(w.address)
    setCopied(ok ? 'ok' : 'fail')
    if (!ok && addrRef.current) {
      const range = document.createRange()
      range.selectNodeContents(addrRef.current)
      const sel = window.getSelection()
      sel?.removeAllRanges()
      sel?.addRange(range)
    }
  }

  const pickPack = (id: PackId) => {
    setPack(pack === id ? null : id)
    setTxid('')
    setPayMsg(null)
    setDone(null)
  }

  const verify = async () => {
    if (!pack || !def || checking || !txid.trim()) return
    setChecking(true)
    setPayMsg(null)
    const r = await act<ClaimData>('pack_claim', { pack, coin, txid: txid.trim() })
    setChecking(false)
    if (r.ok) {
      setOwned((o) => ({ ...o, [pack]: true }))
      setDone(r.msg ?? `Unlocked: ${def.name}. Thank you!`)
      setPack(null)
      setTxid('')
    } else {
      setPayMsg(r.msg ?? 'Could not verify that payment.')
    }
  }

  const coins = (
    <div className="tip-coins" role="tablist" aria-label="Coin">
      {WALLETS.map((x) => (
        <button key={x.id} role="tab" aria-selected={x.id === coin} className={`tip-coin${x.id === coin ? ' on' : ''}`} onClick={() => setCoin(x.id)}>
          {x.coin}
        </button>
      ))}
    </div>
  )

  return createPortal(
    <div className="modal-wrap tip-wrap" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="box tip-box" role="dialog" aria-modal="true" aria-label="Support Founder Mode" onKeyDown={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h2>Support Founder Mode</h2>
          <span className="muted small grow">100% optional</span>
          <button className="x" onClick={onClose} aria-label="Close">
            ×
          </button>
        </div>
        <p className="tip-note">Packs are one-time crypto bonuses. Tips are a thank-you and change nothing. The game is free without either.</p>
        <div className="support-tabs" role="tablist" aria-label="Support">
          <button role="tab" aria-selected={tab === 'packs'} className={`support-tab${tab === 'packs' ? ' on' : ''}`} onClick={() => setTab('packs')}>
            Packs
          </button>
          <button role="tab" aria-selected={tab === 'tip'} className={`support-tab${tab === 'tip' ? ' on' : ''}`} onClick={() => setTab('tip')}>
            Tip the dev
          </button>
        </div>

        {tab === 'packs' ? (
          <>
            {done && <p className="tip-done pack-done">{done}</p>}
            <div className="pack-grid">
              {PACKS.map((p) => {
                const isOwned = owned[p.id]
                return (
                  <div key={p.id} className={`pack-card${pack === p.id ? ' on' : ''}`}>
                    <div className="row between">
                      <b>{p.name}</b>
                      <span className="pack-price">${p.priceUsd.toFixed(2)}</span>
                    </div>
                    <p>{p.blurb}</p>
                    <span className="muted small">{p.detail}</span>
                    <div className="row">
                      {isOwned ? (
                        <span className="pack-owned">✓ Unlocked</span>
                      ) : (
                        <button className="btn small" disabled={!hasCompany} onClick={() => pickPack(p.id)}>
                          {pack === p.id ? 'Cancel' : 'Get with crypto'}
                        </button>
                      )}
                    </div>
                  </div>
                )
              })}
            </div>
            {!hasCompany && <p className="muted small">Found a company first. Packs belong to your character and company.</p>}
            {pack && def && !owned[pack] && (
              <div className="pack-pay" ref={payRef}>
                {coins}
                {!quote ? (
                  <p className={quoteErr ? 'tip-bad' : 'muted small'}>{quoteErr ?? 'Getting today’s coin price…'}</p>
                ) : (
                  <>
                    <div className="tip-body">
                      {qr ? (
                        <img className="tip-qr" src={qr} width={180} height={180} alt={`QR code for the ${w.name} address`} />
                      ) : (
                        <div className="tip-qr tip-qr-wait" aria-hidden="true" />
                      )}
                      <div className="tip-info">
                        <b>
                          Send {quote.amount} {w.coin}
                        </b>
                        <span className="muted small">
                          ${def.priceUsd.toFixed(2)} · {w.name} ({w.network})
                        </span>
                        <code className="tip-addr" ref={addrRef}>
                          {w.address}
                        </code>
                        <div className="tip-actions">
                          <button className="btn small" onClick={() => void copy()}>
                            {copied === 'ok' ? 'Copied!' : 'Copy address'}
                          </button>
                          {copied === 'ok' && <span className="tip-done">Address copied.</span>}
                          {copied === 'fail' && <span className="tip-bad">Copy failed. Select the address and copy it.</span>}
                        </div>
                        <span className="muted small">{w.note}</span>
                      </div>
                    </div>
                    <label className="pack-tx">
                      <span>Transaction ID (hash)</span>
                      <input
                        className="field"
                        value={txid}
                        onChange={(e) => setTxid(e.target.value)}
                        placeholder={coin === 'sol' ? 'Solana transaction signature' : coin === 'btc' ? 'Bitcoin transaction ID' : '0x… Ethereum transaction hash'}
                        spellCheck={false}
                        autoCapitalize="off"
                        autoComplete="off"
                        autoCorrect="off"
                      />
                    </label>
                    <div className="tip-actions">
                      <button className="btn small" disabled={checking || !txid.trim()} onClick={() => void verify()}>
                        {checking ? 'Checking…' : 'Verify payment'}
                      </button>
                      <button className="btn ghost small" onClick={() => pickPack(pack)}>
                        Back
                      </button>
                      {payMsg && <span className="tip-bad">{payMsg}</span>}
                    </div>
                    <p className="tip-fine">
                      Send the amount shown, then paste the transaction ID. We check it on the blockchain; Bitcoin can take a few minutes to confirm. One payment unlocks one pack, once. Never share your seed phrase or private key.
                    </p>
                  </>
                )}
              </div>
            )}
            <p className="tip-fine">Pay in BTC, ETH, SOL or USDT (ERC-20). Prices are in USD; send the coin amount shown for today’s rate. If a pack is unlocked twice or a payment fails, nothing is charged by the game and no bonus is added.</p>
          </>
        ) : (
          <>
            <p className="tip-note">Founder Mode is free. Tips are a thank-you only: they never unlock anything and never change the game. Thank you!</p>
            {coins}
            <div className="tip-body">
              {qr ? (
                <img className="tip-qr" src={qr} width={180} height={180} alt={`QR code for the ${w.name} address`} />
              ) : (
                <div className="tip-qr tip-qr-wait" aria-hidden="true" />
              )}
              <div className="tip-info">
                <b>
                  {w.name} ({w.coin})
                </b>
                <span className="muted small">{w.network}</span>
                <code className="tip-addr" ref={addrRef}>
                  {w.address}
                </code>
                <div className="tip-actions">
                  <button className="btn small" onClick={() => void copy()}>
                    {copied === 'ok' ? 'Copied!' : 'Copy address'}
                  </button>
                  {copied === 'ok' && <span className="tip-done">Address copied.</span>}
                  {copied === 'fail' && <span className="tip-bad">Copy failed. Select the address and copy it.</span>}
                </div>
                <span className="muted small">{w.note}</span>
              </div>
            </div>
            <p className="tip-fine">Scan the QR code or copy the address. Check the coin and network before you send. Use a public address only: never share a seed phrase or private key.</p>
          </>
        )}
      </div>
    </div>,
    document.body,
  )
}

export function TipButton({ className = 'btn ghost small', label = 'Support' }: { className?: string; label?: string }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button type="button" className={className} onClick={() => setOpen(true)}>
        {label}
      </button>
      {open && <SupportDialog onClose={() => setOpen(false)} />}
    </>
  )
}
