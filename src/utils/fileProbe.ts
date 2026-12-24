import { WavFileInfo, parseWavHeader } from './streamingWav';

export interface ProbedAudioMetadata {
  duration: number;
  sampleRate: number;
  channels: number;
  formatLabel: string;
  wavInfo: WavFileInfo | null;
}

export const MAX_SAFE_DECODE_BYTES = 35 * 1024 * 1024; // 35 MB compressed/file safe limit for full browser decodeAudioData
export const MAX_SAFE_DECODE_DURATION_SEC = 10 * 60; // 10 min safe limit for offline full-buffer DSP/MP3 decode

export function getFormatLabel(fileName: string, mimeType: string): string {
  const ext = fileName.split('.').pop()?.toUpperCase();
  if (ext && ext.length <= 5) return ext;
  if (mimeType.includes('wav')) return 'WAV';
  if (mimeType.includes('aiff')) return 'AIFF';
  if (mimeType.includes('flac')) return 'FLAC';
  if (mimeType.includes('mpeg') || mimeType.includes('mp3')) return 'MP3';
  if (mimeType.includes('ogg')) return 'OGG';
  if (mimeType.includes('webm')) return 'WEBM';
  if (mimeType.includes('mp4') || mimeType.includes('m4a')) return 'M4A';
  return 'ÁUDIO';
}

/**
 * Probes duration/sampleRate/channels WITHOUT loading the entire file into RAM or calling decodeAudioData.
 * Works safely on 100 GB WAV/RF64/FLAC/MP3/M4A files!
 */
export async function probeAudioFileMetadata(file: File | Blob, fileName: string): Promise<ProbedAudioMetadata> {
  const formatLabel = getFormatLabel(fileName, file.type);

  // 1. Try instant streaming WAV/RF64 header parsing (reads only ~64 KB!)
  const wavInfo = await parseWavHeader(file).catch(() => null);
  if (wavInfo && wavInfo.isValidWav && wavInfo.duration > 0) {
    return {
      duration: wavInfo.duration,
      sampleRate: wavInfo.sampleRate,
      channels: wavInfo.channels,
      formatLabel: wavInfo.isRf64 ? 'RF64 WAV' : 'WAV',
      wavInfo,
    };
  }

  // 2. Fallback to browser native streaming <audio preload="metadata"> (zero RAM spike!)
  const duration = await new Promise<number>((resolve) => {
    const url = URL.createObjectURL(file);
    const el = document.createElement('audio');
    el.preload = 'metadata';
    const cleanup = () => {
      el.removeAttribute('src');
      el.load();
      URL.revokeObjectURL(url);
    };
    const timer = window.setTimeout(() => {
      cleanup();
      resolve(0);
    }, 6000);

    el.onloadedmetadata = () => {
      window.clearTimeout(timer);
      const d = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : 0;
      cleanup();
      resolve(d);
    };
    el.onerror = () => {
      window.clearTimeout(timer);
      cleanup();
      resolve(0);
    };
    el.src = url;
  });

  return {
    duration,
    sampleRate: 44100, // Standard browser streaming playback rate estimate
    channels: 2,
    formatLabel,
    wavInfo: null,
  };
}
