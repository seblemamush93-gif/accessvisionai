let sharedAudioCtx: AudioContext | null = null;

export function getOrUnlockAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext })
      .webkitAudioContext;
  if (!AudioCtx) return null;
  if (!sharedAudioCtx) {
    sharedAudioCtx = new AudioCtx();
  }
  if (sharedAudioCtx.state === 'suspended') {
    sharedAudioCtx.resume().catch(() => {});
  }
  return sharedAudioCtx;
}

function playTone(
  frequency: number,
  durationSec: number,
  gainPeak = 0.08,
  delaySec = 0
) {
  const ctx = getOrUnlockAudioContext();
  if (!ctx) return;
  try {
    const start = ctx.currentTime + delaySec;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(frequency, start);
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(gainPeak, start + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + durationSec);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(start);
    osc.stop(start + durationSec + 0.01);
  } catch {
    // Ignore audio context errors when autoplay policy blocks before interaction
  }
}

export function playCameraStartCue() {
  playTone(523.25, 0.09, 0.07, 0);
  playTone(783.99, 0.12, 0.08, 0.08);
}

export function playCameraStopCue() {
  playTone(587.33, 0.09, 0.07, 0);
  playTone(392.0, 0.14, 0.08, 0.08);
}

export function playListeningCue() {
  playTone(659.25, 0.08, 0.07, 0);
  playTone(880.0, 0.1, 0.07, 0.07);
}

export function playHazardAlertCue() {
  playTone(880, 0.08, 0.09, 0);
  playTone(880, 0.08, 0.09, 0.12);
}
