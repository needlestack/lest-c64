// sid-tune.mjs [out.d64] -- a SONG TUNING disk: the songs of levels 2, 5, 6 and 7, played as the game plays
// them, with the filter's cutoff and resonance and the voices' sustain moved live from the keyboard. For
// tuning on the real machine (the user, 2026-11-22, after the 6581 on their C64 filtered levels 5 and 7 far
// harder than reSID: "a disk with the music for levels 2, 5, 6, and 7 ... switch between them, and a way to
// raise and lower the filter cutoff (and resonance) ... raise/lower the sustain").
//
// HOW: each song is relocated by gt2reloc exactly as the game's build does (-N, the NTSC pitch fix -G) but
// with its SID moved into RAM (-L, the SHADOW below). Every 60th the KERNAL's own IRQ (60 Hz on both PAL and
// NTSC machines) runs the player, then COPY writes the shadow to the real SID, adding this song's offsets on
// the way: the cutoff's high byte, resonance (the high nibble of $d417), and the sustain nibble of each
// voice's SR. Offsets clamp at the register's ends, so the screen shows the value the chip got.
// The only difference from the game is that each register now changes once a frame, at the copy, rather
// than as the player reaches it: the same values, at most a frame's work (~1 ms) apart. SPACE turns the
// offsets off for an A/B against the song as built.
// Each song keeps its own offsets, and the bottom of the screen lists all four, to note down: a cutoff
// offset of +$10 means "raise that song's CSWEEP by $10" (tools/spell-levels.sh), and so on.
// LOAD"*",8,1 then RUN.
import { writeFileSync, readFileSync, mkdtempSync, copyFileSync } from 'fs';
import { execFileSync } from 'child_process';
import { join } from 'path';
import { tmpdir, homedir } from 'os';
import { assemble } from '../src/asm6502.mjs';
await import('../src/d64lib.js');
const D64 = globalThis.D64;

const OUT = process.argv[2] ?? 'build/sidtune.d64';
const GT2RELOC = process.env.GT2RELOC ?? join(homedir(), 'goattracker2/linux/gt2reloc');
const PITCH = 440 * 985248 / 1022727;                    // as build-iray.mjs's MUS_PITCH: A=440 on NTSC
const SONGS = [
  [2, 'music/deep-song-duck.sng', 'LEVEL 2: DEEP, THE DUCK MIX'],
  [5, 'music/spell-level-5.sng', 'LEVEL 5: SPELL, THE THEME THEN ROBIN'],
  [6, 'music/spell-level-6.sng', 'LEVEL 6: SPELL, TRIANGLES THEN ARPS'],
  [7, 'music/spell-level-7.sng', 'LEVEL 7: SPELL, LEAD A THEN LEAD C'],
];
const SHADOW = 0x0340;                                   // the cassette buffer: 25 bytes the player "SID"s into
const PZP = 0xfd;                                        // the player's two zero-page temps; ours are $fb/$fc

const reloc = (sng, at) => {
  // gt2reloc crashes on a long input path (see build-iray.mjs): a short temp dir, files by name
  const d = mkdtempSync(join(tmpdir(), 'tune-'));
  copyFileSync(sng, join(d, 's.sng'));
  execFileSync(GT2RELOC, ['s.sng', 's.prg', '-N', `-G${PITCH.toFixed(2)}`, `-W${(at >> 8).toString(16)}`,
    `-Z${PZP.toString(16)}`, `-L${SHADOW.toString(16).padStart(4, '0')}`], { cwd: d, stdio: 'ignore' });
  const prg = readFileSync(join(d, 's.prg'));
  if ((prg[0] | prg[1] << 8) !== at) throw new Error(`${sng}: gt2reloc put it at ${(prg[0] | prg[1] << 8).toString(16)}`);
  return [...prg.slice(2)];
};

// screen codes, 40 wide
const sc = s => [...s.padEnd(40).slice(0, 40)].map(ch => { const c = ch.charCodeAt(0); return c >= 65 && c <= 90 ? c - 64 : c; });
const screen = Array(1000).fill(32);
const put = (r, c, t) => sc(t).slice(0, t.length).forEach((v, i) => { screen[40 * r + c + i] = v; });
const at = (r, c) => 0x0400 + 40 * r + c;
put(0, 0, 'LEST SONG TUNER');
put(2, 0, "SONG:  2  5  6  7   (THE LEVEL'S NUMBER)");
put(6, 19, 'SONG'); put(6, 25, 'OFFSET'); put(6, 33, 'PLAYED');
put(7, 0, 'CUTOFF    Q/A W/S'); put(8, 0, 'RESONANCE E/D'); put(9, 0, 'SUSTAIN   R/F');
for (let v = 0; v < 3; v++) put(9 + v, 15, `V${v + 1}`);
for (let r = 7; r <= 11; r++) { put(r, 19, '$'); put(r, 33, '$'); }
put(13, 0, 'FILTER $D417 (RES/ROUTING) $'); put(14, 0, '       $D418 (MODE/VOLUME) $');
put(16, 0, 'SPACE  OFFSETS ON/OFF (A/B):');
put(17, 0, "X      THIS SONG'S OFFSETS TO ZERO");
put(18, 0, 'Q/A MOVE THE CUTOFF $08, W/S $01');
put(20, 0, "ALL SONGS' OFFSETS:"); put(20, 22, 'CUT'); put(20, 28, 'RES'); put(20, 33, 'SUS');
SONGS.forEach(([n], i) => put(21 + i, 14, `LEVEL ${n}`));
// the live fields: [row, column]
const F = { name: [4, 0], cS: [7, 20], cO: [7, 25], cP: [7, 34], rS: [8, 20], rO: [8, 25], rP: [8, 34],
  sS: [9, 20], sO: [9, 25], sP: [9, 34], f17: [13, 28], f18: [14, 28], onoff: [16, 29], all: [21, 22] };
const p = k => at(...F[k]);
const setp = a => `lda #<${a}\n        sta $fb\n        lda #>${a}\n        sta $fc`;

const src = songPages => `
        * = $0801
        !byte $0b,$08,$0a,$00,$9e,$32,$30,$36,$31,$00,$00,$00   ; 10 SYS2061
start:  sei
        lda #$36                ; BASIC out: nothing here needs it
        sta $01
        lda #$00
        sta $d020
        sta $d021
        ldx #$00
scr:    lda scrd,x
        sta $0400,x
        lda scrd+$100,x
        sta $0500,x
        lda scrd+$200,x
        sta $0600,x
        lda scrd+$2e8,x         ; (the last page from $06e8, so nothing past $07e7 is written)
        sta $06e8,x
        lda #$0f                ; light grey text
        sta $d800,x
        sta $d900,x
        sta $da00,x
        sta $dae8,x
        inx
        bne scr
        ldx #$18                ; the SID and its shadow silent, the volume up
sz:     lda #$00
        sta $d400,x
        sta ${SHADOW},x
        dex
        bpl sz
        lda #<irq
        sta $0314
        lda #>irq
        sta $0315
        ldx #$01                ; level 5 first: the one being tuned
        jsr sel
        cli
main:   jsr $ffe4               ; GETIN: the KERNAL's IRQ scans the keys
        beq draw
        ldx #$03
kSong:  cmp songKey,x
        beq kSel
        dex
        bpl kSong
        ldx cur
        cmp #$51                ; Q
        bne k1
        lda cOff,x
        clc
        adc #$08
        bcc kC
        lda #$ff
        bne kC
k1:     cmp #$41                ; A
        bne k2
        lda cOff,x
        sec
        sbc #$08
        bcs kC
        lda #$00
        beq kC
k2:     cmp #$57                ; W
        bne k3
        lda cOff,x
        cmp #$ff
        beq draw
        adc #$01                ; (carry clear: the cmp found it below $ff)
        bne kC
k3:     cmp #$53                ; S
        bne k4
        lda cOff,x
        beq draw
        sec
        sbc #$01
kC:     sta cOff,x
        jmp draw
k4:     cmp #$45                ; E
        bne k5
        lda rOff,x
        cmp #$8f                ; the nibble offsets are -15..+15, stored +$80 like the cutoff's
        beq draw
        inc rOff,x
        bne draw
k5:     cmp #$44                ; D
        bne k6
        lda rOff,x
        cmp #$71
        beq draw
        dec rOff,x
        bne draw
k6:     cmp #$52                ; R
        bne k7
        lda sOff,x
        cmp #$8f
        beq draw
        inc sOff,x
        bne draw
k7:     cmp #$46                ; F
        bne k8
        lda sOff,x
        cmp #$71
        beq draw
        dec sOff,x
        bne draw
k8:     cmp #$20                ; SPACE: the offsets on and off
        bne k9
        lda byp
        eor #$01
        sta byp
        jmp draw
k9:     cmp #$58                ; X
        bne draw
        lda #$80
        sta cOff,x
        sta rOff,x
        sta sOff,x
        jmp draw
kSel:   jsr sel
draw:   jsr eff
        jsr show
        jmp main

; eff: the offsets COPY applies -- this song's, or none (all $80) while SPACE has them off
eff:    ldx cur
        lda byp
        bne effN
        lda cOff,x
        sta ec
        lda rOff,x
        sta er
        lda sOff,x
        sta es
        rts
effN:   lda #$80
        sta ec
        sta er
        sta es
        rts

; sel: X = the song (0-3) started from its beginning. The voices' shadow is cleared; the filter's is left,
; as in the game (the player holds the last song's filter until its own program runs -- mt_filtheld)
sel:    sei
        lda #$00
        sta playing
        stx cur
        lda songHi,x
        sta ini+2
        sta ply+2
        ldx #$14
sl0:    lda #$00
        sta ${SHADOW},x
        dex
        bpl sl0
        lda #$00                ; subtune 0
ini:    jsr $1000               ; the player's init (patched above)
        jsr eff
        lda #$01
        sta playing
        cli
        rts

irq:    lda playing
        beq irqX
ply:    jsr $1003               ; the player's play (patched by sel): into the shadow
        jsr copy
irqX:   jmp $ea31               ; the KERNAL's IRQ: the keyboard, then the registers back

; copy: the shadow to the SID, per voice ADSR before the waveform (so a note's new envelope is in place
; when its gate goes on), with the sustain offset; then the filter, with the cutoff and resonance offsets
copy:   ldx #$00
        ldy #$00
cv:     sty vY
        lda ${SHADOW + 5},x
        sta $d405,x
        lda ${SHADOW + 6},x
        lsr
        lsr
        lsr
        lsr
        ldy es                  ; (Y is the voice: kept round the call)
        sty nOff
        ldy vY
        jsr nibAdd
        asl
        asl
        asl
        asl
        sta tmp
        lda ${SHADOW + 6},x
        and #$0f
        ora tmp
        sta $d406,x
        sta outSR,y
        lda ${SHADOW + 0},x
        sta $d400,x
        lda ${SHADOW + 1},x
        sta $d401,x
        lda ${SHADOW + 2},x
        sta $d402,x
        lda ${SHADOW + 3},x
        sta $d403,x
        lda ${SHADOW + 4},x
        sta $d404,x
        txa
        clc
        adc #$07
        tax
        iny
        cpy #$03
        bne cv
        lda ${SHADOW + 0x15}
        sta $d415
        lda ${SHADOW + 0x16}    ; the cutoff: song + offset - $80, held to $00-$ff
        clc
        adc ec
        sta tmp
        lda #$00
        rol                     ; the carry: the sum's high byte
        tax
        lda tmp
        sec
        sbc #$80
        sta tmp
        txa
        sbc #$00                ; high byte now -1, 0 or 1
        beq cOk
        bmi cLo
        lda #$ff
        bne cSt
cLo:    lda #$00
        beq cSt
cOk:    lda tmp
cSt:    sta $d416
        sta outC
        lda er                  ; the resonance: the high nibble + er
        sta nOff
        lda ${SHADOW + 0x17}
        lsr
        lsr
        lsr
        lsr
        jsr nibAdd
        asl
        asl
        asl
        asl
        sta tmp
        lda ${SHADOW + 0x17}
        and #$0f
        ora tmp
        sta $d417
        sta out17
        lda ${SHADOW + 0x18}
        sta $d418
        rts
; nibAdd: A (0-15) + nOff - $80, held to 0-15
nibAdd: clc
        adc nOff
        sec
        sbc #$80
        bpl nb1
        lda #$00
nb1:    cmp #$10
        bcc nb2
        lda #$0f
nb2:    rts

; ---- show: every live field, every pass of the main loop ----
show:   ldx cur
        lda nameLo,x
        sta $fb
        lda nameHi,x
        sta $fc
        ldy #39
sn:     lda ($fb),y
        sta ${p('name')},y
        dey
        bpl sn
        ${setp(p('cS'))}
        lda ${SHADOW + 0x16}
        jsr hex2
        ${setp(p('cO'))}
        lda cOff,x
        jsr sgnHex2
        ${setp(p('cP'))}
        lda outC
        jsr hex2
        ${setp(p('rS'))}
        lda ${SHADOW + 0x17}
        jsr hiNib
        ${setp(p('rO'))}
        lda rOff,x
        jsr sgnHex1
        ${setp(p('rP'))}
        lda out17
        jsr hiNib
        ${setp(p('sO'))}
        lda sOff,x
        jsr sgnHex1
        ${[0, 1, 2].map(v => `${setp(at(F.sS[0] + v, F.sS[1]))}
        lda ${SHADOW + 6 + 7 * v}
        jsr hiNib
        ${setp(at(F.sP[0] + v, F.sP[1]))}
        lda outSR+${v}
        jsr hiNib`).join('\n        ')}
        ${setp(p('f17'))}
        lda out17
        jsr hex2
        ${setp(p('f18'))}
        lda ${SHADOW + 0x18}
        jsr hex2
        ldy #$02                ; ON / OFF
        lda byp
        beq shOn
        ldy #$05
shOn:   ldx #$02
shO:    lda onTxt,y
        sta ${p('onoff')},x
        dey
        dex
        bpl shO
        ${[0, 1, 2, 3].map(s => `${setp(at(F.all[0] + s, F.all[1]))}
        lda cOff+${s}
        jsr sgnHex2
        ${setp(at(F.all[0] + s, F.all[1] + 6))}
        lda rOff+${s}
        jsr sgnHex1
        ${setp(at(F.all[0] + s, F.all[1] + 11))}
        lda sOff+${s}
        jsr sgnHex1`).join('\n        ')}
        ${[0, 1, 2, 3].map(s => `lda #$0f                ; the playing song's line in white
        ldx cur
        cpx #${s}
        bne shC${s}
        lda #$01
shC${s}:  ldy #39
shD${s}:  sta $d800+${40 * (F.all[0] + s)},y
        dey
        bpl shD${s}`).join('\n        ')}
        ldx cur
        rts

; hex2: A as two hex digits at ($fb); hiNib: A's high nibble as one; sgnHex2/1: an offset stored +$80, as
; a sign and two (one) hex digits
hex2:   pha
        lsr
        lsr
        lsr
        lsr
        tay
        lda hexd,y
        ldy #$00
        sta ($fb),y
        pla
        and #$0f
        tay
        lda hexd,y
        ldy #$01
        sta ($fb),y
        rts
hiNib:  lsr
        lsr
        lsr
        lsr
hex1:   tay
        lda hexd,y
        ldy #$00
        sta ($fb),y
        rts
sgnHex2: jsr sign
        jsr skip2
        jmp hex2
sgnHex1: jsr sign
        jsr skip2
        jmp hex1
skip2:  pha
        lda $fb
        clc
        adc #$02
        sta $fb
        bcc sk2
        inc $fc
sk2:    pla
        rts
; sign: A = an offset +$80 -> '+$' or '-$' at ($fb), and A = its size
sign:   ldy #$01
        pha
        lda #$24                ; $
        sta ($fb),y
        pla
        dey
        sec
        sbc #$80
        bcc sgM
        pha
        lda #$2b                ; +
        sta ($fb),y
        pla
        rts
sgM:    eor #$ff
        adc #$01                ; (carry clear here)
        pha
        lda #$2d                ; -
        sta ($fb),y
        pla
        rts

playing: !byte 0
cur:    !byte 0
byp:    !byte 0
ec:     !byte $80
er:     !byte $80
es:     !byte $80
tmp:    !byte 0
nOff:   !byte $80
vY:     !byte 0
outC:   !byte 0
out17:  !byte 0
outSR:  !byte 0,0,0
cOff:   !byte $80,$80,$80,$80
rOff:   !byte $80,$80,$80,$80
sOff:   !byte $80,$80,$80,$80
songKey: !byte ${SONGS.map(([n]) => 0x30 + n).join(',')}
songHi: !byte ${songPages.join(',')}
hexd:   !byte $30,$31,$32,$33,$34,$35,$36,$37,$38,$39,$01,$02,$03,$04,$05,$06
onTxt:  !byte ${sc('ON OFF').slice(0, 6).join(',')}
nameLo: !byte ${SONGS.map((_, i) => `<nm${i}`).join(',')}
nameHi: !byte ${SONGS.map((_, i) => `>nm${i}`).join(',')}
${SONGS.map(([, , t], i) => `nm${i}:    !byte ${sc(t).join(',')}`).join('\n')}
scrd:
${Array.from({ length: 1000 / 40 }, (_, i) => '        !byte ' + screen.slice(i * 40, i * 40 + 40).join(',')).join('\n')}
codeEnd:
`;

// two passes: the code's length (its song addresses are 16-bit either way), then the songs after it
const first = assemble(src([0x10, 0x10, 0x10, 0x10])).prg;
let next = (0x0801 + first.length - 2 + 255) & ~255;
const blobs = SONGS.map(([n, sng]) => { const b = reloc(sng, next), a = next; next = (next + b.length + 255) & ~255;
  console.log(`  level ${n}: ${sng}, ${b.length} B at $${a.toString(16)}`); return [a, b]; });
if (next > 0xd000) throw new Error(`the songs run to $${next.toString(16)}, past $d000`);
const prg = assemble(src(blobs.map(([a]) => a >> 8))).prg;
if (prg.length !== first.length) throw new Error('the code changed length between passes');
const img = [...prg];
for (const [a, b] of blobs) { while (0x0801 + img.length - 2 < a) img.push(0); img.push(...b); }
const d = D64.createEmpty('SONG TUNER', '01');
d.writeFile('SONGTUNE', Buffer.from(img), D64.FILE_TYPE_PRG);
writeFileSync(OUT, Buffer.from(d.getData()));
console.log(`${OUT}: ${img.length} B ($0801-$${(0x0801 + img.length - 2).toString(16)}), ~${Math.round(img.length / 400)} s to load`);
