export const DEFAULT_SOS_RECORDING_SECONDS = 180;
export const MIN_SOS_RECORDING_SECONDS = 30;
export const MAX_SOS_RECORDING_SECONDS = 600;

export interface RecordedEvidenceMedia {
  mediaType: 'video_audio' | 'audio_only';
  mimeType: string;
  dataBase64: string;
  durationMs: number;
  sizeBytes: number;
  previewUrl: string;
}

export interface EvidenceSession {
  stream: MediaStream;
  mediaType: 'video_audio' | 'audio_only';
  mimeType: string;
  stopAndExtract: () => Promise<RecordedEvidenceMedia | null>;
  discard: () => void;
}

export function clampSosRecordingDuration(seconds: number | undefined | null): number {
  if (typeof seconds !== 'number' || !Number.isFinite(seconds)) {
    return DEFAULT_SOS_RECORDING_SECONDS;
  }
  return Math.min(MAX_SOS_RECORDING_SECONDS, Math.max(MIN_SOS_RECORDING_SECONDS, Math.round(seconds)));
}

export function formatDurationSeconds(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

function pickSupportedMimeType(hasVideo: boolean): string {
  const candidates = hasVideo
    ? ['video/webm;codecs=vp8,opus', 'video/webm;codecs=vp9,opus', 'video/webm', 'video/mp4']
    : ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'];

  for (const type of candidates) {
    if (typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(type)) {
      return type;
    }
  }
  return hasVideo ? 'video/webm' : 'audio/webm';
}

function createMediaRecorderWithBitrate(
  stream: MediaStream,
  mimeType: string,
  hasVideo: boolean
): MediaRecorder {
  const options: MediaRecorderOptions = hasVideo
    ? { mimeType, videoBitsPerSecond: 350_000, audioBitsPerSecond: 64_000 }
    : { mimeType, audioBitsPerSecond: 64_000 };
  try {
    return new MediaRecorder(stream, options);
  } catch {
    return new MediaRecorder(stream, { mimeType });
  }
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const marker = ';base64,';
      const idx = result.indexOf(marker);
      if (idx !== -1) {
        resolve(result.slice(idx + marker.length));
        return;
      }
      resolve(result.includes(',') ? result.split(',').pop() || '' : result);
    };
    reader.onerror = () => reject(new Error('Failed to encode recorded evidence'));
    reader.readAsDataURL(blob);
  });
}

/**
 * Requests browser camera + microphone (falling back cleanly to audio-only if camera hardware
 * is missing) and starts a MediaRecorder session for active SOS evidence capture.
 * When `existingAudioStream` is provided with a live audio track, clones that track so
 * active voice monitoring and SpeechRecognition are never interrupted.
 */
export async function startSosEvidenceCapture(
  existingAudioStream?: MediaStream | null
): Promise<EvidenceSession> {
  if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
    throw new Error('Browser camera/audio recording (MediaRecorder) is unavailable in this environment.');
  }

  let stream: MediaStream;
  let mediaType: 'video_audio' | 'audio_only' = 'video_audio';
  const liveMicTrack = existingAudioStream?.getAudioTracks().find((t) => t.readyState === 'live');

  if (liveMicTrack) {
    const clonedAudio = liveMicTrack.clone();
    try {
      const videoStream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'environment', width: { ideal: 640 }, height: { ideal: 480 } },
      });
      stream = new MediaStream([...videoStream.getVideoTracks(), clonedAudio]);
    } catch {
      try {
        const videoStream = await navigator.mediaDevices.getUserMedia({ video: true });
        stream = new MediaStream([...videoStream.getVideoTracks(), clonedAudio]);
      } catch {
        stream = new MediaStream([clonedAudio]);
        mediaType = 'audio_only';
      }
    }
  } else {
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'environment', width: { ideal: 640 }, height: { ideal: 480 } },
        audio: { echoCancellation: true, noiseSuppression: true },
      });
    } catch (camErr) {
      // Try generic video+audio if facingMode/resolution constraint failed, then audio-only if no camera
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
      } catch {
        try {
          stream = await navigator.mediaDevices.getUserMedia({ audio: true });
          mediaType = 'audio_only';
        } catch {
          throw camErr instanceof Error ? camErr : new Error('Camera and microphone permissions were denied.');
        }
      }
    }
  }

  const hasVideo = stream.getVideoTracks().length > 0;
  mediaType = hasVideo ? 'video_audio' : 'audio_only';
  const mimeType = pickSupportedMimeType(hasVideo);

  const chunks: Blob[] = [];
  const recorder = createMediaRecorderWithBitrate(stream, mimeType, hasVideo);
  const startedAt = Date.now();
  let discarded = false;
  let extractPromise: Promise<RecordedEvidenceMedia | null> | null = null;

  recorder.ondataavailable = (event) => {
    if (event.data && event.data.size > 0 && !discarded) {
      chunks.push(event.data);
    }
  };

  recorder.start(1000);

  const stopTracks = () => {
    stream.getTracks().forEach((t) => t.stop());
  };

  const buildMediaResult = async (): Promise<RecordedEvidenceMedia | null> => {
    if (discarded || chunks.length === 0) {
      return null;
    }
    const blob = new Blob(chunks, { type: mimeType });
    const dataBase64 = await blobToBase64(blob);
    return {
      mediaType,
      mimeType,
      dataBase64,
      durationMs: Date.now() - startedAt,
      sizeBytes: blob.size,
      previewUrl: URL.createObjectURL(blob),
    };
  };

  return {
    stream,
    mediaType,
    mimeType,
    stopAndExtract: () => {
      if (extractPromise) {
        return extractPromise;
      }
      extractPromise = new Promise<RecordedEvidenceMedia | null>((resolve, reject) => {
        if (discarded) {
          stopTracks();
          resolve(null);
          return;
        }
        if (recorder.state === 'inactive') {
          stopTracks();
          buildMediaResult().then(resolve).catch(reject);
          return;
        }

        recorder.onstop = () => {
          stopTracks();
          buildMediaResult().then(resolve).catch(reject);
        };

        recorder.stop();
      });
      return extractPromise;
    },
    discard: () => {
      discarded = true;
      try {
        if (recorder.state !== 'inactive') {
          recorder.stop();
        }
      } catch {
        // ignore stop errors
      }
      stopTracks();
    },
  };
}
