/**
 * Audio conversion utilities for Discord voice streams.
 * Discord receiver outputs 48,000 Hz, 2 channels (stereo), 16-bit signed LE.
 * Voice-service STT expects 16,000 Hz, 1 channel (mono), 16-bit signed LE.
 */

export function downsample48kStereoTo16kMono(buffer48kStereo: Buffer): Buffer {
  // Each sample is 2 bytes (s16le). Stereo = 4 bytes per frame (L + R).
  const numFrames = Math.floor(buffer48kStereo.length / 4);
  
  // Downsampling ratio: 48000 / 16000 = 3
  // Take every 3rd frame and average L + R channels
  const outputSampleCount = Math.floor(numFrames / 3);
  const outBuffer = Buffer.alloc(outputSampleCount * 2);

  let outOffset = 0;
  for (let i = 0; i < outputSampleCount; i++) {
    const frameIndex = i * 3;
    const byteIndex = frameIndex * 4;

    const left = buffer48kStereo.readInt16LE(byteIndex);
    const right = buffer48kStereo.readInt16LE(byteIndex + 2);

    // Mono average
    const mono = Math.round((left + right) / 2);
    outBuffer.writeInt16LE(mono, outOffset);
    outOffset += 2;
  }

  return outBuffer;
}
