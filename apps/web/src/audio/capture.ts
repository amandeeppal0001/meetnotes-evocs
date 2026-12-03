export type CaptureErrorCode =
  | "MIC_DENIED"
  | "TAB_CANCELLED"
  | "NO_TAB_AUDIO"
  | "UNSUPPORTED";

export class CaptureError extends Error {
  readonly code: CaptureErrorCode;

  constructor(code: CaptureErrorCode, message: string) {
    super(message);
    this.name = "CaptureError";
    this.code = code;
  }
}

export interface TabCaptureResult {
  stream: MediaStream;
  hasAudio: boolean;
  warning?: string;
}

/**
 * Captures the user's microphone with echo cancellation and noise suppression.
 */
export async function captureMic(): Promise<MediaStream> {
  if (
    typeof navigator === "undefined" ||
    !navigator.mediaDevices?.getUserMedia
  ) {
    throw new CaptureError(
      "UNSUPPORTED",
      "Microphone capture is not supported in this browser."
    );
  }

  try {
    return await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
      },
      video: false,
    });
  } catch (err) {
    const name = err instanceof DOMException ? err.name : "";
    if (name === "NotAllowedError" || name === "PermissionDeniedError") {
      throw new CaptureError(
        "MIC_DENIED",
        "Microphone permission was denied. Allow mic access and try again."
      );
    }
    throw new CaptureError(
      "UNSUPPORTED",
      err instanceof Error ? err.message : "Could not access microphone."
    );
  }
}

/**
 * Captures a shared browser tab's audio (discarding video tracks).
 * Warns when the user forgets to tick "Share tab audio".
 */
export async function captureTab(): Promise<TabCaptureResult> {
  if (
    typeof navigator === "undefined" ||
    !navigator.mediaDevices?.getDisplayMedia
  ) {
    throw new CaptureError(
      "UNSUPPORTED",
      "Tab audio capture is not supported in this browser."
    );
  }

  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getDisplayMedia({
      video: true,
      audio: true,
    });
  } catch (err) {
    throw new CaptureError(
      "TAB_CANCELLED",
      err instanceof Error ? err.message : "Tab sharing was cancelled."
    );
  }

  // Discard video tracks immediately; we only need tab audio.
  for (const videoTrack of stream.getVideoTracks()) {
    videoTrack.stop();
    stream.removeTrack(videoTrack);
  }

  if (stream.getAudioTracks().length === 0) {
    return {
      stream,
      hasAudio: false,
      warning: "Tick Share tab audio",
    };
  }

  return { stream, hasAudio: true };
}

/**
 * Stops all media tracks in a stream.
 */
export function stopMediaStream(stream: MediaStream | null | undefined): void {
  if (!stream) return;
  for (const track of stream.getTracks()) {
    track.stop();
  }
}
