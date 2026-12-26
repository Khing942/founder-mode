// Every app by id, and the panel an open app shows in: its logo and name, then its screen. Esc
// (or a click outside) closes it.
import { type JSX, useState } from 'react'
import { APP_NAMES, type AppId, appColor, logoDataUrl } from '../../../worlds/sf/art/logos'
import { resetHotbar, setUi, useUi } from '../../store'
import { appIdOf, leaveGame } from '../act'
import { game } from '../GameView'
import { replayTutorial } from '../Overlays'
import { TipButton } from '../Tip'
import { ShareButton } from '../Share'
import { SaveButton } from '../SaveDialog'
import { setPlaceAuto, usePlaceAuto } from '../PlaceCard'
import { setMuted, usePlay } from '../play/state'
import { setSoundMuted, soundMuted } from '../../fx'
import { setSirenMuted, sirenMuted } from '../../police'
import { ambientOn, setAmbientOn } from '../../ambient'
import { CourtApp, HackApp } from './crime'
import { DoorDashApp } from './doordash'
import { AmazonApp } from './home'
import { ZillowApp } from './zillow'
import { NewsApp, ProductHuntApp, YcApp } from './launch'
import { CalendarApp, GmailApp, LemonadeApp, MercuryApp, OscarApp, TeslaApp } from './money'
import { LinkedInApp, XApp } from './social'
import { MapsApp, MicroApp, WaymoApp } from './travel'
import { ClaudeApp, SlackApp, StravaApp } from './work'

function SettingsApp() {
  const muted = usePlay((s) => s.muted)
  // Background music and city sounds: one switch, saved in this browser.
  const [ambient, setAmbient] = useState(ambientOn())
  // drive: the siren and crash sounds have their own switches (saved in this browser).
  const [siren, setSiren] = useState(sirenMuted())
  const [crashes, setCrashes] = useState(soundMuted())
  const placeAuto = usePlaceAuto()
  const touch = useUi((s) => s.touch)
  return (
    <div className="col">
      <h3>Sound</h3>
      <div className="row">
        <button
          className="btn ghost"
          onClick={() => {
            const next = !ambient
            setAmbientOn(next)
            setAmbient(next)
          }}
        >
          {ambient ? 'Background music & city sounds on: turn off' : 'Background music & city sounds off: turn on'}
        </button>
        <span className="muted small">Ambient music and street noise that change with where you are</span>
      </div>
      <div className="row">
        <button className="btn ghost" onClick={() => setMuted(!muted)}>
          {muted ? 'Sound off: turn on' : 'Sound on: mute'}
        </button>
        <span className="muted small">Midnight Runners’ music, locks, alarms</span>
      </div>
      <div className="row">
        <button className="btn ghost" onClick={() => (setSirenMuted(!siren), setSiren(!siren))}>
          {siren ? 'Sirens off: turn on' : 'Sirens on: mute'}
        </button>
        <button className="btn ghost" onClick={() => (setSoundMuted(!crashes), setCrashes(!crashes))}>
          {crashes ? 'Crash sounds off: turn on' : 'Crash sounds on: mute'}
        </button>
      </div>
      <h3>View</h3>
      <label className="row setting">
        <input type="checkbox" checked={placeAuto} onChange={(e) => setPlaceAuto(e.target.checked)} />
        <span>Show things to do when entering</span>
        <span className="muted small">Off: F or Space opens them</span>
      </label>
      <div className="row">
        <button className="btn ghost" onClick={() => game?.zoom(-3)}>
          Zoom in
        </button>
        <button className="btn ghost" onClick={() => game?.zoom(3)}>
          Zoom out
        </button>
      </div>
      <h3>{touch ? 'Controls' : 'Keys'}</h3>
      <div className="keys">
        {(touch
          ? [
              ['Stick', 'Walk (drag from where your thumb lands)'],
              ['Tap the street', 'Walk there'],
              ['Run', 'Sprint (tap again to walk)'],
              ['Action button', 'Talk, use, hop on'],
              ['Hold Break in', 'Break into a car, or take a robotaxi'],
              ['Hold Steal', 'Pocket something off a shop shelf'],
              ['Hold Brake', 'Handbrake while driving'],
              ['Tesla app', 'Your car (or summon it)'],
              ['Pinch', 'Zoom'],
              ['More', 'Inventory and every app'],
            ]
          : [
          ['WASD', 'Walk'],
          ['Shift', 'Sprint'],
          ['F', 'Talk, use, hop on'],
          ['Hold G', 'Steal: a car, or off a shop shelf'],
          ['V', 'Your car (or summon it)'],
          ['Space', 'Handbrake while driving'],
          ['1-9', 'Hotbar apps'],
          ['E', 'Inventory and every app'],
          ['M', 'Maps'],
          ['T', 'Chat with players'],
          ['+ / −', 'Zoom'],
          ['Esc', 'Close'],
        ]).map(([k, v]) => (
          <div key={k} className="keyrow">
            <kbd>{k}</kbd>
            <span>{v}</span>
          </div>
        ))}
      </div>
      <h3>Save &amp; support</h3>
      <div className="row wrap">
        <SaveButton className="btn small" label="Save & load" />
        <TipButton className="btn small" />
        <ShareButton className="btn ghost small" label="Share link" />
      </div>
      <span className="muted small">Progress saves by itself on this device, with no sign-in. Founder Mode is free. Optional packs and tips are paid in crypto; share the link anywhere.</span>
      <div className="row wrap">
        <button className="btn ghost" onClick={replayTutorial}>
          Replay the tutorial
        </button>
        <button className="btn ghost" onClick={resetHotbar}>
          Reset the hotbar
        </button>
        <button
          className="btn"
          onClick={leaveGame}
        >
          Switch character
        </button>
      </div>
      <span className="muted small">Your characters are tied to an anonymous ID in this browser. Map data © OpenStreetMap contributors.</span>
    </div>
  )
}

const APPS: Record<AppId, () => JSX.Element | null> = {
  maps: MapsApp,
  waymo: WaymoApp,
  lime: () => <MicroApp kind="lime" />,
  lyft: () => <MicroApp kind="lyft" />,
  zillow: ZillowApp,
  doordash: DoorDashApp,
  amazon: AmazonApp,
  x: XApp,
  linkedin: LinkedInApp,
  strava: StravaApp,
  claude: ClaudeApp,
  slack: SlackApp,
  mercury: MercuryApp,
  gmail: GmailApp,
  calendar: CalendarApp,
  producthunt: ProductHuntApp,
  yc: YcApp,
  news: NewsApp,
  court: CourtApp,
  oscar: OscarApp,
  lemonade: LemonadeApp,
  tesla: TeslaApp,
  hack: HackApp,
  settings: SettingsApp,
}

const TAGLINE: Partial<Record<AppId, string>> = {
  maps: 'Where you are, and where to go',
  waymo: 'Anywhere in the city, now',
  lime: 'Free scooters',
  lyft: 'Free Bay Wheels bikes',
  zillow: 'Homes and offices',
  doordash: 'Food, to wherever you are',
  amazon: 'Gear and furniture',
  x: 'What Dallas is saying',
  linkedin: 'Find anyone in Dallas',
  strava: 'Run clubs and Midnight Runners',
  claude: 'Build your product',
  slack: 'Your team',
  mercury: 'Banking',
  gmail: 'Offers and mail',
  calendar: 'Events and meetings',
  producthunt: 'Launch and grow',
  yc: 'Apply to Y Combinator',
  news: 'TechCrunch',
  court: 'Cases and lawsuits',
  oscar: 'Health insurance',
  lemonade: 'Car insurance',
  tesla: 'Cars',
  hack: 'Exploit kit',
  settings: 'Keys and options',
}

export function AppPanel() {
  const phone = useUi((s) => s.phone)
  const me = useUi((s) => s.me)
  const id = phone === 'home' ? null : appIdOf(phone)
  if (!id || !me) return null
  const Body = APPS[id]
  return (
    <div className="modal-wrap app-wrap" onPointerDown={(e) => e.target === e.currentTarget && setUi({ phone: null })}>
      <div className={`box app-panel app-${id}`} style={{ ['--brand' as string]: appColor(id) }} onKeyDown={(e) => e.stopPropagation()}>
        <header className="app-head">
          <img className="pix" src={logoDataUrl(id, 2)} alt="" width={40} height={40} />
          <div className="col tight grow">
            <h2>{APP_NAMES[id]}</h2>
            <span className="muted small">{TAGLINE[id]}</span>
          </div>
          <button className="btn ghost small" onClick={() => setUi({ phone: 'home' })} title="All apps (E)">
            All apps
          </button>
          <button className="x" onClick={() => setUi({ phone: null })} aria-label="Close (Esc)">
            ×
          </button>
        </header>
        <div className="app-body scroll">
          <Body />
        </div>
      </div>
    </div>
  )
}
