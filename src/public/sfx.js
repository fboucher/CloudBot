/*
 * CloudSFX - synthesized sound effects (Web Audio, no audio files needed).
 *
 * Public API (window.CloudSFX):
 *   fanfare()            royal trumpet fanfare with timpani and cymbal.
 *                        Returns { finalAt } = seconds until the final chord.
 *   launch()             firework rocket whistle
 *   burst(kind, scale)   firework boom (+ crackle for glittery shells)
 *   knighting(taps, ariseAt)          sword shing, taps, choir and harp for CloudFX.knighting
 *   treasure(landAt, openAt, bits)    thud, rattle, creak and sparkle run for CloudFX.treasureChest
 *   clink(isCoin)                     a coin or gem bouncing
 *   decree() seal(i) grandSeal(total) herald call, wax seals and final seal for CloudFX.decree
 */
(function () {
    'use strict';

    let ctx = null, master = null, reverb = null, noiseBuf = null;
    const rand = (a, b) => a + Math.random() * (b - a);
    const mtof = m => 440 * Math.pow(2, (m - 69) / 12);

    function audio() {
        if (ctx) {
            if (ctx.state === 'suspended') ctx.resume();
            return ctx;
        }
        const AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return null;
        ctx = new AC();
        const comp = ctx.createDynamicsCompressor();
        comp.threshold.value = -14;
        comp.ratio.value = 4;
        comp.connect(ctx.destination);
        master = ctx.createGain();
        master.gain.value = 0.9;
        master.connect(comp);
        // a big hall so it sounds like a throne room
        reverb = ctx.createConvolver();
        const len = Math.floor(ctx.sampleRate * 2.6);
        const ir = ctx.createBuffer(2, len, ctx.sampleRate);
        for (let c = 0; c < 2; c++) {
            const d = ir.getChannelData(c);
            for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 2.6);
        }
        reverb.buffer = ir;
        const wet = ctx.createGain();
        wet.gain.value = 0.32;
        reverb.connect(wet);
        wet.connect(master);
        noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
        const n = noiseBuf.getChannelData(0);
        for (let i = 0; i < n.length; i++) n[i] = Math.random() * 2 - 1;
        return ctx;
    }

    // route a node to the speakers, with some of it sent to the hall reverb
    function out(node, pan = 0, send = 0.5) {
        let last = node;
        if (pan && ctx.createStereoPanner) {
            const p = ctx.createStereoPanner();
            p.pan.value = pan;
            node.connect(p);
            last = p;
        }
        last.connect(master);
        const s = ctx.createGain();
        s.gain.value = send;
        last.connect(s);
        s.connect(reverb);
    }

    function noise(t, dur, offset = rand(0, Math.max(0, 2 - dur))) {
        const src = ctx.createBufferSource();
        src.buffer = noiseBuf;
        src.start(t, offset, dur);
        return src;
    }

    // one brass note: detuned saws through an opening low-pass, with a lip "scoop" and vibrato
    function brass(t, midi, dur, vel = 1, pan = 0) {
        const f = mtof(midi), A = 0.035, R = 0.1;
        const lp = ctx.createBiquadFilter();
        lp.type = 'lowpass';
        lp.Q.value = 1.4;
        lp.frequency.setValueAtTime(f * 1.2, t);
        lp.frequency.linearRampToValueAtTime(Math.min(9000, f * 8 * vel), t + A);
        lp.frequency.exponentialRampToValueAtTime(Math.min(7000, f * 3.6), t + A + 0.25);
        const g = ctx.createGain();
        const peak = 0.11 * vel;
        g.gain.setValueAtTime(0.0001, t);
        g.gain.exponentialRampToValueAtTime(peak, t + A);
        g.gain.exponentialRampToValueAtTime(peak * 0.7, t + A + 0.15);
        g.gain.setValueAtTime(peak * 0.7, t + dur);
        g.gain.exponentialRampToValueAtTime(0.0001, t + dur + R);
        let vib = null;
        if (dur > 0.5) {
            vib = ctx.createOscillator();
            vib.frequency.value = 5.4;
            const depth = ctx.createGain();
            depth.gain.setValueAtTime(0, t);
            depth.gain.linearRampToValueAtTime(f * 0.007, t + 0.5);
            vib.connect(depth);
            vib.start(t);
            vib.stop(t + dur + R + 0.05);
            vib._depth = depth;
        }
        for (const det of [-8, 0, 7]) {
            const o = ctx.createOscillator();
            o.type = 'sawtooth';
            o.detune.value = det;
            o.frequency.setValueAtTime(f * 0.96, t);
            o.frequency.exponentialRampToValueAtTime(f, t + 0.045);
            if (vib) vib._depth.connect(o.frequency);
            o.connect(lp);
            o.start(t);
            o.stop(t + dur + R + 0.05);
        }
        lp.connect(g);
        out(g, pan, 0.55);
    }

    function timpani(t, midi, vel = 1) {
        const f = mtof(midi);
        const o = ctx.createOscillator();
        o.type = 'sine';
        o.frequency.setValueAtTime(f * 1.06, t);
        o.frequency.exponentialRampToValueAtTime(f, t + 0.12);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.0001, t);
        g.gain.exponentialRampToValueAtTime(0.55 * vel, t + 0.008);
        g.gain.exponentialRampToValueAtTime(0.0001, t + 1.4);
        o.connect(g);
        o.start(t);
        o.stop(t + 1.5);
        out(g, 0, 0.4);
        // mallet thump
        const n = noise(t, 0.1);
        const lp = ctx.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.value = 400;
        const ng = ctx.createGain();
        ng.gain.setValueAtTime(0.4 * vel, t);
        ng.gain.exponentialRampToValueAtTime(0.0001, t + 0.09);
        n.connect(lp); lp.connect(ng);
        out(ng, 0, 0.3);
    }

    function cymbal(t, vel = 1) {
        const n = noise(t, 2);
        const hp = ctx.createBiquadFilter();
        hp.type = 'highpass';
        hp.frequency.value = 5500;
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.0001, t);
        g.gain.exponentialRampToValueAtTime(0.22 * vel, t + 0.01);
        g.gain.exponentialRampToValueAtTime(0.0001, t + 2);
        n.connect(hp); hp.connect(g);
        out(g, 0, 0.6);
    }

    // C major royal fanfare. Notes: [time, midi, duration]
    const LEAD = [
        [0.00, 67, 0.1], [0.13, 67, 0.1], [0.26, 67, 0.1], [0.39, 72, 0.5],
        [1.00, 67, 0.1], [1.13, 72, 0.1], [1.26, 76, 0.1], [1.39, 79, 0.5],
        [2.00, 76, 0.1], [2.13, 79, 0.1], [2.26, 76, 0.1], [2.39, 72, 0.18], [2.62, 76, 0.18], [2.85, 79, 0.18],
        [3.10, 79, 0.1], [3.23, 79, 0.1], [3.36, 79, 0.1], [3.50, 84, 2.0]
    ];
    // second trumpet a third below
    const THIRD = { 67: 64, 72: 67, 76: 72, 79: 76, 84: 79 };
    const LOW = [[0.39, [48, 55], 0.5], [1.39, [52, 55], 0.5], [2.39, [48, 55], 0.6], [3.50, [48, 55, 60], 2.0]];
    const FINAL_AT = 3.5;

    function fanfare() {
        if (!audio()) return { finalAt: FINAL_AT };
        const t0 = ctx.currentTime + 0.08;
        for (const [t, m, d] of LEAD) {
            brass(t0 + t, m, d, 1, -0.25);
            brass(t0 + t + 0.004, THIRD[m], d, 0.85, 0.25);
        }
        brass(t0 + FINAL_AT, 76, 2.0, 0.8, 0);
        for (const [t, notes, d] of LOW) for (const m of notes) brass(t0 + t, m, d, 0.9, 0);
        timpani(t0 + 0.39, 48); timpani(t0 + 1.39, 43); timpani(t0 + 2.39, 48);
        for (let t = 2.9; t < FINAL_AT - 0.03; t += 0.055) timpani(t0 + t, 43, 0.2 + 0.4 * (t - 2.9) / 0.6);
        timpani(t0 + FINAL_AT, 36, 1.2);
        timpani(t0 + FINAL_AT + 0.02, 48, 0.9);
        cymbal(t0 + FINAL_AT);
        return { finalAt: FINAL_AT };
    }

    let lastLaunch = 0, lastBoom = 0;

    function launch() {
        if (!audio()) return;
        const t = ctx.currentTime;
        if (t - lastLaunch < 0.15 || Math.random() < 0.35) return;
        lastLaunch = t;
        const o = ctx.createOscillator();
        o.type = 'sine';
        const f0 = rand(700, 1000), dur = rand(0.8, 1.1);
        o.frequency.setValueAtTime(f0, t);
        o.frequency.exponentialRampToValueAtTime(f0 * rand(2.2, 2.8), t + dur);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.0001, t);
        g.gain.exponentialRampToValueAtTime(0.025, t + 0.1);
        g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
        o.connect(g);
        o.start(t);
        o.stop(t + dur + 0.05);
        out(g, rand(-0.6, 0.6), 0.3);
    }

    function crackle(t, dur, pan) {
        const hp = ctx.createBiquadFilter();
        hp.type = 'highpass';
        hp.frequency.value = 2500;
        out(hp, pan, 0.3);
        for (let i = 0; i < 35; i++) {
            const at = t + rand(0, dur);
            const n = noise(at, 0.02);
            const g = ctx.createGain();
            g.gain.setValueAtTime(rand(0.06, 0.18), at);
            g.gain.exponentialRampToValueAtTime(0.0001, at + rand(0.008, 0.02));
            n.connect(g); g.connect(hp);
        }
    }

    function burst(kind, scale = 1) {
        if (!audio()) return;
        const t = ctx.currentTime;
        if (t - lastBoom < 0.07) return;
        lastBoom = t;
        const pan = rand(-0.5, 0.5), v = Math.min(1.4, 0.55 * scale);
        const n = noise(t, 1.8);
        const lp = ctx.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.setValueAtTime(1200, t);
        lp.frequency.exponentialRampToValueAtTime(90, t + 0.8);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.0001, t);
        g.gain.exponentialRampToValueAtTime(v, t + 0.01);
        g.gain.exponentialRampToValueAtTime(0.0001, t + 1.7);
        n.connect(lp); lp.connect(g);
        out(g, pan, 0.6);
        const o = ctx.createOscillator();
        o.frequency.setValueAtTime(90, t);
        o.frequency.exponentialRampToValueAtTime(40, t + 0.3);
        const og = ctx.createGain();
        og.gain.setValueAtTime(0.5 * v, t);
        og.gain.exponentialRampToValueAtTime(0.0001, t + 0.4);
        o.connect(og);
        o.start(t);
        o.stop(t + 0.45);
        out(og, pan, 0.2);
        if (['willow', 'chrysanthemum', 'strobe', 'crown', 'palm'].includes(kind)) crackle(t + 0.5, 1.4, pan);
    }

    // ---------- knighting ----------
    // struck metal: inharmonic sine partials
    function ting(t, f = 1800, vel = 1) {
        [[1, 1], [2.76, 0.5], [5.4, 0.3], [8.93, 0.15]].forEach(([m, a]) => {
            const o = ctx.createOscillator();
            o.frequency.value = f * m;
            const g = ctx.createGain();
            g.gain.setValueAtTime(0.0001, t);
            g.gain.exponentialRampToValueAtTime(0.12 * a * vel, t + 0.004);
            g.gain.exponentialRampToValueAtTime(0.0001, t + 1.4 / Math.sqrt(m));
            o.connect(g);
            o.start(t);
            o.stop(t + 1.5);
            out(g, 0, 0.6);
        });
    }

    function shing(t) {
        const n = noise(t, 0.6);
        const bp = ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.Q.value = 6;
        bp.frequency.setValueAtTime(2500, t);
        bp.frequency.exponentialRampToValueAtTime(9000, t + 0.5);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.0001, t);
        g.gain.exponentialRampToValueAtTime(0.35, t + 0.05);
        g.gain.exponentialRampToValueAtTime(0.0001, t + 0.6);
        n.connect(bp); bp.connect(g);
        out(g, 0, 0.5);
        ting(t + 0.45, 2600, 0.6);
    }

    // a choir "aah": detuned saws through two vowel formants
    function choir(t, midis, dur, vel = 1) {
        const f1 = ctx.createBiquadFilter(), f2 = ctx.createBiquadFilter();
        f1.type = f2.type = 'bandpass';
        f1.frequency.value = 800; f1.Q.value = 5;
        f2.frequency.value = 1150; f2.Q.value = 6;
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.0001, t);
        g.gain.exponentialRampToValueAtTime(0.5 * vel, t + 0.7);
        g.gain.setValueAtTime(0.5 * vel, t + dur);
        g.gain.exponentialRampToValueAtTime(0.0001, t + dur + 1.6);
        f1.connect(g); f2.connect(g);
        out(g, 0, 0.9);
        const vib = ctx.createOscillator();
        vib.frequency.value = 5;
        vib.start(t); vib.stop(t + dur + 1.7);
        for (const m of midis) {
            for (const det of [-12, 0, 11]) {
                const o = ctx.createOscillator();
                o.type = 'sawtooth';
                o.frequency.value = mtof(m);
                o.detune.value = det + rand(-4, 4);
                const d = ctx.createGain();
                d.gain.value = mtof(m) * 0.006;
                vib.connect(d); d.connect(o.frequency);
                o.connect(f1); o.connect(f2);
                o.start(t); o.stop(t + dur + 1.7);
            }
        }
    }

    // plucked harp/celesta note
    function pluck(t, midi, vel = 1) {
        const o = ctx.createOscillator();
        o.type = 'triangle';
        o.frequency.value = mtof(midi);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.0001, t);
        g.gain.exponentialRampToValueAtTime(0.14 * vel, t + 0.005);
        g.gain.exponentialRampToValueAtTime(0.0001, t + 1.2);
        o.connect(g);
        o.start(t); o.stop(t + 1.3);
        out(g, rand(-0.4, 0.4), 0.7);
    }

    // timeline matches CloudFX.knighting: sword at ~0.9s, taps at the given times, "Arise" at ariseAt
    function knighting(taps = [1.6, 2.4], ariseAt = 3.0) {
        if (!audio()) return;
        const t0 = ctx.currentTime;
        shing(t0 + 0.6);
        taps.forEach(tp => ting(t0 + tp, 1900, 1));
        const a = t0 + ariseAt;
        timpani(a, 36, 1.1);
        cymbal(a, 0.8);
        choir(a, [48, 55, 60, 64, 67, 72], 2.2);
        choir(a + 2.4, [53, 57, 60, 65, 69, 72], 0.9, 0.9);      // F major ...
        choir(a + 3.4, [48, 55, 60, 64, 67, 76], 1.8, 1);       // ... back home to C
        [60, 64, 67, 72, 76, 79, 84, 88, 91, 96].forEach((m, i) => pluck(a + 0.05 + i * 0.07, m, 0.9));
        brass(a + 0.02, 72, 1.6, 0.8, -0.2);
        brass(a + 0.02, 67, 1.6, 0.7, 0.2);
    }

    // ---------- treasure chest ----------
    function thud(t) {
        const o = ctx.createOscillator();
        o.frequency.setValueAtTime(120, t);
        o.frequency.exponentialRampToValueAtTime(40, t + 0.3);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.9, t);
        g.gain.exponentialRampToValueAtTime(0.0001, t + 0.45);
        o.connect(g); o.start(t); o.stop(t + 0.5);
        out(g, 0, 0.3);
        const n = noise(t, 0.25);
        const lp = ctx.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.value = 700;
        const ng = ctx.createGain();
        ng.gain.setValueAtTime(0.6, t);
        ng.gain.exponentialRampToValueAtTime(0.0001, t + 0.25);
        n.connect(lp); lp.connect(ng);
        out(ng, 0, 0.3);
    }

    // rattling lid then a wooden creak
    function rattleCreak(t, dur) {
        for (let k = 0; k < dur; k += rand(0.05, 0.09)) {
            const n = noise(t + k, 0.03);
            const bp = ctx.createBiquadFilter();
            bp.type = 'bandpass';
            bp.frequency.value = rand(500, 900);
            const g = ctx.createGain();
            g.gain.setValueAtTime(0.25 * (0.4 + k / dur), t + k);
            g.gain.exponentialRampToValueAtTime(0.0001, t + k + 0.04);
            n.connect(bp); bp.connect(g);
            out(g, 0, 0.2);
        }
        const c = t + dur - 0.35;
        const o = ctx.createOscillator();
        o.type = 'sawtooth';
        o.frequency.setValueAtTime(70, c);
        o.frequency.linearRampToValueAtTime(140, c + 0.4);
        const jit = ctx.createOscillator();
        jit.type = 'square';
        jit.frequency.value = 23;
        const jg = ctx.createGain();
        jg.gain.value = 30;
        jit.connect(jg); jg.connect(o.frequency);
        const bp = ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.value = 900;
        bp.Q.value = 3;
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.0001, c);
        g.gain.exponentialRampToValueAtTime(0.35, c + 0.08);
        g.gain.exponentialRampToValueAtTime(0.0001, c + 0.4);
        o.connect(bp); bp.connect(g);
        out(g, 0, 0.4);
        o.start(c); o.stop(c + 0.45); jit.start(c); jit.stop(c + 0.45);
    }

    // timeline matches CloudFX.treasureChest: lands at landAt, opens at openAt
    function treasure(landAt = 0.85, openAt = 2.3, bits = 100) {
        if (!audio()) return;
        const t0 = ctx.currentTime;
        thud(t0 + landAt);
        rattleCreak(t0 + landAt + 0.3, openAt - landAt - 0.3);
        const o = t0 + openAt;
        cymbal(o, 0.5);
        // sparkling "treasure found" arpeggio, longer for bigger cheers
        const run = [72, 76, 79, 84, 88, 91, 96, 100];
        const n = bits >= 1000 ? 8 : bits >= 100 ? 6 : 4;
        run.slice(0, n).forEach((m, i) => { pluck(o + i * 0.06, m, 1); ting(o + i * 0.06, mtof(m + 12), 0.25); });
        if (bits >= 1000) {
            choir(o + 0.4, [60, 64, 67, 72], 1.6, 0.8);
            brass(o + 0.4, 72, 1.2, 0.8, 0);
        }
    }

    let lastClink = 0;
    function clink(isCoin = true) {
        if (!audio()) return;
        const t = ctx.currentTime;
        if (t - lastClink < 0.03) return;
        lastClink = t;
        const f = isCoin ? rand(3200, 4800) : rand(2200, 3000);
        [1, 1.48].forEach((m, i) => {
            const o = ctx.createOscillator();
            o.frequency.value = f * m;
            const g = ctx.createGain();
            g.gain.setValueAtTime(0.0001, t);
            g.gain.exponentialRampToValueAtTime(i ? 0.03 : 0.05, t + 0.003);
            g.gain.exponentialRampToValueAtTime(0.0001, t + rand(0.12, 0.25));
            o.connect(g); o.start(t); o.stop(t + 0.3);
            out(g, rand(-0.5, 0.5), 0.3);
        });
    }

    // ---------- royal decree (gifted subs) ----------
    function unroll(t, dur) {
        const n = noise(t, dur);
        const bp = ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.Q.value = 1.5;
        bp.frequency.setValueAtTime(900, t);
        bp.frequency.linearRampToValueAtTime(2200, t + dur);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.0001, t);
        for (let k = 0; k < dur; k += 0.05) g.gain.linearRampToValueAtTime(rand(0.05, 0.16), t + k);
        g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
        n.connect(bp); bp.connect(g);
        out(g, 0, 0.3);
    }

    // herald's call, then the scroll unrolls
    function decree() {
        if (!audio()) return;
        const t0 = ctx.currentTime + 0.05;
        [[0, 67, 0.1], [0.13, 67, 0.1], [0.26, 72, 0.7]].forEach(([t, m, d]) => {
            brass(t0 + t, m, d, 1, -0.15);
            brass(t0 + t + 0.004, THIRD[m], d, 0.8, 0.15);
        });
        timpani(t0 + 0.26, 48, 0.8);
        unroll(t0 + 0.9, 1.1);
    }

    let lastSeal = 0;
    // a wax seal pressed onto parchment
    function seal(i = 0) {
        if (!audio()) return;
        const t = ctx.currentTime;
        if (t - lastSeal < 0.08) return;
        lastSeal = t;
        const o = ctx.createOscillator();
        o.frequency.setValueAtTime(160, t + 0.17);
        o.frequency.exponentialRampToValueAtTime(60, t + 0.3);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.0001, t);
        g.gain.setValueAtTime(0.45, t + 0.17);
        g.gain.exponentialRampToValueAtTime(0.0001, t + 0.35);
        o.connect(g); o.start(t + 0.16); o.stop(t + 0.4);
        out(g, 0, 0.3);
        // a little rising pluck per name, climbing the scale
        const scale = [72, 74, 76, 79, 81, 84, 86, 88, 91, 93];
        pluck(t + 0.18, scale[i % scale.length], 0.6);
    }

    function grandSeal(total = 1) {
        if (!audio()) return;
        const t = ctx.currentTime + 0.18;
        thud(t);
        timpani(t, 36, 1.1);
        cymbal(t, 0.9);
        choir(t + 0.05, [48, 55, 60, 64, 67, 72], total >= 10 ? 2.6 : 1.8, 0.9);
        brass(t + 0.05, 72, 1.4, 0.8, -0.2);
        brass(t + 0.05, 76, 1.4, 0.7, 0.2);
    }

    window.CloudSFX = { fanfare, launch, burst, knighting, treasure, clink, decree, seal, grandSeal };
})();
