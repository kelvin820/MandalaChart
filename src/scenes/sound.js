/**
 * The island's soundscape, synthesized with Web Audio so nothing needs to be
 * downloaded: sea swell, a crackling hearth, birds by day and crickets by night,
 * plus short effects for check-ins. Audio starts only after the viewer's first
 * tap or key press, as browsers require.
 */
const pentatonic = [523.25, 587.33, 659.25, 783.99, 880, 1046.5, 1174.66, 1318.51];

export function makeSound() {
  let context;
  let master;
  let ambience;
  let enabled = true;
  let time = "night";
  let timers = [];

  function noiseBuffer(seconds, brown = false) {
    const buffer = context.createBuffer(1, context.sampleRate * seconds, context.sampleRate);
    const data = buffer.getChannelData(0);
    let last = 0;
    for (let i = 0; i < data.length; i++) {
      const white = Math.random() * 2 - 1;
      if (brown) {
        last = (last + 0.02 * white) / 1.02;
        data[i] = last * 3.5;
      } else data[i] = white;
    }
    return buffer;
  }

  function start() {
    if (context || !enabled) return;
    const Context = window.AudioContext || window.webkitAudioContext;
    if (!Context) return;
    context = new Context();
    master = context.createGain();
    master.gain.value = 0.55;
    master.connect(context.destination);
    ambience = context.createGain();
    ambience.gain.value = 0;
    ambience.connect(master);
    ambience.gain.linearRampToValueAtTime(1, context.currentTime + 2.5);
    sea();
    schedule();
  }

  /** Brown noise through a low-pass filter whose volume rises and falls like waves. */
  function sea() {
    const source = context.createBufferSource();
    source.buffer = noiseBuffer(6, true);
    source.loop = true;
    const filter = context.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.value = 520;
    const swell = context.createGain();
    swell.gain.value = 0.22;
    const lfo = context.createOscillator();
    lfo.frequency.value = 0.11;
    const depth = context.createGain();
    depth.gain.value = 0.12;
    lfo.connect(depth).connect(swell.gain);
    source.connect(filter).connect(swell).connect(ambience);
    source.start();
    lfo.start();
  }

  function crackle() {
    const at = context.currentTime;
    const source = context.createBufferSource();
    source.buffer = noiseBuffer(0.04);
    const filter = context.createBiquadFilter();
    filter.type = "bandpass";
    filter.frequency.value = 1400 + Math.random() * 2600;
    filter.Q.value = 2;
    const gain = context.createGain();
    gain.gain.setValueAtTime(0.05 + Math.random() * 0.07, at);
    gain.gain.exponentialRampToValueAtTime(0.001, at + 0.04);
    source.connect(filter).connect(gain).connect(ambience);
    source.start(at);
  }

  function chirp() {
    const at = context.currentTime;
    const notes = 2 + Math.floor(Math.random() * 3);
    const base = 2600 + Math.random() * 1400;
    for (let i = 0; i < notes; i++) {
      const t = at + i * 0.11;
      const osc = context.createOscillator();
      osc.type = "sine";
      osc.frequency.setValueAtTime(base, t);
      osc.frequency.exponentialRampToValueAtTime(base * 1.35, t + 0.06);
      const gain = context.createGain();
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.exponentialRampToValueAtTime(0.025, t + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.08);
      osc.connect(gain).connect(ambience);
      osc.start(t);
      osc.stop(t + 0.1);
    }
  }

  function cricket() {
    const at = context.currentTime;
    for (let i = 0; i < 3; i++) {
      const t = at + i * 0.07;
      const osc = context.createOscillator();
      osc.frequency.value = 4300;
      const gain = context.createGain();
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.exponentialRampToValueAtTime(0.012, t + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.045);
      osc.connect(gain).connect(ambience);
      osc.start(t);
      osc.stop(t + 0.05);
    }
  }

  function schedule() {
    const every = (fn, min, max) => {
      const slot = timers.length;
      const run = () => {
        if (enabled && context?.state === "running" && !document.hidden) fn();
        timers[slot] = setTimeout(run, min + Math.random() * (max - min));
      };
      timers[slot] = setTimeout(run, Math.random() * max);
    };
    every(crackle, 60, 420);
    every(() => (time === "day" || time === "dawn") && chirp(), 2200, 7000);
    every(() => (time === "night" || time === "dusk") && cricket(), 500, 1600);
  }

  function tone(frequency, at, length, volume, type = "triangle") {
    const osc = context.createOscillator();
    osc.type = type;
    osc.frequency.value = frequency;
    const gain = context.createGain();
    gain.gain.setValueAtTime(0.0001, at);
    gain.gain.exponentialRampToValueAtTime(volume, at + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + length);
    osc.connect(gain).connect(master);
    osc.start(at);
    osc.stop(at + length + 0.05);
  }

  const effects = {
    /** A rising chime and a soft whoosh as the ember takes off. */
    check() {
      const at = context.currentTime;
      [0, 2, 4, 7].forEach((step, i) => tone(pentatonic[step % 8] * (step > 6 ? 1.5 : 1), at + i * 0.075, 0.5, 0.11));
      const source = context.createBufferSource();
      source.buffer = noiseBuffer(0.9);
      const filter = context.createBiquadFilter();
      filter.type = "bandpass";
      filter.Q.value = 1.2;
      filter.frequency.setValueAtTime(500, at + 0.2);
      filter.frequency.exponentialRampToValueAtTime(3200, at + 1.05);
      const gain = context.createGain();
      gain.gain.setValueAtTime(0.0001, at + 0.2);
      gain.gain.exponentialRampToValueAtTime(0.06, at + 0.6);
      gain.gain.exponentialRampToValueAtTime(0.0001, at + 1.1);
      source.connect(filter).connect(gain).connect(master);
      source.start(at + 0.2);
    },
    /** The ember lands in the fire: a low warm thump with a bright shimmer. */
    flare() {
      const at = context.currentTime;
      const osc = context.createOscillator();
      osc.frequency.setValueAtTime(150, at);
      osc.frequency.exponentialRampToValueAtTime(48, at + 0.45);
      const gain = context.createGain();
      gain.gain.setValueAtTime(0.0001, at);
      gain.gain.exponentialRampToValueAtTime(0.32, at + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.55);
      osc.connect(gain).connect(master);
      osc.start(at);
      osc.stop(at + 0.6);
      tone(1567.98, at + 0.05, 0.9, 0.05, "sine");
      tone(2093, at + 0.12, 0.8, 0.035, "sine");
      for (let i = 0; i < 6; i++) setTimeout(crackle, i * 45);
    },
    /** A building is finished: a short bright fanfare. */
    complete() {
      const at = context.currentTime + 0.15;
      [[523.25, 0], [659.25, 0.1], [783.99, 0.2], [1046.5, 0.32]].forEach(([f, t]) => tone(f, at + t, 0.35, 0.1, "square"));
      [523.25, 659.25, 783.99, 1046.5].forEach((f) => tone(f, at + 0.5, 1.1, 0.05));
    },
    /** The island owner levels up: a rising run and a held chord. */
    levelup() {
      const at = context.currentTime;
      pentatonic.forEach((f, i) => tone(f, at + i * 0.05, 0.3, 0.07));
      [783.99, 987.77, 1174.66, 1567.98].forEach((f) => tone(f, at + 0.45, 1.6, 0.045, "sine"));
      tone(196, at + 0.45, 1.4, 0.12, "triangle");
    },
    uncheck() {
      const at = context.currentTime;
      tone(392, at, 0.18, 0.06);
      tone(329.63, at + 0.08, 0.25, 0.05);
    },
    select() {
      const at = context.currentTime;
      tone(880, at, 0.12, 0.04, "sine");
    },
  };

  return {
    /** Call from a user gesture. */
    unlock() {
      start();
      if (context?.state === "suspended") context.resume();
    },
    play(name) {
      if (!enabled || !context || context.state !== "running") return;
      effects[name]?.();
    },
    setTime(value) {
      time = value;
    },
    setEnabled(value) {
      enabled = value;
      if (!context) {
        if (enabled) start();
        return;
      }
      master.gain.setTargetAtTime(enabled ? 0.55 : 0, context.currentTime, 0.15);
      if (enabled && context.state === "suspended") context.resume();
    },
    get enabled() {
      return enabled;
    },
    dispose() {
      enabled = false;
      timers.forEach(clearTimeout);
      timers = [];
      context?.close();
    },
  };
}
