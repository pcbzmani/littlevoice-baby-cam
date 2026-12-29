/**
 * Real-time baby speech & early-word listener powered by the Web Speech API.
 * Gracefully degrades on browsers without SpeechRecognition while providing
 * early-word recognition hints and auto-restart during long nursery sessions.
 */

const EARLY_WORD_HINTS = {
  mama: 'Calling for Mom',
  mommy: 'Calling for Mom',
  mom: 'Calling for Mom',
  dada: 'Calling for Dad',
  daddy: 'Calling for Dad',
  baba: 'Calling for Dad / Bottle',
  milk: 'Asking for milk',
  water: 'Asking for water',
  bottle: 'Asking for bottle',
  more: 'Wants more',
  up: 'Wants to be picked up',
  no: 'Expressing a refusal',
  yes: 'Agreeing / happy response',
  hi: 'Saying hello',
  hello: 'Saying hello',
  bye: 'Waving goodbye',
  ball: 'Pointing out a toy / ball',
  hungry: 'Saying he is hungry',
  sleep: 'Feeling sleepy',
  sleepy: 'Feeling sleepy',
};

export function interpretEarlyWords(transcript) {
  const lower = transcript.toLowerCase();
  const matched = [];
  for (const [word, meaning] of Object.entries(EARLY_WORD_HINTS)) {
    const regex = new RegExp(`\\b${word}\\b`, 'i');
    if (regex.test(lower) && !matched.includes(meaning)) {
      matched.push(meaning);
    }
  }
  return matched;
}

export class SpeechTracker {
  constructor({ onStatus, onInterim, onFinal }) {
    this.onStatus = onStatus;
    this.onInterim = onInterim;
    this.onFinal = onFinal;

    this.SpeechRecognition =
      window.SpeechRecognition || window.webkitSpeechRecognition || null;
    this.recognition = null;
    this.active = false;
    this.lang = 'en-US';
    this.restartTimer = null;
  }

  get isSupported() {
    return Boolean(this.SpeechRecognition);
  }

  setLanguage(lang) {
    this.lang = lang || 'en-US';
    if (this.active) {
      this.stop();
      this.start();
    }
  }

  start() {
    if (!this.isSupported) {
      this.onStatus?.('Acoustic mode (browser has no Web Speech API)');
      return false;
    }

    this.stop();
    this.active = true;
    this._launchInstance();
    return true;
  }

  stop() {
    this.active = false;
    if (this.restartTimer) {
      clearTimeout(this.restartTimer);
      this.restartTimer = null;
    }
    if (this.recognition) {
      try {
        this.recognition.onend = null;
        this.recognition.stop();
      } catch (_) {
        // ignore stop errors
      }
      this.recognition = null;
    }
    this.onStatus?.('Mic off');
  }

  _launchInstance() {
    if (!this.active || !this.SpeechRecognition) return;

    const rec = new this.SpeechRecognition();
    rec.lang = this.lang;
    rec.continuous = true;
    rec.interimResults = true;
    rec.maxAlternatives = 1;

    rec.onstart = () => {
      this.onStatus?.(`Listening (${this.lang})`);
    };

    rec.onresult = (event) => {
      let interimText = '';
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const res = event.results[i];
        const text = (res[0]?.transcript || '').trim();
        if (!text) continue;

        if (res.isFinal) {
          const confidence = Math.round((res[0]?.confidence || 0.7) * 100);
          const hints = interpretEarlyWords(text);
          this.onFinal?.({ text, confidence, hints });
        } else {
          interimText += (interimText ? ' ' : '') + text;
        }
      }
      if (interimText) {
        this.onInterim?.(interimText);
      }
    };

    rec.onerror = (event) => {
      if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
        this.active = false;
        this.onStatus?.('Speech permission blocked');
        return;
      }
      if (event.error !== 'no-speech' && event.error !== 'aborted') {
        this.onStatus?.(`Listening paused (${event.error})`);
      }
    };

    rec.onend = () => {
      if (this.active) {
        this.restartTimer = setTimeout(() => {
          this._launchInstance();
        }, 450);
      }
    };

    this.recognition = rec;
    try {
      rec.start();
    } catch (_) {
      // Browser may reject rapid restarts; retry gently
      this.restartTimer = setTimeout(() => this._launchInstance(), 900);
    }
  }
}
