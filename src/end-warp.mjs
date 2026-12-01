// end-warp.mjs -- THE WIND IN THE LEAVES: the ending's canopy sways as a field, the way lest-js's
// tree does (src/render/tree.js there), done at the C64's own resolution.
//
// WHY THIS AND NOT TURNS. Until 2026-11-30 the leaves were 2x2 squares and 3x3 rings that rotated a
// quarter turn and stayed (see tools/endscene.mjs for how that was arrived at). The user, comparing
// with the JS port's warp: "the movement we currently have on the c64 is a bit lackluster". Mock-ups
// (a simulation on this very picture, side by side) settled it: a smooth DISPLACEMENT FIELD over the
// canopy, quantised to the C64. It is not the strip that slid and came back, which the user turned
// down long ago: that was one shape moving as a shape; this is the whole canopy moving as clumps.
//
// ONE SHIFT PER CHARACTER CELL, APPLIED ALL AT ONCE (2026-11-30). The first build shifted each BYTE
// (4 pixels by 1 row), swept across the canopy over 4-5 frames and drawn as it went. Seen in VICE
// (the user): "the way it draws the sweep direct to the screen makes it look very much like a screen
// redraw and not a gust of wind" -- so the cell version of the mock-ups instead, and every UPDATE is
// worked out whole before any of it is drawn (see the sweep below).
//
// THE FIELD. NODES one every 8 pixels across (21) and one a cell row down, at the cells' centres. Each
// node sways on its own phase at its own rate (one of 8 rates, 0.55 Hz x 0.75-1.35, down 1.3x that),
// so clumps never move in step; its STRENGTH is its node column's, which eases (1/16 a tick, as the
// JS's 0.06) toward the calm sway plus the gust's soft bell; in a gust the leaves also LEAN downwind.
// A cell's shift is 3/4 + 1/4 of its two node columns (a cell centre sits a quarter of the way from
// one), ROUNDED to whole pixels: -3..3 across, -2..2 down. The JS's amplitudes are under one C64
// pixel -- smooth there only by sampling between pixels -- so here the strength is whole pixels at a
// gust's centre (ENDWARP, 1.3: the user's "less dramatic" of the mock-ups' 2.0); the JS's fine flutter
// (a fifth of a C64 pixel) is dropped; and the calm sway rounds to nothing, so between gusts the tree
// is still.
//
// NOTHING WEARS AND NO COLOUR IS INVENTED. Every byte is rebuilt from ORIG, a pristine copy of the
// canopy, never from the picture as it is. A pixel moves only if it is LEAF in both places -- where it
// comes from and where it lands; trunk, sky and racks never move and are never moved onto. Leaf is
// decided per pixel at run time with no colour lookup, because the build RENUMBERS each canopy cell's
// colours (a cell's four codes can be assigned in any order): in every warp cell code 1 is green,
// code 2 light green, code 0 the black ground -- the leaf codes -- and code 3 its fourth colour, which
// never moves. So a leaf pixel's two bits mean the same in every warp cell and can be carried across
// cell edges as bits. A cell without both greens is not a warp cell; in ORIG it is all code 3, so
// nothing is ever taken from it.
//
// THE SWEEP. An update is three phases, each in short STEPS that run each frame from the end of the
// tick until a raster DEADLINE, then stop where they are and go on next frame -- so the sound and the
// lights never miss a frame:
//   1. NODES: each node column's 14 sways (a step a column)
//   2. CELLS: each byte column's new shifts, into NEW -- nothing drawn (a step a column)
//   3. APPLY: every cell whose NEW differs from what it shows -- listed by phase 2 -- redrawn (a step
//      a cell) in RANDOM order, as the dissolve draws its pixels: an apply that spans frames shows no
//      order at all. (A column order, even scattered by a stride, read as "ordered sweeps of redraws
//      moving across the screen": the user, 2026-11-30.)
// In calm, with every cell back as painted, an update is not even begun: a check a frame.
//
// MEMORY. The 13K the turning leaves' sites and rings held ($1000-$43ff) now holds ORIG, the node
// table, the per-cell state and this code; the tables that are only arithmetic are made in tPrep, in
// the $9000 RAM, and at the cut, in the quote's dead screen.

// amp: pixels at a gust's centre. bell: the gust's width, its exp(-(d/bell)^2) in C64 pixels -- 11
// since the user's "when it's only impacting about 1/4 or less of the tree, it looks pretty good. But
// when it gets toward 1/2 the tree moving the updates become visible redraw sweeps" (2026-11-30): the
// JS's own, 300 photo px, is 33 here, and moved half the canopy at once.
export const WARP_DEF = { amp: 1.3, bell: 11 };

// ---- where it lives ----
export const W_ORIG = 0x1000;       // ORIG: rows 0-127 of the picture, bitmap layout (5120 bytes)
const W_NT = 0x2400;                // each node: phase across, its rate, phase down, its rate (21 columns x 16 x 4)
const W_BC = 0x2a00;                // BC: each cell's shift as shown, $fe not a leaf cell (40 x 16, column-major)
const W_NEW = 0x2c80;               // NEW: each cell's shift as the update in hand has worked it out
const W_LC = 0x2f00, W_LR = 0x3000;   // THE APPLY LIST: the update's changed cells, column and row (255 at most)
export const W_CODE = 0x3100;       // the code and its static tables, to SRC
export const W_RAM = [               // the $9000 RAM: [from, to, what]
  [0x9500, 0x9b00, "the sway's shift tables"], [0x9b00, 0x9c00, "the sway's leaf masks"],
  [0x9c00, 0x9d50, "the sway's nodes (across)"], [0x9e00, 0x9f50, "the sway's nodes (down)"],
  [0x9f50, 0x9fa8, "the sway's state"],
];
// THE ROUNDING TABLES live in the END QUOTE'S SCREEN ($c800-$c9ff, IEND's Q_SCR), dead once the cut
// has switched the VIC to the tree -- so they are made at the cut (wCut, from tStart), not in tPrep,
// while the quote is still up.
export const W_LATE = [0xc800, 0xca00];
const W_CX = 0xc800, W_CY = 0xc900;
const W_SH = 0x9500, W_NC3 = 0x9b00, W_NUX = 0x9c00, W_NUY = 0x9e00;
const W_AMP = 0x9f50, W_G = 0x9f70, W_NST = 0x9f90;   // AMP and NST: 21 node columns; G: G1L, G1H, G2L, G2H (8 each)

const NNC = 21;                     // node columns (x = 8i)
const ROW0 = 1, ROW1 = 14;          // the cell rows that may sway (the canopy; JS: nothing below its skirt)
const Z = 3 | (2 << 3);             // the shift code for "no shift": (dx + 3) | (dy + 2) << 3
// THE DEADLINE: no step begins once the raster is past this line (and before 250, where the next
// frame's tick begins). A step that runs past 250 costs a whole frame (the frame loop must SEE line
// 250), so the margin is the longest step -- a node column, ~1,600 cycles; a cell redrawn, ~900 --
// plus the badlines among them. endcheck counts the frames: 218 lost 2-3 a gust with the byte version.
const WDL = 206;

const hx = (n, w = 2) => '$' + n.toString(16).padStart(w, '0');
const rows = (a, n = 32) => { const o = []; for (let i = 0; i < a.length; i += n) o.push(`        !byte ${a.slice(i, i + n).map(v => hx(v & 255)).join(',')}`); return o.join('\n'); };

// ---- BUILD TIME: which cells sway, the renumbered picture, ORIG and the tables ----
// scene: end-scene.json; canopy: { labels, nb } -- art/tree/regions.json's labels and nobrown.json's
// mask (320 x 200), the same canopy test tools/endscene.mjs makes leaf sites from.
export function warpScene(scene, canopy, { amp = WARP_DEF.amp, bell = WARP_DEF.bell } = {}) {
  const { bg } = scene, bm = [...scene.bm], scr = [...scene.scr], col = [...scene.col];
  const byteOf = (x, y) => (y >> 3) * 320 + (x >> 2) * 8 + (y & 7);
  const codeAt = (x, y) => (scene.bm[byteOf(x, y)] >> (6 - 2 * (x & 3))) & 3;
  const colsOf = c => [bg, scene.scr[c] >> 4, scene.scr[c] & 15, scene.col[c] & 15];
  const LEAF = new Set([0, 5, 13]);
  const inCanopy = (x, y) => { const k = y * 320 + 2 * x, l = canopy.labels[k] | canopy.labels[k + 1];
    return ((l & 1) && l !== 2) || (canopy.nb ? canopy.nb[k] | canopy.nb[k + 1] : 0); };
  // a light must never sway: its on/off bytes are written as painted
  const lightCells = new Set(scene.lights.flatMap(l => l.bytes.map(b => Math.floor(b.o / 320) * 40 + ((b.o % 320) >> 3))));
  const warp = new Set();
  for (let R = ROW0; R <= ROW1; R++) for (let c = 0; c < 40; c++) {
    const cell = R * 40 + c, C = colsOf(cell);
    if (lightCells.has(cell) || !C.slice(1).includes(5) || !C.slice(1).includes(13)) continue;
    let leaf = false;
    for (let y = R * 8; y < R * 8 + 8 && !leaf; y++) for (let x = c * 4; x < c * 4 + 4; x++)
      if (inCanopy(x, y) && LEAF.has(C[codeAt(x, y)])) { leaf = true; break; }
    if (!leaf) continue;
    warp.add(cell);
    // RENUMBER: green -> 1, light green -> 2, the fourth colour -> 3 (black stays 0)
    const p1 = 1 + C.slice(1).indexOf(5), p2 = 1 + C.slice(1).indexOf(13), p3 = [1, 2, 3].find(p => p !== p1 && p !== p2);
    const to = []; to[0] = 0; to[p1] = 1; to[p2] = 2; to[p3] = 3;
    for (let r = 0; r < 8; r++) { const a = R * 320 + c * 8 + r, b = scene.bm[a];
      bm[a] = (to[b >> 6 & 3] << 6) | (to[b >> 4 & 3] << 4) | (to[b >> 2 & 3] << 2) | to[b & 3]; }
    scr[cell] = (5 << 4) | 13;
    col[cell] = (scene.col[cell] & 0xf0) | C[p3];
  }
  if (warp.size < 100) throw new Error(`only ${warp.size} cells of canopy sway -- are regions.json and the picture from the same render?`);
  // ORIG: the warp cells as renumbered, everything else all code 3 (never a source)
  const orig = Array(5120).fill(0xff);
  for (const cell of warp) { const R = Math.floor(cell / 40), c = cell % 40;
    for (let r = 0; r < 8; r++) orig[R * 320 + c * 8 + r] = bm[R * 320 + c * 8 + r]; }
  const bcode = Array(640).fill(0xfe);   // column-major: c*16 + R
  for (const cell of warp) bcode[(cell % 40) * 16 + Math.floor(cell / 40)] = Z;
  const rmin = Array(40).fill(0), rmax = Array(40).fill(0);
  for (let c = 0; c < 40; c++) { const rs = [...warp].filter(w => w % 40 === c).map(w => Math.floor(w / 40));
    if (rs.length) { rmin[c] = Math.min(...rs); rmax[c] = Math.max(...rs); } }
  const used = rmin.map((r, c) => r ? c : -1).filter(c => c >= 0);
  const CMIN = Math.min(...used), CMAX = Math.max(...used);
  if (CMIN < 1 || CMAX > 38) throw new Error(`the canopy reaches column ${CMIN < 1 ? CMIN : CMAX}: a byte's source may lie one column beyond it`);

  // ---- the field's numbers. Units: 1/32 of a pixel; a node's value is stored offset binary (+128) ----
  const S = 1.15;                   // calm (0.15) + the bell's peak (1): a level-15 node column, in units of amp
  const pxOf = L => amp * S * L / 15;
  const LEANT = [...Array(16)].map((_, L) => Math.round(32 * 0.7 * Math.max(0, pxOf(L) - amp * 0.15)));
  const AS = [...Array(16)].flatMap((_, L) => [...Array(32)].map((_, p) => Math.round(32 * pxOf(L) * Math.sin(2 * Math.PI * p / 32))));
  const DYL = [...Array(16)].map((_, L) => Math.round(L * 0.6));   // down: 0.6 of across (the mock-ups', from the JS's 0.45 x its own scale)
  const top = Math.max(...AS) + Math.max(...LEANT);
  if (top > 120) throw new Error(`WARP_AMP ${amp}: a node's sway reaches ${top}/32 px; offset binary holds 127`);
  const rnd0 = v => Math.round(v / 32);
  const CX = [...Array(256)].map((_, u) => Math.max(-3, Math.min(3, rnd0(u - 128))) + 3);
  const CY = [...Array(256)].map((_, u) => (Math.max(-2, Math.min(2, rnd0(u - 128))) + 2) << 3);
  // wCut makes these at run time as ((u + 16) >> 5) - 4, clamped: the same, or the field rounds wrong
  CX.forEach((v, u) => { const t = (u + 16) >> 5; if (v !== Math.max(-3, Math.min(3, t - 4)) + 3 || CY[u] !== (Math.max(-2, Math.min(2, t - 4)) + 2) << 3)
    throw new Error(`wCut's rounding differs from warpScene's at u = ${u}`); });
  // LMIN: the weakest level whose sway can round to a pixel. A node column below it is taken as still;
  // with every node column below it and every cell as painted, no update is begun at all.
  const LMIN = [...Array(16).keys()].find(L => 32 * pxOf(L) + LEANT[L] >= 16) ?? 15;
  // the bell: a node column d cells from the gust's centre wants calm + exp(-(4d/bell)^2), as a level
  // x 16 (AMP is 4.4 fixed point)
  const WANT = [...Array(64)].map((_, d) => Math.min(255, Math.round(16 * 15 * (0.15 + Math.exp(-((4 * d / bell) ** 2))) / S)));
  const CALMW = Math.round(16 * 15 * 0.15 / S);
  if (CALMW >> 4 >= LMIN) throw new Error('the calm sway would round to a pixel: calm is meant to be still');
  // the rates: 0.55 Hz x 0.75..1.35, as 8.8 phase (256 a cycle) a tick; down 1.3x
  const rate = k => 256 * 256 * 0.55 * (0.75 + 0.6 * k / 7) / 60;
  const R1 = [...Array(8)].map((_, k) => Math.round(rate(k))), R2 = R1.map(r => Math.round(r * 1.3));
  // each node's phases and rates (NT: column-major, 16 rows of 4 bytes a column): seeded, so a
  // rebuild is the same tree
  let seed = 4242; const r8 = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) >> 16 & 255;
  const NT = [...Array(NNC * 16)].flatMap(() => [r8(), r8() & 7, r8(), r8() & 7]);
  // a shift code K's source: KR = the pixel shift within a byte; KIX = where its row deltas start
  const KR = [], KIX = [];
  for (let K = 0; K < 40; K++) { const dx = (K & 7) - 3, dy = (K >> 3) - 2, q = dx < 0 ? -1 : 0;
    KR.push(dx - 4 * q); KIX.push((q ? 40 : 0) + (dy + 2) * 8); }
  // the row delta: from the target byte's row-0 address to the source's LEFT byte at row 0 -- so the
  // left byte is (sq),k and the right (sq),k+8. Down a row is +1 in a cell, +320-7 across a cell edge.
  const RDL = [];
  for (const qs of [0, 1]) for (let dy = -2; dy <= 2; dy++) for (let k = 0; k < 8; k++) {
    const m = k - dy; RDL.push(-dy + (m < 0 ? -312 : m > 7 ? 312 : 0) + (qs ? 8 : 0) - 8); }
  const ROFF = [...Array(16)].map((_, R) => R * 320);
  return { bm, scr, col, orig, bcode, rmin, rmax, CMIN, CMAX, LMIN, CALMW, AS, LEANT, DYL, CX, CY, WANT, R1, R2, NT, KR, KIX, RDL, ROFF, cells: warp.size };
}

// ---- RUN TIME: the 6502 ----
// zero page $60-$7f (ITRE's own runs to $5f; the generator's $40-$54)
export const warpZp = `
wph     = $60               ; THE UPDATE: its phase (0 none in hand, 1 nodes, 2 cells, 3 apply)...
wi      = $61               ;   ...the node column or byte column it is at...
wR      = $62               ; the cell being redrawn: its row (wc its column)
wswn    = $63               ; updates done (and $64): a test reads it
po      = $65               ; this cell in ORIG (and $66)...
ps      = $67               ;   ...in SRC (and $68)...
pd      = $69               ;   ...and in DSP (and $6a)
sq      = $6b               ; a source row's left byte (and $6c)
pbc     = $6d               ; this column's BC (and $6e)...
pnw     = $6f               ;   ...and its NEW (and $70)
wc      = $71               ; the byte column in hand
wxl     = $72               ; it x 8 (and wxh)
wxh     = $73
asb     = $74               ; wNode: the column's sine row, across (and $75)...
asy     = $76               ;   ...and down (and $77)
pnt     = $78               ;   its NT (and $79)
bias    = $7a               ;   128 + the lean
rr      = $7b               ; wDraw: the shift within a byte
wv      = $7c               ;   the moved byte
wt      = $7d               ;   the target's own
wm      = $7e               ;   pixels leaf in both
wk      = $7f               ;   the row (wCell: the shift)
wn      = $80               ; THE APPLY LIST: cells in it
wmk     = $81               ;   the mask a random pick is taken under (the list's size, rounded up to 2^n - 1)
wj      = $82               ;   the pick
`;

export function warpCode(W, { SRC, DSP }) {
  const G1L = W_G, G1H = W_G + 8, G2L = W_G + 16, G2H = W_G + 24;
  const AS0 = W_CODE;               // wAS is emitted first, so each level's row is W_CODE + L*32
  return `
; ======== THE WIND IN THE LEAVES (src/end-warp.mjs) ========
wAS:                        ; each level's sine row: 32 phases, in 1/32 px (wASL/wASH point here)
${rows(W.AS)}
G1L     = ${hx(G1L, 4)}             ; each rate's clock, 8.8 (across)...
G1H     = ${hx(G1H, 4)}
G2L     = ${hx(G2L, 4)}             ;   ...and down
G2H     = ${hx(G2H, 4)}
AMP     = ${hx(W_AMP, 4)}             ; each node column's strength, 4.4 (level 0-15)
NST     = ${hx(W_NST, 4)}             ; each node column, this update: 1 = still (every sway 128), so its cells may skip
NUX     = ${hx(W_NUX, 4)}             ; every node's sway (column-major, 16 a column), across...
NUY     = ${hx(W_NUY, 4)}             ;   ...and down
NC3     = ${hx(W_NC3, 4)}             ; a byte's pixels that are NOT code 3 (the leaf codes), as a mask
LC      = ${hx(W_LC, 4)}             ; the apply list: each changed cell's column...
LR      = ${hx(W_LR, 4)}             ;   ...and row
wCX     = ${hx(W_CX, 4)}             ; a field value (offset binary, 1/32 px) -> its shift across, rounded: 0-6 (-3..3)
wCY     = ${hx(W_CY, 4)}             ;   ...and down: (0-4) << 3 (-2..2)

; ---- wCut (tStart, after the cut): the rounding tables, into the quote's dead screen ----
; round(v/32) for v = u - 128 is ((u + 16) >> 5) - 4 (Math.round's halves, both signs: warpScene
; checks its CX/CY against this), clamped.
wCut:   ldx #$00
wcu:    txa
        clc
        adc #$10
        ror                 ; the 9th bit back in: (u + 16) >> 1...
        lsr
        lsr
        lsr
        lsr                 ; ...>> 5: 0-8
        tay
        lda wCXc,y
        sta wCX,x
        lda wCYc,y
        sta wCY,x
        inx
        bne wcu
        rts
wCXc:   !byte ${[...Array(9)].map((_, t) => Math.max(-3, Math.min(3, t - 4)) + 3).join(',')}
wCYc:   !byte ${[...Array(9)].map((_, t) => (Math.max(-2, Math.min(2, t - 4)) + 2) << 3).join(',')}

; ---- wPrep (tPrep): the shift tables and leaf masks, and the state ----
wPrep:  ldx #$00
wpr:    txa                 ; SHR_r[b] = b >> 2r, SHL_r[b] = b << (8 - 2r)
        lsr
        lsr
        sta ${hx(W_SH + 0x100, 4)},x
        lsr
        lsr
        sta ${hx(W_SH + 0x300, 4)},x
        lsr
        lsr
        sta ${hx(W_SH + 0x500, 4)},x
        txa
        asl
        asl
        sta ${hx(W_SH + 0x400, 4)},x
        asl
        asl
        sta ${hx(W_SH + 0x200, 4)},x
        asl
        asl
        sta ${hx(W_SH, 4)},x
        stx wt              ; NC3: a pixel is code 3 when both its bits are set
        txa
        lsr
        and wt
        and #$55
        sta wv
        asl
        ora wv
        eor #$ff
        sta NC3,x
        inx
        bne wpr
        ldx #${NNC - 1}
        lda #${W.CALMW}
wp1:    sta AMP,x           ; every node column at the calm sway...
        lda #$00
        sta NST,x           ; ...not yet known still (its first wNode writes its 128s)
        lda #${W.CALMW}
        dex
        bpl wp1
        lda #$00
        ldx #$1f
wp2:    sta G1L,x           ; every clock at 0
        dex
        bpl wp2
        sta wph             ; no update in hand
        sta wswn
        sta wswn+1
        rts

; ---- wTick: every tick, the clocks, and each node column's strength eased toward what it wants ----
wTick:  ldx #$07
wtg:    lda G1L,x
        clc
        adc wR1L,x
        sta G1L,x
        lda G1H,x
        adc wR1H,x
        sta G1H,x
        lda G2L,x
        clc
        adc wR2L,x
        sta G2L,x
        lda G2H,x
        adc wR2H,x
        sta G2H,x
        dex
        bpl wtg
        ldx #${NNC - 1}
wta:    lda #${W.CALMW}     ; calm wants the calm sway...
        ldy gact
        beq wtw
        txa                 ; ...a gust, its bell: d = |node column (cells, +16) - gust (cells, +16)|
        asl
        adc #$10            ; (C clear: x < 128)
        sec
        sbc gxhi
        bcs wtp
        eor #$ff
        adc #$01            ; (C clear: bcs not taken)
wtp:    cmp #$40
        bcs wtc
        tay
        lda wWANT,y
        jmp wtw
wtc:    lda #${W.CALMW}
wtw:    sec                 ; ease: 1/16 of the way, at least 1
        sbc AMP,x
        beq wtn
        bcc wtd
        lsr
        lsr
        lsr
        lsr
        bne wtu
        lda #$01
wtu:    clc
        adc AMP,x
        sta AMP,x
        jmp wtn
wtd:    eor #$ff            ; (C clear) now - want
        adc #$01
        lsr
        lsr
        lsr
        lsr
        bne wtv
        lda #$01
wtv:    sta wt
        lda AMP,x
        sec
        sbc wt
        sta AMP,x
wtn:    dex
        bpl wta
        rts

; ---- wSweep: each frame after the tick, the update's steps until the raster DEADLINE ----
; Only once the picture is whole: the dissolve owns SRC and DSP until then (and no gust comes before).
wSweep: lda ddone
        beq wsx
wsl:    lda $d011           ; the deadline: lines ${WDL}..249 (line 256 up is bit 7 here)
        bmi wsg
        lda $d012
        cmp #${WDL}
        bcc wsg
        cmp #$fa
        bcc wsx
wsg:    lda wph
        bne ws1
        ldx #${NNC - 1}     ; ---- 0: begin an update? Only if some node column can move a pixel... ----
ws0:    lda AMP,x
        cmp #${W.LMIN * 16}
        bcs wbeg
        dex
        bpl ws0
        ldx #${W.CMAX}      ; ...or some cell still shows a shift, and must come back
ws0c:   lda wCACT,x
        bne wbeg
        dex
        cpx #${W.CMIN}
        bcs ws0c
wsx:    rts                 ; all still: nothing until next frame
wbeg:   lda #$01
        sta wph
        lda #$00
        sta wi
        sta wn              ; the list empty
        jmp wsl
ws1:    cmp #$02
        beq ws2
        bcs ws3
        ldx wi              ; ---- 1: NODES, a column a step ----
        jsr wNode
        inc wi
        lda wi
        cmp #${NNC}
        bcc wsl
        lda #$02
        sta wph
        lda #${W.CMIN}
        sta wi
        jmp wsl
ws2:    lda wi              ; ---- 2: CELLS, a column a step ----
        sta wc
        jsr wCells
        inc wi
        lda wi
        cmp #${W.CMAX + 1}
        bcc wsl
        lda #$03
        sta wph
        jmp wsl
ws3:    lda wn              ; ---- 3: APPLY, a cell a step, in random order ----
        bne wa0
        lda #$00            ; ---- the list empty: the update done ----
        sta wph
        inc wswn
        bne wsl
        inc wswn+1
        jmp wsl
wa0:    sec                 ; the mask: (n - 1) with every bit below its top one set
        sbc #$01
        sta wmk
        lsr
        ora wmk
        sta wmk
        lsr
        lsr
        ora wmk
        sta wmk
        lsr
        lsr
        lsr
        lsr
        ora wmk
        sta wmk
war:    jsr rnd             ; a random pick under it, until one is in the list
        and wmk
        cmp wn
        bcs war
        sta wj
        tax
        lda LC,x
        sta wc
        lda LR,x
        sta wR
        dec wn              ; the last in the list takes the pick's place
        ldy wn
        lda LC,y
        sta LC,x
        lda LR,y
        sta LR,x
        jsr wColP
        ldy wR
        lda (pnw),y         ; this cell: now it shows its new shift
        sta (pbc),y
        jsr wCell
        jmp wsl

; ---- wColP: column wc's pointers: x 8 (its bytes), BC and NEW (x 16) ----
wColP:  lda wc
        asl
        asl
        asl
        sta wxl
        lda #$00
        rol
        sta wxh
        lda wxl
        asl
        sta pbc
        sta pnw
        lda wxh
        rol
        tax
        clc
        adc #>${hx(W_BC, 4)}
        sta pbc+1
        lda pnw             ; NEW is BC + ${hx(W_NEW - W_BC, 4)}: not page aligned
        clc
        adc #<${hx(W_NEW - W_BC, 4)}
        sta pnw
        txa
        adc #>${hx(W_NEW, 4)}
        sta pnw+1
        rts

; ---- wNode: node column X's 14 sways, across and down, into NUX/NUY ----
; sway = the column's sine row at (the node's phase + its rate's clock); across, plus the lean.
; A column too weak to move a pixel is taken as still: 128 (offset binary 0) for every node.
wNode:  stx wc              ; (scratch: wc is the CELLS phase's, not in use now)
        txa                 ; out: NUX + i*16 (po) and NUY + i*16 (sq) -- the APPLY's pointers,
        asl                 ;   not in use now
        asl
        asl
        asl
        sta po
        sta sq
        lda #>NUX
        adc #$00            ; (C: the 4th shift's carry -- i*16 runs to 320)
        sta po+1
        clc
        adc #${(W_NUY - W_NUX) >> 8}
        sta sq+1
        lda AMP,x
        lsr
        lsr
        lsr
        lsr
        tay                 ; its level
        cpy #${W.LMIN}
        bcs wnm
        lda NST,x           ; too weak to move a pixel: still -- and already written so?
        bne wnsx
        lda #$01
        sta NST,x
        lda #$80
        ldy #${ROW0}
wns:    sta (po),y
        sta (sq),y
        iny
        cpy #${ROW1 + 1}
        bcc wns
wnsx:   rts
wnm:    lda #$00
        sta NST,x
        lda wASL,y
        sta asb
        lda wASH,y
        sta asb+1
        ldx wDYL,y
        lda wASL,x
        sta asy
        lda wASH,x
        sta asy+1
        lda #$80            ; the lean: with a gust, downwind by LEANT; without, none
        ldx gact
        beq wnb
        ldx gdir
        beq wnw
        clc
        adc wLEANT,y
        jmp wnb
wnw:    sec
        sbc wLEANT,y
wnb:    sta bias
        lda wc              ; its NT: NT + i*64 (i < 64)
        asl
        asl
        asl
        asl
        asl
        asl
        sta pnt
        lda wc
        lsr
        lsr
        clc
        adc #>${hx(W_NT, 4)}
        sta pnt+1
        ldy #${ROW0}
wnj:    sty wk              ; ---- node row Y ----
        tya
        asl
        asl
        tay                 ; its NT entry: phase across, rate, phase down, rate
        iny
        lda (pnt),y
        tax
        dey
        lda (pnt),y
        clc
        adc G1H,x
        lsr
        lsr
        lsr
        sty wt
        tay
        lda (asb),y
        clc
        adc bias
        ldy wk
        sta (po),y
        ldy wt
        iny
        iny
        iny
        lda (pnt),y
        tax
        dey
        lda (pnt),y
        clc
        adc G2H,x
        lsr
        lsr
        lsr
        tay
        lda (asy),y
        clc
        adc #$80
        ldy wk
        sta (sq),y
        iny
        cpy #${ROW1 + 1}
        bcc wnj
        rts

; ---- wCells: byte column wc's new shifts into NEW: 3/4 + 1/4 of its two node columns, rounded ----
; Skipped whole when both its node columns are still and none of its cells shows a shift: then NEW
; is BC (the last apply made it so) and every shift in it is none.
wCells: jsr wColP
        ldx wc
        lda wRMIN,x
        beq wcx             ; no canopy in this column
        lda wCACT,x
        bne wcg
        txa
        lsr
        tax
        lda NST,x
        and NST+1,x
        bne wcx
wcg:    lda wc              ; its node columns: left at NUX/NUY + (c AND $fe)*8, right 16 on
        and #$fe            ;   (po, sq; ps, pd -- the APPLY's pointers, not in use now)
        asl
        asl
        asl
        sta po
        sta sq
        lda #>NUX
        adc #$00            ; (C from the 3rd shift)
        sta po+1
        clc
        adc #${(W_NUY - W_NUX) >> 8}
        sta sq+1
        lda po              ; the right node column: 16 on (an add: i*16 + 16 can carry)
        clc
        adc #$10
        sta ps
        sta pd
        lda po+1
        adc #$00
        sta ps+1
        clc
        adc #${(W_NUY - W_NUX) >> 8}
        sta pd+1
        ldx wc
        lda wRMAX,x
        sta wm
        lda #$00
        sta wt
        ldy wRMIN,x
        lda wc
        lsr
        bcc wce
        jmp wco
wce:    lda (pbc),y
        cmp #$fe
        beq wcen          ; not a leaf cell
        lda (po),y          ; across: avg(near, avg(left, right))
        clc
        adc (ps),y
        ror
        clc
        adc (po),y
        ror
        tax
        lda wCX,x
        sta wv
        lda (sq),y          ; down, the same
        clc
        adc (pd),y
        ror
        clc
        adc (sq),y
        ror
        tax
        lda wCY,x
        ora wv
        sta (pnw),y
        cmp (pbc),y
        beq wces
        ldx wn              ; changed: into the apply list (255 at most -- a cell left out is listed
        cpx #$ff            ;   again by the next update, as its NEW still differs)
        beq wces
        sta wv
        lda wc
        sta LC,x
        tya
        sta LR,x
        inc wn
        lda wv
wces:   cmp #${Z}
        beq wcen
        lda #$01
        sta wt              ; still shifted after this update
wcen:   iny
        cpy wm
        bcc wce
        beq wce
        jmp wcd
wco:    lda (pbc),y
        cmp #$fe
        beq wcon          ; not a leaf cell
        lda (po),y          ; across: avg(near, avg(left, right))
        clc
        adc (ps),y
        ror
        clc
        adc (ps),y
        ror
        tax
        lda wCX,x
        sta wv
        lda (sq),y          ; down, the same
        clc
        adc (pd),y
        ror
        clc
        adc (pd),y
        ror
        tax
        lda wCY,x
        ora wv
        sta (pnw),y
        cmp (pbc),y
        beq wcos
        ldx wn              ; changed: into the apply list (255 at most -- a cell left out is listed
        cpx #$ff            ;   again by the next update, as its NEW still differs)
        beq wcos
        sta wv
        lda wc
        sta LC,x
        tya
        sta LR,x
        inc wn
        lda wv
wcos:   cmp #${Z}
        beq wcon
        lda #$01
        sta wt              ; still shifted after this update
wcon:   iny
        cpy wm
        bcc wco
        beq wco
        jmp wcd
wcd:    ldx wc
        lda wt
        sta wCACT,x
wcx:    rts

; ---- wCell: cell (wc, wR) shows shift A: its 8 rows rebuilt from ORIG ----
wCell:  sta wk
        ldy wR
        lda wROFL,y
        clc
        adc wxl
        sta po
        sta ps
        sta pd
        lda wROFH,y
        adc wxh
        tax
        clc
        adc #>${hx(W_ORIG, 4)}
        sta po+1
        txa
        clc
        adc #>${hx(SRC, 4)}
        sta ps+1
        txa
        clc
        adc #>${hx(DSP, 4)}
        sta pd+1
        ldy #$07
wcr:    lda wk
        jsr wDraw
        dey
        bpl wcr
        rts

; ---- wDraw: row Y of the cell shows shift A. Keeps Y. ----
; The moved byte is built from ORIG: its left source byte shifted left and its right one shifted
; right (r pixels into the byte), or the right one alone when r = 0. Then pixel by pixel, the moved
; pixel only where both it and the target are leaf (not code 3); the target's own everywhere else.
wDraw:  tax
        sty wt
        lda wKR,x
        sta rr
        tya
        ora wKIX,x          ; (one column right if the shift is leftward) + (down + 2) * 8 + row
        tax
        lda po
        clc
        adc wRDLL,x
        sta sq
        lda po+1
        adc wRDLH,x
        sta sq+1            ; the source row's LEFT byte is (sq),row; its right, (sq),row+8
        ldx rr
        bne wd1
        tya
        ora #$08
        tay
        lda (sq),y
        jmp wdm
wd1:    lda wSHLH,x         ; point the two table reads at SHL_r and SHR_r
        sta wdl+2
        lda wSHRH,x
        sta wdr+2
        lda (sq),y
        tax
wdl:    lda ${hx(W_SH, 4)},x         ; SELF-MODIFIED: SHL_r
        sta wv
        tya
        ora #$08
        tay
        lda (sq),y
        tax
wdr:    lda ${hx(W_SH + 0x100, 4)},x         ; SELF-MODIFIED: SHR_r
        ora wv
wdm:    ldy wt
        sta wv              ; the moved byte
        lda (po),y
        sta wm              ; the target as painted
        tax
        lda NC3,x
        ldx wv
        and NC3,x           ; leaf in both
        sta rr
        lda wm
        eor wv
        and rr
        eor wm              ; the moved pixels where leaf in both, the painted ones elsewhere
        sta (ps),y
        sta (pd),y          ; (the dissolve is done: MASK is all ones, DSP = SRC)
        rts

; ---- the static tables ----
wSHLH:  !byte 0,${[1, 2, 3].map(r => hx((W_SH + (r - 1) * 0x200) >> 8)).join(',')}
wSHRH:  !byte 0,${[1, 2, 3].map(r => hx((W_SH + (r - 1) * 0x200 + 0x100) >> 8)).join(',')}
wASL:
${rows([...Array(16)].map((_, L) => (AS0 + L * 32) & 255))}
wASH:
${rows([...Array(16)].map((_, L) => (AS0 + L * 32) >> 8))}
wLEANT:
${rows(W.LEANT)}
wDYL:
${rows(W.DYL)}
wR1L:
${rows(W.R1.map(r => r & 255))}
wR1H:
${rows(W.R1.map(r => r >> 8))}
wR2L:
${rows(W.R2.map(r => r & 255))}
wR2H:
${rows(W.R2.map(r => r >> 8))}
wROFL:
${rows(W.ROFF.map(v => v & 255))}
wROFH:
${rows(W.ROFF.map(v => v >> 8))}
wRMIN:
${rows(W.rmin)}
wRMAX:
${rows(W.rmax)}
wCACT:
${rows(Array(40).fill(0))}
wKR:
${rows(W.KR)}
wKIX:
${rows(W.KIX)}
wRDLL:
${rows(W.RDL.map(v => v & 255))}
wRDLH:
${rows(W.RDL.map(v => (v >> 8) & 255))}
wWANT:
${rows(W.WANT)}
wEnd:
        * = ${hx(W_ORIG, 4)}
${rows(W.orig)}
        * = ${hx(W_NT, 4)}
${rows(W.NT)}
        * = ${hx(W_BC, 4)}
${rows(W.bcode)}
        * = ${hx(W_NEW, 4)}
${rows(W.bcode)}
`;
}
