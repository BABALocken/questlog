// Pixel-Icons als SVG aus ASCII-Rastern ('#' = Pixel). Farbe kommt über currentColor.
const MAPS = {
  check: `
........
.......#
......##
#....##.
##..##..
.####...
..##....
........`,
  star: `
....#....
...###...
...###...
#########
.#######.
..#####..
.###.###.
.##...##.
.#.....#.`,
  starO: `
....#....
...#.#...
...#.#...
####.####
.#.....#.
..#...#..
.#..#..#.
.#.#.#.#.
.##...##.`,
  flame: `
...#....
...##...
..####..
..####.#
.##.####
##..####
##...###
.######.`,
  heart: `
.##.##.
#######
#######
.#####.
..###..
...#...`,
  heartO: `
.##.##.
#..#..#
#.....#
.#...#.
..#.#..
...#...`,
  plus: `
...##...
...##...
...##...
########
########
...##...
...##...
...##...`,
  gear: `
...##...
.######.
.##..##.
###..###
###..###
.##..##.
.######.
...##...`,
  trash: `
..####..
########
........
.######.
.#.##.#.
.#.##.#.
.#.##.#.
..####..`,
  back: `
...#....
..##....
.#######
########
.#######
..##....
...#....
........`,
  down: `
#......#
##....##
.##..##.
..####..
...##...`,
  right: `
#....
##...
.##..
..##.
.##..
##...
#....`,
  cal: `
.#....#.
########
#......#
########
#.#.#.##
#......#
#.#.#..#
########`,
  trophy: `
########
#.####.#
#.####.#
.######.
..####..
...##...
..####..
.######.`,
  grip: `
##.##
##.##
.....
##.##
##.##
.....
##.##
##.##`,
  close: `
##....##
###..###
.######.
..####..
..####..
.######.
###..###
##....##`,
  sync: `
..#####.
.#....##
#....###
#.......
.......#
###....#
##....#.
.#####..`,
  note: `
#######
.......
#####..
.......
######.
.......
###....`,
  gem: `
..####..
.##.###.
########
.######.
..####..
...##...`,
  sun: `
...#...
.#.#.#.
..###..
###.###
..###..
.#.#.#.
...#...`,
  moon: `
..###..
.##....
##.....
##.....
##.....
.##...#
..####.`,
  list: `
##.####
.......
##.####
.......
##.####`,
  sub: `
#......
#......
#......
#######
.......`,
  flag: `
#######
#######
#######
#######
#......
#......
#......`,
  play: `
##.....
####...
######.
#######
######.
####...
##.....`,
  up: `
...#...
..###..
.#####.
#######
..###..
..###..
..###..`,
  downArrow: `
..###..
..###..
..###..
#######
.#####.
..###..
...#...`,
  expand: `
####..####
#........#
#........#
..........
..........
#........#
#........#
####..####`,
  skip: `
#...#..#
##..##.#
###.####
########
###.####
##..##.#
#...#..#`,
  brick: `
########
#.######
########
####.###
########
#.######
########`,
  week: `
########
########
#......#
#.#.#.##
#......#
#.#.#.##
#......#
########`,
  dots: `
##.##.##
##.##.##`,
  lock: `
..###..
.#...#.
.#...#.
#######
###.###
###.###
#######`,
};

const cache = new Map();

// Glatte Linien-Icons für die cleane Ansicht (24er Raster, eigene einfache Formen)
const LINE = {
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  star: '<path d="M12 3.6l2.6 5.3 5.8.8-4.2 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8-4.2-4.1 5.8-.8z" fill="currentColor"/>',
  starO: '<path d="M12 3.6l2.6 5.3 5.8.8-4.2 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8-4.2-4.1 5.8-.8z"/>',
  flame: '<path d="M12 21.5a6 6 0 0 1-6-6c0-3.2 2.2-4.9 3.2-6.7.5 1.6 1.3 2.5 2.4 3 .1-3.4.7-5.9 3.2-8.3.4 3.6 3.2 5.6 3.2 11.5a6 6 0 0 1-6 6.5z" fill="currentColor" stroke="none"/>',
  heart: '<path d="M12 20.5s-7.5-4.6-7.5-10.4A4.2 4.2 0 0 1 12 7.6a4.2 4.2 0 0 1 7.5 2.5c0 5.8-7.5 10.4-7.5 10.4z" fill="currentColor" stroke="none"/>',
  heartO: '<path d="M12 20.5s-7.5-4.6-7.5-10.4A4.2 4.2 0 0 1 12 7.6a4.2 4.2 0 0 1 7.5 2.5c0 5.8-7.5 10.4-7.5 10.4z"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  gear: '<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/>',
  trash: '<path d="M4 7h16M9.5 7V4.5h5V7M6.5 7l.9 12.5h9.2L17.5 7M10 11v5M14 11v5"/>',
  back: '<path d="M14.5 5.5L8 12l6.5 6.5"/>',
  down: '<path d="M6 9.5l6 6 6-6"/>',
  right: '<path d="M9.5 6l6 6-6 6"/>',
  cal: '<rect x="4" y="5.5" width="16" height="14.5" rx="3"/><path d="M4 10.5h16M8.5 3.5v4M15.5 3.5v4"/>',
  trophy: '<path d="M8 4.5h8v5a4 4 0 0 1-8 0zM8 6.5H5.5a2.5 2.5 0 0 0 2.6 3.4M16 6.5h2.5a2.5 2.5 0 0 1-2.6 3.4M12 13.5v4M8.5 20h7"/>',
  grip: '<circle cx="9" cy="6.5" r="1.2" fill="currentColor"/><circle cx="15" cy="6.5" r="1.2" fill="currentColor"/><circle cx="9" cy="12" r="1.2" fill="currentColor"/><circle cx="15" cy="12" r="1.2" fill="currentColor"/><circle cx="9" cy="17.5" r="1.2" fill="currentColor"/><circle cx="15" cy="17.5" r="1.2" fill="currentColor"/>',
  close: '<path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/>',
  sync: '<path d="M19.5 10.5A7.5 7.5 0 0 0 6 7M4.5 13.5A7.5 7.5 0 0 0 18 17M6 3.5V7h3.5M18 20.5V17h-3.5"/>',
  note: '<rect x="5" y="4" width="14" height="16" rx="3"/><path d="M8.5 9h7M8.5 12.5h7M8.5 16h4"/>',
  gem: '<path d="M7 4.5h10l3.5 4.5L12 19.5 3.5 9z"/><path d="M3.5 9h17"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4"/>',
  moon: '<path d="M19.5 14.5A7.5 7.5 0 1 1 9.5 4.5a6 6 0 0 0 10 10z"/>',
  list: '<path d="M9.5 6.5h10M9.5 12h10M9.5 17.5h10"/><circle cx="5" cy="6.5" r="1.1" fill="currentColor"/><circle cx="5" cy="12" r="1.1" fill="currentColor"/><circle cx="5" cy="17.5" r="1.1" fill="currentColor"/>',
  sub: '<path d="M6 4.5v7a3.5 3.5 0 0 0 3.5 3.5H19M15.5 11.5L19 15l-3.5 3.5"/>',
  lock: '<rect x="5" y="10.5" width="14" height="10" rx="3"/><path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5"/>',
  flag: '<path d="M5.5 21V4.5M5.5 4.5h11l-2.2 4 2.2 4h-11" fill="currentColor"/>',
  play: '<path d="M8 5.5v13l10.5-6.5z" fill="currentColor"/>',
  up: '<path d="M12 19V5.5M6.5 11L12 5.5 17.5 11"/>',
  downArrow: '<path d="M12 5v13.5M6.5 13l5.5 5.5 5.5-5.5"/>',
  expand: '<path d="M4.5 9V4.5H9M19.5 9V4.5H15M4.5 15v4.5H9M19.5 15v4.5H15"/>',
  skip: '<path d="M5.5 6v12l9-6z" fill="currentColor"/><path d="M18 6v12"/>',
  brick: '<path d="M12 3.5l8.5 4.5L12 12.5 3.5 8z"/><path d="M3.5 12.5l8.5 4.5 8.5-4.5M3.5 16.5L12 21l8.5-4.5"/>',
  week: '<rect x="4" y="5.5" width="16" height="14.5" rx="3"/><path d="M4 10.5h16M9.5 10.5V20M14.5 10.5V20M8.5 3.5v4M15.5 3.5v4"/>',
  dots: '<circle cx="6" cy="12" r="1.6" fill="currentColor"/><circle cx="12" cy="12" r="1.6" fill="currentColor"/><circle cx="18" cy="12" r="1.6" fill="currentColor"/>',
};
let iconStyle = 'pixel';
export function setIconStyle(s) { iconStyle = s === 'line' ? 'line' : 'pixel'; }

export function icon(name, size = 16, cls = '') {
  if (iconStyle === 'line' && LINE[name]) {
    const s = Math.max(12, Math.round(size * 1.35));
    const k = 'L' + name + s + cls;
    if (cache.has(k)) return cache.get(k);
    const svg = `<svg class="ln ${cls}" aria-hidden="true" width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${LINE[name]}</svg>`;
    cache.set(k, svg);
    return svg;
  }
  const key = name + size + cls;
  if (cache.has(key)) return cache.get(key);
  const rows = MAPS[name].trim().split('\n').map((r) => r.trim());
  const h = rows.length, w = Math.max(...rows.map((r) => r.length));
  let rects = '';
  rows.forEach((row, y) => {
    let x = 0;
    while (x < row.length) {
      if (row[x] === '#') {
        let len = 1;
        while (row[x + len] === '#') len++;
        rects += `<rect x="${x}" y="${y}" width="${len}" height="1"/>`;
        x += len;
      } else x++;
    }
  });
  const scale = size / Math.max(w, h);
  const svg = `<svg class="px ${cls}" aria-hidden="true" width="${Math.round(w * scale)}" height="${Math.round(h * scale)}" viewBox="0 0 ${w} ${h}" shape-rendering="crispEdges" fill="currentColor">${rects}</svg>`;
  cache.set(key, svg);
  return svg;
}

// ---------- Szene: Himmel nach Tageszeit, Berge, Bäume, Boden ----------
const SKIES = {
  night: { bands: ['#0b0826', '#120c34', '#1a1145', '#241655', '#311b66', '#432075'], far: '#2a1d66', near: '#19144a', stars: true, moon: true },
  dawn:  { bands: ['#2b2a6e', '#4b3483', '#7c4594', '#c25c8f', '#f08a7e', '#ffc27a'], far: '#5a3a86', near: '#33245f', stars: false, sun: '#ffe08a', sunY: 34 },
  day:   { bands: ['#3a8cff', '#4f9dff', '#67adff', '#7fbcff', '#9acbff', '#b6daff'], far: '#5f86d6', near: '#3c5fb0', stars: false, sun: '#ffe066', sunY: 8, clouds: true },
  dusk:  { bands: ['#1b1450', '#33206b', '#5a2b80', '#8f3a86', '#d2547a', '#ff8a5c'], far: '#4a2a78', near: '#2a1a58', stars: true, sun: '#ffb35c', sunY: 32 },
};
export function phaseFor(h = new Date().getHours()) {
  if (h >= 21 || h < 5) return 'night';
  if (h < 8) return 'dawn';
  if (h < 17) return 'day';
  return 'dusk';
}

export function drawScene(canvas, { level = 1, phase = phaseFor() } = {}) {
  const W = Math.max(200, Math.round((canvas.clientWidth || 400) / 2)), H = 64;
  const k = W / 200; // Positionen skalieren mit der Breite
  canvas.width = W; canvas.height = H;
  const c = canvas.getContext('2d');
  const P = SKIES[phase];
  let seed = 11;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  P.bands.forEach((col, i) => { c.fillStyle = col; c.fillRect(0, i * 7, W, 7); });
  c.fillStyle = P.bands[P.bands.length - 1]; c.fillRect(0, 42, W, H - 42);
  if (P.stars) {
    for (let i = 0; i < 70 * k; i++) {
      const x = Math.floor(rnd() * W), y = Math.floor(rnd() * 34);
      const r = rnd();
      c.fillStyle = r > 0.9 ? '#ffd23f' : r > 0.8 ? '#7fe3ff' : '#ecebff';
      c.fillRect(x, y, 1, 1);
      if (r > 0.96) { c.fillRect(x - 1, y, 3, 1); c.fillRect(x, y - 1, 1, 3); }
    }
  } else { for (let i = 0; i < 70; i++) { rnd(); rnd(); rnd(); } }
  if (P.moon) {
    const mx = Math.round(134 * k);
    c.fillStyle = '#fff1b8'; c.fillRect(mx, 8, 8, 8); c.fillRect(mx - 1, 9, 10, 6); c.fillRect(mx + 1, 7, 6, 10);
    c.fillStyle = P.bands[1]; c.fillRect(mx + 4, 7, 5, 6); c.fillRect(mx + 3, 8, 6, 4);
  }
  if (P.sun) {
    const sx = Math.round(132 * k);
    c.fillStyle = P.sun; c.fillRect(sx, P.sunY, 10, 10); c.fillRect(sx - 2, P.sunY + 2, 14, 6); c.fillRect(sx + 2, P.sunY - 2, 6, 14);
  }
  if (P.clouds) {
    c.fillStyle = '#ffffff';
    [[150, 26], [158, 6], [124, 30]].map(([x, y]) => [Math.round(x * k), y]).forEach(([x, y]) => { c.fillRect(x, y + 2, 20, 4); c.fillRect(x + 4, y, 10, 8); c.fillRect(x + 12, y + 1, 6, 6); });
  }
  const ridge = (base, amp, col, step) => {
    c.fillStyle = col;
    let y = base;
    for (let x = 0; x < W; x += step) {
      y += Math.round((rnd() - 0.5) * amp);
      y = Math.max(base - amp, Math.min(base + 3, y));
      c.fillRect(x, y, step, H - y);
    }
  };
  ridge(38, 10, P.far, 5);
  ridge(46, 6, P.near, 3);
  // Bäume
  const tree = (x, base, col) => {
    c.fillStyle = col;
    c.fillRect(x + 2, base - 8, 1, 2); c.fillRect(x + 1, base - 6, 3, 2); c.fillRect(x, base - 4, 5, 2); c.fillRect(x + 2, base - 2, 1, 2);
  };
  [8, 22, 27, 61, 96, 104, 140, 185].forEach((x) => { for (let r = 0; r < k; r++) tree(Math.round(x + r * 200), 53, '#0f0c30'); });
  // Boden (dunkel, damit Text lesbar bleibt)
  c.fillStyle = '#0d0b24'; c.fillRect(0, 53, W, H - 53);
  c.fillStyle = '#2b9d6a';
  for (let x = 0; x < W; x += 2) if (rnd() > 0.35) c.fillRect(x, 53, 1, 1);
  // Fahnen: eine pro 5 Level
  const flags = Math.min(10, Math.floor(level / 5));
  for (let i = 0; i < flags; i++) {
    const x = Math.round(120 * k) + i * 7;
    c.fillStyle = '#ecebff'; c.fillRect(x, 45, 1, 8);
    c.fillStyle = i % 2 ? '#4ef0a0' : '#ffd23f'; c.fillRect(x + 1, 45, 4, 3);
  }
}

// ---------- Held: wächst mit dem Level ----------
const HERO = `
................
......hhhh......
.....hhhhhh.....
.....ssssss.....
.....sesses.....
.....ssssss.....
......ssss......
....tttttttt....
...sttttttttS...
...s.tttttt.S...
.....tbbbbt.....
.....pppppp.....
.....pp..pp.....
.....pp..pp.....
....kkk..kkk....
................`;
const CAPE = `
................
................
................
................
................
................
................
................
....r......r....
....r......r....
...rr......rr...
...rr......rr...
................
................
................
................`;
const SWORD = `
.............w..
.............w..
.............w..
.............w..
.............w..
.............w..
............yyy.
.............y..
................
................
................
................
................
................
................
................`;
const HELM = `
................
.....gggggg.....
....gggggggg....
.....g....g.....
................
................
................
................
................
................
................
................
................
................
................
................`;
const CROWN = `
.....y.yy.y.....
.....yyyyyy.....
................
................
................
................
................
................
................
................
................
................
................
................
................
................`;
const HERO_PAL = {
  h: '#5a3a2a', s: '#ffd0a6', S: '#ffd0a6', e: '#1b1540', t: '#8f7bff', b: '#ffd23f', p: '#3b3a7a', k: '#1b1540',
  r: '#ff5d8f', w: '#e6ecff', y: '#ffd23f', g: '#c7cbe8',
};
function paint(c, map, pal) {
  map.trim().split('\n').forEach((row, y) => {
    [...row.trim()].forEach((ch, x) => { if (pal[ch]) { c.fillStyle = pal[ch]; c.fillRect(x, y, 1, 1); } });
  });
}
export function drawHero(canvas, level = 1) {
  canvas.width = 16; canvas.height = 16;
  const c = canvas.getContext('2d');
  c.clearRect(0, 0, 16, 16);
  const pal = { ...HERO_PAL };
  if (level >= 8) pal.t = '#4ef0a0';
  if (level >= 12) pal.t = '#ff5d8f';
  if (level >= 5) paint(c, CAPE, pal);
  paint(c, HERO, pal);
  if (level >= 3) paint(c, SWORD, pal);
  if (level >= 12) paint(c, CROWN, pal);
  else if (level >= 8) paint(c, HELM, pal);
}

export function heroTitleGear(level) {
  if (level >= 12) return 'mit Krone';
  if (level >= 8) return 'mit Helm';
  if (level >= 5) return 'mit Umhang';
  if (level >= 3) return 'mit Schwert';
  return '';
}
