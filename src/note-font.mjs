// note-font.mjs -- the ending's note, drawn at build time in a small proportional pixel face.
//
// THE FACE is the user's own, from GMC64's scene-maker (its 'sm' font, SM_GLYPHS in scene-maker.html,
// copied verbatim 2026-11-18): 5 pixels tall, capitals, each glyph its own width. GMC64 draws it in
// multicolor's double-wide pixels; here it is 1 HI-RES pixel per dot, half that width. The user chose
// that over 2x2 by eye in VICE's CRT emulation, PAL and NTSC ("like someone whispering you a secret";
// the 2x2 read "like a large-type book"), in grey 3.
//
// 2026-11-21, on a REAL C64 and CRT: at one hi-res pixel per dot it is illegible -- a single grey hi-res
// pixel is finer than a CRT resolves, so the strokes smear (it read well in VICE). So each dot is SX pixels
// wide and SY tall: 2 x 1 is GMC64's own rendering, double-wide pixels, and the line pitch grows with SY.
//
// renderNote(lines, { sx, sy }) -> { chars, screen }: the 320x200 picture cut into 8x8 cells, as a charset
// (code 0 is the blank cell) and a 40x25 screen of codes. Rows are '#'/'.' joined by '/'.
const GLYPHS = {
  'A': ".#./#.#/###/#.#/#.#", 'B': "##./#.#/##./#.#/##.", 'C': ".#/#./#./#./.#",
  'D': "##./#.#/#.#/#.#/##.", 'E': "##/#./##/#./##", 'F': "##/#./##/#./#.",
  'G': ".##/#../#.#/#.#/.##", 'H': "#.#/#.#/###/#.#/#.#", 'I': "#/#/#/#/#",
  'J': ".#/.#/.#/.#/#.", 'K': "#.#/##./##./#.#/#.#", 'L': "#./#./#./#./##",
  'M': "#...#/##.##/#.#.#/#...#/#...#", 'N': "#..#/##.#/#.##/#..#/#..#",
  'O': ".#./#.#/#.#/#.#/.#.", 'P': "##./#.#/###/#../#..", 'Q': ".#./#.#/#.#/#.#/.##",
  'R': "##./#.#/##./##./#.#", 'S': ".##/#../.#./..#/##.", 'T': "###/.#./.#./.#./.#.",
  'U': "#.#/#.#/#.#/#.#/###", 'V': "#.#/#.#/#.#/#.#/.#.", 'W': "#...#/#...#/#.#.#/#.#.#/##.##",
  'X': "#.#/#.#/.#./#.#/#.#", 'Y': "#.#/#.#/.#./.#./.#.", 'Z': "###/..#/.#./#../###",
  '0': "###/#.#/#.#/#.#/###", '1': "#/#/#/#/#", '2': "##/.#/##/#./##", '3': "##/.#/##/.#/##",
  '4': "#.#/#.#/###/..#/..#", '5': "##/#./##/.#/##", '6': "###/#../###/#.#/###",
  '7': "##/.#/.#/.#/.#", '8': "###/#.#/###/#.#/###", '9': "###/#.#/###/..#/###",
  '-': "../../##/../..", '.': "././././#", ',': "./././#/#", '!': "#/#/#/./#",
  '?': "###/..#/.##/.../.#.", ':': "./#/./#/.", "'": "#/#/././.", '/': "....#/...#./..#../.#.../#....",   // a full diagonal, as '%' has: NOT GMC64's (2026-12-03, the user)
  '[': "##/#./#./#./##", ']': "##/.#/.#/.#/##", '+': ".../.#./###/.#./...",
  '*': "#.#/.#./#.#/.../...", '(': ".#/#./#./#./.#", ')': "#./.#/.#/.#/#.",
  // '<' and '>' are NOT GMC64's: full height (2026-12-01, the boot quote's "TURN=<>"; GMC64's were
  // 2 wide and 3 tall: "../.#/#./.#/.." and "../#./.#/#./..")
  '<': "..#/.#./#../.#./..#", '>': "#../.#./..#/.#./#..", '|': "#/#/#/#/#", '=': "../##/../##/..",
  '_': ".../.../.../.../###", '^': ".../.#./#.#/.../...",
  // NOT GMC64's: added 2026-12-01 for the ending note's "100% COMPLETED" (ending-src.mjs) -- a slash
  // with a dot in each corner, 5 wide (2026-12-03, the user's pick of 3, 4 and 5 wide): at 3 wide the same
  // shape "looks a *little* like a swastika" (the user), and with two corner dots less than a percent sign
  '%': "#...#/...#./..#../.#.../#...#"
};
const SPACE = 3, GAP = 1, LINE = 8;              // a space's advance, letter spacing, line pitch (GMC64's)

const glyph = c => { const g = GLYPHS[c]; if (!g) throw new Error(`the note font has no '${c}'`); return g.split('/'); };
const advance = c => c === ' ' ? SPACE : glyph(c)[0].length + GAP;
export const lineWidth = s => [...s].reduce((w, c) => w + advance(c), 0) - GAP;   // in DOTS

// lines: the text, one string per 8-pixel line ('' = a blank line), in capitals. Each line is
// centred across the screen, the block centred down it.
// top: the first line's pixel row; by default the lines are centred on the screen (the ending's
// note). The boot's instructions page (make-quote.mjs) sets its own.
// share: each line starts at whichever of the four 2-pixel phases of a cell, within 4 pixels of
// centre, needs the fewest glyphs not already made by the lines above it -- the same letters then
// fall on the same glyphs. For a charset that cannot afford one per letter-and-phase (the boot's
// instructions, 2026-12-03: 89 glyphs centred, 64 shared, 76 free). Rounding the advances to cells
// instead (58) opened gaps inside words ("AC TION"); this moves whole lines and keeps the face.
export function renderNote(lines, { sx = 1, sy = 1, top = null, share = false } = {}) {
  if (![1, 2, 3].includes(sx) || ![1, 2, 3].includes(sy)) throw new Error(`the note's scale: ${sx} x ${sy}, each 1-3`);
  const W = 320, H = 200, px = new Uint8Array(W * H), LP = LINE * sy;
  top ??= Math.round((H - lines.length * LP) / 2);
  if (top < 0 || top + lines.length * LP > H) throw new Error(`the note's ${lines.length} lines from row ${top} run off the screen`);
  // one line's dots into `into` at pixel row y0, from x; returns the keys of the cells it covers
  const draw = (ln, x, into, y0) => {
    for (const c of ln) {
      if (c !== ' ') glyph(c).forEach((row, y) => [...row].forEach((p, k) => { if (p === '#')
        for (let dy = 0; dy < sy; dy++) for (let dx = 0; dx < sx; dx++) into[(y0 + y * sy + dy) * W + x + k * sx + dx] = 1; }));
      x += advance(c) * sx;
    }
  };
  const cellKeys = (buf, y0, rows) => {
    const keys = [];
    for (let cy = 0; cy < rows; cy++) for (let cx = 0; cx < 40; cx++) {
      let k = ''; for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) k += buf[(y0 + cy * 8 + y) * W + cx * 8 + x];
      if (k.includes('1')) keys.push(k);
    }
    return keys;
  };
  const seen = new Set();
  lines.forEach((ln, i) => {
    const w = lineWidth(ln) * sx;
    if (w > W) throw new Error(`the note: '${ln}' is ${w} pixels, wider than the screen`);
    let x = Math.round((W - w) / 2 / sx) * sx;     // (on the dot grid: GMC64's double-wide pixels start on even x)
    if (share && ln) {
      if (sx !== 2 || (top + i * LP) % 8 || LP !== 8) throw new Error('share: 2-wide dots, lines on character rows');
      let best = null;
      for (const d of [0, -2, 2, -4]) {            // (nearest centre first: a tie keeps the nearer)
        if (x + d < 0 || x + d + w > W) continue;
        const buf = new Uint8Array(W * 8); draw(ln, x + d, buf, 0);
        const fresh = cellKeys(buf, 0, 1).filter(k => !seen.has(k)).length;
        if (!best || fresh < best.fresh) best = { d, fresh, buf };
      }
      x += best.d;
      cellKeys(best.buf, 0, 1).forEach(k => seen.add(k));
    }
    draw(ln, x, px, top + i * LP);
  });
  const codes = new Map([['0'.repeat(16), 0]]), chars = [0, 0, 0, 0, 0, 0, 0, 0], screen = [];
  for (let cy = 0; cy < 25; cy++) for (let cx = 0; cx < 40; cx++) {
    const cell = [];
    for (let y = 0; y < 8; y++) { let b = 0; for (let x = 0; x < 8; x++) b = b << 1 | px[(cy * 8 + y) * W + cx * 8 + x]; cell.push(b); }
    const key = cell.map(b => b.toString(16).padStart(2, '0')).join('');
    if (!codes.has(key)) { codes.set(key, codes.size); chars.push(...cell); }
    screen.push(codes.get(key));
  }
  if (codes.size > 256) throw new Error(`the note needs ${codes.size} cells; a charset holds 256`);
  return { chars, screen, px };
}
