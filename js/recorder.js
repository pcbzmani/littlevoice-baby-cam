/**
 * Video recording, photo snapshot, and short audio-clip capture helpers.
 * Automatically picks the best supported MediaRecorder MIME type across
 * Chrome, Edge, Safari, and Firefox.
 */

export function pickSupportedMimeType(kind = 'video') {
  if (typeof MediaRecorder === 'undefined') return '';
  const candidates =
    kind === 'audio'
      ? ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus']
      : [
          'video/webm;codecs=vp9,opus',
          'video/webm;codecs=vp8,opus',
          'video/webm',
          'video/mp4',
        ];
  for (const type of candidates) {
    if (MediaRecorder.isTypeSupported(type)) {
      return type;
    }
  }
  return '';
}

export function formatDuration(ms) {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const mins = String(Math.floor(totalSec / 60)).padStart(2, '0');
  const secs = String(totalSec % 60).padStart(2, '0');
  return `${mins}:${secs}`;
}

export class VideoRecorder {
  constructor({ onTick, onStateChange, onSaved }) {
    this.onTick = onTick;
    this.onStateChange = onStateChange;
    this.onSaved = onSaved;

    this.mediaRecorder = null;
    this.chunks = [];
    this.startTs = 0;
    this.timerId = null;
    this.isRecording = false;
    this.meta = null;
  }

  start(stream, meta = { title: 'Manual Recording', note: '', trigger: 'manual' }) {
    if (this.isRecording || !stream || typeof MediaRecorder === 'undefined') {
      return false;
    }

    const mimeType = pickSupportedMimeType('video');
    try {
      this.mediaRecorder = mimeType
        ? new MediaRecorder(stream, { mimeType })
        : new MediaRecorder(stream);
    } catch (_) {
      this.mediaRecorder = new MediaRecorder(stream);
    }

    this.chunks = [];
    this.meta = meta;
    this.startTs = Date.now();
    this.isRecording = true;

    this.mediaRecorder.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) {
        this.chunks.push(e.data);
      }
    };

    this.mediaRecorder.onstop = () => {
      const durationMs = Date.now() - this.startTs;
      const resolvedMime =
        this.mediaRecorder?.mimeType || mimeType || 'video/webm';
      const blob = new Blob(this.chunks, { type: resolvedMime });
      const ext = resolvedMime.includes('mp4') ? 'mp4' : 'webm';

      this.chunks = [];
      this.isRecording = false;
      clearInterval(this.timerId);
      this.timerId = null;
      this.onStateChange?.(false);

      if (blob.size > 0) {
        this.onSaved?.({
          id: `vid_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
          kind: 'video',
          createdAt: Date.now(),
          durationMs,
          title: this.meta?.title || 'Baby Video',
          note: this.meta?.note || '',
          trigger: this.meta?.trigger || 'manual',
          mimeType: resolvedMime,
          ext,
          blob,
        });
      }
    };

    this.mediaRecorder.start(500);
    this.onStateChange?.(true, meta);
    this.onTick?.('00:00');
    this.timerId = setInterval(() => {
      this.onTick?.(formatDuration(Date.now() - this.startTs));
    }, 500);

    return true;
  }

  stop() {
    if (!this.isRecording || !this.mediaRecorder) return;
    if (this.mediaRecorder.state !== 'inactive') {
      this.mediaRecorder.stop();
    }
  }
}

/**
 * Capture a JPEG or PNG snapshot from a live <video> or <canvas> element.
 */
export function captureFrameBlob(sourceEl, mimeType = 'image/jpeg', quality = 0.86) {
  return new Promise((resolve) => {
    const width = sourceEl.videoWidth || sourceEl.width || 640;
    const height = sourceEl.videoHeight || sourceEl.height || 360;
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(sourceEl, 0, 0, width, height);
    canvas.toBlob((blob) => resolve(blob), mimeType, quality);
  });
}

/**
 * Record a short audio-only snippet (e.g. 5 seconds) from the active stream
 * to pass into optional Gemini multimodal analysis.
 */
export function recordAudioSnippet(stream, durationMs = 5000) {
  return new Promise((resolve, reject) => {
    const audioTracks = stream?.getAudioTracks?.() || [];
    if (!audioTracks.length || typeof MediaRecorder === 'undefined') {
      reject(new Error('No audio track available for snippet capture.'));
      return;
    }

    const audioStream = new MediaStream(audioTracks);
    const mimeType = pickSupportedMimeType('audio');
    let recorder;
    try {
      recorder = mimeType
        ? new MediaRecorder(audioStream, { mimeType })
        : new MediaRecorder(audioStream);
    } catch (err) {
      reject(err);
      return;
    }

    const chunks = [];
    recorder.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) chunks.push(e.data);
    };
    recorder.onerror = (e) => reject(e.error || new Error('Audio capture failed'));
    recorder.onstop = () => {
      const resolvedMime = recorder.mimeType || mimeType || 'audio/webm';
      resolve(new Blob(chunks, { type: resolvedMime }));
    };

    recorder.start();
    setTimeout(() => {
      if (recorder.state !== 'inactive') {
        recorder.stop();
      }
    }, durationMs);
  });
}
