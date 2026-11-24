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
  '?': "###/..#/.##/.../.#.", ':': "./#/./#/.", "'": "#/#/././.", '/': ".#/.#/##/#./#.",
  '[': "##/#./#./#./##", ']': "##/.#/.#/.#/##", '+': ".../.#./###/.#./...",
  '*': "#.#/.#./#.#/.../...", '(': ".#/#./#./#./.#", ')': "#./.#/.#/.#/#.",
  '<': "../.#/#./.#/..", '>': "../#./.#/#./..", '|': "#/#/#/#/#", '=': "../##/../##/..",
  '_': ".../.../.../.../###", '^': ".../.#./#.#/.../..."
};
const SPACE = 3, GAP = 1, LINE = 8;              // a space's advance, letter spacing, line pitch (GMC64's)

const glyph = c => { const g = GLYPHS[c]; if (!g) throw new Error(`the note font has no '${c}'`); return g.split('/'); };
const advance = c => c === ' ' ? SPACE : glyph(c)[0].length + GAP;
export const lineWidth = s => [...s].reduce((w, c) => w + advance(c), 0) - GAP;   // in DOTS

// lines: the text, one string per 8-pixel line ('' = a blank line), in capitals. Each line is
// centred across the screen, the block centred down it.
export function renderNote(lines, { sx = 1, sy = 1 } = {}) {
  if (![1, 2, 3].includes(sx) || ![1, 2, 3].includes(sy)) throw new Error(`the note's scale: ${sx} x ${sy}, each 1-3`);
  const W = 320, H = 200, px = new Uint8Array(W * H), LP = LINE * sy;
  const top = Math.round((H - lines.length * LP) / 2);
  lines.forEach((ln, i) => {
    const w = lineWidth(ln) * sx;
    if (w > W) throw new Error(`the note: '${ln}' is ${w} pixels, wider than the screen`);
    let x = Math.round((W - w) / 2 / sx) * sx;     // (on the dot grid: GMC64's double-wide pixels start on even x)
    for (const c of ln) {
      if (c !== ' ') glyph(c).forEach((row, y) => [...row].forEach((p, k) => { if (p === '#')
        for (let dy = 0; dy < sy; dy++) for (let dx = 0; dx < sx; dx++) px[(top + i * LP + y * sy + dy) * W + x + k * sx + dx] = 1; }));
      x += advance(c) * sx;
    }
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
