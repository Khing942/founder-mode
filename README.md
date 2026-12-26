# Pixelworld: Founder Mode

A 2D open-world RPG engine in high-density pixel art, and its first world: **Founder Mode**, a
multiplayer startup simulator set in Dallas. Everyone plays in one shared, persistent city.

You land at DAL with no money and an idea. Take DART Rail into the city, rent a studio (or a room in a
hacker house), plan your company over coffee, incorporate, build the first version, launch it,
and then go find customers, investors and hires: in coffee shops and parks, at the port, in law
offices and VC firms in Uptown, by knocking on doors in Bishop Arts. Every person you meet
has a job, an industry, a net worth, a personality and things they would or wouldn't do for you;
type anything to them and they answer in character. Raise, hire, lease an office, decorate it,
fight rivals (and other players: sue them, dunk on them on Y), go to court, go to jail if you lie to
investors, and ring the bell at the IPO. DART Red Line runs north through the Telecom Corridor to Legacy West,
where North Texas's venture firms write the big checks.

Money is the score, and selling is how you make it. Walk up to anyone and press F: you get three
things to say, one clearly better for that person, and a sale pays more the richer they are (offices
pay most). A neighbourhood or an office tires of you the more you pitch it, so you keep moving. The
panel on the right builds your website in one tap, then sells one next step at a time: a better home
and a better office make you more productive (each sale is worth more), engineers and the product make
each sale worth more again, and sales and marketing hires and the website sell in the background,
every second. Investors buy a stake for cash. It is always daytime (7 AM to 9 PM), nothing makes you
eat or sleep (a meal or a coffee is a few minutes' boost), and there is no rent, no runway and no
bankruptcy.

## Run it

```sh
bun install
bun run dev        # http://localhost:5281 (Vite) with the world server on 5282
bun test           # city integrity, NPCs, economy, server guard rails
bun run build      # dist/client
bun run serve      # the server alone, serving dist/client on $PORT (default 3000)
```

The world is saved to `data/world.db` (SQLite). Characters belong to a random key the browser keeps
in localStorage: no sign-in, and Community can frame the game.

### The model

Characters, the idea judge, launches, campaigns, planning meetings, social posts and the court are
voiced by DeepSeek V4.1 Flash. Set one or more of these on the server; they are tried in this order:

- `LUMINAL_API_KEY`: Luminal's endpoint (`https://flash.luminal.cloud/v1`, the one the Freebuff API
  routes Flash to), model `deepseek-ai/DeepSeek-V4.1-Flash`, thinking off.
- `FREEBUFF_API_KEY`: a Freebuff API key (`fb_live_...`) from freebuff.com/account/api
  (`https://freebuff.com/api/v1/paid/chat/completions`, model `deepseek-v4.1-flash`).
- `DEEPSEEK_API_KEY`: DeepSeek's own API, thinking off.

With a model, a person speaks first when you walk up to them (about the place, the hour, the news and
what they remember of you), and what strangers say as you pass is rewritten every eight minutes from
the latest headlines and companies.

With neither, every character and judge runs on built-in rules, and the game is fully playable.
The server caps model spend at $150 a UTC day, 16 calls at once and 600 a minute; each player gets
20 calls a minute and 600 a day. The model only proposes: every amount it offers is clamped by
the server to what that character could really do (an angel with $25K-$250K checks never writes
a billion, whatever the player types).

### Deploy (Render, free)

The `Dockerfile` builds the page and bundles the server. `render.yaml` defines the free Docker web
service (`founder-mode`, health check `/healthz`).

1. Put this folder in a GitHub repository (the free Render plan uses Git deploys).
2. Sign in at render.com, choose **New → Blueprint**, and pick that repository. Make sure the Render GitHub App has access to this repository; without it, Render cannot receive pushes and Auto-Deploy will not run.
3. Apply the blueprint. Render builds the Dockerfile and gives you a public link such as
   `https://founder-mode.onrender.com`. The blueprint sets `autoDeployTrigger: commit`, so every push to `main` deploys automatically.
4. Optional: rename the service in Render to change the `onrender.com` address, or add a custom
domain.
5. Optional: add `FREEBUFF_API_KEY` (or another model key above) as an environment secret.

The free service spins down after inactivity and wakes on the next visit. Its disk is temporary, so
a deploy or restart starts with an empty shared world. Browser saves still restore your founder
automatically. For a permanent shared world, attach a paid Render disk at `/app/data`.
Never add `X-Frame-Options` or a `frame-ancestors` CSP: Community plays the game in a frame.

## How it's built

```
src/engine/          the engine: knows nothing about Dallas
  art/pix.ts         a pixel buffer and every drawing primitive (no DOM)
  art/people.ts      people from a Look: four directions, walk cycle, sitting, swimming
  ground.ts          outdoor ground from vector shapes (land, parks, streets) painted per pixel
  room.ts            indoor maps: a builder and the floor and wall painter
  render.ts          chunked ground, y-sorted sprites, lights in dim rooms, fog, name tags, bubbles
  actors.ts input.ts path.ts types.ts math.ts
src/worlds/sf/       the Dallas world
  dallas.ts          the Dallas city spec: districts, parks, streets, landmarks and stops
  geo.ts             districts and ground character (hand-drawn Dallas layout)
  city.ts            builds a region from a spec: street grid, landmarks, a building on every block, props
  peninsula.ts       the second region: North Texas outskirts and the DFW tech corridor (legacy)
  regions.ts         lookups across regions
  places.ts          what buildings are (cafes, VC firms, hacker houses, parody big-tech HQs...)
  interiors.ts       a layout for every kind of place
  maps.ts units.ts   every map by id; apartments and office suites to rent
  npcs.ts people.ts  who people are, crowds per company, keys that rebuild anyone
  sim.ts story.ts    the startup economy and the storyline
  items.ts events.ts everything with a price; the daily networking events
  art/               props, furniture, vehicles, buildings and landmarks (see art/ART.md)
src/shared/          the clock, the saved state, the wire protocol
src/client/          the game loop and the React HUD, dialogs, phone and panels
server/              the shared world (world.ts), every action (actions.ts), the model (ai.ts, prompts.ts)
scripts/artboard.ts  renders art and map regions to PNG without a browser
```

Everything is drawn in code. `bun scripts/artboard.ts objects|vehicles|buildings|people|overview|map x y w h`
writes PNGs to look at.

### Making another world

A world is a module like `src/worlds/sf`: it supplies maps (`GameMap`: a ground painter, walkable
cells, placed objects, doors, NPC spawns), object kinds (`ObjectKind`: a footprint, a sprite painter,
what using it does) and its rules. The engine draws, moves people, finds paths and handles doors.
Add a building kind in `places.ts`, a layout in `interiors.ts`, a prop or piece of furniture in
`art/`, an NPC role in `npcs.ts`, a story step in `story.ts`.

## What's in the city

Neighbourhoods from Preston Hollow and Highland Park through SMU, Old East Dallas, Lower Greenville
and White Rock Lake, to Uptown, Downtown Dallas, Deep Ellum, Fair Park, Bishop Arts, Trinity Grove
and Cedar Crest, each with its own buildings, rents and industries. Parks and plazas: Klyde Warren
Park, White Rock Lake and the Arboretum, Trinity River Greenway, Dealey Plaza, Pioneer Plaza, Dallas
Farmers Market, Fair Park, SMU Main Quad, Lake Cliff Park and Bachman Lake Park; the Trinity River
Bridge bats on the Trinity River Greenway. Landmarks: Bank of America Plaza, Old Red Courthouse, Dallas
City Hall, Reunion Tower, The Rustic, the American Airlines Center, the Kay Bailey Hutchison
Convention Center, the Cotton Bowl, Dallas Contemporary, the Frank Crowley Courts Building (court
and jail), The DEC Network, the Dallas Stock Exchange, Dallas Makerspace and Common Desk. DART
Rail, DART Red Line, Lemon scooters, MetroBike bikes, Waymo robotaxis, your own car. Coffee shops,
taquerias, barbecue joints, fine dining for investor dinners, bars, gyms, climbing gyms, coworking,
banks, law firms, marketing agencies, recruiters, factories, shipping companies at the port, fish
markets, Fjord for furniture, the Pear Store, Patagucci.
The Dallas Farmers Market sells anything you carry in one click (stolen goods at a fence's price,
the phone pays less anywhere) and its chop shop buys stolen cars. Crime is a side hustle: hold G
to steal off a shop's shelves or a car, F to take a laptop off a table or a bag from a parked
car; getting caught costs a fine and a few game minutes in a cell, and the fine can be contested
in court.

North Dallas, by DART Red Line or a $95 Waymo: Addison and the Galleria, NorthPark, Richardson's
Telecom Corridor and Plano's Legacy West, with the big corporate campuses, Toyota North America and
the legacy tech towers. Traffic drives the straight stretches of every street near you in the
right-hand lane: cars, Waymos and buses keep their distance, stop for you and turn at the ends; the
DART Red Line runs north along Central Expressway.
