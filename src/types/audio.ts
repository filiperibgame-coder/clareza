export type ProcessingSectionKey = 'cleanup' | 'eq' | 'dynamics' | 'output';

export interface AudioParams {
  // Limpeza & Redução de Ruído
  cleanupEnabled: boolean;
  noiseReduction: number; // 0 to 100 (%)
  highPassFreq: number; // 20 to 240 Hz
  lowPassFreq: number; // 6000 to 20000 Hz
  filterSlope: 12 | 24; // dB/octave for HPF & LPF
  humFilterFreq: 0 | 50 | 60; // Notch filter for AC hum
  roomCutFreq: number; // 120 to 1200 Hz anti-resonance / boxy room notch
  roomCutGain: number; // 0 to 12 dB attenuation
  noiseGateThreshold: number; // -80 (off) to -20 dB

  // Equalização & Presença
  eqEnabled: boolean;
  subGain: number; // -12 to +12 dB (60 Hz lowshelf)
  lowGain: number; // -12 to +12 dB (120 Hz lowshelf)
  mudCut: number; // -12 to +6 dB (320 Hz peaking)
  midGain: number; // -12 to +12 dB (850 Hz peaking)
  presenceGain: number; // -12 to +12 dB (2800 Hz peaking)
  trebleGain: number; // -12 to +12 dB (5000 Hz peaking)
  deEsser: number; // 0 to 12 dB attenuation
  deEsserFreq: number; // 4000 to 9000 Hz target frequency
  airGain: number; // -12 to +12 dB (10000 Hz highshelf)

  // Dinâmica & Calor
  dynamicsEnabled: boolean;
  compThreshold: number; // -40 to 0 dB
  compRatio: number; // 1 to 12
  compKnee: number; // 0 to 40 dB
  compAttack: number; // 2 to 80 ms
  compRelease: number; // 40 to 500 ms
  warmth: number; // 0 to 100 (%) harmonic saturation
  exciter: number; // 0 to 100 (%) parallel high-band harmonic exciter
  reverbMix: number; // 0 to 50 (%) subtle studio room ambience

  // Saída & Normalização
  outputEnabled: boolean;
  stereoWidth: number; // 0 (mono) to 160 (%)
  pan: number; // -100 (L) to +100 (R)
  makeupGain: number; // 0 to +12 dB post-dynamics makeup gain
  normalizeTarget: number; // -6 to -0.1 dBFS ceiling
  normalizeEnabled: boolean;
  limiterEnabled: boolean; // brickwall safety limiter
  outputGain: number; // -12 to +12 dB manual trim
}

export interface AudioPreset {
  id: string;
  name: string;
  description: string;
  isCustom?: boolean;
  params: AudioParams;
}

export interface AudioDiagnostics {
  peakDb: number;
  rmsDb: number;
  crestDb: number;
  noiseFloorDb: number;
  lowRatio: number; // % energy < 250 Hz
  midRatio: number; // % energy 250 - 4000 Hz
  highRatio: number; // % energy > 4000 Hz
  duration: number;
  sampleRate: number;
  channels: number;
  clippingSamples: number;
  recommendation: string;
}

export interface TrackMetadata {
  name: string;
  sizeBytes: number;
  formatLabel: string;
  duration: number;
  sampleRate: number;
  channels: number;
  sourceType: 'upload' | 'recording' | 'demo';
}

export type ExportBitDepth = 16 | 24 | 32;

export type AudioOutputFormat = 'mp3' | 'wav' | 'aiff';

export type Mp3Bitrate = 96 | 128 | 192 | 256 | 320;

export type TargetSampleRate = 'original' | 48000 | 44100 | 22050 | 16000;

export type TargetChannels = 'original' | 2 | 1;

export interface ConversionOptions {
  format: AudioOutputFormat;
  mp3Bitrate: Mp3Bitrate;
  wavBitDepth: ExportBitDepth;
  aiffBitDepth: 16 | 24;
  sampleRate: TargetSampleRate;
  channels: TargetChannels;
}

export interface ConverterQueueItem {
  id: string;
  file: File;
  name: string;
  originalFormat: string;
  originalSizeBytes: number;
  duration: number;
  sampleRate: number;
  channels: number;
  status: 'decoding' | 'ready' | 'converting' | 'done' | 'error';
  progress: number; // 0..100
  errorMessage?: string;
  outputBlob?: Blob;
  outputName?: string;
  outputSizeBytes?: number;
  buffer?: AudioBuffer;
  uploadStatus?: 'idle' | 'uploading' | 'uploaded' | 'error';
  uploadProgress?: number;
  uploadError?: string;
  cloudDownloadUrl?: string;
}

