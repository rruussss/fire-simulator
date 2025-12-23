## Forest Fire Simulator (Drossel–Schwabl)

Static HTML/CSS/JS project that simulates the **Drossel–Schwabl forest fire model**:

- **p (growth probability)**: empty → tree
- **f (lightning probability)**: tree → burning (spontaneous ignition)
- **Spread**: trees ignite if a neighbor is burning (von Neumann neighborhood)
- **Burning** lasts one tick and becomes empty

Includes:
- Canvas lattice visualization
- Start/Pause/Step/Reset
- **Seed** for reproducible runs
- Fire-size histogram (episode-based)

## Run locally

This is a static site. You can open `fire-simulator/index.html` directly in your browser.

For best results (and to avoid any browser file restrictions), serve it locally:

```bash
cd fire-simulator
python -m http.server 5173
```

Then open `http://localhost:5173`.

## Deploy on GitHub Pages

### Option A: Make this folder its own repo (recommended)

1. Create a new GitHub repo (e.g. `forest-fire-sim`)
2. Copy the contents of this `fire-simulator/` folder into the repo root
3. Push to GitHub
4. In GitHub: **Settings → Pages**
   - **Source**: Deploy from a branch
   - **Branch**: `main` (or `master`)
   - **Folder**: `/ (root)`

Your site will appear at `https://<username>.github.io/<repo>/`

### Option B: Host as a subfolder inside an existing repo

1. Push this folder as-is
2. In GitHub: **Settings → Pages**
   - Choose your branch
   - Choose folder: `/fire-simulator`

## Notes

- The histogram counts **episode sizes** (total burned between “no burning” → “burning exists” → “no burning”).
- Neighbors use **periodic boundary conditions** (wrap-around edges).


