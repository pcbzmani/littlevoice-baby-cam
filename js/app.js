/**
 * Main controller for LittleVoice — 100% Offline Private Baby Cam & Cry Helper.
 * Zero outbound network requests, zero cloud speech APIs, zero external telemetry.
 */

import { CryAnalyzer, getSensitivityMeta } from './cryAnalyzer.js';
import { QUICK_BABY_WORDS, interpretEarlyWords } from './speechTracker.js';
import { VideoRecorder, captureFrameBlob, formatDuration } from './recorder.js';
import {
  loadSettings,
  saveSettings,
  loadTimeline,
  saveTimeline,
  clearTimelineStorage,
  saveClip,
  getAllClips,
  deleteClip,
  clearAllClips,
} from './storage.js';
import { DemoSimulator } from './demoSimulator.js';

const dom = {
  privacyBadgeText: document.getElementById('privacyBadgeText'),
  installAppBtn: document.getElementById('installAppBtn'),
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
  wakeLockToggle: document.getElementById('wakeLockToggle'),
  autoRecordToggle: document.getElementById('autoRecordToggle'),

  waveformCanvas: document.getElementById('waveformCanvas'),
  metricDb: document.getElementById('metricDb'),
  metricPitch: document.getElementById('metricPitch'),
  audioResumeBtn: document.getElementById('audioResumeBtn'),
  micLevelFill: document.getElementById('micLevelFill'),
  quickSensitivityRange: document.getElementById('quickSensitivityRange'),
  quickSensitivityLabel: document.getElementById('quickSensitivityLabel'),
  speechStatusBadge: document.getElementById('speechStatusBadge'),
  liveSpeechText: document.getElementById('liveSpeechText'),
  quickWordChips: document.getElementById('quickWordChips'),
  customWordForm: document.getElementById('customWordForm'),
  customWordInput: document.getElementById('customWordInput'),

  insightHeadline: document.getElementById('insightHeadline'),
  insightSourceTag: document.getElementById('insightSourceTag'),
  insightSummary: document.getElementById('insightSummary'),
  reasonBreakdown: document.getElementById('reasonBreakdown'),
  careChecklistWrap: document.getElementById('careChecklistWrap'),
  careChecklist: document.getElementById('careChecklist'),

  timelineList: document.getElementById('timelineList'),
  exportTimelineBtn: document.getElementById('exportTimelineBtn'),
  clearTimelineBtn: document.getElementById('clearTimelineBtn'),
  filterTabs: Array.from(document.querySelectorAll('.filter-tab')),

  clipsGrid: document.getElementById('clipsGrid'),
  clipCountLabel: document.getElementById('clipCountLabel'),
  clearLibraryBtn: document.getElementById('clearLibraryBtn'),

  settingsModal: document.getElementById('settingsModal'),
  settingsForm: document.getElementById('settingsForm'),
  closeSettingsBtn: document.getElementById('closeSettingsBtn'),
  sensitivityRange: document.getElementById('sensitivityRange'),
  sensitivityValue: document.getElementById('sensitivityValue'),
  wipeAllDataBtn: document.getElementById('wipeAllDataBtn'),
};

let settings = loadSettings();
let activeStream = null;
let mode = 'idle'; // 'idle' | 'camera' | 'demo'
let facingMode = 'user';
let autoRecordingActive = false;
let latestReasonLabel = '';
let currentFilter = 'all';
let timelineItems = loadTimeline();
let clipObjectUrls = new Map();
let deferredInstallPrompt = null;
let screenWakeLock = null;

// Core on-device engines
const cryAnalyzer = new CryAnalyzer({
  waveformCanvas: dom.waveformCanvas,
  onUpdate: handleAcousticUpdate,
  onCryEpisode: handleCryEpisode,
  onBabbleDetected: handleAcousticBabble,
  onAudioSuspended: (suspended) => {
    dom.audioResumeBtn?.classList.toggle('hidden', !suspended);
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
      title: clip.trigger === 'auto-cry' ? 'Auto-Saved Cry Video' : 'Video Saved Locally',
      text: `${clip.title} (${formatDuration(clip.durationMs)})`,
      sub: clip.note || 'Stored privately in your browser IndexedDB below.',
    });
  },
});

const demoSimulator = new DemoSimulator({
  canvas: dom.demoCanvas,
  onSimulatedSpeech: (phrase) => {
    logBabyWord(phrase, 'Simulated early baby babble (local demo)');
  },
});

// =========================================================================
// Initialization
// =========================================================================

function init() {
  renderQuickWordChips();
  applySettingsToUI();
  bindEvents();
  registerOfflinePwa();
  renderTimeline();
  renderClipsLibrary();
  cryAnalyzer.drawFlatWaveform();
}

function registerOfflinePwa() {
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredInstallPrompt = e;
    dom.installAppBtn?.classList.remove('hidden');
  });

  window.addEventListener('appinstalled', () => {
    deferredInstallPrompt = null;
    dom.installAppBtn?.classList.add('hidden');
    if (dom.privacyBadgeText) {
      dom.privacyBadgeText.textContent = 'Installed Offline · Zero Network';
    }
  });

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker
      .register('./sw.js', { scope: './' })
      .then((reg) => {
        const markReady = () => {
          if (dom.privacyBadgeText) {
            dom.privacyBadgeText.textContent = 'Offline Ready · Zero Network';
          }
        };
        if (reg.active) {
          markReady();
        } else {
          navigator.serviceWorker.ready.then(markReady).catch(() => {});
        }
      })
      .catch(() => {
        // Ignore if running in a restricted context
      });
  }
}

async function acquireWakeLock() {
  if (!dom.wakeLockToggle?.checked || !('wakeLock' in navigator) || mode === 'idle') return;
  try {
    if (screenWakeLock) return;
    screenWakeLock = await navigator.wakeLock.request('screen');
    screenWakeLock.addEventListener('release', () => {
      screenWakeLock = null;
    });
  } catch (_) {
    screenWakeLock = null;
  }
}

async function releaseWakeLock() {
  if (!screenWakeLock) return;
  try {
    await screenWakeLock.release();
  } catch (_) {
    // ignore release errors
  }
  screenWakeLock = null;
}

function renderQuickWordChips() {
  dom.quickWordChips.innerHTML = '';
  for (const item of QUICK_BABY_WORDS) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'word-chip';
    btn.textContent = `+ ${item.label}`;
    btn.addEventListener('click', () => {
      logBabyWord(item.text, 'Logged offline via quick chip');
    });
    dom.quickWordChips.appendChild(btn);
  }
}

function logBabyWord(rawText, fallbackSub = 'Logged offline by parent') {
  const text = String(rawText || '').trim();
  if (!text) return;
  const hints = interpretEarlyWords(text);
  dom.liveSpeechText.textContent = `“${text}”`;
  dom.liveSpeechText.classList.remove('is-interim');
  addTimelineItem({
    kind: 'speech',
    title: 'Baby Word / Sound',
    text: `“${text}”`,
    sub: hints.length ? `Possible meaning: ${hints.join(' · ')}` : fallbackSub,
  });
}

function applySettingsToUI() {
  const meta = getSensitivityMeta(settings.sensitivity);
  dom.autoRecordToggle.checked = Boolean(settings.autoRecord);
  dom.sensitivityRange.value = String(settings.sensitivity);
  dom.sensitivityValue.textContent = meta.label;
  if (dom.quickSensitivityRange) {
    dom.quickSensitivityRange.value = String(settings.sensitivity);
  }
  if (dom.quickSensitivityLabel) {
    dom.quickSensitivityLabel.textContent = meta.label;
  }
  cryAnalyzer.setSensitivity(settings.sensitivity);
}

function bindEvents() {
  dom.installAppBtn?.addEventListener('click', async () => {
    if (!deferredInstallPrompt) return;
    deferredInstallPrompt.prompt();
    try {
      await deferredInstallPrompt.userChoice;
    } catch (_) {
      // ignore dismiss
    }
    deferredInstallPrompt = null;
    dom.installAppBtn.classList.add('hidden');
  });

  dom.wakeLockToggle?.addEventListener('change', () => {
    if (dom.wakeLockToggle.checked && mode !== 'idle') {
      acquireWakeLock();
    } else {
      releaseWakeLock();
    }
  });

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && mode !== 'idle') {
      acquireWakeLock();
    }
  });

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
    const previousFacing = facingMode;
    facingMode = facingMode === 'user' ? 'environment' : 'user';
    const ok = await startCamera();
    if (!ok) {
      facingMode = previousFacing;
      await startCamera();
    }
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

  dom.audioResumeBtn?.addEventListener('click', async () => {
    await cryAnalyzer.resumeAudio();
    dom.audioResumeBtn.classList.add('hidden');
  });

  dom.quickSensitivityRange?.addEventListener('input', () => {
    const val = Number(dom.quickSensitivityRange.value);
    settings.sensitivity = val;
    saveSettings(settings);
    applySettingsToUI();
  });

  dom.customWordForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const val = dom.customWordInput.value.trim();
    if (!val) return;
    logBabyWord(val, 'Logged offline by parent');
    dom.customWordInput.value = '';
  });

  // Demo scenario buttons
  dom.demoSimulatorBar.querySelectorAll('.demo-chip').forEach((btn) => {
    btn.addEventListener('click', () => {
      setDemoScenario(btn.dataset.demo);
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

  dom.exportTimelineBtn.addEventListener('click', exportTimelineJson);

  dom.clearTimelineBtn.addEventListener('click', () => {
    if (!confirm('Clear all saved speech and cry log entries?')) return;
    timelineItems = [];
    clearTimelineStorage();
    renderTimeline();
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

  dom.wipeAllDataBtn.addEventListener('click', async () => {
    if (!confirm('Wipe ALL local videos, photos, and timeline notes from this browser?')) return;
    await clearAllClips();
    timelineItems = [];
    clearTimelineStorage();
    renderTimeline();
    await renderClipsLibrary();
    dom.settingsModal.close();
  });

  dom.settingsForm.addEventListener('submit', (e) => {
    e.preventDefault();
    settings = {
      ...settings,
      sensitivity: Number(dom.sensitivityRange.value),
    };
    saveSettings(settings);
    applySettingsToUI();
    dom.settingsModal.close();
  });

  // Clean up camera/mic tracks and object URLs when leaving the page
  window.addEventListener('beforeunload', () => {
    if (activeStream) {
      activeStream.getTracks().forEach((tr) => tr.stop());
    }
    for (const url of clipObjectUrls.values()) {
      URL.revokeObjectURL(url);
    }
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
  // Create & unlock AudioContext SYNCHRONOUSLY inside the user's tap/click
  // so iOS Safari and Android Chrome never suspend the microphone analyzer!
  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  let unlockedAudioCtx = null;
  if (AudioCtx) {
    try {
      unlockedAudioCtx = new AudioCtx();
      if (unlockedAudioCtx.state === 'suspended') {
        unlockedAudioCtx.resume().catch(() => {});
      }
    } catch (_) {
      unlockedAudioCtx = null;
    }
  }

  await stopActiveSession();
  dom.cameraErrorText.classList.add('hidden');

  if (!navigator.mediaDevices?.getUserMedia) {
    try { unlockedAudioCtx?.close(); } catch (_) {}
    showCameraError(
      'Your browser does not allow camera access on this address. Launch LittleVoice with start-local.bat (http://127.0.0.1:8787) or click "Launch Demo Mode" to test right now.'
    );
    return false;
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
    cryAnalyzer.start(stream, unlockedAudioCtx, false);
    acquireWakeLock();
    dom.speechStatusBadge.textContent = 'Local mic active';
    dom.liveSpeechText.textContent =
      'Listening live automatically (no need to press Record) — adjust Mic Sensitivity below if needed.';
    dom.liveSpeechText.classList.add('is-interim');
    return true;
  } catch (err) {
    try { unlockedAudioCtx?.close(); } catch (_) {}
    const friendly =
      err?.name === 'NotAllowedError'
        ? 'Camera & microphone permission was denied. Please allow access in your browser address bar, or try Demo Mode.'
        : err?.name === 'NotFoundError'
        ? 'No camera or microphone was detected on this device. You can try Demo Mode to preview all features.'
        : `Could not open camera (${err?.message || 'unknown error'}). Try Demo Mode to test the interface.`;
    showCameraError(friendly);
    return false;
  }
}

async function startDemo(initialScenario = 'hungry') {
  await stopActiveSession();
  dom.cameraErrorText.classList.add('hidden');

  const { stream, audioCtx } = demoSimulator.start(initialScenario);
  activeStream = stream;
  mode = 'demo';

  dom.cameraVideo.classList.add('hidden');
  dom.demoCanvas.classList.remove('hidden');
  dom.demoSimulatorBar.classList.remove('hidden');
  dom.cameraIdleOverlay.classList.add('hidden');

  setControlsActive(true, true);
  cryAnalyzer.start(stream, audioCtx, true);
  acquireWakeLock();
  dom.speechStatusBadge.textContent = 'Local demo active';
  dom.liveSpeechText.textContent =
    'Switch scenarios above to simulate crying or baby words — 100% offline.';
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

async function stopActiveSession() {
  // Flush and persist any active recording BEFORE tearing down stream tracks
  if (videoRecorder.isRecording) {
    await videoRecorder.stopAsync();
  }

  cryAnalyzer.stop();
  demoSimulator.stop();
  await releaseWakeLock();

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
  if (dom.micLevelFill) {
    dom.micLevelFill.style.width = '0%';
    dom.micLevelFill.className = 'mic-meter-fill';
  }
  dom.speechStatusBadge.textContent = 'Local acoustic';
  dom.liveSpeechText.textContent =
    'Auto-detects cooing & babbling locally. Tap a chip or type below to save an early word…';
  dom.liveSpeechText.classList.add('is-interim');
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
}

function showCameraError(msg) {
  dom.cameraErrorText.textContent = msg;
  dom.cameraErrorText.classList.remove('hidden');
}

// =========================================================================
// On-Device Acoustic Cry & Vocal Handlers
// =========================================================================

function handleAcousticUpdate(data) {
  dom.metricDb.textContent = `${data.db} dB`;
  dom.metricPitch.textContent = data.pitchHz > 0 ? `${data.pitchHz} Hz` : '-- Hz';

  if (dom.micLevelFill) {
    dom.micLevelFill.style.width = `${Math.max(2, data.levelPct || 0)}%`;
    dom.micLevelFill.className =
      data.state === 'cry'
        ? 'mic-meter-fill is-cry'
        : data.state === 'fuss'
        ? 'mic-meter-fill is-fuss'
        : 'mic-meter-fill';
  }

  const hudLabels = {
    calm: 'Calm & Quiet',
    babble: 'Cooing / Babbling',
    fuss: 'Fussing',
    cry: 'Crying Detected',
  };
  updateStateHud(data.state, hudLabels[data.state] || 'Listening');

  // Auto-record video locally when crying sustains > 2.2s
  if (settings.autoRecord && activeStream) {
    if (data.state === 'cry' && data.cryDurationMs >= 2200 && !videoRecorder.isRecording) {
      autoRecordingActive = true;
      const topLabel = data.reasons[0]?.shortLabel || 'Crying';
      videoRecorder.start(activeStream, {
        title: `Cry Clip · ${topLabel}`,
        note: `Auto-recorded locally (${data.pitchHz || '--'} Hz)`,
        trigger: 'auto-cry',
      });
    } else if (autoRecordingActive && videoRecorder.isRecording && data.calmDurationMs >= 6500) {
      videoRecorder.stop();
    }
  }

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
        'Soft, melodic vocal sounds detected locally without cry tension. Tap a quick chip below the camera to save any words you heard.',
      sourceLabel: '100% On-Device',
      sourceKind: 'default',
      reasons: [],
      checklist: [],
    });
  } else {
    latestReasonLabel = '';
    renderInsightCard({
      headline: 'All calm in the nursery',
      summary:
        'Background sound is peaceful. LittleVoice is quietly listening locally for crying patterns or cooing.',
      sourceLabel: '100% On-Device',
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
    sub: pitchHz ? `Avg cry pitch ~${pitchHz} Hz · On-device DSP clue` : 'On-device DSP clue',
  });
}

function handleAcousticBabble({ label, pitchHz }) {
  dom.liveSpeechText.textContent = label;
  dom.liveSpeechText.classList.remove('is-interim');
  addTimelineItem({
    kind: 'speech',
    title: 'Baby Vocalization',
    text: label,
    sub: pitchHz ? `Voice pitch ~${pitchHz} Hz · Detected offline` : 'Gentle non-cry sounds',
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
    sourceKind === 'cry' ? 'source-tag source-tag--cry' : 'source-tag';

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
// Snapshot & Clips Library
// =========================================================================

async function handleSnapshot() {
  if (mode === 'idle') return;
  const sourceEl = mode === 'demo' ? dom.demoCanvas : dom.cameraVideo;
  const blob = await captureFrameBlob(sourceEl, 'image/png', 1);
  if (!blob) {
    dom.liveSpeechText.textContent = 'Camera frame still warming up — try Photo again in a second.';
    dom.liveSpeechText.classList.add('is-interim');
    return;
  }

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
        <span>Record manually anytime, or leave <strong>Auto-record cry</strong> on to automatically save cry moments locally so you can review or download them.</span>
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
// Persistent Local Timeline Helpers
// =========================================================================

function addTimelineItem({ kind, title, text, sub }) {
  timelineItems.unshift({
    id: `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    kind,
    title,
    text,
    sub,
    time: new Date().toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    }),
  });
  if (timelineItems.length > 100) {
    timelineItems.length = 100;
  }
  saveTimeline(timelineItems);
  renderTimeline();
}

function exportTimelineJson() {
  if (timelineItems.length === 0) return;
  const payload = JSON.stringify(
    {
      exportedAt: new Date().toISOString(),
      privacy: '100% local export from LittleVoice Baby Cam',
      entries: timelineItems,
    },
    null,
    2
  );
  const blob = new Blob([payload], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `littlevoice-log-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function renderTimeline() {
  const hasAny = timelineItems.length > 0;
  dom.exportTimelineBtn.classList.toggle('hidden', !hasAny);
  dom.clearTimelineBtn.classList.toggle('hidden', !hasAny);

  const filtered = timelineItems.filter((item) => {
    if (currentFilter === 'all') return true;
    if (currentFilter === 'speech') return item.kind === 'speech';
    if (currentFilter === 'cry') return item.kind === 'cry';
    return true;
  });

  if (filtered.length === 0) {
    dom.timelineList.innerHTML = `
      <div class="empty-state">
        <p>No ${currentFilter === 'all' ? 'moments' : currentFilter} logged yet.</p>
        <span>Acoustic cooing, tapped early words, and cry insights will appear here with timestamps.</span>
      </div>`;
    return;
  }

  dom.timelineList.innerHTML = filtered
    .map(
      (item) => `
      <article class="timeline-item timeline-item--${item.kind === 'cry' ? 'cry' : 'speech'}">
        <div class="timeline-item-top">
          <span class="timeline-kind">${escapeHtml(item.title)}</span>
          <span class="timeline-time mono">${escapeHtml(item.time)}</span>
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
