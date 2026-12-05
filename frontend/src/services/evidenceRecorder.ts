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
 */
export async function startSosEvidenceCapture(): Promise<EvidenceSession> {
  if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
    throw new Error('Browser camera/audio recording (MediaRecorder) is unavailable in this environment.');
  }

  let stream: MediaStream;
  let mediaType: 'video_audio' | 'audio_only' = 'video_audio';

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

  const hasVideo = stream.getVideoTracks().length > 0;
  mediaType = hasVideo ? 'video_audio' : 'audio_only';
  const mimeType = pickSupportedMimeType(hasVideo);

  const chunks: Blob[] = [];
  const recorder = new MediaRecorder(stream, { mimeType });
  const startedAt = Date.now();
  let discarded = false;

  recorder.ondataavailable = (event) => {
    if (event.data && event.data.size > 0 && !discarded) {
      chunks.push(event.data);
    }
  };

  recorder.start(1000);

  const stopTracks = () => {
    stream.getTracks().forEach((t) => t.stop());
  };

  return {
    stream,
    mediaType,
    mimeType,
    stopAndExtract: () =>
      new Promise<RecordedEvidenceMedia | null>((resolve, reject) => {
        if (discarded) {
          stopTracks();
          resolve(null);
          return;
        }
        if (recorder.state === 'inactive') {
          stopTracks();
          if (chunks.length === 0) {
            resolve(null);
            return;
          }
          const blob = new Blob(chunks, { type: mimeType });
          blobToBase64(blob)
            .then((dataBase64) =>
              resolve({
                mediaType,
                mimeType,
                dataBase64,
                durationMs: Date.now() - startedAt,
                sizeBytes: blob.size,
                previewUrl: URL.createObjectURL(blob),
              })
            )
            .catch(reject);
          return;
        }

        recorder.onstop = async () => {
          stopTracks();
          if (discarded || chunks.length === 0) {
            resolve(null);
            return;
          }
          try {
            const blob = new Blob(chunks, { type: mimeType });
            const dataBase64 = await blobToBase64(blob);
            resolve({
              mediaType,
              mimeType,
              dataBase64,
              durationMs: Date.now() - startedAt,
              sizeBytes: blob.size,
              previewUrl: URL.createObjectURL(blob),
            });
          } catch (err) {
            reject(err);
          }
        };

        recorder.stop();
      }),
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
