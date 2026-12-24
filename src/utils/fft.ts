/**
 * Fast in-place iterative Radix-2 Cooley-Tukey FFT and non-blocking async STFT Spectral Noise Reduction.
 * Uses sqrt-Hann windowed 50% overlap-add with adaptive noise floor estimation,
 * temporal gain smoothing, chunked main-thread yielding, and cancellation support
 * so the UI never freezes on long audio files or mobile devices.
 */

const FFT_CACHE = new Map<number, { cosTable: Float32Array; sinTable: Float32Array; bitRev: Uint32Array }>();

function getFftTables(n: number) {
  let cached = FFT_CACHE.get(n);
  if (cached) return cached;

  const half = n >> 1;
  const cosTable = new Float32Array(half);
  const sinTable = new Float32Array(half);
  for (let i = 0; i < half; i++) {
    const angle = (-2 * Math.PI * i) / n;
    cosTable[i] = Math.cos(angle);
    sinTable[i] = Math.sin(angle);
  }

  const bitRev = new Uint32Array(n);
  const levels = Math.log2(n) | 0;
  for (let i = 0; i < n; i++) {
    let x = i;
    let r = 0;
    for (let j = 0; j < levels; j++) {
      r = (r << 1) | (x & 1);
      x >>= 1;
    }
    bitRev[i] = r;
  }

  cached = { cosTable, sinTable, bitRev };
  FFT_CACHE.set(n, cached);
  return cached;
}

export function fftInPlace(real: Float32Array, imag: Float32Array, inverse = false): void {
  const n = real.length;
  const { cosTable, sinTable, bitRev } = getFftTables(n);

  for (let i = 0; i < n; i++) {
    const j = bitRev[i];
    if (j > i) {
      const tr = real[i];
      real[i] = real[j];
      real[j] = tr;
      const ti = imag[i];
      imag[i] = imag[j];
      imag[j] = ti;
    }
  }

  const sign = inverse ? -1 : 1;

  for (let size = 2; size <= n; size <<= 1) {
    const halfSize = size >> 1;
    const tableStep = n / size;
    for (let i = 0; i < n; i += size) {
      for (let j = 0; j < halfSize; j++) {
        const k = j * tableStep;
        const wr = cosTable[k];
        const wi = sign * sinTable[k];

        const evenIdx = i + j;
        const oddIdx = evenIdx + halfSize;
        const or = real[oddIdx];
        const oi = imag[oddIdx];

        const tr = or * wr - oi * wi;
        const ti = or * wi + oi * wr;

        real[oddIdx] = real[evenIdx] - tr;
        imag[oddIdx] = imag[evenIdx] - ti;
        real[evenIdx] += tr;
        imag[evenIdx] += ti;
      }
    }
  }

  if (inverse) {
    const invN = 1 / n;
    for (let i = 0; i < n; i++) {
      real[i] *= invN;
      imag[i] *= invN;
    }
  }
}

export function createHannWindow(size: number): Float32Array {
  const w = new Float32Array(size);
  for (let i = 0; i < size; i++) {
    w[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / size));
  }
  return w;
}

function createSqrtHannWindow(size: number): Float32Array {
  const w = new Float32Array(size);
  for (let i = 0; i < size; i++) {
    w[i] = Math.sin((Math.PI * i) / size);
  }
  return w;
}

/**
 * Computes average energy across low (<250 Hz), mid (250-4000 Hz), and high (>4000 Hz)
 * frequency bands by sampling representative frames from the buffer.
 */
export function computeSpectralBalance(buffer: AudioBuffer): {
  lowRatio: number;
  midRatio: number;
  highRatio: number;
} {
  const fftSize = 1024;
  const real = new Float32Array(fftSize);
  const imag = new Float32Array(fftSize);
  const win = createHannWindow(fftSize);
  const ch0 = buffer.getChannelData(0);
  const ch1 = buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : null;
  const len = ch0.length;

  if (len < fftSize) {
    return { lowRatio: 33, midRatio: 34, highRatio: 33 };
  }

  const numFrames = Math.min(48, Math.floor(len / fftSize));
  const step = Math.max(fftSize, Math.floor((len - fftSize) / Math.max(1, numFrames)));
  const binHz = buffer.sampleRate / fftSize;
  const lowBinEnd = Math.max(1, Math.floor(250 / binHz));
  const midBinEnd = Math.min(fftSize / 2, Math.floor(4000 / binHz));

  let lowE = 0;
  let midE = 0;
  let highE = 0;

  for (let f = 0; f < numFrames; f++) {
    const start = f * step;
    if (start + fftSize > len) break;
    for (let i = 0; i < fftSize; i++) {
      const sample = ch1 ? 0.5 * (ch0[start + i] + ch1[start + i]) : ch0[start + i];
      real[i] = sample * win[i];
      imag[i] = 0;
    }
    fftInPlace(real, imag, false);

    for (let k = 1; k < fftSize / 2; k++) {
      const magSq = real[k] * real[k] + imag[k] * imag[k];
      if (k <= lowBinEnd) {
        lowE += magSq;
      } else if (k <= midBinEnd) {
        midE += magSq;
      } else {
        highE += magSq;
      }
    }
  }

  const total = lowE + midE + highE;
  if (total <= 1e-12) {
    return { lowRatio: 0, midRatio: 0, highRatio: 0 };
  }

  const lowRatio = Math.round((lowE / total) * 100);
  const midRatio = Math.round((midE / total) * 100);
  const highRatio = Math.max(0, 100 - lowRatio - midRatio);

  return { lowRatio, midRatio, highRatio };
}

function yieldToMain(): Promise<void> {
  return new Promise((resolve) => {
    window.setTimeout(resolve, 0);
  });
}

export interface NoiseReductionOptions {
  onProgress?: (percent: number) => void;
  shouldCancel?: () => boolean;
}

/**
 * Non-blocking adaptive STFT spectral noise reduction with cancellation and progress.
 * Uses 50% sqrt-Hann overlap-add for 2× faster processing and zero UI freezes.
 * Returns null if cancelled before completion.
 */
export async function applySpectralNoiseReductionAsync(
  input: AudioBuffer,
  strengthPercent: number,
  targetCtx: BaseAudioContext,
  options?: NoiseReductionOptions
): Promise<AudioBuffer | null> {
  const clampedStrength = Math.max(0, Math.min(100, strengthPercent));
  if (clampedStrength < 1) {
    options?.onProgress?.(100);
    return input;
  }

  const strength = clampedStrength / 100;
  const fftSize = 1024;
  const hop = 512; // 50% overlap with sqrt-Hann = exact unity reconstruction, 2x faster
  const halfBins = (fftSize >> 1) + 1;
  const win = createSqrtHannWindow(fftSize);
  const sampleRate = input.sampleRate;
  const channels = input.numberOfChannels;
  const length = input.length;

  const output = targetCtx.createBuffer(channels, length, sampleRate);
  if (length < fftSize) {
    for (let c = 0; c < channels; c++) {
      output.getChannelData(c).set(input.getChannelData(c));
    }
    options?.onProgress?.(100);
    return output;
  }

  const alpha = 0.7 + strength * 2.1;
  const floorGain = Math.max(0.06, 1 - strength * 0.88);
  const smoothAlpha = 0.58;

  const ch0 = input.getChannelData(0);
  const ch1 = channels > 1 ? input.getChannelData(1) : null;
  const totalFrames = Math.floor((length - fftSize) / hop) + 1;
  const energyStride = Math.max(1, Math.floor(totalFrames / 360));
  const sampledFrames: { start: number; rms: number }[] = [];

  for (let f = 0; f < totalFrames; f += energyStride) {
    const start = f * hop;
    let sumSq = 0;
    for (let i = 0; i < fftSize; i += 4) {
      const s = ch1 ? 0.5 * (ch0[start + i] + ch1[start + i]) : ch0[start + i];
      sumSq += s * s;
    }
    const rms = Math.sqrt(sumSq / (fftSize / 4));
    if (rms > 1e-5) {
      sampledFrames.push({ start, rms });
    }
  }

  sampledFrames.sort((a, b) => a.rms - b.rms);
  const profileCount = Math.min(sampledFrames.length, Math.max(6, Math.floor(sampledFrames.length * 0.14)));

  if (profileCount < 4) {
    for (let c = 0; c < channels; c++) {
      output.getChannelData(c).set(input.getChannelData(c));
    }
    options?.onProgress?.(100);
    return output;
  }

  const medianRms = sampledFrames[Math.floor(sampledFrames.length * 0.5)].rms;
  const quietRms = sampledFrames[Math.floor(profileCount * 0.5)].rms;
  const dynamicGuard = quietRms > medianRms * 0.65 ? 0.55 : 1.0;

  const real = new Float32Array(fftSize);
  const imag = new Float32Array(fftSize);
  const noiseMag = new Float32Array(halfBins);
  const prevGain = new Float32Array(halfBins);
  const currGain = new Float32Array(halfBins);
  const norm = new Float32Array(length);

  const yieldEvery = 220;
  const totalWorkFrames = Math.max(1, totalFrames * channels);
  let doneFrames = 0;

  for (let c = 0; c < channels; c++) {
    if (options?.shouldCancel?.()) return null;

    const src = input.getChannelData(c);
    const dst = output.getChannelData(c);
    noiseMag.fill(0);
    norm.fill(0);
    prevGain.fill(1);

    // 1. Build per-bin noise magnitude profile from quietest frames
    for (let p = 0; p < profileCount; p++) {
      const start = sampledFrames[p].start;
      for (let i = 0; i < fftSize; i++) {
        real[i] = src[start + i] * win[i];
        imag[i] = 0;
      }
      fftInPlace(real, imag, false);
      for (let k = 0; k < halfBins; k++) {
        noiseMag[k] += Math.hypot(real[k], imag[k]);
      }
    }
    const invProfile = 1 / profileCount;
    for (let k = 0; k < halfBins; k++) {
      noiseMag[k] *= invProfile * dynamicGuard;
    }

    for (let k = 1; k < halfBins - 1; k++) {
      noiseMag[k] = 0.25 * noiseMag[k - 1] + 0.5 * noiseMag[k] + 0.25 * noiseMag[k + 1];
    }

    // 2. Chunked overlap-add spectral attenuation
    let frameInChannel = 0;
    for (let start = 0; start <= length - fftSize; start += hop) {
      for (let i = 0; i < fftSize; i++) {
        real[i] = src[start + i] * win[i];
        imag[i] = 0;
      }
      fftInPlace(real, imag, false);

      for (let k = 0; k < halfBins; k++) {
        const mag = Math.hypot(real[k], imag[k]);
        const nFloor = noiseMag[k] * alpha;
        let g = 1;
        if (mag > 1e-10) {
          const snrRatio = Math.max(0, 1 - (nFloor * nFloor) / (mag * mag));
          g = Math.max(floorGain, Math.sqrt(snrRatio));
        } else {
          g = floorGain;
        }
        currGain[k] = smoothAlpha * prevGain[k] + (1 - smoothAlpha) * g;
      }

      for (let k = 0; k < halfBins; k++) {
        const left = k > 0 ? currGain[k - 1] : currGain[k];
        const right = k < halfBins - 1 ? currGain[k + 1] : currGain[k];
        const finalG = 0.2 * left + 0.6 * currGain[k] + 0.2 * right;
        prevGain[k] = currGain[k];

        real[k] *= finalG;
        imag[k] *= finalG;
        if (k > 0 && k < fftSize >> 1) {
          const mirror = fftSize - k;
          real[mirror] *= finalG;
          imag[mirror] *= finalG;
        }
      }

      fftInPlace(real, imag, true);

      for (let i = 0; i < fftSize; i++) {
        const w = win[i];
        dst[start + i] += real[i] * w;
        norm[start + i] += w * w;
      }

      frameInChannel++;
      doneFrames++;
      if (frameInChannel % yieldEvery === 0) {
        if (options?.shouldCancel?.()) return null;
        options?.onProgress?.(Math.min(98, Math.round((doneFrames / totalWorkFrames) * 100)));
        await yieldToMain();
      }
    }

    // Normalize overlap-add sum
    for (let i = 0; i < length; i++) {
      if (norm[i] > 1e-4) {
        dst[i] /= norm[i];
      } else {
        dst[i] = src[i];
      }
    }
  }

  options?.onProgress?.(100);
  return output;
}
