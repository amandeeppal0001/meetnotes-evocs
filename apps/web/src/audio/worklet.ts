export const TARGET_SAMPLE_RATE = 16_000;
export const CHUNK_SAMPLES = 1_600; // 100 ms at 16 kHz (3200 bytes)
export const WORKLET_PROCESSOR_NAME = "pcm-16k-processor";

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
    const clamped = Math.max(-1, Math.min(1, sample));
    output[i] = clamped < 0 ? Math.round(clamped * 32768) : Math.round(clamped * 32767);
  }

  return output;
}

const WORKLET_SOURCE = `
class Pcm16kProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.targetRate = ${TARGET_SAMPLE_RATE};
    this.chunkSamples = ${CHUNK_SAMPLES};
    this.buffer = new Int16Array(this.chunkSamples);
    this.offset = 0;
  }

  process(inputs) {
    const input = inputs[0];
    if (!input || !input[0] || input[0].length === 0) {
      return true;
    }

    const channel = input[0];
    const ratio = sampleRate / this.targetRate;
    const outLen = Math.floor(channel.length / ratio);

    for (let i = 0; i < outLen; i++) {
      const start = Math.floor(i * ratio);
      const end = Math.min(channel.length, Math.floor((i + 1) * ratio));
      let sum = 0;
      let count = 0;
      for (let j = start; j < end; j++) {
        sum += channel[j];
        count++;
      }
      const sample = count > 0 ? sum / count : channel[start];
      const clamped = Math.max(-1, Math.min(1, sample));
      this.buffer[this.offset++] =
        clamped < 0 ? Math.round(clamped * 32768) : Math.round(clamped * 32767);

      if (this.offset >= this.chunkSamples) {
        const chunk = this.buffer;
        this.port.postMessage(chunk.buffer, [chunk.buffer]);
        this.buffer = new Int16Array(this.chunkSamples);
        this.offset = 0;
      }
    }

    return true;
  }
}

registerProcessor("${WORKLET_PROCESSOR_NAME}", Pcm16kProcessor);
`;

/**
 * Attaches the 16 kHz mono Int16 AudioWorklet to a mixed GainNode and streams
 * 100 ms (3200-byte) ArrayBuffer chunks to onChunk.
 */
export async function attachPcmWorklet(
  audioContext: AudioContext,
  sourceNode: AudioNode,
  onChunk: (pcm: ArrayBuffer) => void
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
      channelCount: 1,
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
