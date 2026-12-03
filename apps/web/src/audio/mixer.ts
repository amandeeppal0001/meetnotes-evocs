export interface MixedAudioGraph {
  audioContext: AudioContext;
  mixNode: GainNode;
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
    // MediaStreamAudioSourceNode only consumes one audio track per MediaStream,
    // so wrap each audio track individually to ensure mic + tab both mix.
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
