import React, { useEffect, useRef, useState } from 'react';
import { Mic, Square, Upload, Volume2 } from 'lucide-react';
import { formatTime } from '../utils/audioEngine';

interface UploadViewProps {
  onFileSelected: (file: File) => void;
  onRecordingReady: (blob: Blob, duration: number) => void;
  onOpenRecorder?: () => void;
  onLoadDemo: () => void;
  isLoading: boolean;
  errorMessage: string | null;
}

export const UploadView: React.FC<UploadViewProps> = ({
  onFileSelected,
  onRecordingReady,
  onOpenRecorder,
  onLoadDemo,
  isLoading,
  errorMessage,
}) => {
  const inputRef = useRef<HTMLInputElement>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  const [recSeconds, setRecSeconds] = useState(0);
  const [micError, setMicError] = useState<string | null>(null);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const streamRef = useRef<MediaStream | null>(null);
  const timerRef = useRef<number | null>(null);
  const startedAtRef = useRef<number>(0);

  useEffect(() => {
    return () => {
      if (timerRef.current) window.clearInterval(timerRef.current);
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
      }
    };
  }, []);

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    if (isLoading) return;
    const file = e.dataTransfer.files?.[0];
    if (file) {
      onFileSelected(file);
    }
  };

  const startRecording = async () => {
    setMicError(null);
    if (!navigator.mediaDevices?.getUserMedia) {
      setMicError('Seu navegador não suporta gravação de áudio pelo microfone.');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
        },
      });
      streamRef.current = stream;
      chunksRef.current = [];
      const recorder = new MediaRecorder(stream);
      mediaRecorderRef.current = recorder;

      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunksRef.current.push(ev.data);
      };

      recorder.onstop = () => {
        const mimeType = recorder.mimeType || 'audio/webm';
        const blob = new Blob(chunksRef.current, { type: mimeType });
        const elapsed = Math.max(0.5, (Date.now() - startedAtRef.current) / 1000);
        stream.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
        if (blob.size > 0) {
          onRecordingReady(blob, elapsed);
        }
      };

      startedAtRef.current = Date.now();
      setRecSeconds(0);
      setIsRecording(true);
      recorder.start();

      timerRef.current = window.setInterval(() => {
        setRecSeconds((Date.now() - startedAtRef.current) / 1000);
      }, 100);
    } catch {
      setMicError('Não foi possível acessar o microfone. Verifique as permissões do navegador.');
    }
  };

  const stopRecording = () => {
    if (timerRef.current) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    setIsRecording(false);
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
    }
  };

  return (
    <div className="mx-auto flex w-full max-w-[1040px] flex-col gap-12 px-6 py-12 lg:py-20">
      <div className="max-w-2xl">
        <h1 className="font-display text-[clamp(2.2rem,4.4vw,3.5rem)] font-semibold leading-[1.08] tracking-tight text-[#ECEEF2] [text-wrap:balance]">
          Limpe ruído e dê clareza ao seu áudio em segundos.
        </h1>
        <p className="mt-5 max-w-[58ch] text-[16px] leading-relaxed text-[#9AA1B2]">
          Envie uma gravação de voz, podcast ou música para reduzir chiado, equilibrar frequências, nivelar o volume e comparar o antes e depois em tempo real. Tudo acontece diretamente no seu navegador, sem enviar seu arquivo para servidores externos.
        </p>
      </div>

      {/* Drop Zone */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          if (!isDragging) setIsDragging(true);
        }}
        onDragLeave={() => setIsDragging(false)}
        onDrop={handleDrop}
        className={`flex flex-col items-center justify-center rounded-xl border border-dashed px-6 py-14 text-center transition-colors ${
          isDragging
            ? 'border-[#E59A34] bg-[#E59A34]/[0.06]'
            : 'border-[#2E3442] bg-[#15181F] hover:border-[#40485A]'
        }`}
      >
        <input
          ref={inputRef}
          type="file"
          accept="audio/*,.wav,.mp3,.m4a,.ogg,.flac,.webm,.aac"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) onFileSelected(file);
            e.target.value = '';
          }}
        />

        <div className="flex h-12 w-12 items-center justify-center rounded-full bg-[#1D222C] text-[#E59A34]">
          <Upload className="h-5 w-5" />
        </div>

        <h2 className="mt-5 font-display text-xl font-semibold text-[#ECEEF2]">
          {isLoading ? 'Analisando arquivo de áudio...' : 'Arraste seu áudio para cá'}
        </h2>
        <p className="mt-2 text-sm text-[#9AA1B2]">
          WAV, MP3, M4A, OGG, FLAC ou WebM · Processamento local imediato
        </p>

        <div className="mt-7 flex flex-wrap items-center justify-center gap-3">
          <button
            type="button"
            disabled={isLoading || isRecording}
            onClick={() => inputRef.current?.click()}
            className="whitespace-nowrap rounded-lg bg-[#E59A34] px-5 py-2.5 text-sm font-semibold text-[#0E1014] transition-colors hover:bg-[#F0AB4C] disabled:opacity-50"
          >
            Selecionar arquivo
          </button>

          {!isRecording ? (
            <button
              type="button"
              disabled={isLoading}
              onClick={() => (onOpenRecorder ? onOpenRecorder() : void startRecording())}
              className="inline-flex items-center gap-2 whitespace-nowrap rounded-lg border border-[#2E3442] bg-[#1B1F28] px-4 py-2.5 text-sm font-medium text-[#ECEEF2] transition-colors hover:border-[#40485A] hover:bg-[#222733] disabled:opacity-50"
            >
              <Mic className="h-4 w-4 text-[#9AA1B2]" />
              Gravar agora
            </button>
          ) : (
            <button
              type="button"
              onClick={stopRecording}
              className="inline-flex items-center gap-2 whitespace-nowrap rounded-lg border border-[#E06D53]/50 bg-[#E06D53]/15 px-4 py-2.5 text-sm font-medium text-[#F5B0A1] transition-colors hover:bg-[#E06D53]/25"
            >
              <Square className="h-3.5 w-3.5 fill-current" />
              Parar · <span className="font-mono tabular-nums">{formatTime(recSeconds)}</span>
            </button>
          )}

          <button
            type="button"
            disabled={isLoading || isRecording}
            onClick={onLoadDemo}
            className="inline-flex items-center gap-2 whitespace-nowrap rounded-lg px-4 py-2.5 text-sm font-medium text-[#9AA1B2] transition-colors hover:text-[#ECEEF2] disabled:opacity-50"
          >
            <Volume2 className="h-4 w-4" />
            Testar com áudio de exemplo
          </button>
        </div>

        {(errorMessage || micError) && (
          <p role="alert" className="mt-5 text-sm text-[#F08E77]">
            {errorMessage || micError}
          </p>
        )}
      </div>

      {/* Concise 3-column capability strip (hairline dividers, no nested cards) */}
      <div className="grid grid-cols-1 gap-8 border-t border-[#252A35] pt-8 md:grid-cols-3">
        <div>
          <h3 className="font-display text-[15px] font-semibold text-[#ECEEF2]">Redução real de chiado</h3>
          <p className="mt-1.5 text-sm leading-relaxed text-[#9AA1B2]">
            Análise espectral FFT que mapeia automaticamente o ruído de fundo, vento e interferência de 60 Hz.
          </p>
        </div>
        <div>
          <h3 className="font-display text-[15px] font-semibold text-[#ECEEF2]">Comparação A/B instantânea</h3>
          <p className="mt-1.5 text-sm leading-relaxed text-[#9AA1B2]">
            Alterne entre o áudio original e o processado sem interromper a reprodução para ouvir cada diferença.
          </p>
        </div>
        <div>
          <h3 className="font-display text-[15px] font-semibold text-[#ECEEF2]">Exportação em WAV 24-bit</h3>
          <p className="mt-1.5 text-sm leading-relaxed text-[#9AA1B2]">
            Baixe o resultado masterizado com normalização de pico sem compressão com perdas.
          </p>
        </div>
      </div>
    </div>
  );
};
