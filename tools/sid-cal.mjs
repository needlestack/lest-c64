// sid-cal.mjs [out.d64] -- a SID FILTER CALIBRATION disk (the user, 2026-11-21: on a real C64 "the real 6581
// filters are much more aggressive and somewhat less distortion-prone than the reSID emulation ... the buzzy
// synth on levels 5 and 7 sound almost as smooth as the triangle waves on level 6").
// The same ~55 s of sound recorded on the real machine and in VICE at several 6581 filter biases says which
// bias is this user's chip; levels 5 and 7 are then retuned by ear in a VICE that sounds like it.
// What it plays (60 Hz frames; the screen names each part as it plays -- LOAD"*",8,1 then RUN):
//   SYNC     three short unfiltered beeps, to line recordings up
//   REF      one pulse note (D3, width $400), unfiltered: the level of the dry voice
//   SWEEP    that note through the low-pass, the cutoff's high byte $00 -> $ff in 512 frames, resonance 8;
//            then again at resonance $e (the songs' resonance wanders 2..$e)
//   CHORD    the songs' first chord (D3 D2 F4, all pulse, all filtered) held while the cutoff steps $40..$d0,
//            90 frames a step: once at sustain 12 (level 7's voices), once at sustain 6 (level 5's since
//            2026-11-18). Level 5's cutoff lives at $60-$80, level 7's at $90-$b0.
//   DRY      the same chord unfiltered
// The player is a list of (frames to wait, register, value) -- register $40 shows a label, $41 waits only.
import { writeFileSync } from 'fs';
import { assemble } from '../src/asm6502.mjs';
await import('../src/d64lib.js');
const D64 = globalThis.D64;

const OUT = process.argv[2] ?? 'build/sidcal.d64';
const CLK = 1022727;                                       // NTSC: the user's machine
const fq = hz => Math.round(hz * 16777216 / CLK);
const NOTE = { D2: 73.416, D3: 146.832, F4: 349.228 };
const ev = [], labels = []; let t = 0;
const w = (reg, val) => ev.push([t, reg, val & 255]);
const wait = n => { t += n; };
const label = s => { w(0x40, labels.length); labels.push(s); };
const V = [0x00, 0x07, 0x0e];                              // voice register bases
const voice = (v, hz, pw, sr) => { const f = fq(hz), b = V[v];
  w(b, f & 255); w(b + 1, f >> 8); w(b + 2, pw & 255); w(b + 3, pw >> 8); w(b + 5, 0x00); w(b + 6, sr); };
const gate = (v, wave, on) => w(V[v] + 4, wave | (on ? 1 : 0));
const cutoff = hi => { w(0x15, 0); w(0x16, hi); };

// silence, the filter off, full volume
for (let r = 0; r < 0x18; r++) w(r, 0); w(0x18, 0x0f);
label('SYNC: THREE BEEPS'); wait(30);
voice(0, 1000, 0, 0xf0);
for (let i = 0; i < 3; i++) { gate(0, 0x10, true); wait(6); gate(0, 0x10, false); wait(14); }
wait(30);
label('REF: D3 PULSE $400, NO FILTER'); voice(0, NOTE.D3, 0x400, 0xc0); gate(0, 0x40, true); wait(120); gate(0, 0x40, false); wait(30);
for (const res of [8, 14]) {
  label(`SWEEP: LOW-PASS, RES ${res}, CUTOFF $00-$FF`);
  cutoff(0); w(0x17, res << 4 | 1); w(0x18, 0x1f);
  voice(0, NOTE.D3, 0x400, 0xc0); gate(0, 0x40, true);
  for (let c = 0; c < 256; c++) { cutoff(c); wait(2); }
  gate(0, 0x40, false); wait(30);
}
const chord = (sus, filt) => { [['D3', 0x400], ['D2', 0x400], ['F4', 0x400]].forEach(([n, pw], v) => voice(v, NOTE[n], pw, sus << 4));
  w(0x17, filt ? 0x87 : 0x00); w(0x18, filt ? 0x1f : 0x0f); [0, 1, 2].forEach(v => gate(v, 0x40, true)); };
const chordOff = () => [0, 1, 2].forEach(v => gate(v, 0x40, false));
for (const sus of [12, 6]) {
  cutoff(0x40); chord(sus, true);
  for (let c = 0x40; c <= 0xd0; c += 0x10) { cutoff(c); label(`CHORD: SUSTAIN ${sus}, RES 8, CUTOFF $${c.toString(16).toUpperCase()}`); wait(90); }
  chordOff(); wait(30);
}
label('DRY: THE CHORD, NO FILTER'); chord(12, false); wait(120); chordOff(); wait(30);
label('DONE'); w(0x18, 0);

// (frames to wait, register, value), waits past 255 split by $41 no-ops
const bytes = []; let last = 0;
for (const [at, reg, val] of ev) { let d = at - last; last = at;
  while (d > 255) { bytes.push(255, 0x41, 0); d -= 255; }
  bytes.push(d, reg, val); }
bytes.push(0, 0x80, 0);
const sc = s => [...s.padEnd(40).slice(0, 40)].map(ch => { const c = ch.charCodeAt(0); return c >= 65 && c <= 90 ? c - 64 : c; });
const LROW = 0x0400 + 12 * 40;
const src = `
        * = $0801
        !byte $0b,$08,$0a,$00,$9e,$32,$30,$36,$31,$00,$00,$00   ; 10 SYS2061
start:  sei
        lda #$00
        sta $d020
        sta $d021
        ldx #$00
clr:    lda #$20
        sta $0400,x
        sta $0500,x
        sta $0600,x
        sta $06e8,x
        lda #$01
        sta $d800,x
        sta $d900,x
        sta $da00,x
        sta $dae8,x
        inx
        bne clr
        ldx #39
ttl:    lda title,x
        sta $0400,x
        dex
        bpl ttl
        lda #<events
        sta $fb
        lda #>events
        sta $fc
loop:   ldy #$00
        lda ($fb),y             ; frames to wait first
        beq apply
        tax
wt:     jsr frame
        dex
        bne wt
apply:  ldy #$01
        lda ($fb),y             ; the register
        cmp #$80
        beq done
        cmp #$41
        beq next
        cmp #$40
        beq lbl
        tax
        iny
        lda ($fb),y
        sta $d400,x
next:   clc
        lda $fb
        adc #$03
        sta $fb
        bcc loop
        inc $fc
        bne loop                ; always
lbl:    iny
        lda ($fb),y             ; the label's number
        tax
        lda labLo,x
        sta $fd
        lda labHi,x
        sta $fe
        ldy #39
lcp:    lda ($fd),y
        sta ${LROW},y
        dey
        bpl lcp
        jmp next
done:   jmp done
frame:  lda $d012               ; one frame: wait for line $fa, then for it to pass (it comes once a frame)
        cmp #$fa
        bne frame
fr2:    lda $d012
        cmp #$fa
        beq fr2
        rts
title:  !byte ${sc('LEST SID FILTER CALIBRATION').join(',')}
labLo:  !byte ${labels.map((_, i) => `<lab${i}`).join(',')}
labHi:  !byte ${labels.map((_, i) => `>lab${i}`).join(',')}
${labels.map((s, i) => `lab${i}:  !byte ${sc(s).join(',')}`).join('\n')}
events:
${Array.from({ length: Math.ceil(bytes.length / 24) }, (_, i) => '        !byte ' + bytes.slice(i * 24, i * 24 + 24).join(',')).join('\n')}
`;
const { prg } = assemble(src);
const d = D64.createEmpty('SID CAL', '01');
d.writeFile('SIDCAL', Buffer.from(prg), D64.FILE_TYPE_PRG);
writeFileSync(OUT, Buffer.from(d.getData()));
console.log(`${OUT}: ${prg.length} B, ${(t / 60).toFixed(1)} s at 60 Hz, ${labels.length} parts`);
