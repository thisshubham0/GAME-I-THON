# GAME-I-THON
#Brand Name - YuliPop

# Snack-rush
Yulipop Snack Rush — A voice-controlled cyberpunk Christmas arcade game built with pure HTML, CSS &amp; JS in just 3 files (zero libraries or external assets). Hum to walk, shout to leap across neon rooftops, grab Fizz Power cans, and conquer 5 levels on desktop or mobile.
# Yulipop Snack Rush

**Christmas Edition · Voice-Controlled Cyberpunk Arcade Game**

Yulipop Snack Rush is a fast, mobile-friendly side-scrolling game inspired by the *Snack Saga* brief. Built around **Yulipop** (an original fictional holiday soda brand), your voice drives a futuristic cyber-runner across glowing neon rooftops to deliver Christmas snacks over 5 handcrafted-feeling sectors.

**Playable Link:** `https://thisshubham0.github.io/GAME-I-THON`  
**Repository:** `https://github.com/thisshubham0/GAME-I-THON.git`  
**Presentation:** `<https://docs.google.com/presentation/d/18z6xLSWtBcCKTxoDp_pU9eVyEyFtu367/edit?usp=drive_link&ouid=106870397643226369322&rtpof=true&sd=true>`

---

## Key Features

- **Voice-Controlled Movement (100% Local):** Uses the Web Audio API (`AnalyserNode`) with automatic ambient noise calibration, a live sensitivity slider, and an 18-bar neon equalizer with peak-hold indicator. Audio is processed locally in your browser — never recorded, saved, or uploaded.
- **Seamless Keyboard & Touch Fallback:** Works instantly on any laptop or phone even without a microphone.
- **Cyberpunk Glassmorphism UI:** Midnight-purple & neon-cyan glass menus (`backdrop-filter: blur(18px)`), rotating Yulipop can emblem drawn in pure SVG/CSS, and lightweight zero-blur HUD panels so gameplay stays smooth on mobile.
- **Procedural Graphics & Offscreen Caching:** Giant glowing moon with twin companion moons, floating cyber-islands, diagonal light beams, and a 3-layer parallax neon skyline pre-rendered once per level for 60 FPS performance.
- **Platformer Feel & Juice:** Articulated runner with orange visor/armor highlights and a 9-segment physics-driven scarf, coyote time (`0.12s`), jump buffering (`0.12s`), shout-upgrade jumps, combo multipliers (up to `×5`), pink speed trails, hitstop, subtle screen shake, and floating score popups.
- **Procedural Web Audio SFX:** Jump chirps, long-jump whooshes, combo-pitched snack chimes, Fizz Power chord arpeggios, and festive level-complete bells — all generated in code.
- **Strictly 3 Files, Zero Dependencies:** Only `index.html`, `style.css`, and `script.js` — no frameworks, libraries, CDNs, external fonts, images, or audio files. Level data lives inline as `LEVELS`.

---

## Controls

### Voice Controls
| Voice Level | Action | Threshold |
|---|---|---:|
| Silence | Stop | `< 0.08` |
| Hum | Walk (`120 px/s`) | `≥ 0.08` |
| Talk | Run (`225 px/s`) | `≥ 0.25` |
| Call | Jump (`245 px/s`, `vy -565`) | `≥ 0.50` |
| Shout | Long Jump (`315 px/s`, `vy -685`) | `≥ 0.75` |

### Keyboard & Touch Controls
- **Keyboard:** `→` / `D` run · `Space` / `W` jump · `↑` / `Shift` long jump · `P` / `Esc` pause · `R` retry level · `M` mute
- **Touch:** Hold **left half** of screen to run · Tap **right half** to jump · Hold **right half** for long jump

---

## Collectibles, Hazards & Levels

- **Cyber Cookie:** `+10` pts (scales with combo)
- **Neon Candy Cane:** `+15` pts (scales with combo)
- **Holo Gift Box:** `+50` bonus pts (high jump arcs)
- **Yulipop Energy Can:** **5s Fizz Power** — shield + snack magnet (`185 px`)
- **Hazards:** Plasma spikes & patrolling purple-orange cyber slime-bot drones
- **5 Sectors:** `1. Neon Rooftops` · `2. Aurora Skyway` · `3. Fizz District` · `4. Starlight Spires` · `5. Santa Sector`

---

## Run Locally

### Quick open
Double-click `index.html` in a modern browser (works with keyboard/touch controls).

### For microphone testing (recommended)
Some browsers restrict `getUserMedia` on `file://`. Run a quick local server instead:

```bash
python3 -m http.server 8765 --bind 127.0.0.1
```

Then open **http://127.0.0.1:8765/** in Chrome, Edge, or Safari.

---

## Project Structure

```text
├── index.html   # Structure, glassmorphism screens, inline SVG logo & icons
├── style.css    # Theme variables, glass UI, animations & responsive mobile layout
└── script.js    # LEVELS data, mic/audio engine, physics, skyline cache & renderer
```

---

## Quick Customization Map

- **Colors & theme:** `:root` at the top of `style.css`
- **Gravity, lives, jump height:** `PHYSICS` at the top of `script.js`
- **Level difficulty & sky palettes:** `LEVELS` in `script.js`
- **Voice sensitivity & mode:** Built-in **Settings** and **Pause** menus (persisted safely in `localStorage`)

---

## Privacy

Microphone audio is analyzed strictly on-device in real time using the Web Audio API to read volume amplitude (`RMS`). Nothing is recorded, stored, or sent over the network.
