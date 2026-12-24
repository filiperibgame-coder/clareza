import { Mp3Encoder } from '@breezystack/lamejs';
import {
  AudioOutputFormat,
  ConversionOptions,
  ExportBitDepth,
} from '../types/audio';

export const DEFAULT_CONVERSION_OPTIONS: ConversionOptions = {
  format: 'mp3',
  mp3Bitrate: 192,
  wavBitDepth: 24,
  aiffBitDepth: 24,
  sampleRate: 'original',
  channels: 'original',
};

const MP3_VALID_RATES = [8000, 11025, 12000, 16000, 22050, 24000, 32000, 44100, 48000];

export function resolveEffectiveSampleRate(
  sourceSampleRate: number,
  target: ConversionOptions['sampleRate'],
  format: AudioOutputFormat
): number {
  let rate = target === 'original' ? sourceSampleRate : target;
  if (format === 'mp3' && !MP3_VALID_RATES.includes(rate)) {
    // Snap to closest valid MPEG sample rate (48 kHz for high-rate masters)
    rate = sourceSampleRate >= 48000 ? 48000 : 44100;
  }
  return rate;
}

export function resolveEffectiveChannels(
  sourceChannels: number,
  target: ConversionOptions['channels']
): number {
  if (target === 'original') {
    return Math.max(1, Math.min(2, sourceChannels));
  }
  return target;
}

export function getOutputFileName(
  originalName: string,
  format: AudioOutputFormat,
  suffix = ''
): string {
  const base = originalName.replace(/\.[^.]+$/, '') || 'audio';
  return `${base}${suffix}.${format}`;
}

export function estimateConvertedSizeBytes(
  duration: number,
  sourceSampleRate: number,
  sourceChannels: number,
  options: ConversionOptions
): number {
  const rate = resolveEffectiveSampleRate(sourceSampleRate, options.sampleRate, options.format);
  const ch = resolveEffectiveChannels(sourceChannels, options.channels);

  if (options.format === 'mp3') {
    return Math.round(((options.mp3Bitrate * 1000) / 8) * duration);
  }
  if (options.format === 'wav') {
    const bytesPerSample = options.wavBitDepth / 8;
    return Math.round(duration * rate * ch * bytesPerSample) + 44;
  }
  // AIFF
  const bytesPerSample = options.aiffBitDepth / 8;
  return Math.round(duration * rate * ch * bytesPerSample) + 54;
}

/**
 * Resamples and/or converts channel count (mono/stereo) using OfflineAudioContext.
 */
export async function resampleAudioBuffer(
  source: AudioBuffer,
  targetSampleRate: number,
  targetChannels: number
): Promise<AudioBuffer> {
  const safeChannels = Math.max(1, Math.min(2, targetChannels));
  if (source.sampleRate === targetSampleRate && source.numberOfChannels === safeChannels) {
    return source;
  }

  const targetLength = Math.max(1, Math.round(source.duration * targetSampleRate));
  const offline = new OfflineAudioContext(safeChannels, targetLength, targetSampleRate);
  const node = offline.createBufferSource();
  node.buffer = source;
  node.connect(offline.destination);
  node.start(0);
  return offline.startRendering();
}

/**
 * Encodes an AudioBuffer as WAV (16-bit PCM, 24-bit PCM, or 32-bit IEEE Float).
 */
export function encodeWavExtended(buffer: AudioBuffer, bitDepth: ExportBitDepth): Blob {
  const channels = buffer.numberOfChannels;
  const sampleRate = buffer.sampleRate;
  const length = buffer.length;
  const bytesPerSample = bitDepth / 8;
  const blockAlign = channels * bytesPerSample;
  const dataSize = length * blockAlign;
  const isFloat = bitDepth === 32;

  const arrayBuffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(arrayBuffer);

  const writeStr = (offset: number, s: string) => {
    for (let i = 0; i < s.length; i++) {
      view.setUint8(offset + i, s.charCodeAt(i));
    }
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, isFloat ? 3 : 1, true); // 3 = IEEE Float, 1 = PCM
  view.setUint16(22, channels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * blockAlign, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitDepth, true);
  writeStr(36, 'data');
  view.setUint32(40, dataSize, true);

  const chData: Float32Array[] = [];
  for (let c = 0; c < channels; c++) {
    chData.push(buffer.getChannelData(c));
  }

  let offset = 44;
  if (bitDepth === 16) {
    for (let i = 0; i < length; i++) {
      for (let c = 0; c < channels; c++) {
        const s = Math.max(-1, Math.min(1, chData[c][i]));
        view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
        offset += 2;
      }
    }
  } else if (bitDepth === 24) {
    for (let i = 0; i < length; i++) {
      for (let c = 0; c < channels; c++) {
        const s = Math.max(-1, Math.min(1, chData[c][i]));
        const intVal = Math.round(s < 0 ? s * 8388608 : s * 8388607);
        view.setUint8(offset, intVal & 0xff);
        view.setUint8(offset + 1, (intVal >> 8) & 0xff);
        view.setUint8(offset + 2, (intVal >> 16) & 0xff);
        offset += 3;
      }
    }
  } else {
    for (let i = 0; i < length; i++) {
      for (let c = 0; c < channels; c++) {
        const s = Math.max(-1, Math.min(1, chData[c][i]));
        view.setFloat32(offset, s, true);
        offset += 4;
      }
    }
  }

  return new Blob([arrayBuffer], { type: 'audio/wav' });
}

/**
 * Writes an 80-bit IEEE 754 extended float (used for AIFF sample rate header).
 */
function writeExtended80(view: DataView, offset: number, value: number): void {
  if (value <= 0) {
    for (let i = 0; i < 10; i++) view.setUint8(offset + i, 0);
    return;
  }
  const exp = Math.floor(Math.log2(value));
  const mantissa = value / Math.pow(2, exp);
  const biasedExp = exp + 16383;
  const hi = Math.floor(mantissa * Math.pow(2, 31)) >>> 0;
  const lo = Math.floor((mantissa * Math.pow(2, 31) - hi) * Math.pow(2, 32)) >>> 0;

  view.setUint16(offset, biasedExp & 0x7fff, false);
  view.setUint32(offset + 2, hi, false);
  view.setUint32(offset + 6, lo, false);
}

/**
 * Encodes an AudioBuffer as uncompressed big-endian AIFF (16-bit or 24-bit PCM).
 */
export function encodeAiff(buffer: AudioBuffer, bitDepth: 16 | 24 = 24): Blob {
  const channels = buffer.numberOfChannels;
  const sampleRate = buffer.sampleRate;
  const length = buffer.length;
  const bytesPerSample = bitDepth / 8;
  const soundDataSize = length * channels * bytesPerSample;
  const ssndChunkSize = 8 + soundDataSize;
  const formSize = 4 + (8 + 18) + (8 + ssndChunkSize);

  const arrayBuffer = new ArrayBuffer(8 + formSize);
  const view = new DataView(arrayBuffer);

  const writeStr = (offset: number, s: string) => {
    for (let i = 0; i < s.length; i++) {
      view.setUint8(offset + i, s.charCodeAt(i));
    }
  };

  // FORM header
  writeStr(0, 'FORM');
  view.setUint32(4, formSize, false);
  writeStr(8, 'AIFF');

  // COMM chunk
  writeStr(12, 'COMM');
  view.setUint32(16, 18, false);
  view.setUint16(20, channels, false);
  view.setUint32(22, length, false);
  view.setUint16(26, bitDepth, false);
  writeExtended80(view, 28, sampleRate);

  // SSND chunk
  writeStr(38, 'SSND');
  view.setUint32(42, ssndChunkSize, false);
  view.setUint32(46, 0, false); // offset
  view.setUint32(50, 0, false); // blockSize

  const chData: Float32Array[] = [];
  for (let c = 0; c < channels; c++) {
    chData.push(buffer.getChannelData(c));
  }

  let offset = 54;
  if (bitDepth === 16) {
    for (let i = 0; i < length; i++) {
      for (let c = 0; c < channels; c++) {
        const s = Math.max(-1, Math.min(1, chData[c][i]));
        view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, false);
        offset += 2;
      }
    }
  } else {
    for (let i = 0; i < length; i++) {
      for (let c = 0; c < channels; c++) {
        const s = Math.max(-1, Math.min(1, chData[c][i]));
        const intVal = Math.round(s < 0 ? s * 8388608 : s * 8388607);
        view.setUint8(offset, (intVal >> 16) & 0xff);
        view.setUint8(offset + 1, (intVal >> 8) & 0xff);
        view.setUint8(offset + 2, intVal & 0xff);
        offset += 3;
      }
    }
  }

  return new Blob([arrayBuffer], { type: 'audio/aiff' });
}

function floatToInt16Chunk(input: Float32Array, start: number, count: number): Int16Array {
  const out = new Int16Array(count);
  for (let i = 0; i < count; i++) {
    const s = Math.max(-1, Math.min(1, input[start + i]));
    out[i] = s < 0 ? Math.round(s * 0x8000) : Math.round(s * 0x7fff);
  }
  return out;
}

/**
 * Encodes an AudioBuffer to MP3 using @breezystack/lamejs in responsive async chunks.
 */
export async function encodeMp3(
  buffer: AudioBuffer,
  bitrateKbps: number,
  onProgress?: (percent: number) => void
): Promise<Blob> {
  const channels = Math.min(2, buffer.numberOfChannels);
  const sampleRate = buffer.sampleRate;
  const length = buffer.length;
  const encoder = new Mp3Encoder(channels, sampleRate, bitrateKbps);

  const left = buffer.getChannelData(0);
  const right = channels > 1 ? buffer.getChannelData(1) : null;
  const blockSize = 1152;
  const mp3Parts: BlobPart[] = [];

  let chunkCounter = 0;
  for (let i = 0; i < length; i += blockSize) {
    const count = Math.min(blockSize, length - i);
    const lChunk = floatToInt16Chunk(left, i, count);
    const rChunk = right ? floatToInt16Chunk(right, i, count) : undefined;
    const encoded = encoder.encodeBuffer(lChunk, rChunk);
    if (encoded.length > 0) {
      mp3Parts.push(new Uint8Array(encoded));
    }

    chunkCounter++;
    // Yield to UI thread frequently so progress updates smoothly on mobile too
    if (chunkCounter % 24 === 0) {
      if (onProgress) {
        onProgress(Math.min(96, Math.round((i / length) * 100)));
      }
      await new Promise((resolve) => window.setTimeout(resolve, 0));
    }
  }

  const flushed = encoder.flush();
  if (flushed.length > 0) {
    mp3Parts.push(new Uint8Array(flushed));
  }

  if (onProgress) onProgress(100);
  return new Blob(mp3Parts, { type: 'audio/mpeg' });
}

/**
 * Converts an AudioBuffer to the requested format, sample rate, and channel configuration.
 */
export async function convertAudioBuffer(
  sourceBuffer: AudioBuffer,
  options: ConversionOptions,
  onProgress?: (percent: number) => void
): Promise<Blob> {
  const effectiveRate = resolveEffectiveSampleRate(
    sourceBuffer.sampleRate,
    options.sampleRate,
    options.format
  );
  const effectiveChannels = resolveEffectiveChannels(sourceBuffer.numberOfChannels, options.channels);

  if (onProgress) onProgress(10);
  const workingBuffer = await resampleAudioBuffer(sourceBuffer, effectiveRate, effectiveChannels);
  if (onProgress) onProgress(22);

  if (options.format === 'mp3') {
    return encodeMp3(workingBuffer, options.mp3Bitrate, (pct) => {
      if (onProgress) onProgress(22 + Math.round(pct * 0.78));
    });
  }

  if (options.format === 'aiff') {
    const blob = encodeAiff(workingBuffer, options.aiffBitDepth);
    if (onProgress) onProgress(100);
    return blob;
  }

  const blob = encodeWavExtended(workingBuffer, options.wavBitDepth);
  if (onProgress) onProgress(100);
  return blob;
}

export function triggerBlobDownload(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 4000);
}

/**
 * Prompts the user to save a file to a chosen folder via showSaveFilePicker when available,
 * falling back cleanly to a normal browser download. Returns 'saved' | 'canceled'.
 */
export async function saveBlobToFile(
  blob: Blob,
  fileName: string,
  format: AudioOutputFormat
): Promise<'saved' | 'canceled'> {
  const picker = (window as unknown as {
    showSaveFilePicker?: (opts: unknown) => Promise<{
      createWritable: () => Promise<{
        write: (data: Blob) => Promise<void>;
        close: () => Promise<void>;
      }>;
    }>;
  }).showSaveFilePicker;

  if (typeof picker === 'function') {
    const mimeMap: Record<AudioOutputFormat, { description: string; accept: Record<string, string[]> }> = {
      mp3: { description: 'Áudio MP3', accept: { 'audio/mpeg': ['.mp3'] } },
      wav: { description: 'Áudio WAV', accept: { 'audio/wav': ['.wav'] } },
      aiff: { description: 'Áudio AIFF', accept: { 'audio/aiff': ['.aiff', '.aif'] } },
    };

    try {
      const handle = await picker({
        suggestedName: fileName,
        types: [mimeMap[format]],
      });
      const writable = await handle.createWritable();
      await writable.write(blob);
      await writable.close();
      return 'saved';
    } catch (err) {
      if ((err as { name?: string })?.name === 'AbortError') {
        return 'canceled';
      }
      // Fall back to standard download (e.g., SecurityError inside iframe)
    }
  }

  triggerBlobDownload(blob, fileName);
  return 'saved';
}
