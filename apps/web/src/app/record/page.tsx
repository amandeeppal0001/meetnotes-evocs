import RecordClient from "./RecordClient";

function getMaxRecordingMinutes(): number {
  const raw = process.env.MAX_RECORDING_MINUTES;
  if (!raw) return 20;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 20;
}

export default function RecordPage() {
  const sttProvider = process.env.STT_PROVIDER ?? "mock";
  const maxRecordingMinutes = getMaxRecordingMinutes();
  const enableSpeakerMapping =
    process.env.ENABLE_SPEAKER_MAPPING === "true";

  return (
    <RecordClient
      sttProvider={sttProvider}
      maxRecordingMinutes={maxRecordingMinutes}
      enableSpeakerMapping={enableSpeakerMapping}
    />
  );
}
