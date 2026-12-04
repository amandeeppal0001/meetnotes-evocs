export interface MixedAudioGraph {
  audioContext: AudioContext;
  mixNode: AudioNode;
  channels: 1 | 2;
  close: () => Promise<void>;
}

/**
 * Mixes one or more MediaStreams into a single mono GainNode inside one AudioContext.
 * Must be called from a user-gesture handler so audioContext.resume() succeeds.
 */
export async function createAudioMix(
  streams: MediaStream[]
): Promise<MixedAudioGraph> {
  const audioContext = new AudioContext();
  if (audioContext.state === "suspended") {
    await audioContext.resume();
  }

  const mixNode = audioContext.createGain();
  mixNode.channelCount = 1;
  mixNode.channelCountMode = "explicit";
  mixNode.channelInterpretation = "speakers";

  const sources: MediaStreamAudioSourceNode[] = [];
  for (const stream of streams) {
    for (const track of stream.getAudioTracks()) {
      const singleTrackStream = new MediaStream([track]);
      const source = audioContext.createMediaStreamSource(singleTrackStream);
      source.connect(mixNode);
      sources.push(source);
    }
  }

  return {
    audioContext,
    mixNode,
    channels: 1,
    close: async () => {
      for (const source of sources) {
        source.disconnect();
      }
      mixNode.disconnect();
      if (audioContext.state !== "closed") {
        await audioContext.close();
      }
    },
  };
}

/**
 * Routes Mic (Channel 0 / Left) and Tab Audio (Channel 1 / Right) into a 2-channel
 * stereo graph when both are present, or falls back to a 1-channel mono graph.
 */
export async function createStereoAudioMix(
  micStream: MediaStream | null | undefined,
  tabStream: MediaStream | null | undefined
): Promise<MixedAudioGraph> {
  const micTracks = micStream?.getAudioTracks() ?? [];
  const tabTracks = tabStream?.getAudioTracks() ?? [];

  if (micTracks.length === 0 || tabTracks.length === 0) {
    const singleStreams = [micStream, tabStream].filter(
      (s): s is MediaStream => Boolean(s && s.getAudioTracks().length > 0)
    );
    return createAudioMix(singleStreams);
  }

  const audioContext = new AudioContext();
  if (audioContext.state === "suspended") {
    await audioContext.resume();
  }

  const merger = audioContext.createChannelMerger(2);
  const micGain = audioContext.createGain();
  micGain.channelCount = 1;
  micGain.channelCountMode = "explicit";

  const tabGain = audioContext.createGain();
  tabGain.channelCount = 1;
  tabGain.channelCountMode = "explicit";

  const sources: MediaStreamAudioSourceNode[] = [];

  for (const track of micTracks) {
    const src = audioContext.createMediaStreamSource(new MediaStream([track]));
    src.connect(micGain);
    sources.push(src);
  }

  for (const track of tabTracks) {
    const src = audioContext.createMediaStreamSource(new MediaStream([track]));
    src.connect(tabGain);
    sources.push(src);
  }

  micGain.connect(merger, 0, 0);
  tabGain.connect(merger, 0, 1);

  return {
    audioContext,
    mixNode: merger,
    channels: 2,
    close: async () => {
      for (const src of sources) {
        src.disconnect();
      }
      micGain.disconnect();
      tabGain.disconnect();
      merger.disconnect();
      if (audioContext.state !== "closed") {
        await audioContext.close();
      }
    },
  };
}
