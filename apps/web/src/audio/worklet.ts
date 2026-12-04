export const TARGET_SAMPLE_RATE = 16_000;
export const CHUNK_SAMPLES = 1_600; // 100 ms at 16 kHz (3200 bytes mono, 6400 bytes stereo)
export const WORKLET_PROCESSOR_NAME = "pcm-16k-processor";

function floatToInt16(sample: number): number {
  const clamped = Math.max(-1, Math.min(1, sample));
  return clamped < 0
    ? Math.round(clamped * 32768)
    : Math.round(clamped * 32767);
}

/**
 * Downsamples mono Float32 audio to targetSampleRate and converts to Int16 PCM.
 */
export function resampleFloat32ToInt16(
  input: Float32Array,
  inputSampleRate: number,
  targetSampleRate: number = TARGET_SAMPLE_RATE
): Int16Array {
  if (input.length === 0 || inputSampleRate <= 0 || targetSampleRate <= 0) {
    return new Int16Array(0);
  }

  const ratio = inputSampleRate / targetSampleRate;
  const outputLength = Math.floor(input.length / ratio);
  if (outputLength <= 0) {
    return new Int16Array(0);
  }

  const output = new Int16Array(outputLength);
  for (let i = 0; i < outputLength; i += 1) {
    const start = Math.floor(i * ratio);
    const end = Math.min(input.length, Math.floor((i + 1) * ratio));
    let sum = 0;
    let count = 0;
    for (let j = start; j < end; j += 1) {
      sum += input[j] ?? 0;
      count += 1;
    }
    const sample = count > 0 ? sum / count : (input[start] ?? 0);
    output[i] = floatToInt16(sample);
  }

  return output;
}

/**
 * Downsamples 2-channel Float32 audio to targetSampleRate and interleaves Int16 [L0, R0, L1, R1, ...].
 */
export function resampleStereoFloat32ToInt16(
  left: Float32Array,
  right: Float32Array,
  inputSampleRate: number,
  targetSampleRate: number = TARGET_SAMPLE_RATE
): Int16Array {
  const minLen = Math.min(left.length, right.length);
  if (minLen === 0 || inputSampleRate <= 0 || targetSampleRate <= 0) {
    return new Int16Array(0);
  }

  const leftPcm = resampleFloat32ToInt16(
    left.subarray(0, minLen),
    inputSampleRate,
    targetSampleRate
  );
  const rightPcm = resampleFloat32ToInt16(
    right.subarray(0, minLen),
    inputSampleRate,
    targetSampleRate
  );

  const frames = Math.min(leftPcm.length, rightPcm.length);
  const interleaved = new Int16Array(frames * 2);
  for (let i = 0; i < frames; i += 1) {
    interleaved[i * 2] = leftPcm[i] ?? 0;
    interleaved[i * 2 + 1] = rightPcm[i] ?? 0;
  }
  return interleaved;
}

const WORKLET_SOURCE = `
class Pcm16kProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    const channels = options?.processorOptions?.channels === 2 ? 2 : 1;
    this.channels = channels;
    this.targetRate = ${TARGET_SAMPLE_RATE};
    this.chunkFrames = ${CHUNK_SAMPLES};
    this.buffer = new Int16Array(this.chunkFrames * this.channels);
    this.offset = 0;
  }

  toInt16(sample) {
    const clamped = Math.max(-1, Math.min(1, sample));
    return clamped < 0 ? Math.round(clamped * 32768) : Math.round(clamped * 32767);
  }

  process(inputs) {
    const input = inputs[0];
    if (!input || !input[0] || input[0].length === 0) {
      return true;
    }

    const ch0 = input[0];
    const ch1 = this.channels === 2 ? (input[1] || input[0]) : null;
    const ratio = sampleRate / this.targetRate;
    const outLen = Math.floor(ch0.length / ratio);

    for (let i = 0; i < outLen; i++) {
      const start = Math.floor(i * ratio);
      const end = Math.min(ch0.length, Math.floor((i + 1) * ratio));
      let sum0 = 0;
      let sum1 = 0;
      let count = 0;
      for (let j = start; j < end; j++) {
        sum0 += ch0[j];
        if (ch1) sum1 += ch1[j];
        count++;
      }

      const s0 = count > 0 ? sum0 / count : ch0[start];
      this.buffer[this.offset++] = this.toInt16(s0);

      if (ch1) {
        const s1 = count > 0 ? sum1 / count : ch1[start];
        this.buffer[this.offset++] = this.toInt16(s1);
      }

      if (this.offset >= this.buffer.length) {
        const chunk = this.buffer;
        this.port.postMessage(chunk.buffer, [chunk.buffer]);
        this.buffer = new Int16Array(this.chunkFrames * this.channels);
        this.offset = 0;
      }
    }

    return true;
  }
}

registerProcessor("${WORKLET_PROCESSOR_NAME}", Pcm16kProcessor);
`;

/**
 * Attaches the 16 kHz Int16 AudioWorklet (mono or stereo) to a mixed node
 * and streams 100 ms ArrayBuffer chunks to onChunk.
 */
export async function attachPcmWorklet(
  audioContext: AudioContext,
  sourceNode: AudioNode,
  onChunk: (pcm: ArrayBuffer) => void,
  channels: 1 | 2 = 1
): Promise<() => void> {
  const blob = new Blob([WORKLET_SOURCE], { type: "application/javascript" });
  const url = URL.createObjectURL(blob);

  try {
    await audioContext.audioWorklet.addModule(url);
  } finally {
    URL.revokeObjectURL(url);
  }

  const workletNode = new AudioWorkletNode(
    audioContext,
    WORKLET_PROCESSOR_NAME,
    {
      numberOfInputs: 1,
      numberOfOutputs: 1,
      channelCount: channels,
      channelCountMode: "explicit",
      processorOptions: { channels },
    }
  );

  // Connect through a muted gain node so Chrome keeps the audio graph active
  // without playing the mic/tab audio back through the speakers.
  const silentSink = audioContext.createGain();
  silentSink.gain.value = 0;

  workletNode.port.onmessage = (event: MessageEvent<ArrayBuffer>) => {
    if (event.data instanceof ArrayBuffer) {
      onChunk(event.data);
    }
  };

  sourceNode.connect(workletNode);
  workletNode.connect(silentSink);
  silentSink.connect(audioContext.destination);

  return () => {
    workletNode.port.onmessage = null;
    sourceNode.disconnect(workletNode);
    workletNode.disconnect();
    silentSink.disconnect();
  };
}
