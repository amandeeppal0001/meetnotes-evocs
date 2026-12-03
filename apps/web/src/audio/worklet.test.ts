import { describe, expect, it } from "vitest";
import {
  CHUNK_SAMPLES,
  resampleFloat32ToInt16,
  TARGET_SAMPLE_RATE,
} from "./worklet";

describe("worklet PCM resampling", () => {
  it("downsamples 48kHz Float32 100ms audio to 1600 Int16 samples (3200 bytes)", () => {
    // 100ms at 48kHz = 4800 samples
    const input = new Float32Array(4_800);
    input.fill(0.5);

    const pcm = resampleFloat32ToInt16(input, 48_000, TARGET_SAMPLE_RATE);
    expect(pcm.length).toBe(CHUNK_SAMPLES);
    expect(pcm.byteLength).toBe(3_200);
    expect(pcm[0]).toBe(Math.round(0.5 * 32767));
  });

  it("clamps out-of-range Float32 samples cleanly", () => {
    const input = new Float32Array([-1.5, 1.5, 0]);
    const pcm = resampleFloat32ToInt16(input, 16_000, 16_000);
    expect(Array.from(pcm)).toEqual([-32768, 32767, 0]);
  });

  it("returns empty Int16Array for empty or invalid input", () => {
    expect(resampleFloat32ToInt16(new Float32Array(0), 48_000).length).toBe(0);
    expect(resampleFloat32ToInt16(new Float32Array(10), 0).length).toBe(0);
  });
});
