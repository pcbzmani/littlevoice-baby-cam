# LittleVoice — Baby Cam, Cry Clues & Speech Listener

A private, browser-based baby camera web app that records video, listens for crying patterns to suggest likely needs, transcribes early baby words/babbling, and optionally connects to Gemini AI for deeper audio + visual analysis.

## Features

- **Live Camera & Local Video Recording** (`js/recorder.js`, `js/storage.js`):
  - Opens your front or back camera & microphone right in Chrome, Edge, or Safari.
  - Record videos manually, snap still photos, or leave **Auto-record cry** enabled to automatically record whenever sustained crying is detected.
  - Clips and photos are stored privately in your browser's IndexedDB and can be played back or downloaded (`.webm` / `.mp4` / `.png`).
- **On-Device Cry Detection & Reason Clues** (`js/cryAnalyzer.js`):
  - Uses the Web Audio API to track loudness (dB), fundamental pitch (Hz), harmonicity, and cry burst rhythm in real time.
  - Suggests likely non-medical needs (**Hungry**, **Sleepy / Overtired**, **Tummy / Gas**, **Diaper / Uncomfortable**, or **Needs Comfort**) with a tailored parent checklist.
  - Adjustable sensitivity slider for quiet rooms vs. white-noise machines.
- **Baby Speech & Early-Word Listener** (`js/speechTracker.js`):
  - Uses the browser's Web Speech API (supports English, Arabic, Spanish, French, Hindi, Urdu, Mandarin, etc.) to catch early words (`mama`, `dada`, `milk`, `water`, `up`, `more`, etc.) and logs cooing/babbling moments on a timestamped timeline.
- **Optional Gemini AI Deep Analysis** (`js/geminiAnalyzer.js`):
  - Off by default — **zero cloud calls** unless you paste your own Gemini API key in **Settings & AI**.
  - Captures a 5-second audio clip + camera snapshot and asks Gemini (`gemini-2.5-flash` or `gemini-2.5-pro`) why your baby may be crying and what he might be trying to say.
- **Interactive Demo Mode** (`js/demoSimulator.js`):
  - Test Hungry, Sleepy, Gas/Tummy cries, Baby Babbling, waveform visuals, and auto-recording without needing a camera or a crying baby.

## How to Run Locally

Because browsers require a secure context (`http://localhost` or `https://`) for camera & microphone access, serve the folder with any static server:

```bash
# Option 1: Python 3
python3 -m http.server 8080

# Option 2: Node.js
npx serve -l 8080
```

Then open **http://localhost:8080** in Chrome, Edge, or Safari.

> **Using on a phone?** Mobile browsers require **HTTPS** to access the camera on a remote address. You can host this static folder over HTTPS (for example on Google Cloud / Firebase Hosting, Netlify, or GitHub Pages) to open it directly on your phone.

## Important Safety & Privacy Note

- **100% private by default**: All audio, video, and recordings remain inside your browser unless you explicitly add a Gemini API key and trigger AI analysis.
- **Not medical advice**: Cry-reason clues and AI interpretations are helpful parenting hints only — never a substitute for checking on your baby directly or consulting a pediatrician.
