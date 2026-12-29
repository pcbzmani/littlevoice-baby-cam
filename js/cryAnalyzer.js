/**
 * On-device acoustic cry detector and pattern analyzer using Web Audio API.
 * 100% local DSP — zero network calls.
 *
 * Tuned for REAL phone & laptop microphones across a nursery room:
 * - Adaptive ambient room noise floor (ignores steady fans / AC hum)
 * - Linear-power spectral bands in 80–4500 Hz (not diluted by 6–24 kHz mic hiss)
 * - Autocorrelation pitch (240–1200 Hz) + breathy/raspy cry fallback
 * - Breath-tolerant burst & episode tracking
 */

import { classifyVocalSound } from './speechTracker.js';

export const CRY_REASONS = {
  hungry: {
    id: 'hungry',
    label: 'Likely Hungry',
    shortLabel: 'Hungry',
    summary:
      'Rhythmic, steady cry bursts with a moderate rising-falling pitch often point to hunger cues.',
    checklist: [
      'Check how long it has been since the last feed.',
      'Look for rooting, lip-smacking, or sucking on fists.',
      'Offer a feed and watch if baby settles quickly.',
    ],
  },
  sleepy: {
    id: 'sleepy',
    label: 'Sleepy or Overtired',
    shortLabel: 'Sleepy / Tired',
    summary:
      'Longer, drawn-out wails with a lower, gently falling tone often appear when a baby is ready for sleep.',
    checklist: [
      'Look for eye-rubbing, yawning, or turning away from lights.',
      'Dim the room and try gentle rocking, swaddling, or soft shushing.',
      'Reduce stimulation and keep your voice calm and slow.',
    ],
  },
  tummy: {
    id: 'tummy',
    label: 'Tummy, Gas, or Sharp Discomfort',
    shortLabel: 'Tummy / Gas',
    summary:
      'Higher-pitched, tense, or sudden-onset cries with strong upper harmonics can signal trapped gas or tummy discomfort.',
    checklist: [
      'Try burping upright over your shoulder for a few minutes.',
      'Gently bicycle baby’s legs or rub their tummy clockwise.',
      'Watch for a pulled-up knee posture or tight belly.',
    ],
  },
  discomfort: {
    id: 'discomfort',
    label: 'Diaper, Clothing, or Temperature',
    shortLabel: 'Uncomfortable',
    summary:
      'Irregular, fussy bursts with shifting pitch often happen when something feels wet, tight, too warm, or too cool.',
    checklist: [
      'Check for a wet or soiled diaper.',
      'Feel the back of baby’s neck to check if they are too warm or chilly.',
      'Check socks, zippers, or tags for any pinching or stray hair.',
    ],
  },
  attention: {
    id: 'attention',
    label: 'Wants Cuddles or Reassurance',
    shortLabel: 'Needs Comfort',
    summary:
      'Short, intermittent calls with listening pauses often mean baby simply wants to see your face or be held.',
    checklist: [
      'Talk softly and make gentle eye contact so baby knows you are near.',
      'Try skin-to-skin holding or a slow walk around the room.',
      'Offer a favorite comfort object or calm singing.',
    ],
  },
};

// Calibrated for real mobile & laptop microphones at 0.5m–3m distance
const SENSITIVITY_THRESHOLDS = {
  1: { cryRms: 0.052, voiceRms: 0.022, floorMult: 2.6, label: 'Very Low (Noisy Room)' },
  2: { cryRms: 0.032, voiceRms: 0.014, floorMult: 2.3, label: 'Low' },
  3: { cryRms: 0.018, voiceRms: 0.0085, floorMult: 2.0, label: 'Normal' },
  4: { cryRms: 0.012, voiceRms: 0.0055, floorMult: 1.8, label: 'High (Across Room)' },
  5: { cryRms: 0.0075, voiceRms: 0.0038, floorMult: 1.6, label: 'Very High (Quiet Room)' },
};

export function getSensitivityMeta(level) {
  return SENSITIVITY_THRESHOLDS[level] || SENSITIVITY_THRESHOLDS[3];
}

export class CryAnalyzer {
  constructor({ waveformCanvas, onUpdate, onCryEpisode, onBabbleDetected, onAudioSuspended }) {
    this.canvas = waveformCanvas || null;
    this.ctx = waveformCanvas ? waveformCanvas.getContext('2d') : null;
    this.onUpdate = onUpdate;
    this.onCryEpisode = onCryEpisode;
    this.onBabbleDetected = onBabbleDetected;
    this.onAudioSuspended = onAudioSuspended;

    this.audioCtx = null;
    this.externalAudioCtx = false;
    this.analyser = null;
    this.source = null;
    this.rafId = null;
    this.running = false;
    this.sensitivity = 3;

    this.timeData = null;
    this.freqFloatData = null;

    // Sliding acoustic window (~8 seconds at 10Hz = 80 frames)
    this.frames = [];
    this.maxFrames = 80;
    this.lastFeatureTs = 0;

    // Adaptive ambient noise floor
    this.noiseFloorRms = 0.003;
    this._floorSeeded = false;

    // Burst / episode tracking
    this.inBurst = false;
    this.burstStartTs = 0;
    this.lastBurstEndTs = 0;
    this._burstFrames = [];
    this._missedCryFrames = 0;
    this.recentBursts = [];
    this.currentState = 'calm';
    this.cryStartTs = null;
    this.lastCryActiveTs = 0;
    this.calmSinceTs = null;
    this.lastEpisodeLogTs = 0;
    this.lastBabbleLogTs = 0;
  }

  setSensitivity(level) {
    this.sensitivity = Math.min(5, Math.max(1, Number(level) || 3));
  }

  resetNoiseFloor() {
    this.noiseFloorRms = 0.003;
    this._floorSeeded = false;
  }

  async resumeAudio() {
    if (this.audioCtx && this.audioCtx.state === 'suspended') {
      try {
        await this.audioCtx.resume();
      } catch (_) {
        // ignore
      }
    }
    return this.audioCtx?.state || 'closed';
  }

  start(stream, existingAudioCtx = null, isExternalOwner = false) {
    this.stop();
    this.externalAudioCtx = Boolean(existingAudioCtx && isExternalOwner);
    this.audioCtx =
      existingAudioCtx || new (window.AudioContext || window.webkitAudioContext)();

    if (this.audioCtx.state === 'suspended') {
      this.audioCtx.resume().catch(() => {});
    }

    this.analyser = this.audioCtx.createAnalyser();
    this.analyser.fftSize = 2048;
    this.analyser.smoothingTimeConstant = 0.65;

    this.source = this.audioCtx.createMediaStreamSource(stream);
    this.source.connect(this.analyser);

    this.timeData = new Float32Array(this.analyser.fftSize);
    this.freqFloatData = new Float32Array(this.analyser.frequencyBinCount);
    this.frames = [];
    this.recentBursts = [];
    this._burstFrames = [];
    this._missedCryFrames = 0;
    this.inBurst = false;
    this.lastBurstEndTs = 0;
    this.cryStartTs = null;
    this.lastCryActiveTs = 0;
    this.calmSinceTs = performance.now();
    this.currentState = 'calm';
    this.noiseFloorRms = 0.003;
    this._floorSeeded = false;
    this.running = true;

    // Notify UI if mobile browser kept AudioContext suspended
    setTimeout(() => {
      if (this.running && this.audioCtx?.state === 'suspended') {
        this.onAudioSuspended?.(true);
      }
    }, 450);

    this._tick();
  }

  stop() {
    this.running = false;
    if (this.rafId) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    if (this.source) {
      try {
        this.source.disconnect();
      } catch (_) {
        // ignore disconnect errors
      }
      this.source = null;
    }
    if (this.analyser) {
      try {
        this.analyser.disconnect();
      } catch (_) {
        // ignore disconnect errors
      }
      this.analyser = null;
    }
    if (this.audioCtx && !this.externalAudioCtx) {
      try {
        this.audioCtx.close();
      } catch (_) {
        // ignore close errors
      }
    }
    this.audioCtx = null;
    this.externalAudioCtx = false;
    this._burstFrames = [];
    this._missedCryFrames = 0;
    this.inBurst = false;
    this.onAudioSuspended?.(false);
    this.drawFlatWaveform();
  }

  drawFlatWaveform() {
    if (!this.ctx || !this.canvas) return;
    const { ctx, canvas } = this;
    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);
    ctx.strokeStyle = 'rgba(36, 33, 38, 0.14)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(0, h / 2);
    ctx.lineTo(w, h / 2);
    ctx.stroke();
  }

  _tick() {
    if (!this.running || !this.analyser || !this.audioCtx) return;

    if (this.audioCtx.state === 'running') {
      this.onAudioSuspended?.(false);
    }

    this.analyser.getFloatTimeDomainData(this.timeData);
    this.analyser.getFloatFrequencyData(this.freqFloatData);

    this._drawWaveform(this.timeData);

    const now = performance.now();
    if (now - this.lastFeatureTs >= 100) {
      this.lastFeatureTs = now;
      this._analyzeFrame(now);
    }

    this.rafId = requestAnimationFrame(() => this._tick());
  }

  _analyzeFrame(now) {
    const sampleRate = this.audioCtx.sampleRate;
    const rms = this._computeRms(this.timeData);
    const db = rms > 0.0001 ? Math.max(-75, Math.round(20 * Math.log10(rms))) : -75;

    const { pitchHz, clarity } = this._estimatePitch(this.timeData, sampleRate);
    const bands = this._computeSpectralBands(this.freqFloatData, sampleRate);
    const thresholds = getSensitivityMeta(this.sensitivity);

    // Effective cry threshold adapts gently to steady room noise (AC/fan) while staying capped
    const effectiveCryRms = Math.min(
      thresholds.cryRms * 2.4,
      Math.max(thresholds.cryRms, this.noiseFloorRms * thresholds.floorMult)
    );
    const effectiveVoiceRms = Math.min(
      thresholds.voiceRms * 2.2,
      Math.max(thresholds.voiceRms, this.noiseFloorRms * 1.45)
    );

    // Infant cry spans 240–1200 Hz fundamental + strong 280–4500 Hz vocal energy vs <280 Hz room rumble
    const isCryPitch = pitchHz >= 240 && pitchHz <= 1200;
    const isVocalPitch = pitchHz >= 180 && pitchHz <= 1200;
    const hasVocalEnergy = bands.vocalRatio >= 0.42;
    const isLoudVocalBurst = rms >= effectiveCryRms * 1.45 && bands.vocalRatio >= 0.35;

    const isCryFrame =
      rms >= effectiveCryRms &&
      (isLoudVocalBurst ||
        ((isCryPitch || bands.cryBandRatio >= 0.32) && (hasVocalEnergy || clarity >= 0.18)));

    const isVoiceFrame =
      !isCryFrame &&
      rms >= effectiveVoiceRms &&
      isVocalPitch &&
      (clarity >= 0.22 || bands.vocalRatio >= 0.45);

    // Update slow ambient room noise floor ONLY when quiet/calm (never learns baby cries as background!)
    if (!isCryFrame && !isVoiceFrame && rms > 0.0002) {
      if (!this._floorSeeded) {
        this.noiseFloorRms = Math.min(rms, thresholds.cryRms * 0.75);
        this._floorSeeded = true;
      } else {
        const clamped = Math.min(rms, thresholds.cryRms * 0.85);
        this.noiseFloorRms = this.noiseFloorRms * 0.96 + clamped * 0.04;
      }
    }

    const frame = {
      ts: now,
      rms,
      db,
      pitchHz,
      clarity,
      cryBandRatio: bands.cryBandRatio,
      highRatio: bands.highRatio,
      vocalRatio: bands.vocalRatio,
      isCryFrame,
      isVoiceFrame,
    };

    this.frames.push(frame);
    if (this.frames.length > this.maxFrames) {
      this.frames.shift();
    }

    this._trackBursts(frame, now);

    // Evaluate last 2.0 seconds (~20 frames) for responsive real-time detection
    const recent = this.frames.slice(-20);
    const cryFrameRatio = recent.filter((f) => f.isCryFrame).length / Math.max(1, recent.length);
    const voiceFrameRatio = recent.filter((f) => f.isVoiceFrame).length / Math.max(1, recent.length);

    let nextState = 'calm';
    if (cryFrameRatio >= 0.28) {
      nextState = 'cry';
      this.lastCryActiveTs = now;
    } else if (cryFrameRatio >= 0.14) {
      nextState = 'fuss';
      this.lastCryActiveTs = now;
    } else if (this.lastCryActiveTs && now - this.lastCryActiveTs < 1400 && this.currentState === 'cry') {
      // Hold cry briefly across a baby's quick inhale breath
      nextState = 'fuss';
    } else if (voiceFrameRatio >= 0.2) {
      nextState = 'babble';
    }

    if (nextState === 'cry') {
      if (!this.cryStartTs) this.cryStartTs = now;
      this.calmSinceTs = null;
    } else if (nextState === 'calm') {
      if (!this.calmSinceTs) this.calmSinceTs = now;
      if (now - this.calmSinceTs > 4500) {
        this.cryStartTs = null;
      }
    }

    this.currentState = nextState;

    const cryDurationMs = this.cryStartTs ? now - this.cryStartTs : 0;
    const calmDurationMs = this.calmSinceTs ? now - this.calmSinceTs : 0;
    const reasons = nextState === 'cry' || nextState === 'fuss' ? this._classifyCryReasons() : [];

    // Emit cry episode event once sustained (>2.0s) and rate-limited every 18s
    if (nextState === 'cry' && cryDurationMs >= 2000 && now - this.lastEpisodeLogTs > 18000 && reasons.length > 0) {
      this.lastEpisodeLogTs = now;
      this.onCryEpisode?.({
        topReason: reasons[0],
        reasons,
        pitchHz: Math.round(this._meanValidPitch(recent)),
        db,
        durationMs: cryDurationMs,
      });
    }

    // Emit acoustic babble/cooing cue if sustained vocalization without crying
    if (nextState === 'babble' && now - this.lastBabbleLogTs > 14000) {
      this.lastBabbleLogTs = now;
      const avgPitch = Math.round(this._meanValidPitch(recent));
      const meanHigh =
        recent.reduce((acc, f) => acc + f.highRatio, 0) / Math.max(1, recent.length);
      this.onBabbleDetected?.({
        pitchHz: avgPitch,
        label: classifyVocalSound(avgPitch, meanHigh),
      });
    }

    // Normalized meter level (0..100) relative to effective cry threshold (threshold sits at 60%)
    const levelPct = Math.min(100, Math.round((rms / Math.max(0.004, effectiveCryRms)) * 60));

    this.onUpdate?.({
      state: nextState,
      db,
      rms,
      levelPct,
      thresholdDb: Math.round(20 * Math.log10(Math.max(0.0001, effectiveCryRms))),
      pitchHz: Math.round(pitchHz),
      cryDurationMs,
      calmDurationMs,
      reasons,
      cryBandRatio: bands.cryBandRatio,
      highRatio: bands.highRatio,
    });
  }

  _trackBursts(frame, now) {
    const active = frame.isCryFrame;
    if (active && !this.inBurst) {
      this.inBurst = true;
      this.burstStartTs = now;
      this._burstFrames = [frame];
      this._missedCryFrames = 0;
    } else if (active && this.inBurst) {
      this._burstFrames.push(frame);
      this._missedCryFrames = 0;
    } else if (!active && this.inBurst) {
      // Allow brief ~200ms (2 frames) dips before closing burst so natural jitter doesn't fragment bursts
      this._missedCryFrames += 1;
      if (this._missedCryFrames <= 2) {
        return;
      }

      const lastCryFrame = this._burstFrames[this._burstFrames.length - 1];
      const burstEndTs = lastCryFrame ? lastCryFrame.ts : now;
      const durationMs = burstEndTs - this.burstStartTs;

      if (durationMs >= 250 && this._burstFrames.length >= 2) {
        const pitches = this._burstFrames.map((f) => f.pitchHz).filter((p) => p > 200);
        const meanPitch = pitches.length
          ? pitches.reduce((a, b) => a + b, 0) / pitches.length
          : 440;
        const slope =
          pitches.length >= 4
            ? pitches[pitches.length - 1] - pitches[0]
            : 0;
        const highRatio =
          this._burstFrames.reduce((a, b) => a + b.highRatio, 0) / this._burstFrames.length;
        const pauseBeforeMs = this.lastBurstEndTs ? this.burstStartTs - this.lastBurstEndTs : 800;

        this.recentBursts.push({
          ts: burstEndTs,
          durationMs,
          pauseBeforeMs: Math.min(Math.max(0, pauseBeforeMs), 5000),
          meanPitch,
          highRatio,
          slope,
        });
        if (this.recentBursts.length > 10) {
          this.recentBursts.shift();
        }
        this.lastBurstEndTs = burstEndTs;
      }
      this.inBurst = false;
      this._burstFrames = [];
      this._missedCryFrames = 0;
    }

    this.recentBursts = this.recentBursts.filter((b) => now - b.ts <= 20000);
  }

  _classifyCryReasons() {
    const windowFrames = this.frames.slice(-32);
    const activeFrames = windowFrames.filter((f) => f.isCryFrame || f.isVoiceFrame);
    const pitches = activeFrames.map((f) => f.pitchHz).filter((p) => p >= 220 && p <= 1180);
    const meanPitch = pitches.length
      ? pitches.reduce((a, b) => a + b, 0) / pitches.length
      : 450;

    const pitchStd = pitches.length > 2
      ? Math.sqrt(
          pitches.reduce((acc, p) => acc + (p - meanPitch) ** 2, 0) / pitches.length
        )
      : 35;

    const meanHighRatio = activeFrames.length
      ? activeFrames.reduce((a, f) => a + f.highRatio, 0) / activeFrames.length
      : 0.16;

    const meanRms = activeFrames.length
      ? activeFrames.reduce((a, f) => a + f.rms, 0) / activeFrames.length
      : 0.04;

    const now = performance.now();
    const recentBursts = this.recentBursts.filter((b) => now - b.ts <= 8000);
    const avgBurstMs = recentBursts.length
      ? recentBursts.reduce((a, b) => a + b.durationMs, 0) / recentBursts.length
      : 1050;

    const avgPauseMs = recentBursts.length
      ? recentBursts.reduce((a, b) => a + b.pauseBeforeMs, 0) / recentBursts.length
      : 700;

    const avgSlope = recentBursts.length
      ? recentBursts.reduce((a, b) => a + b.slope, 0) / recentBursts.length
      : 0;

    const scores = {
      hungry: 14,
      sleepy: 12,
      tummy: 12,
      discomfort: 14,
      attention: 12,
    };

    // Hungry: steady rhythmic bursts (~600-1650ms), moderate pitch (385-530 Hz), regular short pauses
    if (meanPitch >= 385 && meanPitch <= 530) scores.hungry += 30;
    if (avgBurstMs >= 600 && avgBurstMs <= 1650) scores.hungry += 18;
    if (avgPauseMs >= 300 && avgPauseMs <= 1250) scores.hungry += 14;
    if (pitchStd < 75 && meanHighRatio < 0.34) scores.hungry += 10;

    // Sleepy: lower pitch (260-415 Hz), drawn-out whining bursts (>1350ms), falling contour
    if (meanPitch >= 260 && meanPitch <= 415) scores.sleepy += 34;
    if (avgBurstMs >= 1350 && meanPitch < 460) scores.sleepy += 22;
    if (avgSlope < -15) scores.sleepy += 16;
    if (meanHighRatio < 0.24 && meanPitch < 450) scores.sleepy += 12;

    // Tummy / Gas / Pain: high pitch (>535 Hz) or strong upper-harmonic tension + intensity
    if (meanPitch >= 535) scores.tummy += 44;
    if (meanHighRatio >= 0.30) scores.tummy += 32;
    if (meanRms >= 0.065) scores.tummy += 16;
    if (avgPauseMs < 650 && meanPitch >= 500) scores.tummy += 12;

    // Discomfort / Diaper: medium-high fluctuating pitch (440-560 Hz), higher variance
    if (meanPitch >= 440 && meanPitch <= 560) scores.discomfort += 18;
    if (pitchStd >= 65) scores.discomfort += 24;
    if (meanHighRatio >= 0.22 && meanHighRatio < 0.36) scores.discomfort += 12;

    // Wants comfort / attention: shorter intermittent calls with longer pauses
    if (avgBurstMs < 850 && meanPitch < 520) scores.attention += 20;
    if (avgPauseMs > 1300) scores.attention += 26;
    if (meanRms < 0.045) scores.attention += 12;

    const total = Object.values(scores).reduce((a, b) => a + b, 0);
    return Object.entries(scores)
      .map(([id, score]) => ({
        ...CRY_REASONS[id],
        confidence: Math.round((score / total) * 100),
      }))
      .sort((a, b) => b.confidence - a.confidence)
      .slice(0, 3);
  }

  _meanValidPitch(frames) {
    const valid = frames.map((f) => f.pitchHz).filter((p) => p >= 180 && p <= 1200);
    if (!valid.length) return 0;
    return valid.reduce((a, b) => a + b, 0) / valid.length;
  }

  _computeRms(buffer) {
    let sum = 0;
    for (let i = 0; i < buffer.length; i++) {
      sum += buffer[i] * buffer[i];
    }
    return Math.sqrt(sum / buffer.length);
  }

  _estimatePitch(buffer, sampleRate) {
    const rms = this._computeRms(buffer);
    if (rms < 0.004) return { pitchHz: 0, clarity: 0 };

    const minFreq = 180;
    const maxFreq = 1200;
    const minLag = Math.floor(sampleRate / maxFreq);
    const maxLag = Math.min(Math.floor(sampleRate / minFreq), Math.floor(buffer.length / 2));

    const halfLen = Math.floor(buffer.length / 2);
    const corrs = new Float32Array(maxLag + 1);
    let globalMax = 0;
    let globalBestLag = -1;

    for (let lag = minLag; lag <= maxLag; lag++) {
      let num = 0;
      let denA = 0;
      let denB = 0;
      for (let i = 0; i < halfLen; i += 2) {
        const a = buffer[i];
        const b = buffer[i + lag];
        num += a * b;
        denA += a * a;
        denB += b * b;
      }
      const denom = Math.sqrt(denA * denB);
      const corr = denom > 0 ? num / denom : 0;
      corrs[lag] = corr;
      if (corr > globalMax) {
        globalMax = corr;
        globalBestLag = lag;
      }
    }

    if (globalBestLag === -1 || globalMax < 0.18) {
      return { pitchHz: 0, clarity: globalMax };
    }

    // Pick the first local peak reaching >= 82% of globalMax to avoid 2T/3T octave-halving errors
    const peakThreshold = globalMax * 0.82;
    let chosenLag = globalBestLag;
    for (let lag = minLag + 1; lag < maxLag; lag++) {
      if (
        corrs[lag] >= peakThreshold &&
        corrs[lag] >= corrs[lag - 1] &&
        corrs[lag] >= corrs[lag + 1]
      ) {
        chosenLag = lag;
        break;
      }
    }

    return { pitchHz: sampleRate / chosenLag, clarity: corrs[chosenLag] };
  }

  /**
   * Computes linear acoustic power ratios strictly within 80–4500 Hz
   * so high-frequency microphone hiss (6–24 kHz) never dilutes real cry energy.
   */
  _computeSpectralBands(freqFloatData, sampleRate) {
    const nyquist = sampleRate / 2;
    const binHz = nyquist / freqFloatData.length;
    let lowPower = 0;
    let cryPower = 0;
    let highPower = 0;

    for (let i = 1; i < freqFloatData.length; i++) {
      const hz = i * binHz;
      if (hz > 4500) break;
      if (hz < 80) continue;

      const db = freqFloatData[i];
      if (!Number.isFinite(db) || db < -95) continue;
      const power = 10 ** (db / 10);

      if (hz < 280) {
        lowPower += power;
      } else if (hz <= 1600) {
        cryPower += power;
      } else {
        highPower += power;
      }
    }

    const total = lowPower + cryPower + highPower;
    if (total <= 0) {
      return { cryBandRatio: 0, highRatio: 0, vocalRatio: 0 };
    }

    return {
      cryBandRatio: cryPower / total,
      highRatio: highPower / total,
      vocalRatio: (cryPower + highPower) / total,
    };
  }

  _drawWaveform(data) {
    if (!this.ctx || !this.canvas) return;
    const { ctx, canvas } = this;
    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);

    // Midline
    ctx.strokeStyle = 'rgba(36, 33, 38, 0.08)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, h / 2);
    ctx.lineTo(w, h / 2);
    ctx.stroke();

    const colorMap = {
      calm: '#4c8270',
      babble: '#3a5a78',
      fuss: '#d4943a',
      cry: '#c8563d',
    };

    ctx.strokeStyle = colorMap[this.currentState] || '#4c8270';
    ctx.lineWidth = 2.2;
    ctx.beginPath();

    // Boost visual waveform gain slightly for quiet real-room mics so parents see motion clearly
    const step = Math.max(1, Math.floor(data.length / w));
    for (let x = 0; x < w; x++) {
      const idx = x * step;
      const v = Math.max(-1, Math.min(1, (data[idx] || 0) * 2.4));
      const y = h / 2 + v * (h * 0.44);
      if (x === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
  }
}
