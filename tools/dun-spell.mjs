// dun-spell.mjs [out.prg] -- a LISTENING TEST (the user, 2026-11-26): level 10's boss track -- its drone
// and its "Dun" chords, as the game plays them -- walked through the CHORD PROGRESSION of the level 5/6/7
// song (Spell's CA in tools/spell-levels.sh) instead of level 10's climb up F harmonic minor.
//   node tools/dun-spell.mjs                 -> build/dun-spell.prg (autostart it in VICE, NTSC)
//
// THREE VERSIONS, keys 1-3, each a step further toward Spell (take 1, the first alone, "doesn't feel like
// it harkens back" -- the user, 2026-11-26):
//   1  LEVEL 10'S VOICING: one Dun a chord, the bass folded into level 10's drone range (F1..E2) and each
//      Dun note the chord tone just above it (close position, as level 10's Ab1/C2 over F1).
//   2  SPELL'S NOTES: the drone plays Spell's bass and the Dun voices Spell's voices 1 and 3 at the pitches
//      written, struck on EVERY move (Spell's inner moves are its tune: F4 -> D4 -> E4 ...). Still level
//      10's Dun envelope, so each strike rings out in 1.5 s.
//   3  SPELL'S MOTION: 2, plus Spell's glides (note~secs slides there, no new strike), and the Dun voices
//      HELD like Spell's pads (sustain 8 instead of 0) until their next note or key-off.
// FROM LEVEL 10, unchanged in all three (src/build-iray.mjs: THE BOSS TRACK, THE DUN, bsSidT, bmTick):
//   voice 1, the drone: a pulse, AD $00 SR $40 (sustain 4, ~25%); every 48 ticks its width swings
//     50% -> 5% -> 50% ($80 in 16ths, -5/+5 a tick) and the low-pass cutoff $48 -> $00 -> $48 (-3/+3)
//     in step; resonance 15, voice 1 alone in the filter, volume 15. The drone is never re-struck.
//   voices 2 and 3, the Dun: a sawtooth pair, AD $0a SR $08 (attack 2 ms, decay 1.47 s to sustain 0), the
//     gate held 88 ticks, then 20 of release (DUN_LEN 108). Version 3: SR $88, no timed release.
// Spell's rows are a tenth of a second (TEMPOT=6: 6 ticks); its voice 2 carries the bass (chord 3's
// key-off leaves the drone on G).
import { writeFileSync } from 'fs';
import { assemble } from '../src/asm6502.mjs';
const OUT = process.argv[2] ?? 'build/dun-spell.prg';
const CLOCK = 1022727;                                       // NTSC, as the game
const F = m => Math.round(440 * 2 ** ((m - 69) / 12) * 16777216 / CLOCK);
const ROW = 6;

// Spell's CA, verbatim from tools/spell-levels.sh
const CA = '40 D3 D2 F4 @15 D4~.5 - - @30 - - E4 / 40 = G2 B3 @20 D3 - - / 20 D4 . E4 / 20 C3 C2 = @15 A3~.5 - - / 40 = F2 C4 @30 A2 - - / 40 Bb2 G2 D4 @15 Bb3~.5 - - / 35 F3 C3 G4 @15 E3~.2 - - / 40 E4~.5 D3~.5 A4~.5 / 45 C#4~.5 A2~.5 = @25 - - A3 / 0 D3 D2 F4';
const PC = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const midi = t => { const m = /^([A-G])(#|b)?(-?\d)/.exec(t); if (!m) throw new Error(`note ${t}`);
  return 12 * (+m[3] + 1) + PC[m[1]] + (m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0); };

// Spell as moves: { t (ticks), v (Spell voice 0-2), m (midi) | off, glide (ticks, 0 = strike) }
const moves = [], chordStarts = [];
let T = 0;
for (const s of CA.split('/').map(x => x.trim())) {
  const tok = s.split(/\s+/), rows = +tok[0];
  if (!rows) break;                                          // the trailing 0-row chord: the loop's way home
  chordStarts.push(T);
  const groups = [[0, tok.slice(1, 4)]];
  for (let i = 4; i < tok.length; i += 4) groups.push([+tok[i].slice(1), tok.slice(i + 1, i + 4)]);
  for (const [r, g] of groups) g.forEach((t, v) => {
    if (t === '=' || t === '-') return;
    const at = T + r * ROW;
    if (t === '.') { moves.push({ t: at, v, off: true }); return; }
    const gl = /~([\d.]+)/.exec(t);
    moves.push({ t: at, v, m: midi(t), glide: gl ? Math.round(+gl[1] * 60) : 0 });
  });
  T += rows * ROW;
}
const LOOP = T;
// Spell voice -> our voice: its bass (voice 2) is the drone (our voice 0); its 1 and 3 the Dun (our 1, 2)
const OURS = [1, 0, 2];

// the three versions as events { t, v (ours), m, glide, strike, off }
const v1 = (() => {                                          // level 10's voicing, one Dun a chord
  const cur = [null, null, null], ev = []; let lastBass = null;
  const byT = t => moves.filter(x => x.t <= t);
  for (const t0 of chordStarts) {
    for (const x of byT(t0)) if (!x.off) cur[x.v] = x.m; else if (x.v !== 1) cur[x.v] = null;
    const strikeBass = moves.find(x => x.t === t0 && x.v === 1);
    let b = strikeBass && !strikeBass.off ? strikeBass.m : lastBass; lastBass = b;
    while (b >= 41) b -= 12; while (b < 29) b += 12;
    const above = m => { let n = b + ((m - b) % 12 + 12) % 12; if (n <= b) n += 12; return n; };
    ev.push({ t: t0, v: 0, m: b, glide: 0 });
    ev.push({ t: t0, v: 1, m: above(cur[0]), glide: 0, strike: true });
    ev.push({ t: t0, v: 2, m: above(cur[2]), glide: 0, strike: true });
  }
  return ev;
})();
const v2 = moves.filter(x => !(x.off && x.v === 1)).map(x => x.off ? { t: x.t, v: OURS[x.v], off: true }
  : { t: x.t, v: OURS[x.v], m: x.m, glide: 0, strike: OURS[x.v] !== 0 });
const v3 = moves.filter(x => !(x.off && x.v === 1)).map(x => x.off ? { t: x.t, v: OURS[x.v], off: true }
  : { t: x.t, v: OURS[x.v], m: x.m, glide: x.glide, strike: OURS[x.v] !== 0 && !x.glide });

// encode: per event t (2), v, target freq (2), per-tick delta (2, signed), glide ticks, flags (1 strike, 2 off)
const encode = ev => {
  ev = [...ev].sort((a, b) => a.t - b.t || a.v - b.v);
  const f = [F(41), F(50), F(53)];                           // any start: version 1 and 2 jump first
  const out = [];
  for (const e of ev) {
    let tgt = 0, d = 0, n = 0, fl = 0;
    if (e.off) fl = 2;
    else { tgt = F(e.m); n = e.glide; if (n) d = Math.round((tgt - f[e.v]) / n); f[e.v] = tgt; fl = e.strike ? 1 : 0; }
    out.push(e.t & 255, e.t >> 8, e.v * 7, tgt & 255, tgt >> 8, d & 255, (d >> 8) & 255, n, fl);
  }
  out.push(0xff, 0xff, 0, 0, 0, 0, 0, 0, 0);                 // never reached: the loop resets first
  return out;
};
const hx = v => '$' + v.toString(16).padStart(2, '0');
const bytes = a => a.map(hx).join(',');
const E = [v1, v2, v3].map(encode);
const petscii = s => [...s].map(c => c === '\n' ? 13 : c.charCodeAt(0));
const TXT = petscii('\x93LEVEL 10 DRONE AND DUN,\nSPELL\'S CHORDS (LEVELS 5-7)\n\n' +
  '1  LEVEL 10 VOICING, ONE DUN A CHORD\n2  SPELL\'S NOTES, EVERY MOVE STRUCK\n3  2 + SPELL\'S GLIDES, VOICES HELD\n\nPLAYING: ');
const src = `
        * = $0801
        !byte $0b,$08,$0a,$00,$9e,$32,$30,$36,$31,$00,$00,$00   ; 10 SYS 2061
        ldx #$00
txt:    lda text,x
        jsr $ffd2
        inx
        cpx #${TXT.length}
        bne txt
        ldx #$00
        jsr start
key:    jsr $ffe4               ; ---- 1-3: that version, from the top ----
        cmp #$31
        bcc key
        cmp #$34
        bcs key
        sbc #$31                ; (C set) 0..2
        tax
        jsr start
        jmp key

; start: X = the version (0-2), from the top
start:  sei
        stx ver
        txa
        clc
        adc #$31
        sta $0400+7*40+9        ; the number on screen ("PLAYING: n")
        ldx #$18
clr:    lda #$00
        sta $d400,x
        dex
        bpl clr
        lda #$40                ; voice 1, the drone: AD $00 SR $40, a pulse
        sta $d406
        lda #$f1                ; resonance 15, voice 1 in the filter
        sta $d417
        lda #$1f                ; low-pass, volume 15
        sta $d418
        lda #$0a                ; voices 2 and 3, the Dun: AD $0a, SR by version
        sta $d40c
        sta $d413
        ldx ver
        lda srT,x
        sta $d40d
        sta $d414
        lda #$00
        sta tk
        sta tk+1
        sta gn
        sta gn+1
        sta gn+2
        sta dn
        sta dn+1
        sta dn+2
        lda #47
        sta ph
        lda #$80
        sta pw
        lda #$48
        sta cf
        lda evLo,x
        sta ep
        lda evHi,x
        sta ep+1
        jsr tick                ; the first events in place before the drone's gate
        lda #$41
        sta $d404
        lda #<irq
        sta $0314
        lda #>irq
        sta $0315
        cli
        rts

irq:    jsr tick
        jmp $ea31

ep = $fb                        ; the event pointer (zero page, free under BASIC)

tick:                           ; ---- this tick's events ----
evL:    ldy #$00
        lda (ep),y
        cmp tk
        bne evD
        iny
        lda (ep),y
        cmp tk+1
        bne evD
        iny
        lda (ep),y              ; the voice's register offset (0, 7, 14)
        tax
        ldy #8
        lda (ep),y              ; flags
        and #$02
        beq evN
        lda #$20                ; key-off: the gate down
        sta $d404,x
        jmp evNx
evN:    ldy #3
        lda (ep),y
        sta tgL,x
        iny
        lda (ep),y
        sta tgH,x
        iny
        lda (ep),y
        sta dlL,x
        iny
        lda (ep),y
        sta dlH,x
        iny
        lda (ep),y
        sta gn,x
        bne evS                 ; a glide: the frequency moves from where it is
        lda tgL,x               ; a jump
        sta fL,x
        lda tgH,x
        sta fH,x
evS:    ldy #8
        lda (ep),y
        and #$01
        beq evNx
        lda #$20                ; a strike: gate low, then a sawtooth struck
        sta $d404,x
        lda #$21
        sta $d404,x
        ldy ver
        lda dnT,y               ; versions 1-2: released 88 ticks on; 3: held
        sta dn,x
evNx:   lda ep
        clc
        adc #9
        sta ep
        bcc evL
        inc ep+1
        bne evL                 ; always
evD:    ldx #14                 ; ---- glides, timed releases, and the frequencies out ----
vL:     lda gn,x
        beq vF
        dec gn,x
        bne vG
        lda tgL,x               ; the last step lands exactly
        sta fL,x
        lda tgH,x
        sta fH,x
        jmp vF
vG:     lda fL,x
        clc
        adc dlL,x
        sta fL,x
        lda fH,x
        adc dlH,x
        sta fH,x
vF:     lda fL,x
        sta $d400,x
        lda fH,x
        sta $d401,x
        lda dn,x
        beq vN
        dec dn,x
        lda dn,x
        cmp #20
        bne vN
        lda #$20
        sta $d404,x
vN:     txa
        sec
        sbc #7
        tax
        bcs vL
        ldx #$00                ; ---- the drone's 48-tick swing ----
        lda ph
        cmp #24
        bcs tkN
        inx
tkN:    lda pw
        clc
        adc pwD,x
        sta pw
        lda cf
        clc
        adc cfD,x
        sta cf
        dec ph
        bpl tkW
        lda #47
        sta ph
tkW:    lda pw
        asl
        asl
        asl
        asl
        sta $d402
        lda pw
        lsr
        lsr
        lsr
        lsr
        sta $d403
        lda cf
        sta $d416
        inc tk                  ; ---- the clock, and the loop ----
        bne tkC
        inc tk+1
tkC:    lda tk
        cmp #${LOOP & 255}
        bne tkX
        lda tk+1
        cmp #${LOOP >> 8}
        bne tkX
        lda #$00
        sta tk
        sta tk+1
        ldx ver
        lda evLo,x
        sta ep
        lda evHi,x
        sta ep+1
tkX:    rts

ver:    !byte 0
tk:     !byte 0,0
ph:     !byte 47
pw:     !byte $80
cf:     !byte $48
pwD:    !byte $fb,$05
cfD:    !byte $fd,$03
srT:    !byte $08,$08,$88
dnT:    !byte 108,108,0
; per voice, at its register offset (0, 7, 14): 15 bytes each
fL:     !fill 15,0
fH:     !fill 15,0
tgL:    !fill 15,0
tgH:    !fill 15,0
dlL:    !fill 15,0
dlH:    !fill 15,0
gn:     !fill 15,0
dn:     !fill 15,0
evLo:   !byte <ev1,<ev2,<ev3
evHi:   !byte >ev1,>ev2,>ev3
ev1:    !byte ${bytes(E[0])}
ev2:    !byte ${bytes(E[1])}
ev3:    !byte ${bytes(E[2])}
text:   !byte ${bytes(TXT)}
`;
const { prg } = assemble(src);
writeFileSync(OUT, Buffer.from(prg));
console.log(`${OUT}: ${prg.length} bytes; a ${(LOOP / 60).toFixed(1)} s loop; events ${E.map(e => e.length / 9 - 1).join('/')}`);
