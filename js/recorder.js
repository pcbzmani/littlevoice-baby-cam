/**
 * 100% On-device video recording and photo snapshot helpers.
 * Automatically picks the best supported MediaRecorder MIME type across
 * Chrome, Edge, Safari, and Firefox — zero network usage.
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
    this._stopResolvers = [];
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

    this.mediaRecorder.onerror = () => {
      this._finishStop(null);
    };

    this.mediaRecorder.onstop = () => {
      const durationMs = Date.now() - this.startTs;
      const resolvedMime =
        this.mediaRecorder?.mimeType || mimeType || 'video/webm';
      const blob = new Blob(this.chunks, { type: resolvedMime });
      const ext = resolvedMime.includes('mp4') ? 'mp4' : 'webm';

      const savedMeta = this.meta;
      this.chunks = [];
      this.isRecording = false;
      clearInterval(this.timerId);
      this.timerId = null;
      this.onStateChange?.(false);

      const clip =
        blob.size > 0
          ? {
              id: `vid_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
              kind: 'video',
              createdAt: Date.now(),
              durationMs,
              title: savedMeta?.title || 'Baby Video',
              note: savedMeta?.note || '',
              trigger: savedMeta?.trigger || 'manual',
              mimeType: resolvedMime,
              ext,
              blob,
            }
          : null;

      if (clip) {
        Promise.resolve(this.onSaved?.(clip))
          .catch(() => {})
          .finally(() => this._resolvePendingStops(clip));
      } else {
        this._resolvePendingStops(null);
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

  _finishStop(result) {
    this.chunks = [];
    this.isRecording = false;
    clearInterval(this.timerId);
    this.timerId = null;
    this.onStateChange?.(false);
    this._resolvePendingStops(result);
  }

  _resolvePendingStops(result) {
    const pending = this._stopResolvers.splice(0);
    for (const resolve of pending) {
      resolve(result);
    }
  }

  stop() {
    if (!this.isRecording || !this.mediaRecorder) return;
    if (this.mediaRecorder.state !== 'inactive') {
      try {
        this.mediaRecorder.requestData?.();
      } catch (_) {
        // ignore requestData errors on browsers that disallow it
      }
      this.mediaRecorder.stop();
    }
  }

  /**
   * Stops recording and waits until the final MediaRecorder chunks are flushed
   * and persisted, preventing truncated clips when stopping the camera.
   */
  stopAsync(timeoutMs = 1800) {
    if (!this.isRecording || !this.mediaRecorder || this.mediaRecorder.state === 'inactive') {
      return Promise.resolve(null);
    }
    return new Promise((resolve) => {
      let settled = false;
      const done = (val) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(val);
      };
      const timer = setTimeout(() => done(null), timeoutMs);
      this._stopResolvers.push(done);
      this.stop();
    });
  }
}

/**
 * Capture a JPEG or PNG snapshot from a live <video> or <canvas> element.
 * Returns null if the video stream has not produced a frame yet.
 */
export function captureFrameBlob(sourceEl, mimeType = 'image/jpeg', quality = 0.86) {
  return new Promise((resolve) => {
    if (!sourceEl) {
      resolve(null);
      return;
    }

    const isVideo = sourceEl.tagName === 'VIDEO';
    if (isVideo && (sourceEl.readyState < 2 || !sourceEl.videoWidth || !sourceEl.videoHeight)) {
      resolve(null);
      return;
    }

    const width = isVideo ? sourceEl.videoWidth : sourceEl.width;
    const height = isVideo ? sourceEl.videoHeight : sourceEl.height;
    if (!width || !height) {
      resolve(null);
      return;
    }

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      resolve(null);
      return;
    }
    ctx.drawImage(sourceEl, 0, 0, width, height);
    canvas.toBlob((blob) => resolve(blob), mimeType, quality);
  });
}
