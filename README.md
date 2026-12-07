# Chess Analysis Relay — Supabase edition

Invisible Chrome MV3 extension for Chess.com. The content script only reads board DOM and sends FEN to the extension service worker. Stockfish runs locally in an Offscreen Document. The service worker upserts its latest result into `public.analysis` in Supabase. A separate phone page subscribes to Supabase Realtime and renders the board, evaluation, candidate moves, arrows and controls.

## Flow

```text
Chess.com DOM -> content.js -> MV3 background -> local Offscreen Stockfish
                                      |                  |
                                      +--- Supabase <----+
                                           Realtime
                                              |
                                      phone/index.html
```

There are no panels, arrows, buttons, injected styles or other UI on Chess.com. The extension does not send chess positions to a local Python server.

## Supabase setup

Project URL and anon/public key are configured in `supabase-config.js` and the standalone phone `index.html`.

Create the `public.analysis` table with these columns:

- `id` — integer primary key (the client writes the single active row as `1`)
- `fen` — text
- `evaluation` — text
- `best_moves` — jsonb
- `player_color` — text (`white` or `black`)
- `side_to_move` — text (`w` or `b`)
- `updated_at` — timestamptz

Enable Realtime for the table. The extension and phone page subscribe to changes filtered to `id=eq.1`.

> Security: the anon key is public by design, but with RLS disabled anyone who obtains it can read and modify this table. The provided configuration follows the requested existing project settings. Do not put a service-role key in client code; for a public deployment, enable RLS and add suitable policies.

## Install the extension

1. In Chrome open `chrome://extensions`, enable Developer mode, then choose **Load unpacked** and select this directory.
2. Ensure `supabase-sdk.js` is present. It is bundled into the repository for Manifest V3. To rebuild after changing SDK dependencies, run `npm install` then `npm run build:supabase`.
3. Open/reload a Chess.com game tab. The extension observes DOM mutations and has a periodic scan fallback; all work is silent on the site.
4. The extension popup has a read-only Supabase connection check.

## Open the phone page

Open `index.html` on a phone or host it as a static file. The page loads the Supabase JS UMD client from jsDelivr and connects directly to the Supabase project; no Python server or same-Wi-Fi connection is required. Select your color and side to move; those choices are written to row `id=1` and realtime events ask the extension to restart analysis for the current FEN.

## Debugging

- Chess.com DevTools Console: `Content script injected`, `MutationObserver fired`, `Board scan succeeded`, `New position detected`.
- `chrome://extensions` → extension → **Service worker / Inspect**: `Supabase Realtime status`, `Chess.com position received`, `Stockfish analysis ready`, `Supabase upsert analysis`, and `Supabase row updated`.
- Popup: **Проверить Supabase** tests a read of row `id=1`.
- If the extension reports an RLS/permission error, check the anon role policies and table grants. If Realtime does not connect, verify the `analysis` table is added to the Supabase Realtime publication.

## Files

```text
manifest.json                  MV3 permissions and service worker
content.js                     Silent Chess.com DOM/FEN reader
background.js                  Supabase Realtime + upsert + Stockfish routing
offscreen.html / offscreen.js  Local Stockfish worker host
supabase-config.js             Project URL, public anon key, table and row id
supabase-sdk.js                Bundled @supabase/supabase-js for MV3
index.html                     Standalone phone dashboard, CDN SDK + Realtime
SUPABASE-MIT-LICENSE.txt       MIT license for bundled Supabase JS packages
popup.html / popup.js          Read-only Supabase connectivity check
engine/                        Stockfish WASM and GPL license
```

Stockfish.js is distributed under GNU GPL v3; see `engine/LICENSE.stockfish`.
