import React, { useEffect, useMemo, useRef, useState } from 'react';
import { formatTime } from '../utils/audioEngine';

interface WaveformViewProps {
  peaks: Float32Array | null;
  previewGainDb: number;
  compressionRatio: number;
  currentTime: number;
  duration: number;
  isEnhancedActive: boolean;
  streamingNote?: string | null;
  onSeek: (time: number) => void;
}

export const WaveformView: React.FC<WaveformViewProps> = ({
  peaks,
  previewGainDb,
  compressionRatio,
  currentTime,
  duration,
  isEnhancedActive,
  streamingNote,
  onSeek,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState({ width: 800, height: 150 });
  const [hoverX, setHoverX] = useState<number | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry) return;
      const w = Math.max(200, Math.floor(entry.contentRect.width));
      const h = Math.max(96, Math.floor(entry.contentRect.height));
      setSize({ width: w, height: h });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const enhPeaks = useMemo(() => {
    if (!peaks) return null;
    const gainLin = Math.pow(10, Math.max(-12, Math.min(18, previewGainDb)) / 20);
    const softPow = compressionRatio > 1.2 ? 1 - Math.min(0.28, (compressionRatio - 1) * 0.04) : 1;
    const out = new Float32Array(peaks.length);
    for (let i = 0; i < peaks.length; i++) {
      const shaped = Math.pow(Math.max(0, peaks[i]), softPow) * gainLin;
      out[i] = Math.min(0.98, Math.tanh(shaped));
    }
    return out;
  }, [peaks, previewGainDb, compressionRatio]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = size.width * dpr;
    canvas.height = size.height * dpr;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, size.width, size.height);

    const midY = size.height / 2;
    const maxAmp = size.height * 0.43;
    const progressRatio = duration > 0 ? Math.max(0, Math.min(1, currentTime / duration)) : 0;
    const playheadX = progressRatio * size.width;

    // Subtle horizontal reference lines
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.04)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, midY);
    ctx.lineTo(size.width, midY);
    if (peaks) {
      ctx.moveTo(0, midY - maxAmp * 0.7);
      ctx.lineTo(size.width, midY - maxAmp * 0.7);
      ctx.moveTo(0, midY + maxAmp * 0.7);
      ctx.lineTo(size.width, midY + maxAmp * 0.7);
    }
    ctx.stroke();

    if (peaks && peaks.length > 0) {
      const barGap = size.width / peaks.length;
      const barW = Math.max(1.5, barGap - 1.2);

      for (let i = 0; i < peaks.length; i++) {
        const x = i * barGap;
        const isPlayed = x <= playheadX;

        if (enhPeaks) {
          const backAmp = (isEnhancedActive ? peaks[i] : enhPeaks[i]) * maxAmp;
          ctx.fillStyle = isEnhancedActive
            ? isPlayed
              ? 'rgba(154, 161, 178, 0.25)'
              : 'rgba(154, 161, 178, 0.14)'
            : 'rgba(229, 154, 52, 0.14)';
          ctx.fillRect(x, midY - Math.max(1, backAmp), barW, Math.max(2, backAmp * 2));
        }

        const activePeak = isEnhancedActive && enhPeaks ? enhPeaks[i] : peaks[i];
        const amp = Math.max(1.2, activePeak * maxAmp);

        if (isEnhancedActive) {
          ctx.fillStyle = isPlayed ? '#E59A34' : 'rgba(229, 154, 52, 0.42)';
        } else {
          ctx.fillStyle = isPlayed ? '#ECEEF2' : 'rgba(154, 161, 178, 0.42)';
        }

        ctx.fillRect(x, midY - amp, barW, amp * 2);
      }
    } else {
      // Streaming zero-RAM timeline bar for huge compressed files
      const trackH = 8;
      const trackY = midY - trackH / 2;
      ctx.fillStyle = 'rgba(255, 255, 255, 0.08)';
      ctx.fillRect(0, trackY, size.width, trackH);

      ctx.fillStyle = isEnhancedActive ? '#E59A34' : '#ECEEF2';
      ctx.fillRect(0, trackY, playheadX, trackH);
    }

    // Playhead line
    ctx.strokeStyle = '#ECEEF2';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(playheadX, 0);
    ctx.lineTo(playheadX, size.height);
    ctx.stroke();

    // Hover guide
    if (hoverX !== null) {
      ctx.strokeStyle = 'rgba(236, 238, 242, 0.28)';
      ctx.lineWidth = 1;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(hoverX, 0);
      ctx.lineTo(hoverX, size.height);
      ctx.stroke();
      ctx.setLineDash([]);
    }
  }, [peaks, enhPeaks, size, currentTime, duration, isEnhancedActive, hoverX]);

  const seekFromClientX = (clientX: number) => {
    const el = containerRef.current;
    if (!el || duration <= 0) return;
    const rect = el.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    onSeek(ratio * duration);
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    setIsDragging(true);
    e.currentTarget.setPointerCapture(e.pointerId);
    seekFromClientX(e.clientX);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const el = containerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const x = Math.max(0, Math.min(rect.width, e.clientX - rect.left));
    setHoverX(x);
    if (isDragging) {
      seekFromClientX(e.clientX);
    }
  };

  const hoverTime = hoverX !== null && size.width > 0 ? (hoverX / size.width) * duration : null;

  return (
    <div className="w-full">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs text-[#9AA1B2]">
        <div className="flex items-center gap-3">
          <span className={isEnhancedActive ? 'font-medium text-[#E59A34]' : 'text-[#9AA1B2]'}>
            Melhorado
          </span>
          <span aria-hidden="true" className="text-[#3A4150]">·</span>
          <span className={!isEnhancedActive ? 'font-medium text-[#ECEEF2]' : 'text-[#9AA1B2]'}>
            Original
          </span>
          {streamingNote && (
            <>
              <span aria-hidden="true" className="text-[#3A4150]">·</span>
              <span className="text-[#697082]">{streamingNote}</span>
            </>
          )}
        </div>
        <div className="font-mono tabular-nums text-[12px] text-[#9AA1B2]">
          <span>{formatTime(currentTime)}</span>
          <span className="mx-1.5 text-[#4A5263]">/</span>
          <span>{formatTime(duration)}</span>
        </div>
      </div>

      <div
        ref={containerRef}
        role="slider"
        aria-label="Posição da reprodução"
        aria-valuemin={0}
        aria-valuemax={Math.round(duration * 10) / 10}
        aria-valuenow={Math.round(currentTime * 10) / 10}
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === 'ArrowRight') onSeek(Math.min(duration, currentTime + 5));
          if (e.key === 'ArrowLeft') onSeek(Math.max(0, currentTime - 5));
        }}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={() => setIsDragging(false)}
        onPointerLeave={() => {
          setHoverX(null);
          setIsDragging(false);
        }}
        className={`relative w-full cursor-pointer select-none overflow-hidden rounded-lg border border-[#252A35] bg-[#11141A] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E59A34]/60 ${
          peaks ? 'h-[156px]' : 'h-[104px]'
        }`}
      >
        <canvas ref={canvasRef} className="block h-full w-full" />

        {hoverTime !== null && hoverX !== null && (
          <div
            style={{
              transform: `translateX(${Math.min(size.width - 54, Math.max(6, hoverX - 24))}px)`,
            }}
            className="pointer-events-none absolute top-2 rounded bg-[#0E1014]/90 px-1.5 py-0.5 font-mono text-[11px] tabular-nums text-[#ECEEF2] border border-[#2E3442]"
          >
            {formatTime(hoverTime)}
          </div>
        )}
      </div>
    </div>
  );
};
