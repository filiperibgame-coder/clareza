import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AudioParams } from '../types/audio';
import { computeCombinedEqCurveMath, linearToDb } from '../utils/audioEngine';

interface SpectrumAnalyzerProps {
  analyserLeft: AnalyserNode | null;
  analyserRight: AnalyserNode | null;
  sampleRate: number;
  params: AudioParams;
  isPlaying: boolean;
  isEnhancedActive: boolean;
}

const FREQ_LABELS = [50, 100, 250, 500, 1000, 2000, 5000, 10000, 20000];
const DB_LINES = [12, 6, 0, -6, -12];
const MIN_FREQ = 24;
const MAX_FREQ = 20000;

function freqToX(freq: number, width: number): number {
  const minLog = Math.log10(MIN_FREQ);
  const maxLog = Math.log10(MAX_FREQ);
  return ((Math.log10(Math.max(MIN_FREQ, Math.min(MAX_FREQ, freq))) - minLog) / (maxLog - minLog)) * width;
}

function dbToY(db: number, height: number): number {
  const minDb = -16;
  const maxDb = 16;
  const clamped = Math.max(minDb, Math.min(maxDb, db));
  return height - ((clamped - minDb) / (maxDb - minDb)) * height;
}

function meterDbToPercent(db: number): number {
  const minDb = -60;
  const maxDb = 0;
  return Math.max(0, Math.min(100, ((db - minDb) / (maxDb - minDb)) * 100));
}

export const SpectrumAnalyzer: React.FC<SpectrumAnalyzerProps> = ({
  analyserLeft,
  analyserRight,
  sampleRate,
  params,
  isPlaying,
  isEnhancedActive,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState({ width: 640, height: 184 });
  const [meterState, setMeterState] = useState({
    peakL: -60,
    peakR: -60,
    rmsL: -60,
    rmsR: -60,
    holdL: -60,
    holdR: -60,
    clipped: false,
  });

  const holdRef = useRef({ l: -60, r: -60, lastDecay: 0, clipUntil: 0 });
  const spectrumPoints = 160;

  const logFrequencies = useMemo(() => {
    const arr = new Float32Array(spectrumPoints);
    const minLog = Math.log10(MIN_FREQ);
    const maxLog = Math.log10(MAX_FREQ);
    for (let i = 0; i < spectrumPoints; i++) {
      arr[i] = Math.pow(10, minLog + (i / (spectrumPoints - 1)) * (maxLog - minLog));
    }
    return arr;
  }, []);

  // Pure math EQ curve — zero Web Audio node allocations
  const eqCurveDb = useMemo(() => {
    return computeCombinedEqCurveMath(params, logFrequencies, sampleRate || 48000);
  }, [params, logFrequencies, sampleRate]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry) return;
      setSize({
        width: Math.max(240, Math.floor(entry.contentRect.width)),
        height: Math.max(140, Math.floor(entry.contentRect.height)),
      });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    let rafId = 0;
    const freqData = new Uint8Array(analyserLeft ? analyserLeft.frequencyBinCount : 512);
    const timeL = new Float32Array(analyserLeft ? analyserLeft.fftSize : 1024);
    const timeR = new Float32Array(analyserRight ? analyserRight.fftSize : 1024);
    let lastMeterUpdate = 0;

    const draw = (now: number) => {
      const canvas = canvasRef.current;
      if (canvas) {
        const dpr = Math.min(2, window.devicePixelRatio || 1);
        if (canvas.width !== size.width * dpr || canvas.height !== size.height * dpr) {
          canvas.width = size.width * dpr;
          canvas.height = size.height * dpr;
        }
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
          ctx.clearRect(0, 0, size.width, size.height);

          const padBottom = 22;
          const padLeft = 32;
          const plotW = size.width - padLeft - 8;
          const plotH = size.height - padBottom - 8;
          const plotTop = 8;

          // Grid lines - dB
          ctx.font = '10px "JetBrains Mono", monospace';
          ctx.textBaseline = 'middle';
          ctx.textAlign = 'right';
          for (const db of DB_LINES) {
            const y = plotTop + dbToY(db, plotH);
            ctx.strokeStyle = db === 0 ? 'rgba(255, 255, 255, 0.12)' : 'rgba(255, 255, 255, 0.045)';
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.moveTo(padLeft, y);
            ctx.lineTo(padLeft + plotW, y);
            ctx.stroke();

            ctx.fillStyle = '#697082';
            ctx.fillText(db > 0 ? `+${db}` : `${db}`, padLeft - 6, y);
          }

          // Grid lines - Frequency
          ctx.textAlign = 'center';
          ctx.textBaseline = 'top';
          for (const freq of FREQ_LABELS) {
            const x = padLeft + freqToX(freq, plotW);
            ctx.strokeStyle = 'rgba(255, 255, 255, 0.04)';
            ctx.beginPath();
            ctx.moveTo(x, plotTop);
            ctx.lineTo(x, plotTop + plotH);
            ctx.stroke();

            ctx.fillStyle = '#697082';
            ctx.fillText(freq >= 1000 ? `${freq / 1000}k` : `${freq}`, x, plotTop + plotH + 6);
          }

          // Real-time FFT spectrum bars/fill
          if (analyserLeft && sampleRate > 0) {
            analyserLeft.getByteFrequencyData(freqData);
            const nyquist = sampleRate / 2;

            ctx.beginPath();
            ctx.moveTo(padLeft, plotTop + plotH);
            for (let i = 0; i < spectrumPoints; i++) {
              const f = logFrequencies[i];
              const bin = Math.min(freqData.length - 1, Math.max(0, Math.round((f / nyquist) * freqData.length)));
              const mag = isPlaying ? freqData[bin] / 255 : 0;
              const x = padLeft + (i / (spectrumPoints - 1)) * plotW;
              const y = plotTop + plotH - mag * plotH * 0.92;
              ctx.lineTo(x, y);
            }
            ctx.lineTo(padLeft + plotW, plotTop + plotH);
            ctx.closePath();

            const grad = ctx.createLinearGradient(0, plotTop, 0, plotTop + plotH);
            if (isEnhancedActive) {
              grad.addColorStop(0, 'rgba(229, 154, 52, 0.28)');
              grad.addColorStop(1, 'rgba(229, 154, 52, 0.02)');
            } else {
              grad.addColorStop(0, 'rgba(154, 161, 178, 0.22)');
              grad.addColorStop(1, 'rgba(154, 161, 178, 0.02)');
            }
            ctx.fillStyle = grad;
            ctx.fill();
          }

          // Combined EQ & filter response curve (always visible)
          ctx.beginPath();
          for (let i = 0; i < spectrumPoints; i++) {
            const x = padLeft + (i / (spectrumPoints - 1)) * plotW;
            const y = plotTop + dbToY(eqCurveDb[i], plotH);
            if (i === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
          }
          ctx.strokeStyle = isEnhancedActive ? '#E59A34' : 'rgba(154, 161, 178, 0.5)';
          ctx.lineWidth = isEnhancedActive ? 2 : 1.5;
          ctx.stroke();

          // Subtle fill under curve relative to 0 dB line
          const zeroY = plotTop + dbToY(0, plotH);
          ctx.lineTo(padLeft + plotW, zeroY);
          ctx.lineTo(padLeft, zeroY);
          ctx.closePath();
          ctx.fillStyle = isEnhancedActive ? 'rgba(229, 154, 52, 0.09)' : 'rgba(154, 161, 178, 0.04)';
          ctx.fill();
        }
      }

      // Real-time stereo peak/RMS meters (throttled ~30 fps to React state)
      if (analyserLeft && analyserRight && isPlaying && now - lastMeterUpdate > 33) {
        lastMeterUpdate = now;
        analyserLeft.getFloatTimeDomainData(timeL);
        analyserRight.getFloatTimeDomainData(timeR);

        let pL = 0;
        let sL = 0;
        for (let i = 0; i < timeL.length; i++) {
          const v = Math.abs(timeL[i]);
          if (v > pL) pL = v;
          sL += v * v;
        }
        let pR = 0;
        let sR = 0;
        for (let i = 0; i < timeR.length; i++) {
          const v = Math.abs(timeR[i]);
          if (v > pR) pR = v;
          sR += v * v;
        }

        const peakLDb = Math.max(-60, linearToDb(pL));
        const peakRDb = Math.max(-60, linearToDb(pR));
        const rmsLDb = Math.max(-60, linearToDb(Math.sqrt(sL / timeL.length)));
        const rmsRDb = Math.max(-60, linearToDb(Math.sqrt(sR / timeR.length)));

        const dt = Math.min(0.2, Math.max(0, (now - holdRef.current.lastDecay) / 1000));
        holdRef.current.lastDecay = now;
        const decay = dt * 14;

        holdRef.current.l = Math.max(peakLDb, holdRef.current.l - decay);
        holdRef.current.r = Math.max(peakRDb, holdRef.current.r - decay);
        if (peakLDb > -0.2 || peakRDb > -0.2) {
          holdRef.current.clipUntil = now + 1800;
        }

        setMeterState({
          peakL: peakLDb,
          peakR: peakRDb,
          rmsL: rmsLDb,
          rmsR: rmsRDb,
          holdL: holdRef.current.l,
          holdR: holdRef.current.r,
          clipped: now < holdRef.current.clipUntil,
        });
      } else if (!isPlaying && now - lastMeterUpdate > 120) {
        lastMeterUpdate = now;
        if (holdRef.current.l > -59 || holdRef.current.r > -59) {
          holdRef.current.l = -60;
          holdRef.current.r = -60;
          setMeterState({
            peakL: -60,
            peakR: -60,
            rmsL: -60,
            rmsR: -60,
            holdL: -60,
            holdR: -60,
            clipped: false,
          });
        }
      }

      if (isPlaying) {
        rafId = requestAnimationFrame(draw);
      }
    };

    rafId = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(rafId);
  }, [analyserLeft, analyserRight, sampleRate, eqCurveDb, isPlaying, isEnhancedActive, logFrequencies, size]);

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-[1fr_148px]">
      <div className="flex flex-col">
        <div className="mb-2 flex items-center justify-between text-xs text-[#9AA1B2]">
          <span>Espectro e curva de equalização</span>
          <span className="font-mono tabular-nums text-[11px] text-[#697082]">
            {isEnhancedActive ? 'Processado' : 'Original'} · 24 Hz – 20 kHz
          </span>
        </div>
        <div
          ref={containerRef}
          className="h-[184px] w-full overflow-hidden rounded-lg border border-[#252A35] bg-[#11141A]"
        >
          <canvas ref={canvasRef} className="block h-full w-full" />
        </div>
      </div>

      {/* Real-time Stereo Peak / RMS Meter */}
      <div className="flex flex-col">
        <div className="mb-2 flex items-center justify-between text-xs text-[#9AA1B2]">
          <span>Nível</span>
          <span
            className={`font-mono text-[11px] tabular-nums ${
              meterState.clipped ? 'text-[#E06D53] font-medium' : 'text-[#697082]'
            }`}
          >
            {meterState.clipped
              ? 'Pico'
              : `${Math.max(meterState.holdL, meterState.holdR) <= -59 ? '-∞' : Math.max(meterState.holdL, meterState.holdR).toFixed(1)} dB`}
          </span>
        </div>
        <div className="flex h-[184px] items-stretch gap-3 rounded-lg border border-[#252A35] bg-[#11141A] p-3">
          {/* Scale labels */}
          <div className="flex flex-col justify-between py-0.5 font-mono text-[10px] tabular-nums text-[#697082]">
            <span>0</span>
            <span>-12</span>
            <span>-24</span>
            <span>-42</span>
            <span>-60</span>
          </div>

          {/* L & R bars */}
          {[
            { label: 'E', peak: meterState.peakL, rms: meterState.rmsL, hold: meterState.holdL },
            { label: 'D', peak: meterState.peakR, rms: meterState.rmsR, hold: meterState.holdR },
          ].map((ch) => (
            <div key={ch.label} className="flex flex-1 flex-col items-center gap-1.5">
              <div className="relative w-full flex-1 overflow-hidden rounded-sm bg-[#1B1F28]">
                {/* Peak translucent fill */}
                <div
                  style={{ height: `${meterDbToPercent(ch.peak)}%` }}
                  className="absolute inset-x-0 bottom-0 bg-[#E59A34]/35 transition-[height] duration-75"
                />
                {/* RMS solid fill */}
                <div
                  style={{ height: `${meterDbToPercent(ch.rms)}%` }}
                  className={`absolute inset-x-0 bottom-0 transition-[height] duration-75 ${
                    ch.peak > -1 ? 'bg-[#E06D53]' : 'bg-[#4EB89A]'
                  }`}
                />
                {/* Peak hold tick */}
                {ch.hold > -58 && (
                  <div
                    style={{ bottom: `${meterDbToPercent(ch.hold)}%` }}
                    className={`absolute inset-x-0 h-[2px] ${
                      ch.hold > -1 ? 'bg-[#E06D53]' : 'bg-[#ECEEF2]'
                    }`}
                  />
                )}
              </div>
              <span className="font-mono text-[10px] text-[#697082]">{ch.label}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
