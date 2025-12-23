/* Forest Fire Model (Drossel–Schwabl)
   States: 0 empty, 1 tree, 2 burning
   Synchronous update:
     - empty -> tree with prob p
     - tree -> burning if neighbor burning OR lightning with prob f
     - burning -> empty
*/

(() => {
  const $ = (id) => document.getElementById(id);

  const simCanvas = $("simCanvas");
  const simCtx = simCanvas.getContext("2d", { alpha: false });

  const histCanvas = $("histCanvas");
  const histCtx = histCanvas.getContext("2d", { alpha: false });

  const elPGrowth = $("pGrowth");
  const elPGrowthLabel = $("pGrowthLabel");
  const elFLog = $("fLog");
  const elFLabel = $("fLabel");
  const elSteps = $("stepsPerFrame");
  const elStepsLabel = $("stepsLabel");
  const elSeed = $("seed");

  const btnToggle = $("btnToggle");
  const btnStep = $("btnStep");
  const btnReset = $("btnReset");
  const btnNewSeed = $("btnNewSeed");

  const elStats = $("stats");

  // --- RNG (seeded) ---
  function xfnv1a(str) {
    let h = 2166136261 >>> 0;
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return () => {
      h += h << 13;
      h ^= h >>> 7;
      h += h << 3;
      h ^= h >>> 17;
      h += h << 5;
      return h >>> 0;
    };
  }

  function mulberry32(a) {
    return function () {
      let t = (a += 0x6d2b79f5);
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function makeRng(seedStr) {
    const seedGen = xfnv1a(String(seedStr ?? ""));
    return mulberry32(seedGen());
  }

  // --- Simulation state ---
  const W = 256;
  const H = 256;
  const N = W * H;

  simCanvas.width = W;
  simCanvas.height = H;
  simCtx.imageSmoothingEnabled = false;

  let cur = new Uint8Array(N);
  let next = new Uint8Array(N);

  let rng = makeRng(elSeed.value);

  let p = Number(elPGrowth.value);
  let f = Math.pow(10, Number(elFLog.value));
  let stepsPerFrame = Number(elSteps.value);

  let running = false;
  let rafId = 0;

  // episode-based fire size tracking (burning count goes 0 -> >0 -> 0)
  let t = 0;
  let burningCount = 0;
  let treeCount = 0;

  let inEpisode = false;
  let episodeBurned = 0;
  let lastFireSize = 0;

  // histogram (log-spaced)
  const BIN_COUNT = 42;
  const maxFireSize = N;
  const bins = new Uint32Array(BIN_COUNT);
  let totalFires = 0;

  function fireSizeToBin(size) {
    const s = Math.max(1, Math.min(maxFireSize, size));
    const lx = Math.log10(s);
    const lmax = Math.log10(maxFireSize);
    const idx = Math.floor((lx / lmax) * (BIN_COUNT - 1) + 1e-9);
    return Math.max(0, Math.min(BIN_COUNT - 1, idx));
  }

  function recordFire(size) {
    if (!Number.isFinite(size) || size <= 0) return;
    const idx = fireSizeToBin(size);
    bins[idx]++;
    totalFires++;
    lastFireSize = size;
  }

  function clearHistogram() {
    bins.fill(0);
    totalFires = 0;
    lastFireSize = 0;
  }

  function resetLattice() {
    rng = makeRng(elSeed.value);
    cur.fill(0);
    next.fill(0);
    t = 0;
    burningCount = 0;
    treeCount = 0;
    inEpisode = false;
    episodeBurned = 0;
    clearHistogram();
    // start near empty; DS model self-organizes anyway
    draw();
    drawHistogram();
    updateStats();
  }

  // --- Update rules ---
  function idx(x, y) {
    return y * W + x;
  }

  function hasBurningNeighbor(x, y) {
    // von Neumann neighborhood (up/down/left/right) with periodic boundary conditions
    const xm = (x - 1 + W) % W;
    const xp = (x + 1) % W;
    const ym = (y - 1 + H) % H;
    const yp = (y + 1) % H;

    return (
      cur[idx(xm, y)] === 2 ||
      cur[idx(xp, y)] === 2 ||
      cur[idx(x, ym)] === 2 ||
      cur[idx(x, yp)] === 2
    );
  }

  function stepOnce() {
    let newBurning = 0;
    let newTrees = 0;
    let burnedThisStep = 0;

    // synchronous: read from cur, write into next
    for (let y = 0; y < H; y++) {
      const row = y * W;
      for (let x = 0; x < W; x++) {
        const i = row + x;
        const s = cur[i];

        if (s === 2) {
          // burning -> empty
          next[i] = 0;
          burnedThisStep++;
          continue;
        }

        if (s === 1) {
          // tree -> burning if neighbor burning or lightning
          const ignite = hasBurningNeighbor(x, y) || rng() < f;
          if (ignite) {
            next[i] = 2;
            newBurning++;
          } else {
            next[i] = 1;
            newTrees++;
          }
          continue;
        }

        // empty -> tree with probability p
        if (rng() < p) {
          next[i] = 1;
          newTrees++;
        } else {
          next[i] = 0;
        }
      }
    }

    // swap
    const tmp = cur;
    cur = next;
    next = tmp;

    t++;
    burningCount = newBurning;
    treeCount = newTrees;

    // episode bookkeeping: count trees burned while "any burning exists"
    if (!inEpisode && burningCount > 0) {
      inEpisode = true;
      episodeBurned = 0;
    }

    if (inEpisode) {
      episodeBurned += burnedThisStep;
      if (burningCount === 0) {
        inEpisode = false;
        if (episodeBurned > 0) recordFire(episodeBurned);
        episodeBurned = 0;
      }
    }
  }

  // --- Rendering ---
  const img = simCtx.createImageData(W, H);
  const data = img.data;

  const COLORS = {
    empty: [12, 14, 18],
    tree: [85, 240, 127],
    fireA: [255, 176, 46],
    fireB: [255, 76, 76],
  };

  function draw() {
    // map each cell -> a single pixel, then CSS scales it crisply
    for (let i = 0; i < N; i++) {
      const s = cur[i];
      const o = i * 4;
      let c;
      if (s === 1) c = COLORS.tree;
      else if (s === 2) c = rng() < 0.35 ? COLORS.fireB : COLORS.fireA;
      else c = COLORS.empty;
      data[o] = c[0];
      data[o + 1] = c[1];
      data[o + 2] = c[2];
      data[o + 3] = 255;
    }
    simCtx.putImageData(img, 0, 0);
  }

  function clearHistCanvas() {
    histCtx.fillStyle = "rgb(10, 12, 16)";
    histCtx.fillRect(0, 0, histCanvas.width, histCanvas.height);
  }

  function drawHistogram() {
    const w = histCanvas.width;
    const h = histCanvas.height;
    clearHistCanvas();

    // margins
    const padL = 54;
    const padR = 14;
    const padT = 16;
    const padB = 46;

    const plotW = w - padL - padR;
    const plotH = h - padT - padB;

    // axes background
    histCtx.fillStyle = "rgba(255,255,255,0.03)";
    histCtx.fillRect(padL, padT, plotW, plotH);

    // gridlines (log ticks)
    const lmaxX = Math.log10(maxFireSize);
    const lminX = 0;

    histCtx.strokeStyle = "rgba(255,255,255,0.08)";
    histCtx.lineWidth = 1;

    function xFromLog10(lx) {
      const u = (lx - lminX) / (lmaxX - lminX);
      return padL + u * plotW;
    }

    // vertical ticks at powers of 10
    for (let k = 0; k <= Math.floor(lmaxX); k++) {
      const x = xFromLog10(k);
      histCtx.beginPath();
      histCtx.moveTo(x, padT);
      histCtx.lineTo(x, padT + plotH);
      histCtx.stroke();
    }

    // horizontal ticks for normalized counts (log10 in [-K..0])
    const minNorm = Math.max(1 / Math.max(1, totalFires), 1e-12);
    const lminY = Math.log10(minNorm);
    const lmaxY = 0;

    function yFromLog10(ly) {
      const u = (ly - lminY) / Math.max(1e-9, lmaxY - lminY);
      return padT + (1 - u) * plotH;
    }

    for (let k = 0; k <= Math.ceil(-lminY); k++) {
      const y = yFromLog10(-k);
      histCtx.beginPath();
      histCtx.moveTo(padL, y);
      histCtx.lineTo(padL + plotW, y);
      histCtx.stroke();
    }

    // axes
    histCtx.strokeStyle = "rgba(255,255,255,0.18)";
    histCtx.beginPath();
    histCtx.moveTo(padL, padT);
    histCtx.lineTo(padL, padT + plotH);
    histCtx.lineTo(padL + plotW, padT + plotH);
    histCtx.stroke();

    // labels
    histCtx.fillStyle = "rgba(255,255,255,0.72)";
    histCtx.font = "12px ui-monospace, Menlo, Consolas, monospace";
    histCtx.textAlign = "left";
    histCtx.fillText("Fire size (log10)", padL, h - 18);
    histCtx.save();
    histCtx.translate(18, padT + plotH);
    histCtx.rotate(-Math.PI / 2);
    histCtx.fillText("Normalized fire count (log10)", 0, 0);
    histCtx.restore();

    // if no data, show hint
    if (totalFires === 0) {
      histCtx.fillStyle = "rgba(255,255,255,0.55)";
      histCtx.textAlign = "center";
      histCtx.font = "13px ui-sans-serif, system-ui";
      histCtx.fillText("No fires recorded yet", padL + plotW / 2, padT + plotH / 2);
      return;
    }

    // draw bars with log-spaced x-bins and normalized y
    for (let i = 0; i < BIN_COUNT; i++) {
      const count = bins[i];
      if (count === 0) continue;

      const norm = count / totalFires;
      const ly = Math.log10(Math.max(minNorm, norm));

      const le0 = (i / BIN_COUNT) * lmaxX;
      const le1 = ((i + 1) / BIN_COUNT) * lmaxX;
      const x0 = xFromLog10(le0);
      const x1 = xFromLog10(le1);
      const bw = Math.max(1, x1 - x0);

      const y = yFromLog10(ly);
      const y0 = padT + plotH;
      const bh = Math.max(1, y0 - y);

      const g = histCtx.createLinearGradient(0, y, 0, y0);
      g.addColorStop(0, "rgba(110,231,255,0.85)");
      g.addColorStop(1, "rgba(139,92,246,0.55)");
      histCtx.fillStyle = g;
      histCtx.fillRect(x0 + 1, y, Math.max(1, bw - 2), bh);
    }

    // annotate normalization in the corner
    histCtx.fillStyle = "rgba(255,255,255,0.55)";
    histCtx.textAlign = "right";
    histCtx.font = "11px ui-monospace, Menlo, Consolas, monospace";
    histCtx.fillText(`fires: ${totalFires}`, padL + plotW, padT + 12);
  }

  function updateLabels() {
    p = Number(elPGrowth.value);
    f = Math.pow(10, Number(elFLog.value));
    stepsPerFrame = Number(elSteps.value);

    elPGrowthLabel.textContent = p.toFixed(4);
    elStepsLabel.textContent = String(stepsPerFrame);
    elFLabel.textContent = formatSci(f);
  }

  function formatSci(x) {
    if (x === 0) return "0";
    const exp = Math.floor(Math.log10(Math.abs(x)));
    const mant = x / Math.pow(10, exp);
    return `${mant.toFixed(2)}e${exp}`;
  }

  function updateStats() {
    const treePct = ((treeCount / N) * 100).toFixed(1);
    const burnPct = ((burningCount / N) * 100).toFixed(3);
    const fText = formatSci(f);
    elStats.textContent =
      `t=${t}  trees=${treePct}%  burning=${burningCount} (${burnPct}%)  p=${p.toFixed(4)}  f=${fText}  lastFire=${lastFireSize}`;
  }

  // --- Loop ---
  function frame() {
    // We advance several model steps per animation frame
    for (let i = 0; i < stepsPerFrame; i++) stepOnce();
    draw();
    // histogram is more expensive: update periodically
    if (t % 50 === 0) drawHistogram();
    updateStats();
    if (running) rafId = requestAnimationFrame(frame);
  }

  function setRunning(nextRunning) {
    running = nextRunning;
    btnToggle.textContent = running ? "Pause" : "Start";
    btnToggle.classList.toggle("primary", !running);
    if (running) {
      cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(frame);
    } else {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }
  }

  // --- Events ---
  elPGrowth.addEventListener("input", () => {
    updateLabels();
    updateStats();
  });
  elFLog.addEventListener("input", () => {
    updateLabels();
    updateStats();
  });
  elSteps.addEventListener("input", () => {
    updateLabels();
    updateStats();
  });

  elSeed.addEventListener("change", () => {
    resetLattice();
  });

  btnNewSeed.addEventListener("click", () => {
    const s = String(Math.floor(Math.random() * 1e9));
    elSeed.value = s;
    resetLattice();
  });

  btnToggle.addEventListener("click", () => setRunning(!running));

  btnStep.addEventListener("click", () => {
    // run one frame worth of steps without toggling running state
    const wasRunning = running;
    if (wasRunning) setRunning(false);
    for (let i = 0; i < stepsPerFrame; i++) stepOnce();
    draw();
    drawHistogram();
    updateStats();
  });

  btnReset.addEventListener("click", () => {
    setRunning(false);
    resetLattice();
  });

  // init
  updateLabels();
  resetLattice();
})();


