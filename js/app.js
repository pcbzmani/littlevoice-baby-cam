/**
 * Main controller for LittleVoice — Baby Cam, Cry Clues & Speech Listener.
 */

import { CryAnalyzer, getSensitivityMeta } from './cryAnalyzer.js';
import { SpeechTracker, interpretEarlyWords } from './speechTracker.js';
import {
  VideoRecorder,
  captureFrameBlob,
  recordAudioSnippet,
  formatDuration,
} from './recorder.js';
import {
  loadSettings,
  saveSettings,
  saveClip,
  getAllClips,
  deleteClip,
  clearAllClips,
} from './storage.js';
import { analyzeBabyWithGemini } from './geminiAnalyzer.js';
import { DemoSimulator } from './demoSimulator.js';

const dom = {
  privacyBadge: document.getElementById('privacyBadge'),
  privacyBadgeText: document.getElementById('privacyBadgeText'),
  demoModeBtn: document.getElementById('demoModeBtn'),
  settingsBtn: document.getElementById('settingsBtn'),

  cameraVideo: document.getElementById('cameraVideo'),
  demoCanvas: document.getElementById('demoCanvas'),
  cameraIdleOverlay: document.getElementById('cameraIdleOverlay'),
  startCameraBtn: document.getElementById('startCameraBtn'),
  startDemoOverlayBtn: document.getElementById('startDemoOverlayBtn'),
  cameraErrorText: document.getElementById('cameraErrorText'),

  liveStateBadge: document.getElementById('liveStateBadge'),
  liveStateText: document.getElementById('liveStateText'),
  recordingPill: document.getElementById('recordingPill'),
  recordingTimer: document.getElementById('recordingTimer'),
  demoSimulatorBar: document.getElementById('demoSimulatorBar'),

  toggleCameraBtn: document.getElementById('toggleCameraBtn'),
  toggleCameraLabel: document.getElementById('toggleCameraLabel'),
  recordBtn: document.getElementById('recordBtn'),
  recordBtnLabel: document.getElementById('recordBtnLabel'),
  snapshotBtn: document.getElementById('snapshotBtn'),
  flipCameraBtn: document.getElementById('flipCameraBtn'),
  autoRecordToggle: document.getElementById('autoRecordToggle'),
  analyzeAiBtn: document.getElementById('analyzeAiBtn'),
  analyzeAiLabel: document.getElementById('analyzeAiLabel'),

  waveformCanvas: document.getElementById('waveformCanvas'),
  metricDb: document.getElementById('metricDb'),
  metricPitch: document.getElementById('metricPitch'),
  speechStatusBadge: document.getElementById('speechStatusBadge'),
  liveSpeechText: document.getElementById('liveSpeechText'),

  insightHeadline: document.getElementById('insightHeadline'),
  insightSourceTag: document.getElementById('insightSourceTag'),
  insightSummary: document.getElementById('insightSummary'),
  reasonBreakdown: document.getElementById('reasonBreakdown'),
  careChecklistWrap: document.getElementById('careChecklistWrap'),
  careChecklist: document.getElementById('careChecklist'),

  timelineList: document.getElementById('timelineList'),
  filterTabs: Array.from(document.querySelectorAll('.filter-tab')),

  clipsGrid: document.getElementById('clipsGrid'),
  clipCountLabel: document.getElementById('clipCountLabel'),
  clearLibraryBtn: document.getElementById('clearLibraryBtn'),

  settingsModal: document.getElementById('settingsModal'),
  settingsForm: document.getElementById('settingsForm'),
  closeSettingsBtn: document.getElementById('closeSettingsBtn'),
  sensitivityRange: document.getElementById('sensitivityRange'),
  sensitivityValue: document.getElementById('sensitivityValue'),
  speechLangSelect: document.getElementById('speechLangSelect'),
  geminiApiKeyInput: document.getElementById('geminiApiKeyInput'),
  geminiModelSelect: document.getElementById('geminiModelSelect'),
  autoGeminiCryToggle: document.getElementById('autoGeminiCryToggle'),
  clearApiKeyBtn: document.getElementById('clearApiKeyBtn'),
};

let settings = loadSettings();
let activeStream = null;
let mode = 'idle'; // 'idle' | 'camera' | 'demo'
let facingMode = 'user';
let autoRecordingActive = false;
let lastAutoGeminiTs = 0;
let aiBusy = false;
let aiInsightLockUntil = 0;
let latestReasonLabel = '';
let latestSpeechSnippet = '';
let currentFilter = 'all';
let timelineItems = [];
let clipObjectUrls = new Map();

// Core engines
const cryAnalyzer = new CryAnalyzer({
  waveformCanvas: dom.waveformCanvas,
  onUpdate: handleAcousticUpdate,
  onCryEpisode: handleCryEpisode,
  onBabbleDetected: handleAcousticBabble,
});

const speechTracker = new SpeechTracker({
  onStatus: (status) => {
    dom.speechStatusBadge.textContent = status;
  },
  onInterim: (text) => {
    dom.liveSpeechText.textContent = `“${text}…”`;
    dom.liveSpeechText.classList.add('is-interim');
  },
  onFinal: ({ text, hints }) => {
    latestSpeechSnippet = text;
    dom.liveSpeechText.textContent = `“${text}”`;
    dom.liveSpeechText.classList.remove('is-interim');
    addTimelineItem({
      kind: 'speech',
      title: 'Baby Speech',
      text: `“${text}”`,
      sub: hints.length ? `Possible meaning: ${hints.join(' · ')}` : 'Captured via on-device browser speech recognition',
    });
  },
});

const videoRecorder = new VideoRecorder({
  onTick: (formatted) => {
    dom.recordingTimer.textContent = formatted;
  },
  onStateChange: (recording) => {
    dom.recordingPill.classList.toggle('hidden', !recording);
    dom.recordBtn.classList.toggle('is-recording', recording);
    dom.recordBtnLabel.textContent = recording ? 'Stop Recording' : 'Record Video';
    if (!recording) {
      autoRecordingActive = false;
    }
  },
  onSaved: async (clip) => {
    await saveClip(clip);
    await renderClipsLibrary();
    addTimelineItem({
      kind: clip.trigger === 'auto-cry' ? 'cry' : 'speech',
      title: clip.trigger === 'auto-cry' ? 'Auto-Saved Cry Video' : 'Video Saved',
      text: `${clip.title} (${formatDuration(clip.durationMs)})`,
      sub: clip.note || 'Stored privately in your browser library below.',
    });
  },
});

const demoSimulator = new DemoSimulator({
  canvas: dom.demoCanvas,
  onSimulatedSpeech: (phrase) => {
    latestSpeechSnippet = phrase;
    const hints = interpretEarlyWords(phrase);
    dom.liveSpeechText.textContent = `“${phrase}”`;
    dom.liveSpeechText.classList.remove('is-interim');
    addTimelineItem({
      kind: 'speech',
      title: 'Baby Speech (Demo)',
      text: `“${phrase}”`,
      sub: hints.length ? `Possible meaning: ${hints.join(' · ')}` : 'Simulated early baby babble',
    });
  },
});

// =========================================================================
// Initialization
// =========================================================================

function init() {
  applySettingsToUI();
  bindEvents();
  renderClipsLibrary();
  cryAnalyzer._drawFlatWaveform();
}

function applySettingsToUI() {
  dom.autoRecordToggle.checked = Boolean(settings.autoRecord);
  dom.sensitivityRange.value = String(settings.sensitivity);
  dom.sensitivityValue.textContent = getSensitivityMeta(settings.sensitivity).label;
  dom.speechLangSelect.value = settings.speechLang;
  dom.geminiApiKeyInput.value = settings.geminiApiKey || '';
  dom.geminiModelSelect.value = settings.geminiModel || 'gemini-2.5-flash';
  dom.autoGeminiCryToggle.checked = Boolean(settings.autoGeminiOnCry);

  cryAnalyzer.setSensitivity(settings.sensitivity);
  speechTracker.setLanguage(settings.speechLang);

  const hasAiKey = Boolean(settings.geminiApiKey?.trim());
  dom.privacyBadge.classList.toggle('status-chip--ai', hasAiKey);
  dom.privacyBadgeText.textContent = hasAiKey
    ? 'Private + Gemini AI Ready'
    : 'On-Device Private';
  dom.analyzeAiLabel.textContent = hasAiKey ? 'Ask Gemini AI' : 'Set up Gemini AI';
}

function bindEvents() {
  dom.startCameraBtn.addEventListener('click', () => startCamera());
  dom.startDemoOverlayBtn.addEventListener('click', () => startDemo('hungry'));
  dom.demoModeBtn.addEventListener('click', () => {
    if (mode === 'demo') stopActiveSession();
    else startDemo('hungry');
  });

  dom.toggleCameraBtn.addEventListener('click', () => {
    if (mode !== 'idle') stopActiveSession();
    else startCamera();
  });

  dom.flipCameraBtn.addEventListener('click', async () => {
    if (mode !== 'camera') return;
    facingMode = facingMode === 'user' ? 'environment' : 'user';
    await startCamera();
  });

  dom.recordBtn.addEventListener('click', () => {
    if (videoRecorder.isRecording) {
      videoRecorder.stop();
    } else if (activeStream) {
      videoRecorder.start(activeStream, {
        title: mode === 'demo' ? 'Demo Recording' : 'Baby Video',
        note: latestReasonLabel ? `Mood: ${latestReasonLabel}` : 'Manual recording',
        trigger: 'manual',
      });
    }
  });

  dom.snapshotBtn.addEventListener('click', handleSnapshot);

  dom.autoRecordToggle.addEventListener('change', () => {
    settings.autoRecord = dom.autoRecordToggle.checked;
    saveSettings(settings);
  });

  dom.analyzeAiBtn.addEventListener('click', () => {
    if (!settings.geminiApiKey?.trim()) {
      openSettingsModal();
      return;
    }
    runGeminiAnalysis('manual');
  });

  // Demo scenario buttons
  dom.demoSimulatorBar.querySelectorAll('.demo-chip').forEach((btn) => {
    btn.addEventListener('click', () => {
      const scenario = btn.dataset.demo;
      setDemoScenario(scenario);
    });
  });

  // Timeline filter tabs
  dom.filterTabs.forEach((tab) => {
    tab.addEventListener('click', () => {
      currentFilter = tab.dataset.filter;
      dom.filterTabs.forEach((t) => {
        const active = t === tab;
        t.classList.toggle('active', active);
        t.setAttribute('aria-selected', String(active));
      });
      renderTimeline();
    });
  });

  // Clear recordings library
  dom.clearLibraryBtn.addEventListener('click', async () => {
    if (!confirm('Delete all saved videos and photos from this browser?')) return;
    await clearAllClips();
    await renderClipsLibrary();
  });

  // Settings Modal
  dom.settingsBtn.addEventListener('click', openSettingsModal);
  dom.closeSettingsBtn.addEventListener('click', () => dom.settingsModal.close());
  dom.sensitivityRange.addEventListener('input', () => {
    const val = Number(dom.sensitivityRange.value);
    dom.sensitivityValue.textContent = getSensitivityMeta(val).label;
  });

  dom.clearApiKeyBtn.addEventListener('click', () => {
    dom.geminiApiKeyInput.value = '';
    dom.autoGeminiCryToggle.checked = false;
  });

  dom.settingsForm.addEventListener('submit', (e) => {
    e.preventDefault();
    settings = {
      ...settings,
      sensitivity: Number(dom.sensitivityRange.value),
      speechLang: dom.speechLangSelect.value,
      geminiApiKey: dom.geminiApiKeyInput.value.trim(),
      geminiModel: dom.geminiModelSelect.value,
      autoGeminiOnCry: dom.autoGeminiCryToggle.checked,
    };
    saveSettings(settings);
    applySettingsToUI();
    dom.settingsModal.close();
  });
}

function openSettingsModal() {
  applySettingsToUI();
  dom.settingsModal.showModal();
}

// =========================================================================
// Camera & Demo Lifecycle
// =========================================================================

async function startCamera() {
  stopActiveSession();
  dom.cameraErrorText.classList.add('hidden');

  if (!navigator.mediaDevices?.getUserMedia) {
    showCameraError(
      'Your browser does not allow camera access on this address. Open LittleVoice on localhost or HTTPS, or click "Launch Demo Mode" to test right now.'
    );
    return;
  }

  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      video: {
        facingMode: { ideal: facingMode },
        width: { ideal: 1280 },
        height: { ideal: 720 },
      },
      audio: {
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: true,
      },
    });

    activeStream = stream;
    mode = 'camera';

    dom.cameraVideo.srcObject = stream;
    dom.cameraVideo.classList.remove('hidden');
    dom.demoCanvas.classList.add('hidden');
    dom.demoSimulatorBar.classList.add('hidden');
    dom.cameraIdleOverlay.classList.add('hidden');

    setControlsActive(true, false);
    cryAnalyzer.start(stream);
    speechTracker.start();
    dom.liveSpeechText.textContent = 'Listening for baby words, cooing, or cries…';
    dom.liveSpeechText.classList.add('is-interim');
  } catch (err) {
    const friendly =
      err?.name === 'NotAllowedError'
        ? 'Camera & microphone permission was denied. Please allow access in your browser address bar, or try Demo Mode.'
        : err?.name === 'NotFoundError'
        ? 'No camera or microphone was detected on this device. You can try Demo Mode to preview all features.'
        : `Could not open camera (${err?.message || 'unknown error'}). Try Demo Mode to test the interface.`;
    showCameraError(friendly);
  }
}

function startDemo(initialScenario = 'hungry') {
  stopActiveSession();
  dom.cameraErrorText.classList.add('hidden');

  const { stream, audioCtx } = demoSimulator.start(initialScenario);
  activeStream = stream;
  mode = 'demo';

  dom.cameraVideo.classList.add('hidden');
  dom.demoCanvas.classList.remove('hidden');
  dom.demoSimulatorBar.classList.remove('hidden');
  dom.cameraIdleOverlay.classList.add('hidden');

  setControlsActive(true, true);
  cryAnalyzer.externalAudioCtx = true;
  cryAnalyzer.start(stream, audioCtx);
  dom.speechStatusBadge.textContent = 'Demo listener active';
  dom.liveSpeechText.textContent = 'Switch scenarios above to simulate crying or baby words…';
  dom.liveSpeechText.classList.add('is-interim');

  highlightDemoChip(initialScenario);
}

function setDemoScenario(scenario) {
  if (mode !== 'demo') return;
  demoSimulator.setScenario(scenario);
  highlightDemoChip(scenario);
  if (scenario === 'calm') {
    dom.liveSpeechText.textContent = 'Nursery is calm and quiet…';
    dom.liveSpeechText.classList.add('is-interim');
  }
}

function highlightDemoChip(scenario) {
  dom.demoSimulatorBar.querySelectorAll('.demo-chip').forEach((chip) => {
    chip.classList.toggle('active', chip.dataset.demo === scenario);
  });
}

function stopActiveSession() {
  if (videoRecorder.isRecording) {
    videoRecorder.stop();
  }
  cryAnalyzer.stop();
  cryAnalyzer.externalAudioCtx = false;
  speechTracker.stop();
  demoSimulator.stop();

  if (activeStream) {
    activeStream.getTracks().forEach((tr) => tr.stop());
    activeStream = null;
  }

  dom.cameraVideo.srcObject = null;
  dom.cameraIdleOverlay.classList.remove('hidden');
  dom.demoSimulatorBar.classList.add('hidden');
  mode = 'idle';

  setControlsActive(false, false);
  updateStateHud('idle', 'Standby');
  dom.metricDb.textContent = '-- dB';
  dom.metricPitch.textContent = '-- Hz';
  dom.liveSpeechText.textContent = 'Start the camera or Demo Mode to hear baby words and babbling…';
  dom.liveSpeechText.classList.remove('is-interim');
}

function setControlsActive(active, isDemo) {
  dom.toggleCameraLabel.textContent = active
    ? isDemo
      ? 'Stop Demo'
      : 'Stop Camera'
    : 'Start Camera';
  dom.demoModeBtn.querySelector('span').textContent = isDemo ? 'Exit Demo' : 'Try Demo';
  dom.recordBtn.disabled = !active;
  dom.snapshotBtn.disabled = !active;
  dom.flipCameraBtn.disabled = !active || isDemo;
  dom.analyzeAiBtn.disabled = !active;
}

function showCameraError(msg) {
  dom.cameraErrorText.textContent = msg;
  dom.cameraErrorText.classList.remove('hidden');
}

// =========================================================================
// Acoustic Cry & Speech Handlers
// =========================================================================

function handleAcousticUpdate(data) {
  dom.metricDb.textContent = `${data.db} dB`;
  dom.metricPitch.textContent = data.pitchHz > 0 ? `${data.pitchHz} Hz` : '-- Hz';

  const hudLabels = {
    calm: 'Calm & Quiet',
    babble: 'Cooing / Babbling',
    fuss: 'Fussing',
    cry: 'Crying Detected',
  };
  updateStateHud(data.state, hudLabels[data.state] || 'Listening');

  // Auto-record video when crying sustains > 2.2s
  if (settings.autoRecord && activeStream) {
    if (data.state === 'cry' && data.cryDurationMs >= 2200 && !videoRecorder.isRecording) {
      autoRecordingActive = true;
      const topLabel = data.reasons[0]?.shortLabel || 'Crying';
      videoRecorder.start(activeStream, {
        title: `Cry Clip · ${topLabel}`,
        note: `Auto-recorded when crying was detected (${data.pitchHz || '--'} Hz)`,
        trigger: 'auto-cry',
      });
    } else if (autoRecordingActive && videoRecorder.isRecording && data.calmDurationMs >= 6500) {
      videoRecorder.stop();
    }
  }

  // Optional auto Gemini AI when crying sustains > 5s (max once per 60s)
  if (
    settings.autoGeminiOnCry &&
    settings.geminiApiKey?.trim() &&
    data.state === 'cry' &&
    data.cryDurationMs >= 5000 &&
    !aiBusy &&
    Date.now() - lastAutoGeminiTs > 60000
  ) {
    lastAutoGeminiTs = Date.now();
    runGeminiAnalysis('auto');
  }

  // Avoid overwriting a fresh Gemini AI insight for 15 seconds
  if (Date.now() < aiInsightLockUntil) return;

  if ((data.state === 'cry' || data.state === 'fuss') && data.reasons.length > 0) {
    const top = data.reasons[0];
    latestReasonLabel = top.shortLabel;
    renderInsightCard({
      headline: data.state === 'cry' ? top.label : `Fussing · ${top.shortLabel}`,
      summary: top.summary,
      sourceLabel: 'On-Device Clues',
      sourceKind: 'cry',
      reasons: data.reasons.map((r) => ({ label: r.shortLabel, pct: r.confidence })),
      checklist: top.checklist,
    });
  } else if (data.state === 'babble') {
    latestReasonLabel = 'Babbling';
    renderInsightCard({
      headline: 'Happy cooing or early speech',
      summary:
        'Soft, melodic vocal sounds detected without cry tension. Watch the speech caption strip for early words.',
      sourceLabel: 'On-Device',
      sourceKind: 'default',
      reasons: [],
      checklist: [],
    });
  } else {
    latestReasonLabel = '';
    renderInsightCard({
      headline: 'All calm in the nursery',
      summary:
        'Background sound is peaceful. LittleVoice is quietly listening for crying patterns or early words.',
      sourceLabel: 'On-Device',
      sourceKind: 'default',
      reasons: [],
      checklist: [],
    });
  }
}

function handleCryEpisode({ topReason, pitchHz }) {
  addTimelineItem({
    kind: 'cry',
    title: `Cry Detected · ${topReason.shortLabel} (${topReason.confidence}%)`,
    text: topReason.summary,
    sub: pitchHz ? `Avg cry pitch ~${pitchHz} Hz · On-device pattern clue` : 'On-device pattern clue',
  });
}

function handleAcousticBabble({ label, pitchHz }) {
  addTimelineItem({
    kind: 'speech',
    title: 'Baby Vocalization',
    text: label,
    sub: pitchHz ? `Voice pitch ~${pitchHz} Hz` : 'Gentle non-cry sounds',
  });
}

function updateStateHud(state, text) {
  dom.liveStateText.textContent = text;
  dom.liveStateBadge.className = `hud-pill hud-pill--${state}`;
}

function renderInsightCard({ headline, summary, sourceLabel, sourceKind, reasons, checklist }) {
  dom.insightHeadline.textContent = headline;
  dom.insightSummary.textContent = summary;
  dom.insightSourceTag.textContent = sourceLabel;
  dom.insightSourceTag.className =
    sourceKind === 'ai'
      ? 'source-tag source-tag--ai'
      : sourceKind === 'cry'
      ? 'source-tag source-tag--cry'
      : 'source-tag';

  if (!reasons || reasons.length === 0) {
    dom.reasonBreakdown.innerHTML =
      '<div class="reason-empty">No cry signals right now — listening calmly…</div>';
  } else {
    dom.reasonBreakdown.innerHTML = reasons
      .map(
        (r, idx) => `
      <div class="reason-row ${idx === 0 ? 'is-top' : ''}">
        <div class="reason-row-top">
          <span class="reason-name">${escapeHtml(r.label)}</span>
          <span class="reason-pct mono">${r.pct}%</span>
        </div>
        <div class="reason-bar-bg">
          <div class="reason-bar-fill" style="width: ${Math.max(8, Math.min(100, r.pct))}%"></div>
        </div>
      </div>`
      )
      .join('');
  }

  if (checklist && checklist.length > 0) {
    dom.careChecklistWrap.classList.remove('hidden');
    dom.careChecklist.innerHTML = checklist
      .map((step) => `<li>${escapeHtml(step)}</li>`)
      .join('');
  } else {
    dom.careChecklistWrap.classList.add('hidden');
    dom.careChecklist.innerHTML = '';
  }
}

// =========================================================================
// Optional Gemini AI Analysis
// =========================================================================

async function runGeminiAnalysis(trigger = 'manual') {
  if (!activeStream || aiBusy) return;
  aiBusy = true;
  dom.analyzeAiBtn.disabled = true;
  dom.analyzeAiLabel.textContent = 'Listening 5s…';

  try {
    const sourceEl = mode === 'demo' ? dom.demoCanvas : dom.cameraVideo;
    const [imageBlob, audioBlob] = await Promise.all([
      captureFrameBlob(sourceEl, 'image/jpeg', 0.82),
      recordAudioSnippet(activeStream, 5000),
    ]);

    dom.analyzeAiLabel.textContent = 'Asking Gemini…';
    const result = await analyzeBabyWithGemini({
      apiKey: settings.geminiApiKey.trim(),
      model: settings.geminiModel,
      audioBlob,
      imageBlob,
      recentSpeech: latestSpeechSnippet,
    });

    aiInsightLockUntil = Date.now() + 18000;
    const reasonBars = [{ label: result.likelyReason, pct: result.confidence }];
    if (result.runnerUpReason) {
      reasonBars.push({ label: result.runnerUpReason, pct: result.runnerUpConfidence });
    }

    renderInsightCard({
      headline: result.likelyReason,
      summary: `${result.explanation} Heard: ${result.whatBabySaid}`,
      sourceLabel: 'Gemini AI',
      sourceKind: 'ai',
      reasons: reasonBars,
      checklist: result.gentleNextSteps,
    });

    if (result.whatBabySaid && !/no (speech|clear words)/i.test(result.whatBabySaid)) {
      dom.liveSpeechText.textContent = result.whatBabySaid;
      dom.liveSpeechText.classList.remove('is-interim');
    }

    addTimelineItem({
      kind: 'ai',
      title: `Gemini AI · ${result.likelyReason} (${result.confidence}%)`,
      text: result.explanation,
      sub: `Speech / Sounds: ${result.whatBabySaid}`,
    });
  } catch (err) {
    if (trigger === 'manual') {
      addTimelineItem({
        kind: 'ai',
        title: 'Gemini AI Notice',
        text: err.message || 'Could not reach Gemini API.',
        sub: 'Check your API key in Settings & AI. On-device monitoring continues normally.',
      });
    }
  } finally {
    aiBusy = false;
    dom.analyzeAiBtn.disabled = mode === 'idle';
    dom.analyzeAiLabel.textContent = settings.geminiApiKey?.trim()
      ? 'Ask Gemini AI'
      : 'Set up Gemini AI';
  }
}

// =========================================================================
// Snapshot & Clips Library
// =========================================================================

async function handleSnapshot() {
  if (mode === 'idle') return;
  const sourceEl = mode === 'demo' ? dom.demoCanvas : dom.cameraVideo;
  const blob = await captureFrameBlob(sourceEl, 'image/png', 1);
  if (!blob) return;

  await saveClip({
    id: `img_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    kind: 'photo',
    createdAt: Date.now(),
    durationMs: 0,
    title: mode === 'demo' ? 'Demo Snapshot' : 'Baby Photo',
    note: latestReasonLabel ? `Mood: ${latestReasonLabel}` : 'Captured from live feed',
    trigger: 'manual',
    mimeType: 'image/png',
    ext: 'png',
    blob,
  });

  await renderClipsLibrary();
}

async function renderClipsLibrary() {
  // Revoke previous object URLs to avoid memory leaks
  for (const url of clipObjectUrls.values()) {
    URL.revokeObjectURL(url);
  }
  clipObjectUrls.clear();

  const clips = await getAllClips();
  dom.clipCountLabel.textContent = `${clips.length} ${clips.length === 1 ? 'item' : 'items'}`;
  dom.clearLibraryBtn.classList.toggle('hidden', clips.length === 0);

  if (clips.length === 0) {
    dom.clipsGrid.innerHTML = `
      <div class="empty-library">
        <p>Your recorded clips and snapshots will appear here.</p>
        <span>Record manually anytime, or leave <strong>Auto-record cry</strong> on to automatically save cry moments so you can review or download them.</span>
      </div>`;
    return;
  }

  dom.clipsGrid.innerHTML = '';
  for (const clip of clips) {
    const url = URL.createObjectURL(clip.blob);
    clipObjectUrls.set(clip.id, url);

    const card = document.createElement('article');
    card.className = 'clip-card';

    const mediaHtml =
      clip.kind === 'video'
        ? `<video class="clip-media" src="${url}" controls playsinline preload="metadata"></video>`
        : `<img class="clip-media" src="${url}" alt="${escapeHtml(clip.title)}" />`;

    const timeLabel = new Date(clip.createdAt).toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
    });
    const durationSuffix =
      clip.kind === 'video' && clip.durationMs ? ` · ${formatDuration(clip.durationMs)}` : '';

    card.innerHTML = `
      ${mediaHtml}
      <div class="clip-body">
        <div class="clip-meta">
          <h3 class="clip-title">${escapeHtml(clip.title)}</h3>
          <span class="clip-time mono">${timeLabel}${durationSuffix}</span>
        </div>
        <p class="clip-note">${escapeHtml(clip.note || '')}</p>
        <div class="clip-actions">
          <a class="btn btn-secondary btn-sm" href="${url}" download="littlevoice-${clip.id}.${clip.ext || 'webm'}">Download</a>
          <button class="btn btn-ghost btn-sm" type="button" data-delete="${clip.id}">Delete</button>
        </div>
      </div>`;

    card.querySelector('[data-delete]').addEventListener('click', async () => {
      await deleteClip(clip.id);
      await renderClipsLibrary();
    });

    dom.clipsGrid.appendChild(card);
  }
}

// =========================================================================
// Timeline Helpers
// =========================================================================

function addTimelineItem({ kind, title, text, sub }) {
  timelineItems.unshift({
    id: `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    kind,
    title,
    text,
    sub,
    time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }),
  });
  if (timelineItems.length > 60) {
    timelineItems.pop();
  }
  renderTimeline();
}

function renderTimeline() {
  const filtered = timelineItems.filter((item) => {
    if (currentFilter === 'all') return true;
    if (currentFilter === 'speech') return item.kind === 'speech';
    if (currentFilter === 'cry') return item.kind === 'cry' || item.kind === 'ai';
    return true;
  });

  if (filtered.length === 0) {
    dom.timelineList.innerHTML = `
      <div class="empty-state">
        <p>No ${currentFilter === 'all' ? 'moments' : currentFilter} logged yet.</p>
        <span>Recognized baby words, cooing, and cry insights will appear here with timestamps.</span>
      </div>`;
    return;
  }

  dom.timelineList.innerHTML = filtered
    .map(
      (item) => `
      <article class="timeline-item timeline-item--${item.kind}">
        <div class="timeline-item-top">
          <span class="timeline-kind">${escapeHtml(item.title)}</span>
          <span class="timeline-time mono">${item.time}</span>
        </div>
        <p class="timeline-text">${escapeHtml(item.text)}</p>
        ${item.sub ? `<p class="timeline-sub">${escapeHtml(item.sub)}</p>` : ''}
      </article>`
    )
    .join('');
}

function escapeHtml(str) {
  return String(str || '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

init();
