(() => {
  'use strict';

  // Small synthesized sound effects. No audio files: everything is made with the Web Audio API.
  const KEY = 'bucketquest.sound';
  let ctx = null;
  let muted = false;
  try { muted = localStorage.getItem(KEY) === 'off'; } catch { /* storage unavailable: sound stays on */ }

  function audio() {
    if (!ctx) {
      const Ctor = window.AudioContext || window.webkitAudioContext;
      if (!Ctor) return null;
      ctx = new Ctor();
    }
    if (ctx.state === 'suspended') ctx.resume();
    return ctx;
  }

  // One pitched note that glides from `from` to `to` and fades out.
  function tone({ type = 'sine', from, to = from, start = 0, dur = 0.12, vol = 0.15 }) {
    const a = audio();
    if (!a) return;
    const t = a.currentTime + start;
    const osc = a.createOscillator();
    const gain = a.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(from, t);
    osc.frequency.exponentialRampToValueAtTime(to, t + dur);
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(vol, t + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(gain).connect(a.destination);
    osc.start(t);
    osc.stop(t + dur + 0.03);
  }

  // A short band-passed burst of noise, for whooshes and shutters.
  function noise({ start = 0, dur = 0.4, vol = 0.2, from = 400, to = 2400 }) {
    const a = audio();
    if (!a) return;
    const t = a.currentTime + start;
    const buffer = a.createBuffer(1, Math.floor(a.sampleRate * dur), a.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < data.length; i += 1) data[i] = (Math.random() * 2 - 1) * (1 - i / data.length);
    const src = a.createBufferSource();
    src.buffer = buffer;
    const filter = a.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(from, t);
    filter.frequency.exponentialRampToValueAtTime(to, t + dur);
    const gain = a.createGain();
    gain.gain.setValueAtTime(vol, t);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(filter).connect(gain).connect(a.destination);
    src.start(t);
  }

  const SOUNDS = {
    tap: () => tone({ from: 720, to: 540, dur: 0.07, vol: 0.12 }),
    tick: () => tone({ from: 1400, to: 1800, dur: 0.06, vol: 0.1 }),
    pop: () => tone({ type: 'triangle', from: 280, to: 620, dur: 0.13, vol: 0.18 }),
    ding: () => {
      tone({ from: 880, dur: 0.35, vol: 0.14 });
      tone({ from: 1320, start: 0.045, dur: 0.45, vol: 0.09 });
    },
    chime: () => [523, 659, 784, 1047].forEach((f, i) => tone({ from: f, start: i * 0.09, dur: 0.42, vol: 0.12 })),
    whoosh: () => noise({ dur: 0.75, vol: 0.2, from: 300, to: 2600 }),
    shutter: () => noise({ dur: 0.1, vol: 0.3, from: 1800, to: 900 }),
    boop: () => tone({ type: 'square', from: 220, to: 150, dur: 0.2, vol: 0.07 }),
  };

  window.Sfx = {
    play(name) {
      if (muted || !SOUNDS[name]) return;
      try { SOUNDS[name](); } catch { /* audio blocked: stay silent */ }
    },
    isMuted: () => muted,
    toggle() {
      muted = !muted;
      try { localStorage.setItem(KEY, muted ? 'off' : 'on'); } catch { /* not persisted */ }
      return muted;
    },
  };
})();
