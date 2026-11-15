/**
 * Noor Prayer — Adhan audio.
 *
 * Two real playback paths:
 *  1. A custom Adhan recording the user supplies (any audio file), stored on the
 *     device and played through an <audio> element.
 *  2. Generated notification tones, synthesized with the Web Audio API.
 *
 * No audio is faked as a recording: the built-in options are clearly tones,
 * and full Adhan playback uses the user's own file.
 */

const TONES = {
  noor: {
    id: 'noor',
    label: { en: 'Noor bell', ar: 'ناقوس نور' },
    notes: [
      { f: 523.25, at: 0.0, dur: 1.1, type: 'sine' },
      { f: 659.25, at: 0.55, dur: 1.1, type: 'sine' },
      { f: 783.99, at: 1.1, dur: 1.9, type: 'sine' },
    ],
  },
  makkah: {
    id: 'makkah',
    label: { en: 'Makkah tone', ar: 'نغمة مكة' },
    notes: [
      { f: 392.0, at: 0.0, dur: 0.9, type: 'triangle' },
      { f: 466.16, at: 0.7, dur: 0.9, type: 'triangle' },
      { f: 587.33, at: 1.4, dur: 1.2, type: 'triangle' },
      { f: 466.16, at: 2.3, dur: 1.6, type: 'triangle' },
    ],
  },
  soft: {
    id: 'soft',
    label: { en: 'Soft chime', ar: 'رنين هادئ' },
    notes: [
      { f: 440.0, at: 0.0, dur: 1.4, type: 'sine' },
      { f: 554.37, at: 0.9, dur: 1.8, type: 'sine' },
    ],
  },
  takbir: {
    id: 'takbir',
    label: { en: 'Takbir tone', ar: 'نغمة تكبير' },
    notes: [
      { f: 293.66, at: 0.0, dur: 0.8, type: 'sine' },
      { f: 369.99, at: 0.6, dur: 0.8, type: 'sine' },
      { f: 440.0, at: 1.2, dur: 0.8, type: 'sine' },
      { f: 369.99, at: 1.8, dur: 1.6, type: 'sine' },
    ],
  },
};

export const ADHAN_TONES = Object.values(TONES);

let audioContext = null;
let activeNodes = [];
let activeElement = null;
let activeUrl = null;

function getContext() {
  if (typeof window === 'undefined') return null;
  const Ctx = window.AudioContext || window.webkitAudioContext;
  if (!Ctx) return null;
  if (!audioContext) audioContext = new Ctx();
  return audioContext;
}

/**
 * Browsers require a user gesture before audio can start. Call this from a
 * click handler once; afterwards notifications can play sound.
 */
export async function unlockAudio() {
  const ctx = getContext();
  if (!ctx) return false;
  try {
    if (ctx.state === 'suspended') await ctx.resume();
    return ctx.state === 'running';
  } catch {
    return false;
  }
}

export function isAudioUnlocked() {
  return Boolean(audioContext && audioContext.state === 'running');
}

/** Play one of the generated tones. Resolves when the sound has finished. */
export function playTone(profileId = 'noor', { volume = 0.8 } = {}) {
  const profile = TONES[profileId] || TONES.noor;
  const ctx = getContext();
  if (!ctx) return Promise.resolve(false);
  if (ctx.state === 'suspended') ctx.resume().catch(() => {});

  stopAdhan();
  const start = ctx.currentTime + 0.05;
  let end = 0;

  for (const note of profile.notes) {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = note.type || 'sine';
    osc.frequency.value = note.f;
    const t0 = start + note.at;
    const peak = Math.max(0.0001, Math.min(0.9, volume) * 0.35);
    gain.gain.setValueAtTime(0.0001, t0);
    gain.gain.exponentialRampToValueAtTime(peak, t0 + 0.06);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + note.dur);
    osc.connect(gain).connect(ctx.destination);
    osc.start(t0);
    osc.stop(t0 + note.dur + 0.05);
    activeNodes.push(osc);
    end = Math.max(end, note.at + note.dur);
  }

  return new Promise((resolve) => {
    setTimeout(() => resolve(true), Math.round(end * 1000));
  });
}

/** Play a user-provided Adhan recording (Blob/File). */
export function playAdhanFile(blob, { volume = 0.8 } = {}) {
  if (!blob) return Promise.resolve(false);
  return new Promise((resolve) => {
    stopAdhan();
    activeUrl = URL.createObjectURL(blob);
    const audio = new Audio(activeUrl);
    audio.volume = Math.max(0, Math.min(1, volume));
    audio.preload = 'auto';
    activeElement = audio;
    audio.addEventListener('ended', () => resolve(true), { once: true });
    audio.addEventListener('error', () => resolve(false), { once: true });
    audio.play().catch(() => resolve(false));
  });
}

/** Stop whatever is playing. */
export function stopAdhan() {
  for (const node of activeNodes) {
    try {
      node.stop();
    } catch {}
  }
  activeNodes = [];
  if (activeElement) {
    try {
      activeElement.pause();
      activeElement.src = '';
    } catch {}
    activeElement = null;
  }
  if (activeUrl) {
    URL.revokeObjectURL(activeUrl);
    activeUrl = null;
  }
}

export function isPlaying() {
  return activeNodes.length > 0 || Boolean(activeElement && !activeElement.paused);
}
