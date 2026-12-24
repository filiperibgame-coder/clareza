import { AudioDiagnostics, AudioParams, AudioPreset, ExportBitDepth } from '../types/audio';
import { applySpectralNoiseReductionAsync, computeSpectralBalance } from './fft';

export const DEFAULT_PARAMS: AudioParams = {
  cleanupEnabled: true,
  noiseReduction: 0,
  highPassFreq: 60,
  lowPassFreq: 20000,
  filterSlope: 12,
  humFilterFreq: 0,
  roomCutFreq: 250,
  roomCutGain: 0,
  noiseGateThreshold: -80,

  eqEnabled: true,
  subGain: 0,
  lowGain: 0,
  mudCut: 0,
  midGain: 0,
  presenceGain: 0,
  trebleGain: 0,
  deEsser: 0,
  deEsserFreq: 6500,
  airGain: 0,

  dynamicsEnabled: true,
  compThreshold: -18,
  compRatio: 2.5,
  compKnee: 18,
  compAttack: 14,
  compRelease: 160,
  warmth: 0,
  exciter: 0,
  reverbMix: 0,

  outputEnabled: true,
  stereoWidth: 100,
  pan: 0,
  makeupGain: 0,
  normalizeTarget: -1.0,
  normalizeEnabled: true,
  limiterEnabled: true,
  outputGain: 0,
};

export const BUILT_IN_PRESETS: AudioPreset[] = [
  {
    id: 'podcast-voice',
    name: 'Voz e Podcast',
    description: 'Limpa graves, reduz chiado e destaca clareza vocal com compressão equilibrada.',
    params: {
      ...DEFAULT_PARAMS,
      cleanupEnabled: true,
      noiseReduction: 35,
      highPassFreq: 85,
      lowPassFreq: 16500,
      filterSlope: 24,
      humFilterFreq: 0,
      roomCutFreq: 280,
      roomCutGain: 1.5,
      noiseGateThreshold: -52,
      eqEnabled: true,
      subGain: -1.5,
      lowGain: 1.0,
      mudCut: -2.8,
      midGain: 0.4,
      presenceGain: 3.5,
      trebleGain: 1.0,
      deEsser: 2.5,
      deEsserFreq: 6400,
      airGain: 2.0,
      dynamicsEnabled: true,
      compThreshold: -22,
      compRatio: 3.5,
      compKnee: 16,
      compAttack: 12,
      compRelease: 140,
      warmth: 18,
      exciter: 12,
      reverbMix: 0,
      outputEnabled: true,
      stereoWidth: 100,
      makeupGain: 1.5,
      normalizeTarget: -1.0,
      normalizeEnabled: true,
      limiterEnabled: true,
      outputGain: 0,
    },
  },
  {
    id: 'broadcast-radio',
    name: 'Rádio e Locução',
    description: 'Voz encorpada estilo estúdio com graves presentes, brilho nítido e volume firme.',
    params: {
      ...DEFAULT_PARAMS,
      cleanupEnabled: true,
      noiseReduction: 28,
      highPassFreq: 75,
      lowPassFreq: 17500,
      filterSlope: 24,
      roomCutFreq: 240,
      roomCutGain: 2.0,
      noiseGateThreshold: -48,
      eqEnabled: true,
      subGain: 1.5,
      lowGain: 2.8,
      mudCut: -3.2,
      midGain: -0.6,
      presenceGain: 3.8,
      trebleGain: 2.2,
      deEsser: 3.2,
      deEsserFreq: 6200,
      airGain: 2.8,
      dynamicsEnabled: true,
      compThreshold: -26,
      compRatio: 4.8,
      compKnee: 10,
      compAttack: 6,
      compRelease: 110,
      warmth: 30,
      exciter: 22,
      reverbMix: 4,
      outputEnabled: true,
      stereoWidth: 104,
      makeupGain: 3.0,
      normalizeTarget: -0.8,
      normalizeEnabled: true,
      limiterEnabled: true,
      outputGain: 0,
    },
  },
  {
    id: 'whatsapp-call',
    name: 'Áudio de Mensagem',
    description: 'Resgata voz abafada de celular ou chamada com redução forte de ruído e zumbido.',
    params: {
      ...DEFAULT_PARAMS,
      cleanupEnabled: true,
      noiseReduction: 58,
      highPassFreq: 120,
      lowPassFreq: 9500,
      filterSlope: 24,
      humFilterFreq: 60,
      roomCutFreq: 420,
      roomCutGain: 2.5,
      noiseGateThreshold: -44,
      eqEnabled: true,
      subGain: -2.0,
      lowGain: 0,
      mudCut: -3.5,
      midGain: 0.8,
      presenceGain: 4.5,
      trebleGain: 2.0,
      deEsser: 2.0,
      deEsserFreq: 5800,
      airGain: 1.5,
      dynamicsEnabled: true,
      compThreshold: -25,
      compRatio: 4.5,
      compKnee: 14,
      compAttack: 8,
      compRelease: 120,
      warmth: 12,
      exciter: 18,
      reverbMix: 0,
      outputEnabled: true,
      stereoWidth: 100,
      makeupGain: 2.0,
      normalizeTarget: -1.0,
      normalizeEnabled: true,
      limiterEnabled: true,
      outputGain: 0,
    },
  },
  {
    id: 'music-master',
    name: 'Música e Master',
    description: 'Adiciona corpo, brilho estéreo sutil e cola dinâmica para mixagens musicais.',
    params: {
      ...DEFAULT_PARAMS,
      cleanupEnabled: true,
      noiseReduction: 0,
      highPassFreq: 30,
      lowPassFreq: 20000,
      filterSlope: 12,
      humFilterFreq: 0,
      roomCutFreq: 250,
      roomCutGain: 0,
      noiseGateThreshold: -80,
      eqEnabled: true,
      subGain: 1.2,
      lowGain: 1.8,
      mudCut: -1.2,
      midGain: 0,
      presenceGain: 1.0,
      trebleGain: 1.2,
      deEsser: 0.8,
      deEsserFreq: 7000,
      airGain: 2.2,
      dynamicsEnabled: true,
      compThreshold: -16,
      compRatio: 2.2,
      compKnee: 22,
      compAttack: 25,
      compRelease: 210,
      warmth: 22,
      exciter: 16,
      reverbMix: 5,
      outputEnabled: true,
      stereoWidth: 118,
      makeupGain: 1.0,
      normalizeTarget: -0.5,
      normalizeEnabled: true,
      limiterEnabled: true,
      outputGain: 0,
    },
  },
  {
    id: 'live-room-control',
    name: 'Sala com Eco',
    description: 'Controla reverberação de ambiente, ressonância de mesa e chiado de ventilador.',
    params: {
      ...DEFAULT_PARAMS,
      cleanupEnabled: true,
      noiseReduction: 42,
      highPassFreq: 105,
      lowPassFreq: 14500,
      filterSlope: 24,
      humFilterFreq: 60,
      roomCutFreq: 380,
      roomCutGain: 5.5,
      noiseGateThreshold: -42,
      eqEnabled: true,
      subGain: -2.0,
      lowGain: -0.5,
      mudCut: -4.2,
      midGain: -1.2,
      presenceGain: 3.2,
      trebleGain: 1.0,
      deEsser: 2.2,
      deEsserFreq: 6500,
      airGain: 0.8,
      dynamicsEnabled: true,
      compThreshold: -20,
      compRatio: 2.8,
      compKnee: 16,
      compAttack: 14,
      compRelease: 110,
      warmth: 8,
      exciter: 10,
      reverbMix: 0,
      outputEnabled: true,
      stereoWidth: 90,
      makeupGain: 1.0,
      normalizeTarget: -1.0,
      normalizeEnabled: true,
      limiterEnabled: true,
      outputGain: 0,
    },
  },
  {
    id: 'hiss-removal',
    name: 'Limpar Chiado',
    description: 'Prioriza remoção de ruído de fundo, vento e interferência elétrica de 60 Hz.',
    params: {
      ...DEFAULT_PARAMS,
      cleanupEnabled: true,
      noiseReduction: 68,
      highPassFreq: 95,
      lowPassFreq: 11500,
      filterSlope: 24,
      humFilterFreq: 60,
      roomCutFreq: 300,
      roomCutGain: 2.0,
      noiseGateThreshold: -46,
      eqEnabled: true,
      subGain: -1.5,
      lowGain: 0,
      mudCut: -1.5,
      midGain: 0,
      presenceGain: 1.5,
      trebleGain: 0.8,
      deEsser: 1.5,
      deEsserFreq: 6500,
      airGain: 0.5,
      dynamicsEnabled: true,
      compThreshold: -18,
      compRatio: 2.0,
      compKnee: 18,
      compAttack: 15,
      compRelease: 160,
      warmth: 0,
      exciter: 8,
      reverbMix: 0,
      outputEnabled: true,
      stereoWidth: 100,
      makeupGain: 0,
      normalizeTarget: -1.5,
      normalizeEnabled: true,
      limiterEnabled: true,
      outputGain: 0,
    },
  },
  {
    id: 'gentle-natural',
    name: 'Natural e Suave',
    description: 'Ajustes transparentes para manter o timbre original com volume nivelado.',
    params: {
      ...DEFAULT_PARAMS,
      cleanupEnabled: true,
      noiseReduction: 12,
      highPassFreq: 55,
      lowPassFreq: 19000,
      filterSlope: 12,
      humFilterFreq: 0,
      roomCutFreq: 250,
      roomCutGain: 0,
      noiseGateThreshold: -80,
      eqEnabled: true,
      subGain: 0,
      lowGain: 0.5,
      mudCut: -0.8,
      midGain: 0,
      presenceGain: 1.0,
      trebleGain: 0.5,
      deEsser: 0,
      deEsserFreq: 6500,
      airGain: 1.0,
      dynamicsEnabled: true,
      compThreshold: -15,
      compRatio: 1.8,
      compKnee: 24,
      compAttack: 22,
      compRelease: 180,
      warmth: 6,
      exciter: 4,
      reverbMix: 0,
      outputEnabled: true,
      stereoWidth: 100,
      makeupGain: 0,
      normalizeTarget: -1.0,
      normalizeEnabled: true,
      limiterEnabled: true,
      outputGain: 0,
    },
  },
];

export function linearToDb(value: number): number {
  if (value <= 1e-6) return -120;
  return 20 * Math.log10(value);
}

export function dbToLinear(db: number): number {
  return Math.pow(10, db / 20);
}

export function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  const tenths = Math.floor((seconds % 1) * 10);
  return `${mins}:${secs.toString().padStart(2, '0')}.${tenths}`;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function estimateWavSizeBytes(duration: number, sampleRate: number, channels: number, bitDepth: ExportBitDepth): number {
  const bytesPerSample = bitDepth / 8;
  return Math.round(duration * sampleRate * channels * bytesPerSample) + 44;
}

/**
 * Generates an analog-style soft saturation curve for WaveShaperNode.
 */
export function makeWarmthCurve(warmthPercent: number): Float32Array<ArrayBuffer> {
  const n = 2048;
  const curve = new Float32Array(new ArrayBuffer(n * 4));
  const drive = 1 + (Math.max(0, Math.min(100, warmthPercent)) / 100) * 3.2;
  const norm = Math.tanh(drive);

  for (let i = 0; i < n; i++) {
    const x = (i * 2) / n - 1;
    // Slight even-harmonic asymmetry at higher warmth adds subtle tube density
    const biased = x + (warmthPercent / 100) * 0.04 * (x * x);
    curve[i] = Math.tanh(biased * drive) / norm;
  }
  return curve;
}

/**
 * Generates an asymmetric harmonic exciter curve for crisp high-band sparkle.
 */
export function makeExciterCurve(amountPercent: number): Float32Array<ArrayBuffer> {
  const n = 2048;
  const curve = new Float32Array(new ArrayBuffer(n * 4));
  const drive = 1 + (Math.max(0, Math.min(100, amountPercent)) / 100) * 4.5;
  const norm = Math.tanh(drive);
  for (let i = 0; i < n; i++) {
    const x = (i * 2) / n - 1;
    const harmonic = x + 0.12 * (x * x) * Math.sign(x);
    curve[i] = Math.tanh(harmonic * drive) / norm;
  }
  return curve;
}

/**
 * Generates a short, smooth, deterministic studio-room impulse response (~0.62 s)
 * for subtle vocal/acoustic ambience with zero external audio files.
 */
export function createStudioRoomImpulseResponse(ctx: BaseAudioContext): AudioBuffer {
  const sampleRate = ctx.sampleRate;
  const length = Math.floor(sampleRate * 0.62);
  const ir = ctx.createBuffer(2, length, sampleRate);
  let seed = 9187;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return (seed / 0xffffffff) * 2 - 1;
  };

  for (let ch = 0; ch < 2; ch++) {
    const data = ir.getChannelData(ch);
    let lp = 0;
    for (let i = 0; i < length; i++) {
      const t = i / length;
      // Fast pre-delay ramp + smooth exponential decay
      const attack = Math.min(1, i / Math.max(1, sampleRate * 0.012));
      const decay = Math.pow(1 - t, 2.8);
      const raw = rand();
      // Gentle damping filter mimics acoustic studio foam
      lp = lp * 0.68 + raw * 0.32;
      data[i] = lp * attack * decay * 0.55;
    }
  }
  return ir;
}

/**
 * Analyzes an AudioBuffer to produce real physical signal diagnostics.
 */
export function analyzeAudioBuffer(buffer: AudioBuffer): AudioDiagnostics {
  const channels = buffer.numberOfChannels;
  const length = buffer.length;
  let peak = 0;
  let sumSq = 0;
  let clippingSamples = 0;

  const chData: Float32Array[] = [];
  for (let c = 0; c < channels; c++) {
    chData.push(buffer.getChannelData(c));
  }

  // Stride slightly on huge files (> 10 min) for instantaneous analysis
  const stride = length > buffer.sampleRate * 180 ? 2 : 1;
  let counted = 0;

  for (let i = 0; i < length; i += stride) {
    let mono = 0;
    for (let c = 0; c < channels; c++) {
      const s = chData[c][i];
      const abs = Math.abs(s);
      if (abs > peak) peak = abs;
      if (abs >= 0.999) clippingSamples++;
      mono += s;
    }
    mono /= channels;
    sumSq += mono * mono;
    counted++;
  }

  const rms = Math.sqrt(sumSq / Math.max(1, counted));
  const peakDb = linearToDb(peak);
  const rmsDb = linearToDb(rms);
  const crestDb = Math.max(0, peakDb - rmsDb);

  // Estimate steady noise floor from quietest 12% non-digital-zero frames
  const frameSize = Math.min(2048, Math.max(256, Math.floor(length / 40)));
  const frameRms: number[] = [];
  for (let start = 0; start + frameSize <= length; start += frameSize) {
    let fSq = 0;
    for (let i = 0; i < frameSize; i += 2) {
      const s = chData[0][start + i];
      fSq += s * s;
    }
    const r = Math.sqrt(fSq / (frameSize / 2));
    if (r > 1e-5) {
      frameRms.push(r);
    }
  }
  frameRms.sort((a, b) => a - b);
  const floorSample = frameRms.length > 4 ? frameRms[Math.floor(frameRms.length * 0.1)] : rms * 0.05;
  const noiseFloorDb = linearToDb(floorSample);

  const { lowRatio, midRatio, highRatio } = computeSpectralBalance(buffer);

  // Build concise, grounded recommendation
  const notes: string[] = [];
  if (noiseFloorDb > -48) {
    notes.push('ruído de fundo elevado');
  }
  if (peakDb < -6) {
    notes.push('volume baixo');
  } else if (clippingSamples > 20) {
    notes.push('picos próximos ao limite');
  }
  if (crestDb > 18) {
    notes.push('dinâmica muito variável');
  }
  if (highRatio < 10) {
    notes.push('agudos discretos (som abafado)');
  } else if (lowRatio > 58) {
    notes.push('excesso de subgraves');
  }

  const recommendation =
    notes.length > 0
      ? `Detectado: ${notes.join(', ')}. Use o ajuste automático para corrigir.`
      : 'Sinal equilibrado com margem saudável para ganho e clareza.';

  return {
    peakDb,
    rmsDb,
    crestDb,
    noiseFloorDb,
    lowRatio,
    midRatio,
    highRatio,
    duration: buffer.duration,
    sampleRate: buffer.sampleRate,
    channels,
    clippingSamples,
    recommendation,
  };
}

/**
 * Calculates optimal starting parameters directly from measured audio diagnostics.
 */
export function computeAutoEnhanceParams(diag: AudioDiagnostics): AudioParams {
  const noiseExcess = Math.max(0, Math.min(1, (diag.noiseFloorDb + 62) / 28)); // 0 at -62dB, 1 at -34dB
  const noiseReduction = Math.round(noiseExcess * 68);

  const highPassFreq = diag.lowRatio > 52 ? 100 : diag.lowRatio > 38 ? 82 : 65;
  const lowPassFreq = diag.noiseFloorDb > -46 ? 13500 : 18500;
  const humFilterFreq: 0 | 50 | 60 = diag.noiseFloorDb > -44 ? 60 : 0;

  const mudCut = diag.lowRatio > 45 ? -2.8 : -1.5;
  const presenceGain = diag.highRatio < 12 ? 3.8 : diag.highRatio < 20 ? 2.4 : 1.2;
  const airGain = diag.highRatio < 14 ? 2.8 : 1.4;
  const deEsser = presenceGain > 2.5 ? 2.2 : 1.0;

  const dynamicRatio = diag.crestDb > 18 ? 4.0 : diag.crestDb > 13 ? 3.2 : 2.2;
  const compThreshold = Math.round(Math.max(-30, Math.min(-14, diag.rmsDb - 4)));

  const noiseGateThreshold =
    diag.noiseFloorDb > -52 ? Math.round(Math.max(-56, Math.min(-36, diag.noiseFloorDb + 5))) : -80;

  return {
    cleanupEnabled: true,
    noiseReduction,
    highPassFreq,
    lowPassFreq,
    filterSlope: diag.lowRatio > 48 || diag.noiseFloorDb > -46 ? 24 : 12,
    humFilterFreq,
    roomCutFreq: diag.lowRatio > 45 ? 300 : 250,
    roomCutGain: diag.lowRatio > 48 ? 2.8 : 0,
    noiseGateThreshold,
    eqEnabled: true,
    subGain: diag.lowRatio < 20 ? 1.2 : diag.lowRatio > 52 ? -2.0 : 0,
    lowGain: diag.lowRatio < 22 ? 1.8 : 0.4,
    mudCut,
    midGain: 0,
    presenceGain,
    trebleGain: diag.highRatio < 12 ? 1.6 : 0.6,
    deEsser,
    deEsserFreq: 6500,
    airGain,
    dynamicsEnabled: true,
    compThreshold,
    compRatio: Number(dynamicRatio.toFixed(1)),
    compKnee: 16,
    compAttack: diag.crestDb > 18 ? 10 : 16,
    compRelease: 150,
    warmth: 16,
    exciter: diag.highRatio < 13 ? 18 : 8,
    reverbMix: 0,
    outputEnabled: true,
    stereoWidth: diag.channels > 1 ? 108 : 100,
    pan: 0,
    makeupGain: diag.crestDb > 16 ? 1.5 : 0,
    normalizeTarget: -1.0,
    normalizeEnabled: true,
    limiterEnabled: true,
    outputGain: 0,
  };
}

/**
 * Applies Mid/Side stereo width adjustment directly on an AudioBuffer.
 */
function applyStereoWidthInPlace(buffer: AudioBuffer, widthPercent: number): void {
  if (buffer.numberOfChannels < 2 || Math.abs(widthPercent - 100) < 0.5) {
    return;
  }
  const width = widthPercent / 100;
  const left = buffer.getChannelData(0);
  const right = buffer.getChannelData(1);
  for (let i = 0; i < left.length; i++) {
    const mid = 0.5 * (left[i] + right[i]);
    const side = 0.5 * (left[i] - right[i]) * width;
    left[i] = mid + side;
    right[i] = mid - side;
  }
}

/**
 * Applies a smooth envelope-follower Noise Gate directly on an AudioBuffer.
 */
function applyNoiseGateInPlace(buffer: AudioBuffer, thresholdDb: number): void {
  if (thresholdDb <= -79) return;
  const channels = buffer.numberOfChannels;
  const length = buffer.length;
  const sr = buffer.sampleRate;
  const threshold = dbToLinear(thresholdDb);
  const attackCoeff = Math.exp(-1 / Math.max(1, sr * 0.005));
  const releaseCoeff = Math.exp(-1 / Math.max(1, sr * 0.14));
  const floorGain = 0.04; // -28 dB natural attenuation (avoids dead digital silence)

  const chData: Float32Array[] = [];
  for (let c = 0; c < channels; c++) chData.push(buffer.getChannelData(c));

  let env = 0;
  let gateGain = 1;
  for (let i = 0; i < length; i++) {
    let peak = 0;
    for (let c = 0; c < channels; c++) {
      const a = Math.abs(chData[c][i]);
      if (a > peak) peak = a;
    }
    env = peak > env ? peak : env * 0.9992 + peak * 0.0008;
    const target = env >= threshold ? 1 : floorGain;
    const coeff = target > gateGain ? attackCoeff : releaseCoeff;
    gateGain = coeff * gateGain + (1 - coeff) * target;
    for (let c = 0; c < channels; c++) {
      chData[c][i] *= gateGain;
    }
  }
}

/**
 * Applies stereo balance (constant-power-style pan) directly on a stereo AudioBuffer.
 */
function applyPanInPlace(buffer: AudioBuffer, panPercent: number): void {
  if (buffer.numberOfChannels < 2 || Math.abs(panPercent) < 0.5) return;
  const p = Math.max(-1, Math.min(1, panPercent / 100));
  const angle = ((p + 1) * Math.PI) / 4;
  const lGain = Math.cos(angle) * Math.SQRT2;
  const rGain = Math.sin(angle) * Math.SQRT2;
  const left = buffer.getChannelData(0);
  const right = buffer.getChannelData(1);
  for (let i = 0; i < left.length; i++) {
    left[i] *= Math.min(1.42, lGain);
    right[i] *= Math.min(1.42, rGain);
  }
}

/**
 * Normalizes buffer peak to target dBFS with soft safety limiting above threshold.
 */
function normalizeBufferInPlace(buffer: AudioBuffer, targetDb: number, applyCeilingLimiter: boolean): void {
  const channels = buffer.numberOfChannels;
  const length = buffer.length;
  let peak = 0;

  for (let c = 0; c < channels; c++) {
    const d = buffer.getChannelData(c);
    for (let i = 0; i < length; i++) {
      const a = Math.abs(d[i]);
      if (a > peak) peak = a;
    }
  }

  if (peak <= 1e-6) return;

  const targetLin = dbToLinear(targetDb);
  const gain = targetLin / peak;
  // Avoid insane boosting of near-silent recordings
  const clampedGain = Math.min(gain, dbToLinear(24));

  for (let c = 0; c < channels; c++) {
    const d = buffer.getChannelData(c);
    for (let i = 0; i < length; i++) {
      let s = d[i] * clampedGain;
      if (applyCeilingLimiter && Math.abs(s) > targetLin) {
        s = Math.sign(s) * (targetLin * Math.tanh(Math.abs(s) / targetLin));
      }
      if (s > 0.999) s = 0.999;
      if (s < -0.999) s = -0.999;
      d[i] = s;
    }
  }
}

/**
 * Renders the full mastering DSP chain in an OfflineAudioContext.
 * Mirrors the exact real-time playback filter & dynamics graph so preview === export.
 */
export async function renderEnhancedBuffer(
  originalBuffer: AudioBuffer,
  params: AudioParams,
  preDenoisedBuffer?: AudioBuffer | null,
  onProgress?: (percent: number) => void
): Promise<AudioBuffer> {
  const sampleRate = originalBuffer.sampleRate;
  const channels = originalBuffer.numberOfChannels;
  const length = originalBuffer.length;

  const offline = new OfflineAudioContext(channels, length, sampleRate);

  let workingSourceBuffer = originalBuffer;
  if (params.cleanupEnabled && params.noiseReduction >= 1) {
    if (preDenoisedBuffer) {
      workingSourceBuffer = preDenoisedBuffer;
    } else {
      const denoised = await applySpectralNoiseReductionAsync(
        originalBuffer,
        params.noiseReduction,
        offline,
        {
          onProgress: (p) => onProgress?.(Math.round(p * 0.65)),
        }
      );
      if (denoised) {
        workingSourceBuffer = denoised;
      }
    }
  }

  onProgress?.(70);

  const source = offline.createBufferSource();
  source.buffer = workingSourceBuffer;

  let node: AudioNode = source;

  // Stage 1: Cleanup filters
  if (params.cleanupEnabled) {
    if (params.highPassFreq > 20) {
      const hpf = offline.createBiquadFilter();
      hpf.type = 'highpass';
      hpf.frequency.value = params.highPassFreq;
      hpf.Q.value = 0.707;
      node.connect(hpf);
      node = hpf;

      if (params.filterSlope === 24) {
        const hpf2 = offline.createBiquadFilter();
        hpf2.type = 'highpass';
        hpf2.frequency.value = params.highPassFreq;
        hpf2.Q.value = 0.707;
        node.connect(hpf2);
        node = hpf2;
      }
    }

    if (params.humFilterFreq === 50 || params.humFilterFreq === 60) {
      const notch1 = offline.createBiquadFilter();
      notch1.type = 'notch';
      notch1.frequency.value = params.humFilterFreq;
      notch1.Q.value = 10;
      node.connect(notch1);
      node = notch1;

      const notch2 = offline.createBiquadFilter();
      notch2.type = 'notch';
      notch2.frequency.value = params.humFilterFreq * 2;
      notch2.Q.value = 12;
      node.connect(notch2);
      node = notch2;
    }

    if (params.roomCutGain > 0.1) {
      const roomCut = offline.createBiquadFilter();
      roomCut.type = 'peaking';
      roomCut.frequency.value = Math.max(120, Math.min(1200, params.roomCutFreq));
      roomCut.Q.value = 4.2;
      roomCut.gain.value = -params.roomCutGain;
      node.connect(roomCut);
      node = roomCut;
    }

    if (params.lowPassFreq < 19900) {
      const lpf = offline.createBiquadFilter();
      lpf.type = 'lowpass';
      lpf.frequency.value = params.lowPassFreq;
      lpf.Q.value = 0.707;
      node.connect(lpf);
      node = lpf;

      if (params.filterSlope === 24) {
        const lpf2 = offline.createBiquadFilter();
        lpf2.type = 'lowpass';
        lpf2.frequency.value = params.lowPassFreq;
        lpf2.Q.value = 0.707;
        node.connect(lpf2);
        node = lpf2;
      }
    }
  }

  // Stage 2: 8-Band Parametric EQ + Tunable De-Esser
  if (params.eqEnabled) {
    if (Math.abs(params.subGain) > 0.05) {
      const sub = offline.createBiquadFilter();
      sub.type = 'lowshelf';
      sub.frequency.value = 60;
      sub.gain.value = params.subGain;
      node.connect(sub);
      node = sub;
    }

    const low = offline.createBiquadFilter();
    low.type = 'lowshelf';
    low.frequency.value = 120;
    low.gain.value = params.lowGain;
    node.connect(low);
    node = low;

    const mud = offline.createBiquadFilter();
    mud.type = 'peaking';
    mud.frequency.value = 320;
    mud.Q.value = 1.4;
    mud.gain.value = params.mudCut;
    node.connect(mud);
    node = mud;

    if (Math.abs(params.midGain) > 0.05) {
      const mid = offline.createBiquadFilter();
      mid.type = 'peaking';
      mid.frequency.value = 850;
      mid.Q.value = 1.1;
      mid.gain.value = params.midGain;
      node.connect(mid);
      node = mid;
    }

    const presence = offline.createBiquadFilter();
    presence.type = 'peaking';
    presence.frequency.value = 2800;
    presence.Q.value = 1.0;
    presence.gain.value = params.presenceGain;
    node.connect(presence);
    node = presence;

    if (Math.abs(params.trebleGain) > 0.05) {
      const treble = offline.createBiquadFilter();
      treble.type = 'peaking';
      treble.frequency.value = 5000;
      treble.Q.value = 1.2;
      treble.gain.value = params.trebleGain;
      node.connect(treble);
      node = treble;
    }

    if (params.deEsser > 0.1) {
      const deEss = offline.createBiquadFilter();
      deEss.type = 'peaking';
      deEss.frequency.value = Math.max(4000, Math.min(9000, params.deEsserFreq));
      deEss.Q.value = 2.6;
      deEss.gain.value = -params.deEsser;
      node.connect(deEss);
      node = deEss;
    }

    const air = offline.createBiquadFilter();
    air.type = 'highshelf';
    air.frequency.value = 10000;
    air.gain.value = params.airGain;
    node.connect(air);
    node = air;
  }

  // Stage 3: Dynamics, Warmth, Parallel Exciter & Studio Room Reverb
  if (params.dynamicsEnabled) {
    if (params.warmth > 0.5) {
      const shaper = offline.createWaveShaper();
      shaper.curve = makeWarmthCurve(params.warmth);
      shaper.oversample = '2x';
      node.connect(shaper);
      node = shaper;
    }

    if (params.exciter > 0.5) {
      const sumBus = offline.createGain();
      node.connect(sumBus);

      const exHp = offline.createBiquadFilter();
      exHp.type = 'highpass';
      exHp.frequency.value = 3200;
      exHp.Q.value = 0.707;
      const exShaper = offline.createWaveShaper();
      exShaper.curve = makeExciterCurve(params.exciter);
      exShaper.oversample = '2x';
      const exGain = offline.createGain();
      exGain.gain.value = (params.exciter / 100) * 0.28;

      node.connect(exHp);
      exHp.connect(exShaper);
      exShaper.connect(exGain);
      exGain.connect(sumBus);
      node = sumBus;
    }

    const comp = offline.createDynamicsCompressor();
    comp.threshold.value = params.compThreshold;
    comp.knee.value = Math.max(0, Math.min(40, params.compKnee));
    comp.ratio.value = Math.max(1, params.compRatio);
    comp.attack.value = params.compAttack / 1000;
    comp.release.value = params.compRelease / 1000;
    node.connect(comp);
    node = comp;

    if (params.reverbMix > 0.5) {
      const revBus = offline.createGain();
      node.connect(revBus);

      const revHp = offline.createBiquadFilter();
      revHp.type = 'highpass';
      revHp.frequency.value = 260;
      const revLp = offline.createBiquadFilter();
      revLp.type = 'lowpass';
      revLp.frequency.value = 6500;
      const convolver = offline.createConvolver();
      convolver.buffer = createStudioRoomImpulseResponse(offline);
      const revGain = offline.createGain();
      revGain.gain.value = Math.min(0.5, params.reverbMix / 100) * 0.65;

      node.connect(revHp);
      revHp.connect(revLp);
      revLp.connect(convolver);
      convolver.connect(revGain);
      revGain.connect(revBus);
      node = revBus;
    }
  }

  // Stage 4: Makeup + Manual output trim
  if (params.outputEnabled && (Math.abs(params.outputGain) > 0.05 || params.makeupGain > 0.05)) {
    const outGain = offline.createGain();
    outGain.gain.value = dbToLinear(params.outputGain + params.makeupGain);
    node.connect(outGain);
    node = outGain;
  }

  node.connect(offline.destination);
  source.start(0);

  const rendered = await offline.startRendering();
  onProgress?.(92);

  if (params.cleanupEnabled && params.noiseGateThreshold > -79) {
    applyNoiseGateInPlace(rendered, params.noiseGateThreshold);
  }

  if (params.outputEnabled) {
    applyStereoWidthInPlace(rendered, params.stereoWidth);
    applyPanInPlace(rendered, params.pan);
    if (params.normalizeEnabled) {
      normalizeBufferInPlace(rendered, params.normalizeTarget, params.limiterEnabled);
    } else if (params.limiterEnabled) {
      const ceil = dbToLinear(-0.3);
      for (let c = 0; c < rendered.numberOfChannels; c++) {
        const d = rendered.getChannelData(c);
        for (let i = 0; i < d.length; i++) {
          let s = d[i];
          if (Math.abs(s) > ceil) {
            s = Math.sign(s) * ceil * Math.tanh(Math.abs(s) / ceil);
          }
          d[i] = Math.max(-0.999, Math.min(0.999, s));
        }
      }
    } else {
      for (let c = 0; c < rendered.numberOfChannels; c++) {
        const d = rendered.getChannelData(c);
        for (let i = 0; i < d.length; i++) {
          if (d[i] > 0.999) d[i] = 0.999;
          if (d[i] < -0.999) d[i] = -0.999;
        }
      }
    }
  }

  onProgress?.(100);
  return rendered;
}

interface BiquadCoeffs {
  b0: number;
  b1: number;
  b2: number;
  a1: number;
  a2: number;
}

function makeBiquadCoeffs(
  type: 'lowpass' | 'highpass' | 'notch' | 'peaking' | 'lowshelf' | 'highshelf',
  freq: number,
  sampleRate: number,
  q: number,
  gainDb: number
): BiquadCoeffs {
  const safeFreq = Math.max(10, Math.min(sampleRate * 0.48, freq));
  const w0 = (2 * Math.PI * safeFreq) / sampleRate;
  const cosw0 = Math.cos(w0);
  const sinw0 = Math.sin(w0);
  const alpha = sinw0 / (2 * Math.max(0.05, q));
  const A = Math.pow(10, gainDb / 40);

  let b0 = 1;
  let b1 = 0;
  let b2 = 0;
  let a0 = 1;
  let a1 = 0;
  let a2 = 0;

  if (type === 'lowpass') {
    b0 = (1 - cosw0) / 2;
    b1 = 1 - cosw0;
    b2 = (1 - cosw0) / 2;
    a0 = 1 + alpha;
    a1 = -2 * cosw0;
    a2 = 1 - alpha;
  } else if (type === 'highpass') {
    b0 = (1 + cosw0) / 2;
    b1 = -(1 + cosw0);
    b2 = (1 + cosw0) / 2;
    a0 = 1 + alpha;
    a1 = -2 * cosw0;
    a2 = 1 - alpha;
  } else if (type === 'notch') {
    b0 = 1;
    b1 = -2 * cosw0;
    b2 = 1;
    a0 = 1 + alpha;
    a1 = -2 * cosw0;
    a2 = 1 - alpha;
  } else if (type === 'peaking') {
    b0 = 1 + alpha * A;
    b1 = -2 * cosw0;
    b2 = 1 - alpha * A;
    a0 = 1 + alpha / A;
    a1 = -2 * cosw0;
    a2 = 1 - alpha / A;
  } else if (type === 'lowshelf') {
    const sqA = Math.sqrt(A);
    const shelfAlpha = (sinw0 / 2) * Math.sqrt((A + 1 / A) * (1 / 0.707 - 1) + 2);
    const k = 2 * sqA * shelfAlpha;
    b0 = A * (A + 1 - (A - 1) * cosw0 + k);
    b1 = 2 * A * (A - 1 - (A + 1) * cosw0);
    b2 = A * (A + 1 - (A - 1) * cosw0 - k);
    a0 = A + 1 + (A - 1) * cosw0 + k;
    a1 = -2 * (A - 1 + (A + 1) * cosw0);
    a2 = A + 1 + (A - 1) * cosw0 - k;
  } else if (type === 'highshelf') {
    const sqA = Math.sqrt(A);
    const shelfAlpha = (sinw0 / 2) * Math.sqrt((A + 1 / A) * (1 / 0.707 - 1) + 2);
    const k = 2 * sqA * shelfAlpha;
    b0 = A * (A + 1 + (A - 1) * cosw0 + k);
    b1 = -2 * A * (A - 1 + (A + 1) * cosw0);
    b2 = A * (A + 1 + (A - 1) * cosw0 - k);
    a0 = A + 1 - (A - 1) * cosw0 + k;
    a1 = 2 * (A - 1 - (A + 1) * cosw0);
    a2 = A + 1 - (A - 1) * cosw0 - k;
  }

  return {
    b0: b0 / a0,
    b1: b1 / a0,
    b2: b2 / a0,
    a1: a1 / a0,
    a2: a2 / a0,
  };
}

function evalBiquadMagDb(c: BiquadCoeffs, freq: number, sampleRate: number): number {
  const w = (2 * Math.PI * freq) / sampleRate;
  const cos1 = Math.cos(w);
  const sin1 = Math.sin(w);
  const cos2 = Math.cos(2 * w);
  const sin2 = Math.sin(2 * w);

  const numRe = c.b0 + c.b1 * cos1 + c.b2 * cos2;
  const numIm = -(c.b1 * sin1 + c.b2 * sin2);
  const denRe = 1 + c.a1 * cos1 + c.a2 * cos2;
  const denIm = -(c.a1 * sin1 + c.a2 * sin2);

  const numSq = numRe * numRe + numIm * numIm;
  const denSq = Math.max(1e-12, denRe * denRe + denIm * denIm);
  return 10 * Math.log10(Math.max(1e-10, numSq / denSq));
}

/**
 * Pure-math combined EQ/filter frequency response curve (zero AudioContext allocations).
 */
export function computeCombinedEqCurveMath(
  params: AudioParams,
  frequencies: Float32Array,
  sampleRate = 48000
): Float32Array {
  const n = frequencies.length;
  const totalDb = new Float32Array(n);
  const stages: BiquadCoeffs[] = [];

  if (params.cleanupEnabled) {
    if (params.highPassFreq > 20) {
      stages.push(makeBiquadCoeffs('highpass', params.highPassFreq, sampleRate, 0.707, 0));
      if (params.filterSlope === 24) {
        stages.push(makeBiquadCoeffs('highpass', params.highPassFreq, sampleRate, 0.707, 0));
      }
    }
    if (params.humFilterFreq === 50 || params.humFilterFreq === 60) {
      stages.push(makeBiquadCoeffs('notch', params.humFilterFreq, sampleRate, 10, 0));
      stages.push(makeBiquadCoeffs('notch', params.humFilterFreq * 2, sampleRate, 12, 0));
    }
    if (params.roomCutGain > 0.1) {
      stages.push(
        makeBiquadCoeffs('peaking', params.roomCutFreq, sampleRate, 4.2, -params.roomCutGain)
      );
    }
    if (params.lowPassFreq < 19900) {
      stages.push(makeBiquadCoeffs('lowpass', params.lowPassFreq, sampleRate, 0.707, 0));
      if (params.filterSlope === 24) {
        stages.push(makeBiquadCoeffs('lowpass', params.lowPassFreq, sampleRate, 0.707, 0));
      }
    }
  }

  if (params.eqEnabled) {
    if (Math.abs(params.subGain) > 0.05) {
      stages.push(makeBiquadCoeffs('lowshelf', 60, sampleRate, 0.707, params.subGain));
    }
    if (Math.abs(params.lowGain) > 0.05) {
      stages.push(makeBiquadCoeffs('lowshelf', 120, sampleRate, 0.707, params.lowGain));
    }
    if (Math.abs(params.mudCut) > 0.05) {
      stages.push(makeBiquadCoeffs('peaking', 320, sampleRate, 1.4, params.mudCut));
    }
    if (Math.abs(params.midGain) > 0.05) {
      stages.push(makeBiquadCoeffs('peaking', 850, sampleRate, 1.1, params.midGain));
    }
    if (Math.abs(params.presenceGain) > 0.05) {
      stages.push(makeBiquadCoeffs('peaking', 2800, sampleRate, 1.0, params.presenceGain));
    }
    if (Math.abs(params.trebleGain) > 0.05) {
      stages.push(makeBiquadCoeffs('peaking', 5000, sampleRate, 1.2, params.trebleGain));
    }
    if (params.deEsser > 0.1) {
      stages.push(makeBiquadCoeffs('peaking', params.deEsserFreq, sampleRate, 2.6, -params.deEsser));
    }
    if (Math.abs(params.airGain) > 0.05) {
      stages.push(makeBiquadCoeffs('highshelf', 10000, sampleRate, 0.707, params.airGain));
    }
  }

  for (let s = 0; s < stages.length; s++) {
    const c = stages[s];
    for (let i = 0; i < n; i++) {
      totalDb[i] += evalBiquadMagDb(c, frequencies[i], sampleRate);
    }
  }

  return totalDb;
}

/**
 * Encodes an AudioBuffer as a standard PCM RIFF WAV Blob (16-bit or 24-bit).
 */
export function encodeWav(buffer: AudioBuffer, bitDepth: ExportBitDepth = 24): Blob {
  const channels = buffer.numberOfChannels;
  const sampleRate = buffer.sampleRate;
  const length = buffer.length;
  const bytesPerSample = bitDepth / 8;
  const blockAlign = channels * bytesPerSample;
  const dataSize = length * blockAlign;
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
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, channels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * blockAlign, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitDepth, true);
  writeStr(36, 'data');
  view.setUint32(40, dataSize, true);

  const channelData: Float32Array[] = [];
  for (let c = 0; c < channels; c++) {
    channelData.push(buffer.getChannelData(c));
  }

  let offset = 44;
  if (bitDepth === 16) {
    for (let i = 0; i < length; i++) {
      for (let c = 0; c < channels; c++) {
        const s = Math.max(-1, Math.min(1, channelData[c][i]));
        view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
        offset += 2;
      }
    }
  } else {
    for (let i = 0; i < length; i++) {
      for (let c = 0; c < channels; c++) {
        const s = Math.max(-1, Math.min(1, channelData[c][i]));
        const intVal = Math.round(s < 0 ? s * 8388608 : s * 8388607);
        view.setUint8(offset, intVal & 0xff);
        view.setUint8(offset + 1, (intVal >> 8) & 0xff);
        view.setUint8(offset + 2, (intVal >> 16) & 0xff);
        offset += 3;
      }
    }
  }

  return new Blob([arrayBuffer], { type: 'audio/wav' });
}

/**
 * Generates an acoustic demonstration AudioBuffer (~8.5s) with realistic
 * harmonic voice-like phrases, uneven loudness, 60 Hz hum, low rumble, and steady hiss
 * so users can hear real Before vs After enhancement immediately.
 */
export function createDemoAudioBuffer(ctx: BaseAudioContext): AudioBuffer {
  const sampleRate = ctx.sampleRate;
  const duration = 8.4;
  const length = Math.floor(sampleRate * duration);
  const buffer = ctx.createBuffer(2, length, sampleRate);
  const left = buffer.getChannelData(0);
  const right = buffer.getChannelData(1);

  // Syllable phrase timing windows [startSec, endSec, baseFreqHz, amplitude]
  const phrases: [number, number, number, number][] = [
    [0.5, 0.95, 138, 0.24],
    [1.02, 1.48, 156, 0.31],
    [1.55, 2.05, 144, 0.14],
    [2.55, 3.02, 162, 0.29],
    [3.08, 3.55, 149, 0.18],
    [3.62, 4.18, 132, 0.13],
    [4.65, 5.12, 168, 0.33],
    [5.2, 5.65, 151, 0.26],
    [5.72, 6.28, 142, 0.2],
    [6.72, 7.25, 154, 0.25],
    [7.32, 7.82, 130, 0.16],
  ];

  // Deterministic LCG noise for consistent hiss
  let seed = 4219;
  const nextRand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return (seed / 0xffffffff) * 2 - 1;
  };

  let pink = 0;
  let rumblePhase = 0;

  for (let i = 0; i < length; i++) {
    const t = i / sampleRate;

    // 1. Steady room/mic hiss + subtle pink hiss
    const white = nextRand();
    pink = 0.92 * pink + 0.08 * white;
    const hiss = (white * 0.018 + pink * 0.036);

    // 2. Electrical 60 Hz hum + 120 Hz harmonic + low wind rumble (38 Hz)
    rumblePhase += (2 * Math.PI * 38) / sampleRate;
    const hum =
      0.022 * Math.sin(2 * Math.PI * 60 * t) +
      0.009 * Math.sin(2 * Math.PI * 120 * t) +
      0.025 * Math.sin(rumblePhase);

    // 3. Harmonic speech-like tone with slight vibrato & muddy boxiness (~310 Hz)
    let voice = 0;
    for (let p = 0; p < phrases.length; p++) {
      const [s, e, f0, amp] = phrases[p];
      if (t >= s && t <= e) {
        const local = (t - s) / (e - s);
        const env = Math.sin(Math.PI * local) ** 0.7;
        const pitch = f0 + 6 * Math.sin(2 * Math.PI * 4.5 * t) + (1 - local) * 8;
        const tone =
          0.55 * Math.sin(2 * Math.PI * pitch * t) +
          0.42 * Math.sin(2 * Math.PI * (pitch * 2) * t) +
          0.26 * Math.sin(2 * Math.PI * 315 * t) + // boxy mud
          0.11 * Math.sin(2 * Math.PI * (pitch * 6) * t) +
          0.07 * Math.sin(2 * Math.PI * 2850 * t); // faint vocal formant
        voice += tone * env * amp;
      }
    }

    // Subtle stereo spread for realism
    const dryL = voice + hiss + hum;
    const dryR = voice * 0.96 + (hiss * 0.85 + nextRand() * 0.006) + hum;

    left[i] = Math.max(-0.98, Math.min(0.98, dryL));
    right[i] = Math.max(-0.98, Math.min(0.98, dryR));
  }

  return buffer;
}
