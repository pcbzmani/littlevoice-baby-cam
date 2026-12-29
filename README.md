# LittleVoice — 100% Offline Private Baby Cam & Cry Helper

A **strictly local, zero-network** browser baby monitor that runs completely on your own computer. No audio, no video, no photos, and no telemetry ever leave your device — it works even with Wi-Fi completely turned off.

## Strict Privacy Architecture

- **Browser-Enforced Zero Network (`Content-Security-Policy: connect-src 'none'`):** Both `index.html` and `server.mjs` lock down the page so `fetch`, `XMLHttpRequest`, `WebSocket`, and `sendBeacon` are mathematically blocked by the browser.
- **Zero Cloud AI or Cloud Speech:** Gemini cloud uploads and browser cloud `SpeechRecognition` (which streams mic audio to Google/Apple servers) have been completely removed.
- **Zero External Assets:** No Google Fonts, no CDNs, no analytics, and no external scripts.
- **Loopback-Only Local Server:** `server.mjs` binds exclusively to `127.0.0.1:8787` (never exposed to your local Wi-Fi or the internet) and serves an explicit allowlist of app files.
- **Local-Only Persistence:** Recorded videos & snapshots stay inside your browser's **IndexedDB**, and cry/word timeline notes stay in **localStorage** with 1-click JSON export and 1-click **Wipe All Local Data**.

## Features

- **Live Baby Camera & Auto-Record:** Uses your webcam & microphone locally; automatically records cry clips when crying lasts over 2.2 seconds, plus manual video recording and still snapshots.
- **On-Device Web Audio Cry Clues:** Real-time waveform, dB, fundamental pitch (Hz via autocorrelation), spectral band analysis, and burst-rhythm tracking estimate likely needs (*Hungry*, *Sleepy / Tired*, *Tummy / Gas*, *Uncomfortable*, *Needs Comfort*) with calm care checklists.
- **Offline Baby Vocal & Word Logger:** Automatically detects gentle cooing and babbling via local Web Audio math, plus 1-tap milestone chips (`Mama`, `Dada`, `Milk`, `Water`, `Up`, `Happy Coo`, `Giggle`) and a custom word input.
- **Offline Interactive Demo Mode:** Test all cry profiles (*Calm*, *Hungry*, *Sleepy*, *Gas / Tummy*, *Babbling*) without a camera or crying baby using a local synthesized nursery stream.

## Quick Start

### On Mobile (Android & iPhone — Works in Airplane Mode!)
1. Open **`https://pcbzmani.github.io/littlevoice-baby-cam/`** once on your phone.
2. Wait 2 seconds until the green top badge says **`Offline Ready · Zero Network`**.
3. Install to your Home Screen:
   - **Android (Chrome/Edge):** Tap the **`Install App`** button in the top bar (or browser menu `⋮` → **Add to Home screen / Install app**).
   - **iPhone (Safari):** Tap the **Share** icon → **Add to Home Screen**.
4. You can now turn on **Airplane Mode / Wi-Fi OFF** — LittleVoice opens from your phone's local cache with **zero network traffic**, keeps the screen awake (`Keep awake` toggle), and stores all clips & logs only on your phone.

### On Windows / Laptop (100% Local Loopback)
- **One-Click Windows Launcher:** Double-click **`start-local.bat`** — launches `server.mjs` strictly on `http://127.0.0.1:8787` and opens your browser.
- **Command Line (Node.js):** `node server.mjs` → open `http://127.0.0.1:8787`.
- **Python fallback:** `python -m http.server 8787 --bind 127.0.0.1`.

## Disclaimer

Acoustic cry clues are supportive, non-medical estimates only. Always check on your baby directly and consult a pediatrician if anything seems unusual.
