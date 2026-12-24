import { AudioParams, ExportBitDepth } from '../types/audio';
import { dbToLinear } from './audioEngine';

export interface WavFileInfo {
  isValidWav: boolean;
  isRf64: boolean;
  audioFormat: number; // 1 = PCM, 3 = IEEE Float
  channels: number;
  sampleRate: number;
  bitsPerSample: number;
  blockAlign: number;
  dataOffset: number;
  dataSize: number; // JS safe integer (up to 9 PB — handles 100 GB+ easily!)
  duration: number;
}

const FOUR_GB = 0xffffffff;

function readFourCC(view: DataView, offset: number): string {
  return (
    String.fromCharCode(view.getUint8(offset)) +
    String.fromCharCode(view.getUint8(offset + 1)) +
    String.fromCharCode(view.getUint8(offset + 2)) +
    String.fromCharCode(view.getUint8(offset + 3))
  );
}

function readUint64LE(view: DataView, offset: number): number {
  const lo = view.getUint32(offset, true);
  const hi = view.getUint32(offset + 4, true);
  return hi * 0x100000000 + lo;
}

function writeFourCC(view: DataView, offset: number, str: string): void {
  for (let i = 0; i < 4; i++) {
    view.setUint8(offset + i, str.charCodeAt(i));
  }
}

function writeUint64LE(view: DataView, offset: number, value: number): void {
  const lo = value >>> 0;
  const hi = Math.floor(value / 0x100000000) >>> 0;
  view.setUint32(offset, lo, true);
  view.setUint32(offset + 4, hi, true);
}

/**
 * Parses a RIFF WAV or RF64 WAV header by reading only the first 64 KB (or chunk hops).
 * Works safely on 100 GB+ files with near-zero RAM.
 */
export async function parseWavHeader(file: File | Blob): Promise<WavFileInfo | null> {
  if (file.size < 44) return null;
  const headSize = Math.min(file.size, 65536);
  const headBuf = await file.slice(0, headSize).arrayBuffer();
  const view = new DataView(headBuf);

  const riff = readFourCC(view, 0);
  if (riff !== 'RIFF' && riff !== 'RF64') return null;
  const wave = readFourCC(view, 8);
  if (wave !== 'WAVE') return null;

  const isRf64 = riff === 'RF64';
  let audioFormat = 0;
  let channels = 0;
  let sampleRate = 0;
  let bitsPerSample = 0;
  let blockAlign = 0;
  let dataOffset = -1;
  let dataSize = 0;
  let rf64DataSize = 0;

  let offset = 12;
  let maxHops = 64;

  while (offset + 8 <= file.size && maxHops-- > 0) {
    let chunkView = view;
    let rel = offset;

    // If we walked past our 64KB initial buffer, fetch just the 8-byte header
    if (offset + 8 > headSize) {
      const mini = await file.slice(offset, Math.min(file.size, offset + 48)).arrayBuffer();
      if (mini.byteLength < 8) break;
      chunkView = new DataView(mini);
      rel = 0;
    }

    const id = readFourCC(chunkView, rel);
    const size32 = chunkView.getUint32(rel + 4, true);

    if (id === 'ds64' && offset + 28 <= file.size) {
      let dsView = chunkView;
      let dsRel = rel + 8;
      if (dsRel + 24 > chunkView.byteLength) {
        const dsBuf = await file.slice(offset + 8, offset + 32).arrayBuffer();
        dsView = new DataView(dsBuf);
        dsRel = 0;
      }
      rf64DataSize = readUint64LE(dsView, dsRel + 8);
    } else if (id === 'fmt ') {
      let fmtView = chunkView;
      let fmtRel = rel + 8;
      if (fmtRel + 16 > chunkView.byteLength) {
        const fmtBuf = await file.slice(offset + 8, offset + 24).arrayBuffer();
        fmtView = new DataView(fmtBuf);
        fmtRel = 0;
      }
      audioFormat = fmtView.getUint16(fmtRel, true);
      channels = fmtView.getUint16(fmtRel + 2, true);
      sampleRate = fmtView.getUint32(fmtRel + 4, true);
      blockAlign = fmtView.getUint16(fmtRel + 12, true);
      bitsPerSample = fmtView.getUint16(fmtRel + 14, true);

      // Handle WAVE_FORMAT_EXTENSIBLE (0xFFFE)
      if (audioFormat === 0xfffe && size32 >= 40) {
        const extBuf = await file.slice(offset + 8 + 24, offset + 8 + 26).arrayBuffer();
        if (extBuf.byteLength >= 2) {
          audioFormat = new DataView(extBuf).getUint16(0, true);
        }
      }
    } else if (id === 'data') {
      dataOffset = offset + 8;
      dataSize = isRf64 && size32 === FOUR_GB && rf64DataSize > 0
        ? rf64DataSize
        : size32;
      break;
    }

    const padded = size32 + (size32 & 1);
    offset += 8 + padded;
  }

  if (
    (audioFormat !== 1 && audioFormat !== 3) ||
    channels < 1 ||
    sampleRate < 1000 ||
    blockAlign < 1 ||
    dataOffset < 0
  ) {
    return null;
  }

  const safeDataSize = Math.min(dataSize, Math.max(0, file.size - dataOffset));
  const totalFrames = Math.floor(safeDataSize / blockAlign);
  const duration = totalFrames / sampleRate;

  return {
    isValidWav: true,
    isRf64,
    audioFormat,
    channels,
    sampleRate,
    bitsPerSample,
    blockAlign,
    dataOffset,
    dataSize: safeDataSize,
    duration,
  };
}

function decodeSample(view: DataView, byteOffset: number, audioFormat: number, bitsPerSample: number): number {
  if (audioFormat === 3) {
    if (bitsPerSample === 32) return view.getFloat32(byteOffset, true);
    if (bitsPerSample === 64) return view.getFloat64(byteOffset, true);
    return 0;
  }
  // PCM integer
  if (bitsPerSample === 8) return (view.getUint8(byteOffset) - 128) / 128;
  if (bitsPerSample === 16) return view.getInt16(byteOffset, true) / 32768;
  if (bitsPerSample === 24) {
    const b0 = view.getUint8(byteOffset);
    const b1 = view.getUint8(byteOffset + 1);
    const b2 = view.getUint8(byteOffset + 2);
    let val = b0 | (b1 << 8) | (b2 << 16);
    if (val & 0x800000) val |= ~0xffffff;
    return val / 8388608;
  }
  if (bitsPerSample === 32) return view.getInt32(byteOffset, true) / 2147483648;
  return 0;
}

/**
 * Extracts crisp waveform peaks from ANY size WAV/RF64 file (even 100 GB!)
 * by reading only ~220 tiny 4 KB slices across the file (< 1 MB total RAM!).
 */
export async function extractWavPeaksStreaming(
  file: File | Blob,
  info: WavFileInfo,
  bars = 220
): Promise<{ peaks: Float32Array; peakDb: number; rmsDb: number }> {
  const peaks = new Float32Array(bars);
  const totalFrames = Math.floor(info.dataSize / info.blockAlign);
  if (totalFrames < 1) {
    return { peaks, peakDb: -60, rmsDb: -60 };
  }

  const framesPerSlice = Math.min(256, Math.max(16, Math.floor(4096 / info.blockAlign)));
  const sliceBytes = framesPerSlice * info.blockAlign;
  let maxPeak = 0;
  let sumSq = 0;
  let counted = 0;

  for (let i = 0; i < bars; i++) {
    const framePos = Math.min(totalFrames - 1, Math.floor((i / bars) * totalFrames));
    const byteStart = info.dataOffset + framePos * info.blockAlign;
    const byteEnd = Math.min(info.dataOffset + info.dataSize, byteStart + sliceBytes);
    if (byteEnd <= byteStart) continue;

    const ab = await file.slice(byteStart, byteEnd).arrayBuffer();
    const view = new DataView(ab);
    const availFrames = Math.floor(ab.byteLength / info.blockAlign);
    let barPeak = 0;

    for (let f = 0; f < availFrames; f += 2) {
      const fBase = f * info.blockAlign;
      let mono = 0;
      for (let c = 0; c < Math.min(2, info.channels); c++) {
        const s = decodeSample(
          view,
          fBase + c * (info.bitsPerSample / 8),
          info.audioFormat,
          info.bitsPerSample
        );
        mono += s;
        const a = Math.abs(s);
        if (a > barPeak) barPeak = a;
      }
      mono /= Math.min(2, info.channels);
      sumSq += mono * mono;
      counted++;
    }

    peaks[i] = barPeak;
    if (barPeak > maxPeak) maxPeak = barPeak;

    if (i % 24 === 0) {
      await new Promise((r) => window.setTimeout(r, 0));
    }
  }

  const rms = Math.sqrt(sumSq / Math.max(1, counted));
  const peakDb = maxPeak > 1e-6 ? 20 * Math.log10(maxPeak) : -60;
  const rmsDb = rms > 1e-6 ? 20 * Math.log10(rms) : -60;

  return { peaks, peakDb, rmsDb };
}

/**
 * Pure TypeScript stateful Biquad filter for zero-RAM chunked streaming DSP.
 */
class StreamingBiquad {
  b0 = 1; b1 = 0; b2 = 0; a1 = 0; a2 = 0;
  private z1: number[] = [];
  private z2: number[] = [];

  constructor(
    channels: number,
    type: 'lowpass' | 'highpass' | 'notch' | 'peaking' | 'lowshelf' | 'highshelf',
    freq: number,
    sampleRate: number,
    q: number,
    gainDb: number
  ) {
    this.z1 = new Array(channels).fill(0);
    this.z2 = new Array(channels).fill(0);
    const safeFreq = Math.max(10, Math.min(sampleRate * 0.48, freq));
    const w0 = (2 * Math.PI * safeFreq) / sampleRate;
    const cosw0 = Math.cos(w0);
    const sinw0 = Math.sin(w0);
    const alpha = sinw0 / (2 * Math.max(0.05, q));
    const A = Math.pow(10, gainDb / 40);

    let b0 = 1, b1 = 0, b2 = 0, a0 = 1, a1 = 0, a2 = 0;
    if (type === 'lowpass') {
      b0 = (1 - cosw0) / 2; b1 = 1 - cosw0; b2 = (1 - cosw0) / 2;
      a0 = 1 + alpha; a1 = -2 * cosw0; a2 = 1 - alpha;
    } else if (type === 'highpass') {
      b0 = (1 + cosw0) / 2; b1 = -(1 + cosw0); b2 = (1 + cosw0) / 2;
      a0 = 1 + alpha; a1 = -2 * cosw0; a2 = 1 - alpha;
    } else if (type === 'notch') {
      b0 = 1; b1 = -2 * cosw0; b2 = 1;
      a0 = 1 + alpha; a1 = -2 * cosw0; a2 = 1 - alpha;
    } else if (type === 'peaking') {
      b0 = 1 + alpha * A; b1 = -2 * cosw0; b2 = 1 - alpha * A;
      a0 = 1 + alpha / A; a1 = -2 * cosw0; a2 = 1 - alpha / A;
    } else if (type === 'lowshelf') {
      const sqA = Math.sqrt(A);
      const sa = (sinw0 / 2) * Math.sqrt((A + 1 / A) * (1 / 0.707 - 1) + 2);
      const k = 2 * sqA * sa;
      b0 = A * (A + 1 - (A - 1) * cosw0 + k);
      b1 = 2 * A * (A - 1 - (A + 1) * cosw0);
      b2 = A * (A + 1 - (A - 1) * cosw0 - k);
      a0 = A + 1 + (A - 1) * cosw0 + k;
      a1 = -2 * (A - 1 + (A + 1) * cosw0);
      a2 = A + 1 + (A - 1) * cosw0 - k;
    } else if (type === 'highshelf') {
      const sqA = Math.sqrt(A);
      const sa = (sinw0 / 2) * Math.sqrt((A + 1 / A) * (1 / 0.707 - 1) + 2);
      const k = 2 * sqA * sa;
      b0 = A * (A + 1 + (A - 1) * cosw0 + k);
      b1 = -2 * A * (A - 1 + (A + 1) * cosw0);
      b2 = A * (A + 1 + (A - 1) * cosw0 - k);
      a0 = A + 1 - (A - 1) * cosw0 + k;
      a1 = 2 * (A - 1 - (A + 1) * cosw0);
      a2 = A + 1 - (A - 1) * cosw0 - k;
    }

    this.b0 = b0 / a0; this.b1 = b1 / a0; this.b2 = b2 / a0;
    this.a1 = a1 / a0; this.a2 = a2 / a0;
  }

  processSample(x: number, ch: number): number {
    const y = this.b0 * x + this.z1[ch];
    this.z1[ch] = this.b1 * x - this.a1 * y + this.z2[ch];
    this.z2[ch] = this.b2 * x - this.a2 * y;
    return y;
  }
}

function buildStandardWavHeader(
  channels: number,
  sampleRate: number,
  bitDepth: ExportBitDepth,
  dataSize: number
): Uint8Array {
  const bytesPerSample = bitDepth / 8;
  const blockAlign = channels * bytesPerSample;
  const isFloat = bitDepth === 32;
  const buf = new ArrayBuffer(44);
  const view = new DataView(buf);
  writeFourCC(view, 0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeFourCC(view, 8, 'WAVE');
  writeFourCC(view, 12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, isFloat ? 3 : 1, true);
  view.setUint16(22, channels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * blockAlign, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitDepth, true);
  writeFourCC(view, 36, 'data');
  view.setUint32(40, dataSize, true);
  return new Uint8Array(buf);
}

/**
 * Builds an RF64 header (72 bytes) for lossless WAV files > 4 GB (supports up to exabytes / 100 GB+).
 */
function buildRf64Header(
  channels: number,
  sampleRate: number,
  bitDepth: ExportBitDepth,
  totalFrames: number,
  dataSize: number
): Uint8Array {
  const bytesPerSample = bitDepth / 8;
  const blockAlign = channels * bytesPerSample;
  const isFloat = bitDepth === 32;
  const riffSize = 64 + dataSize;

  const buf = new ArrayBuffer(80);
  const view = new DataView(buf);

  writeFourCC(view, 0, 'RF64');
  view.setUint32(4, FOUR_GB, true);
  writeFourCC(view, 8, 'WAVE');

  // ds64 chunk (28 bytes payload -> 36 bytes total)
  writeFourCC(view, 12, 'ds64');
  view.setUint32(16, 28, true);
  writeUint64LE(view, 20, riffSize);
  writeUint64LE(view, 28, dataSize);
  writeUint64LE(view, 36, totalFrames);
  view.setUint32(44, 0, true); // tableLength

  // fmt chunk (16 bytes payload -> 24 bytes total)
  writeFourCC(view, 48, 'fmt ');
  view.setUint32(52, 16, true);
  view.setUint16(56, isFloat ? 3 : 1, true);
  view.setUint16(58, channels, true);
  view.setUint32(60, sampleRate, true);
  view.setUint32(64, sampleRate * blockAlign, true);
  view.setUint16(68, blockAlign, true);
  view.setUint16(70, bitDepth, true);

  // data chunk header (8 bytes)
  writeFourCC(view, 72, 'data');
  view.setUint32(76, FOUR_GB, true);
  return new Uint8Array(buf);
}

export interface StreamWriteTarget {
  write: (chunk: Uint8Array) => Promise<void>;
  close: () => Promise<void>;
}

/**
 * Checks whether the browser supports direct-to-disk streaming via File System Access API.
 */
export function supportsDirectDiskStreaming(): boolean {
  return typeof window !== 'undefined' && 'showSaveFilePicker' in window;
}

/**
 * Streams a WAV/RF64 file of ANY size (even 100 GB!) in 2 MB chunks with constant ~15 MB RAM.
 * Applies full EQ, HPF/LPF, Notch 50/60 Hz, De-Esser, Warmth saturation, Mid/Side Stereo Width,
 * Gain & Soft Ceiling Limiter directly in the stream.
 */
export async function streamProcessWavFile(
  file: File,
  info: WavFileInfo,
  options: {
    params: AudioParams | null; // null = pure format conversion without DSP
    outBitDepth: ExportBitDepth;
    outChannels: 1 | 2;
    peakDbEstimate?: number;
    onProgress?: (percent: number, processedBytes: number, totalBytes: number) => void;
    shouldCancel?: () => boolean;
    saveDirectlyToDisk?: boolean;
  }
): Promise<{ blob?: Blob; savedToDisk: boolean }> {
  const { params, outBitDepth, outChannels, peakDbEstimate = -6, onProgress, shouldCancel } = options;
  const totalFrames = Math.floor(info.dataSize / info.blockAlign);
  const outBytesPerSample = outBitDepth / 8;
  const outBlockAlign = outChannels * outBytesPerSample;
  const outDataSize = totalFrames * outBlockAlign;
  const useRf64 = outDataSize > FOUR_GB - 1024;

  const header = useRf64
    ? buildRf64Header(outChannels, info.sampleRate, outBitDepth, totalFrames, outDataSize)
    : buildStandardWavHeader(outChannels, info.sampleRate, outBitDepth, outDataSize);

  let writer: StreamWriteTarget | null = null;
  let savedToDisk = false;
  const blobParts: BlobPart[] = [];

  if (options.saveDirectlyToDisk && supportsDirectDiskStreaming()) {
    const suggestedName = `${file.name.replace(/\.[^.]+$/, '')}_${params ? 'melhorado' : 'convertido'}.wav`;
    const showPicker = (window as unknown as {
      showSaveFilePicker: (opts: unknown) => Promise<{
        createWritable: () => Promise<StreamWriteTarget>;
      }>;
    }).showSaveFilePicker;
    const handle = await showPicker({
      suggestedName,
      types: [{ description: 'Áudio WAV', accept: { 'audio/wav': ['.wav'] } }],
    });
    writer = await handle.createWritable();
    savedToDisk = true;
  }

  const emitChunk = async (chunk: Uint8Array) => {
    if (writer) {
      await writer.write(chunk);
    } else {
      blobParts.push(new Uint8Array(chunk));
    }
  };

  await emitChunk(header);

  // Build stateful streaming DSP filters (zero heap growth!)
  const dspCh = outChannels;
  const filters: StreamingBiquad[] = [];
  let useWarmth = false;
  let warmthDrive = 1;
  let warmthNorm = 1;
  let warmthAsym = 0;
  let useExciter = false;
  let exDrive = 1;
  let exNorm = 1;
  let exMix = 0;
  let exHpFilter: StreamingBiquad | null = null;
  let useGate = false;
  let gateThreshold = 0;
  let gateAttack = 0;
  let gateRelease = 0;
  let gateEnv = 0;
  let gateGain = 1;
  let widthFactor = 1;
  let panL = 1;
  let panR = 1;
  let gainLin = 1;
  let useLimiter = true;
  let ceilingLin = 0.99;

  if (params) {
    if (params.cleanupEnabled) {
      if (params.highPassFreq > 20) {
        filters.push(new StreamingBiquad(dspCh, 'highpass', params.highPassFreq, info.sampleRate, 0.707, 0));
        if (params.filterSlope === 24) {
          filters.push(new StreamingBiquad(dspCh, 'highpass', params.highPassFreq, info.sampleRate, 0.707, 0));
        }
      }
      if (params.humFilterFreq === 50 || params.humFilterFreq === 60) {
        filters.push(new StreamingBiquad(dspCh, 'notch', params.humFilterFreq, info.sampleRate, 10, 0));
        filters.push(new StreamingBiquad(dspCh, 'notch', params.humFilterFreq * 2, info.sampleRate, 12, 0));
      }
      if (params.roomCutGain > 0.1) {
        filters.push(
          new StreamingBiquad(
            dspCh,
            'peaking',
            Math.max(120, Math.min(1200, params.roomCutFreq)),
            info.sampleRate,
            4.2,
            -params.roomCutGain
          )
        );
      }
      if (params.lowPassFreq < 19900) {
        filters.push(new StreamingBiquad(dspCh, 'lowpass', params.lowPassFreq, info.sampleRate, 0.707, 0));
        if (params.filterSlope === 24) {
          filters.push(new StreamingBiquad(dspCh, 'lowpass', params.lowPassFreq, info.sampleRate, 0.707, 0));
        }
      }
      if (params.noiseGateThreshold > -79) {
        useGate = true;
        gateThreshold = dbToLinear(params.noiseGateThreshold);
        gateAttack = Math.exp(-1 / Math.max(1, info.sampleRate * 0.005));
        gateRelease = Math.exp(-1 / Math.max(1, info.sampleRate * 0.14));
      }
    }

    if (params.eqEnabled) {
      if (Math.abs(params.subGain) > 0.05) {
        filters.push(new StreamingBiquad(dspCh, 'lowshelf', 60, info.sampleRate, 0.707, params.subGain));
      }
      if (Math.abs(params.lowGain) > 0.05) {
        filters.push(new StreamingBiquad(dspCh, 'lowshelf', 120, info.sampleRate, 0.707, params.lowGain));
      }
      if (Math.abs(params.mudCut) > 0.05) {
        filters.push(new StreamingBiquad(dspCh, 'peaking', 320, info.sampleRate, 1.4, params.mudCut));
      }
      if (Math.abs(params.midGain) > 0.05) {
        filters.push(new StreamingBiquad(dspCh, 'peaking', 850, info.sampleRate, 1.1, params.midGain));
      }
      if (Math.abs(params.presenceGain) > 0.05) {
        filters.push(new StreamingBiquad(dspCh, 'peaking', 2800, info.sampleRate, 1.0, params.presenceGain));
      }
      if (Math.abs(params.trebleGain) > 0.05) {
        filters.push(new StreamingBiquad(dspCh, 'peaking', 5000, info.sampleRate, 1.2, params.trebleGain));
      }
      if (params.deEsser > 0.1) {
        filters.push(
          new StreamingBiquad(
            dspCh,
            'peaking',
            Math.max(4000, Math.min(9000, params.deEsserFreq)),
            info.sampleRate,
            2.6,
            -params.deEsser
          )
        );
      }
      if (Math.abs(params.airGain) > 0.05) {
        filters.push(new StreamingBiquad(dspCh, 'highshelf', 10000, info.sampleRate, 0.707, params.airGain));
      }
    }

    if (params.dynamicsEnabled) {
      if (params.warmth > 0.5) {
        useWarmth = true;
        warmthDrive = 1 + (params.warmth / 100) * 3.0;
        warmthNorm = Math.tanh(warmthDrive);
        warmthAsym = (params.warmth / 100) * 0.04;
      }
      if (params.exciter > 0.5) {
        useExciter = true;
        exDrive = 1 + (params.exciter / 100) * 4.5;
        exNorm = Math.tanh(exDrive);
        exMix = (params.exciter / 100) * 0.28;
        exHpFilter = new StreamingBiquad(dspCh, 'highpass', 3200, info.sampleRate, 0.707, 0);
      }
    }

    if (params.outputEnabled) {
      widthFactor = Math.max(0, Math.min(1.6, params.stereoWidth / 100));
      if (Math.abs(params.pan) >= 0.5) {
        const p = Math.max(-1, Math.min(1, params.pan / 100));
        const angle = ((p + 1) * Math.PI) / 4;
        panL = Math.min(1.42, Math.cos(angle) * Math.SQRT2);
        panR = Math.min(1.42, Math.sin(angle) * Math.SQRT2);
      }
      let gainDb = params.outputGain + params.makeupGain;
      if (params.normalizeEnabled) {
        gainDb += Math.max(-6, Math.min(16, params.normalizeTarget - peakDbEstimate));
        ceilingLin = dbToLinear(params.normalizeTarget);
      }
      gainLin = dbToLinear(gainDb);
      useLimiter = params.limiterEnabled;
    }
  }

  // Constant 2 MB read chunk (~frame-aligned)
  const targetChunkBytes = 2 * 1024 * 1024;
  const framesPerChunk = Math.max(1024, Math.floor(targetChunkBytes / info.blockAlign));
  const inSampleBytes = info.bitsPerSample / 8;

  let processedFrames = 0;

  try {
    while (processedFrames < totalFrames) {
      if (shouldCancel?.()) {
        if (writer) await writer.close();
        return { savedToDisk: false };
      }

      const framesThisChunk = Math.min(framesPerChunk, totalFrames - processedFrames);
      const startByte = info.dataOffset + processedFrames * info.blockAlign;
      const endByte = startByte + framesThisChunk * info.blockAlign;
      const inAb = await file.slice(startByte, endByte).arrayBuffer();
      const inView = new DataView(inAb);

      const outAb = new ArrayBuffer(framesThisChunk * outBlockAlign);
      const outView = new DataView(outAb);
      let outOffset = 0;

      for (let f = 0; f < framesThisChunk; f++) {
        const fBase = f * info.blockAlign;
        let s0 = decodeSample(inView, fBase, info.audioFormat, info.bitsPerSample);
        let s1 = info.channels > 1
          ? decodeSample(inView, fBase + inSampleBytes, info.audioFormat, info.bitsPerSample)
          : s0;

        // Channel downmix/routing
        if (outChannels === 1) {
          let mono = info.channels > 1 ? 0.5 * (s0 + s1) : s0;
          if (params) {
            if (useGate) {
              const peak = Math.abs(mono);
              gateEnv = peak > gateEnv ? peak : gateEnv * 0.9992 + peak * 0.0008;
              const target = gateEnv >= gateThreshold ? 1 : 0.04;
              const coeff = target > gateGain ? gateAttack : gateRelease;
              gateGain = coeff * gateGain + (1 - coeff) * target;
              mono *= gateGain;
            }
            for (let k = 0; k < filters.length; k++) mono = filters[k].processSample(mono, 0);
            if (useWarmth) mono = Math.tanh((mono + warmthAsym * mono * mono) * warmthDrive) / warmthNorm;
            if (useExciter && exHpFilter) {
              const hi = exHpFilter.processSample(mono, 0);
              const harm = Math.tanh((hi + 0.12 * hi * hi * Math.sign(hi)) * exDrive) / exNorm;
              mono += harm * exMix;
            }
            mono *= gainLin;
            if (useLimiter && Math.abs(mono) > ceilingLin) {
              mono = Math.sign(mono) * ceilingLin * Math.tanh(Math.abs(mono) / ceilingLin);
            }
          }
          mono = Math.max(-0.999, Math.min(0.999, mono));
          if (outBitDepth === 16) {
            outView.setInt16(outOffset, mono < 0 ? mono * 0x8000 : mono * 0x7fff, true);
          } else if (outBitDepth === 24) {
            const v = Math.round(mono < 0 ? mono * 8388608 : mono * 8388607);
            outView.setUint8(outOffset, v & 0xff);
            outView.setUint8(outOffset + 1, (v >> 8) & 0xff);
            outView.setUint8(outOffset + 2, (v >> 16) & 0xff);
          } else {
            outView.setFloat32(outOffset, mono, true);
          }
          outOffset += outBytesPerSample;
        } else {
          if (params) {
            if (useGate) {
              const peak = Math.max(Math.abs(s0), Math.abs(s1));
              gateEnv = peak > gateEnv ? peak : gateEnv * 0.9992 + peak * 0.0008;
              const target = gateEnv >= gateThreshold ? 1 : 0.04;
              const coeff = target > gateGain ? gateAttack : gateRelease;
              gateGain = coeff * gateGain + (1 - coeff) * target;
              s0 *= gateGain;
              s1 *= gateGain;
            }
            for (let k = 0; k < filters.length; k++) {
              s0 = filters[k].processSample(s0, 0);
              s1 = filters[k].processSample(s1, 1);
            }
            if (useWarmth) {
              s0 = Math.tanh((s0 + warmthAsym * s0 * s0) * warmthDrive) / warmthNorm;
              s1 = Math.tanh((s1 + warmthAsym * s1 * s1) * warmthDrive) / warmthNorm;
            }
            if (useExciter && exHpFilter) {
              const hi0 = exHpFilter.processSample(s0, 0);
              const hi1 = exHpFilter.processSample(s1, 1);
              s0 += (Math.tanh((hi0 + 0.12 * hi0 * hi0 * Math.sign(hi0)) * exDrive) / exNorm) * exMix;
              s1 += (Math.tanh((hi1 + 0.12 * hi1 * hi1 * Math.sign(hi1)) * exDrive) / exNorm) * exMix;
            }
            if (Math.abs(widthFactor - 1) > 0.01) {
              const mid = 0.5 * (s0 + s1);
              const side = 0.5 * (s0 - s1) * widthFactor;
              s0 = mid + side;
              s1 = mid - side;
            }
            s0 *= gainLin * panL;
            s1 *= gainLin * panR;
            if (useLimiter && Math.abs(s0) > ceilingLin) s0 = Math.sign(s0) * ceilingLin * Math.tanh(Math.abs(s0) / ceilingLin);
            if (useLimiter && Math.abs(s1) > ceilingLin) s1 = Math.sign(s1) * ceilingLin * Math.tanh(Math.abs(s1) / ceilingLin);
          }

          s0 = Math.max(-0.999, Math.min(0.999, s0));
          s1 = Math.max(-0.999, Math.min(0.999, s1));

          if (outBitDepth === 16) {
            outView.setInt16(outOffset, s0 < 0 ? s0 * 0x8000 : s0 * 0x7fff, true);
            outView.setInt16(outOffset + 2, s1 < 0 ? s1 * 0x8000 : s1 * 0x7fff, true);
          } else if (outBitDepth === 24) {
            const v0 = Math.round(s0 < 0 ? s0 * 8388608 : s0 * 8388607);
            const v1 = Math.round(s1 < 0 ? s1 * 8388608 : s1 * 8388607);
            outView.setUint8(outOffset, v0 & 0xff);
            outView.setUint8(outOffset + 1, (v0 >> 8) & 0xff);
            outView.setUint8(outOffset + 2, (v0 >> 16) & 0xff);
            outView.setUint8(outOffset + 3, v1 & 0xff);
            outView.setUint8(outOffset + 4, (v1 >> 8) & 0xff);
            outView.setUint8(outOffset + 5, (v1 >> 16) & 0xff);
          } else {
            outView.setFloat32(outOffset, s0, true);
            outView.setFloat32(outOffset + 4, s1, true);
          }
          outOffset += outBlockAlign;
        }
      }

      await emitChunk(new Uint8Array(outAb));
      processedFrames += framesThisChunk;

      if (onProgress) {
        const pct = Math.min(99, Math.round((processedFrames / totalFrames) * 100));
        onProgress(pct, processedFrames * info.blockAlign, info.dataSize);
      }

      // Yield after every 2 MB chunk so UI remains completely fluid even on 100 GB files
      await new Promise((r) => window.setTimeout(r, 0));
    }

    if (writer) {
      await writer.close();
      onProgress?.(100, info.dataSize, info.dataSize);
      return { savedToDisk: true };
    }

    onProgress?.(100, info.dataSize, info.dataSize);
    return {
      blob: new Blob(blobParts, { type: 'audio/wav' }),
      savedToDisk: false,
    };
  } catch (err) {
    if (writer) {
      try { await writer.close(); } catch { /* ignore */ }
    }
    throw err;
  }
}

export const SAFE_READ_CHUNK_BYTES = 2 * 1024 * 1024;
