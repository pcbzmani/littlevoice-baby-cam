/**
 * 100% Offline Interactive Nursery Demo Simulator.
 * Creates a real local MediaStream (canvas video + Web Audio synthesized acoustic stream)
 * so parents can test cry classification, waveform visualization, auto-recording,
 * and milestone logging without needing a live crying baby or webcam attached.
 */

const SAMPLE_BABY_WORDS = [
  'mama... milk',
  'dada!',
  'ba-ba-ba',
  'up please',
  'mama hi!',
  'ball!',
];

export class DemoSimulator {
  constructor({ canvas, onSimulatedSpeech }) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.onSimulatedSpeech = onSimulatedSpeech;

    this.running = false;
    this.scenario = 'calm';
    this.rafId = null;
    this.audioCtx = null;
    this.dest = null;
    this.osc = null;
    this.overtoneOsc = null;
    this.filter = null;
    this.gainNode = null;
    this.overtoneGain = null;
    this.noiseSource = null;
    this.patternTimer = null;
    this.speechStartTimer = null;
    this.speechTimer = null;
    this.speechIdx = 0;
    this.stream = null;
    this.t = 0;
  }

  start(initialScenario = 'calm') {
    this.stop();
    this.running = true;
    this.scenario = initialScenario;

    this.audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    if (this.audioCtx.state === 'suspended') {
      this.audioCtx.resume().catch(() => {});
    }
    this.dest = this.audioCtx.createMediaStreamDestination();

    // Fundamental + harmonic oscillator for realistic baby vocal synthesis
    this.osc = this.audioCtx.createOscillator();
    this.osc.type = 'sawtooth';
    this.osc.frequency.value = 440;

    this.overtoneOsc = this.audioCtx.createOscillator();
    this.overtoneOsc.type = 'triangle';
    this.overtoneOsc.frequency.value = 880;

    const filter = this.audioCtx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 900;
    filter.Q.value = 1.2;
    this.filter = filter;

    this.gainNode = this.audioCtx.createGain();
    this.gainNode.gain.value = 0.0001;

    this.overtoneGain = this.audioCtx.createGain();
    this.overtoneGain.gain.value = 0.0001;

    this.osc.connect(filter);
    filter.connect(this.gainNode);
    this.gainNode.connect(this.dest);

    this.overtoneOsc.connect(this.overtoneGain);
    this.overtoneGain.connect(this.dest);

    // Very soft ambient nursery floor
    const noiseBuf = this.audioCtx.createBuffer(
      1,
      this.audioCtx.sampleRate * 2,
      this.audioCtx.sampleRate
    );
    const data = noiseBuf.getChannelData(0);
    for (let i = 0; i < data.length; i++) {
      data[i] = (Math.random() * 2 - 1) * 0.004;
    }
    this.noiseSource = this.audioCtx.createBufferSource();
    this.noiseSource.buffer = noiseBuf;
    this.noiseSource.loop = true;
    this.noiseSource.connect(this.dest);

    this.osc.start();
    this.overtoneOsc.start();
    this.noiseSource.start();

    const videoTracks =
      typeof this.canvas.captureStream === 'function'
        ? this.canvas.captureStream(24).getVideoTracks()
        : [];
    this.stream = new MediaStream([
      ...videoTracks,
      ...this.dest.stream.getAudioTracks(),
    ]);

    this.setScenario(initialScenario);
    this._renderLoop();

    return { stream: this.stream, audioCtx: this.audioCtx };
  }

  setScenario(name) {
    this.scenario = name;
    clearInterval(this.patternTimer);
    clearTimeout(this.speechStartTimer);
    clearInterval(this.speechTimer);
    this.patternTimer = null;
    this.speechStartTimer = null;
    this.speechTimer = null;

    if (!this.audioCtx || !this.running) return;
    const now = this.audioCtx.currentTime;
    this.gainNode.gain.cancelScheduledValues(now);
    this.overtoneGain.gain.cancelScheduledValues(now);
    this.gainNode.gain.setTargetAtTime(0.0001, now, 0.06);
    this.overtoneGain.gain.setTargetAtTime(0.0001, now, 0.06);

    if (name === 'calm') {
      return;
    }

    if (name === 'hungry') {
      // Rhythmic ~1.0s cry bursts around 445 Hz with 0.55s steady pauses
      const pulse = () => {
        if (!this.running || this.scenario !== 'hungry') return;
        const t = this.audioCtx.currentTime;
        this.filter.Q.setValueAtTime(1.2, t);
        this.filter.frequency.setValueAtTime(950, t);
        this.osc.frequency.setValueAtTime(425, t);
        this.osc.frequency.linearRampToValueAtTime(475, t + 0.45);
        this.osc.frequency.linearRampToValueAtTime(430, t + 1.0);
        this.overtoneOsc.frequency.setValueAtTime(890, t);

        this.gainNode.gain.setValueAtTime(0.001, t);
        this.gainNode.gain.linearRampToValueAtTime(0.24, t + 0.14);
        this.gainNode.gain.setValueAtTime(0.22, t + 0.85);
        this.gainNode.gain.linearRampToValueAtTime(0.001, t + 1.05);
        this.overtoneGain.gain.setValueAtTime(0.04, t + 0.15);
        this.overtoneGain.gain.linearRampToValueAtTime(0.001, t + 1.05);
      };
      pulse();
      this.patternTimer = setInterval(pulse, 1550);
    } else if (name === 'sleepy') {
      // Longer drawn-out ~1.9s lower wails (~385 -> 325 Hz)
      const pulse = () => {
        if (!this.running || this.scenario !== 'sleepy') return;
        const t = this.audioCtx.currentTime;
        this.filter.Q.setValueAtTime(1.2, t);
        this.filter.frequency.setValueAtTime(680, t);
        this.osc.frequency.setValueAtTime(385, t);
        this.osc.frequency.linearRampToValueAtTime(325, t + 1.85);
        this.overtoneOsc.frequency.setValueAtTime(700, t);

        this.gainNode.gain.setValueAtTime(0.001, t);
        this.gainNode.gain.linearRampToValueAtTime(0.2, t + 0.3);
        this.gainNode.gain.setValueAtTime(0.18, t + 1.5);
        this.gainNode.gain.linearRampToValueAtTime(0.001, t + 1.9);
        this.overtoneGain.gain.setValueAtTime(0.02, t + 0.3);
        this.overtoneGain.gain.linearRampToValueAtTime(0.001, t + 1.9);
      };
      pulse();
      this.patternTimer = setInterval(pulse, 2500);
    } else if (name === 'tummy') {
      // High-pitched tense bursts (~630 Hz) with strong high harmonic energy (~2250 Hz)
      const pulse = () => {
        if (!this.running || this.scenario !== 'tummy') return;
        const t = this.audioCtx.currentTime;
        this.filter.Q.setValueAtTime(0.65, t);
        this.filter.frequency.setValueAtTime(1150, t);
        this.osc.frequency.setValueAtTime(620, t);
        this.osc.frequency.linearRampToValueAtTime(685, t + 0.35);
        this.osc.frequency.linearRampToValueAtTime(615, t + 0.92);
        this.overtoneOsc.frequency.setValueAtTime(2250, t);

        this.gainNode.gain.setValueAtTime(0.001, t);
        this.gainNode.gain.linearRampToValueAtTime(0.38, t + 0.05);
        this.gainNode.gain.setValueAtTime(0.35, t + 0.85);
        this.gainNode.gain.linearRampToValueAtTime(0.001, t + 0.96);
        this.overtoneGain.gain.setValueAtTime(0.18, t + 0.05);
        this.overtoneGain.gain.linearRampToValueAtTime(0.001, t + 0.96);
      };
      pulse();
      this.patternTimer = setInterval(pulse, 1200);
    } else if (name === 'babble') {
      // Gentle playful cooing bursts + sample baby words
      const coo = () => {
        if (!this.running || this.scenario !== 'babble') return;
        const t = this.audioCtx.currentTime;
        this.filter.Q.setValueAtTime(1.2, t);
        this.filter.frequency.setValueAtTime(850, t);
        this.osc.frequency.setValueAtTime(340, t);
        this.osc.frequency.linearRampToValueAtTime(420, t + 0.25);
        this.osc.frequency.linearRampToValueAtTime(360, t + 0.5);

        this.gainNode.gain.setValueAtTime(0.001, t);
        this.gainNode.gain.linearRampToValueAtTime(0.032, t + 0.08);
        this.gainNode.gain.linearRampToValueAtTime(0.001, t + 0.52);
      };
      coo();
      this.patternTimer = setInterval(coo, 1400);

      const emitWord = () => {
        if (!this.running || this.scenario !== 'babble') return;
        const phrase = SAMPLE_BABY_WORDS[this.speechIdx % SAMPLE_BABY_WORDS.length];
        this.speechIdx += 1;
        this.onSimulatedSpeech?.(phrase);
      };
      this.speechStartTimer = setTimeout(emitWord, 700);
      this.speechTimer = setInterval(emitWord, 3600);
    }
  }

  stop() {
    this.running = false;
    clearInterval(this.patternTimer);
    clearTimeout(this.speechStartTimer);
    clearInterval(this.speechTimer);
    this.patternTimer = null;
    this.speechStartTimer = null;
    this.speechTimer = null;

    if (this.rafId) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }

    if (this.stream) {
      this.stream.getTracks().forEach((tr) => tr.stop());
      this.stream = null;
    }

    if (this.audioCtx) {
      try {
        this.audioCtx.close();
      } catch (_) {
        // ignore
      }
      this.audioCtx = null;
    }
  }

  _renderLoop() {
    if (!this.running) return;
    this.t += 0.03;
    this._drawNurseryScene();
    this.rafId = requestAnimationFrame(() => this._renderLoop());
  }

  _drawNurseryScene() {
    const { ctx, canvas } = this;
    const w = canvas.width;
    const h = canvas.height;

    // Warm dim nursery gradient
    const bg = ctx.createLinearGradient(0, 0, 0, h);
    bg.addColorStop(0, '#232028');
    bg.addColorStop(1, '#312b36');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);

    // Soft night-light glow
    const glow = ctx.createRadialGradient(w * 0.78, h * 0.25, 10, w * 0.78, h * 0.25, 220);
    glow.addColorStop(0, 'rgba(245, 212, 152, 0.32)');
    glow.addColorStop(1, 'rgba(245, 212, 152, 0)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, w, h);

    // Crescent moon & gentle stars
    ctx.fillStyle = '#f5dfb3';
    ctx.beginPath();
    ctx.arc(w * 0.78, h * 0.22, 24, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#28242e';
    ctx.beginPath();
    ctx.arc(w * 0.78 + 10, h * 0.22 - 4, 21, 0, Math.PI * 2);
    ctx.fill();

    const stars = [
      [0.16, 0.2, 3],
      [0.24, 0.14, 2.2],
      [0.36, 0.24, 2.5],
      [0.64, 0.16, 2.5],
      [0.86, 0.32, 2.2],
    ];
    stars.forEach(([sx, sy, r], idx) => {
      const alpha = 0.4 + 0.4 * Math.sin(this.t * 1.4 + idx);
      ctx.fillStyle = `rgba(245, 223, 179, ${alpha.toFixed(2)})`;
      ctx.beginPath();
      ctx.arc(w * sx, h * sy, r, 0, Math.PI * 2);
      ctx.fill();
    });

    // Blanket & bassinet base
    const breathe = Math.sin(this.t * 1.3) * 4;
    ctx.fillStyle = '#47685c';
    ctx.beginPath();
    ctx.ellipse(w * 0.5, h * 0.86 + breathe * 0.5, 240, 115, 0, Math.PI, 0, false);
    ctx.fill();

    // Baby head
    const wobble =
      this.scenario === 'hungry' || this.scenario === 'tummy'
        ? Math.sin(this.t * 9) * 3.5
        : this.scenario === 'babble'
        ? Math.sin(this.t * 3.2) * 3
        : 0;

    const cx = w * 0.5 + wobble;
    const cy = h * 0.56 + breathe * 0.4;

    ctx.fillStyle = '#f2cfb6';
    ctx.beginPath();
    ctx.arc(cx, cy, 66, 0, Math.PI * 2);
    ctx.fill();

    // Soft hair curl
    ctx.strokeStyle = '#5f463a';
    ctx.lineWidth = 4;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.arc(cx, cy - 58, 16, Math.PI * 0.2, Math.PI * 1.3);
    ctx.stroke();

    // Rosy cheeks
    const cheekAlpha = this.scenario === 'calm' ? 0.24 : 0.42;
    ctx.fillStyle = `rgba(217, 107, 82, ${cheekAlpha})`;
    ctx.beginPath();
    ctx.arc(cx - 32, cy + 12, 12, 0, Math.PI * 2);
    ctx.arc(cx + 32, cy + 12, 12, 0, Math.PI * 2);
    ctx.fill();

    // Eyes
    ctx.strokeStyle = '#2d262b';
    ctx.lineWidth = 3.5;
    if (this.scenario === 'calm' || this.scenario === 'sleepy') {
      // Peaceful closed arcs
      ctx.beginPath();
      ctx.arc(cx - 22, cy - 4, 10, 0.15 * Math.PI, 0.85 * Math.PI);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(cx + 22, cy - 4, 10, 0.15 * Math.PI, 0.85 * Math.PI);
      ctx.stroke();
    } else if (this.scenario === 'babble') {
      // Bright awake eyes
      ctx.fillStyle = '#2d262b';
      ctx.beginPath();
      ctx.arc(cx - 22, cy - 6, 6, 0, Math.PI * 2);
      ctx.arc(cx + 22, cy - 6, 6, 0, Math.PI * 2);
      ctx.fill();
    } else {
      // Tightly squinted crying eyes
      ctx.beginPath();
      ctx.moveTo(cx - 32, cy - 10);
      ctx.lineTo(cx - 14, cy - 4);
      ctx.lineTo(cx - 32, cy + 2);
      ctx.moveTo(cx + 32, cy - 10);
      ctx.lineTo(cx + 14, cy - 4);
      ctx.lineTo(cx + 32, cy + 2);
      ctx.stroke();
    }

    // Mouth
    if (this.scenario === 'calm') {
      ctx.beginPath();
      ctx.arc(cx, cy + 22, 9, 0.1 * Math.PI, 0.9 * Math.PI);
      ctx.stroke();
    } else if (this.scenario === 'babble') {
      const open = 6 + Math.abs(Math.sin(this.t * 4.5)) * 7;
      ctx.fillStyle = '#a3483c';
      ctx.beginPath();
      ctx.ellipse(cx, cy + 24, 13, open, 0, 0, Math.PI * 2);
      ctx.fill();
    } else {
      const open = 11 + Math.abs(Math.sin(this.t * 6)) * 8;
      ctx.fillStyle = '#8f332c';
      ctx.beginPath();
      ctx.ellipse(cx, cy + 26, 17, open, 0, 0, Math.PI * 2);
      ctx.fill();
    }

    // Subtle Demo label (local system font only)
    ctx.fillStyle = 'rgba(255, 255, 255, 0.58)';
    ctx.font = '600 14px system-ui, -apple-system, "Segoe UI", sans-serif';
    ctx.fillText(`LOCAL DEMO NURSERY · ${this.scenario.toUpperCase()}`, 32, h - 84);
  }
}
