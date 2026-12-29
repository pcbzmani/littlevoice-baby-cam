/**
 * 100% On-Device Early-Word & Vocalization Interpreter.
 *
 * Intentionally does NOT use window.SpeechRecognition / webkitSpeechRecognition,
 * because Chrome, Edge, and Safari stream microphone audio to external cloud
 * servers for speech-to-text. Instead, LittleVoice detects cooing/babbling
 * purely with local Web Audio math and gives parents 1-tap offline milestone
 * chips + custom notes to log early baby words with zero network traffic.
 */

const EARLY_WORD_HINTS = {
  mama: 'Calling for Mom',
  amma: 'Calling for Mom',
  mommy: 'Calling for Mom',
  mom: 'Calling for Mom',
  dada: 'Calling for Dad',
  appa: 'Calling for Dad',
  papa: 'Calling for Dad',
  daddy: 'Calling for Dad',
  baba: 'Calling for Dad / Bottle',
  milk: 'Asking for milk',
  paal: 'Asking for milk',
  water: 'Asking for water',
  thanni: 'Asking for water',
  bottle: 'Asking for bottle',
  more: 'Wants more',
  up: 'Wants to be picked up',
  no: 'Expressing a refusal',
  yes: 'Agreeing / happy response',
  hi: 'Saying hello',
  hello: 'Saying hello',
  bye: 'Waving goodbye',
  ball: 'Pointing out a toy / ball',
  hungry: 'Saying they are hungry',
  sleep: 'Feeling sleepy',
  sleepy: 'Feeling sleepy',
  coo: 'Happy melodic cooing',
  cooing: 'Happy melodic cooing',
  giggle: 'Joyful laugh or giggle',
  laugh: 'Joyful laugh or giggle',
};

export const QUICK_BABY_WORDS = [
  { label: 'Mama', text: 'Mama' },
  { label: 'Dada', text: 'Dada' },
  { label: 'Milk', text: 'Milk' },
  { label: 'Water', text: 'Water' },
  { label: 'Up', text: 'Up please' },
  { label: 'Happy Coo', text: 'Happy cooing' },
  { label: 'Giggle', text: 'Sweet giggle' },
];

export function interpretEarlyWords(transcript) {
  const lower = String(transcript || '').toLowerCase();
  const matched = [];
  for (const [word, meaning] of Object.entries(EARLY_WORD_HINTS)) {
    const regex = new RegExp(`\\b${word}\\b`, 'i');
    if (regex.test(lower) && !matched.includes(meaning)) {
      matched.push(meaning);
    }
  }
  return matched;
}

export function classifyVocalSound(pitchHz, highRatio = 0) {
  if (pitchHz >= 520 && highRatio >= 0.18) {
    return 'Bright squeal or playful giggle';
  }
  if (pitchHz >= 420) {
    return 'Playful high-pitched cooing / babbling';
  }
  if (pitchHz >= 260) {
    return 'Soft melodic cooing or early syllables';
  }
  return 'Gentle babbling or vocal practice';
}
