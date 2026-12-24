import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Check,
  CloudUpload,
  Download,
  Headphones,
  Mic,
  MicOff,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  SlidersHorizontal,
  Square,
  Trash2,
} from 'lucide-react';
import { AudioOutputFormat, AudioParams, AudioPreset } from '../types/audio';
import { encodeWavExtended, saveBlobToFile } from '../utils/audioConverter';
import { DEFAULT_PARAMS, dbToLinear, formatBytes, formatTime } from '../utils/audioEngine';
import {
  HistoryEntry,
  describeStorageError,
  makeSafeDocId,
  uploadAudioFileToCloud,
} from '../utils/cloudSync';
import { LiveAudioGraph } from '../utils/liveAudioGraph';
import { useFirebaseAuth } from './FirebaseProvider';
import { ParameterSlider } from './ParameterSlider';
import { ProcessingRack } from './ProcessingRack';
import { SpectrumAnalyzer } from './SpectrumAnalyzer';

interface RecorderViewProps {
  params: AudioParams;
  activePresetId: string | null;
  allPresets: AudioPreset[];
  onParamsChange: (patch: Partial<AudioParams>) => void;
  onApplyPreset: (preset: AudioPreset) => void;
  onResetParams: () => void;
  onOpenInStudio: (file: File) => void;
  onCloudUploadComplete: (
    entry: Omit<HistoryEntry, 'id' | 'createdAtMs'>,
    explicitId: string
  ) => Promise<void>;
}

interface MicDevice {
  deviceId: string;
  label: string;
}

interface RecordedTake {
  id: string;
  file: File;
  blob: Blob;
  url: string;
  name: string;
  mimeType: string;
  formatExt: string;
  durationSec: number;
  processed: boolean;
  createdAtMs: number;
  uploadStatus: 'idle' | 'uploading' | 'uploaded' | 'error';
  uploadProgress: number;
  uploadError?: string;
  cloudDownloadUrl?: string;
  isExportingWav?: boolean;
}

function pickSupportedRecorderMime(): { mimeType: string; ext: string } {
  if (typeof MediaRecorder === 'undefined') {
    return { mimeType: 'audio/webm', ext: 'webm' };
  }
  const candidates = [
    { mimeType: 'audio/webm;codecs=opus', ext: 'webm' },
    { mimeType: 'audio/webm', ext: 'webm' },
    { mimeType: 'audio/mp4', ext: 'm4a' },
    { mimeType: 'audio/ogg;codecs=opus', ext: 'ogg' },
  ];
  for (const c of candidates) {
    if (MediaRecorder.isTypeSupported(c.mimeType)) {
      return c;
    }
  }
  return { mimeType: '', ext: 'webm' };
}

function formatHistoryOutputFormat(ext: string): AudioOutputFormat {
  if (ext === 'mp3') return 'mp3';
  if (ext === 'aiff') return 'aiff';
  return 'wav';
}

export const RecorderView: React.FC<RecorderViewProps> = ({
  params,
  activePresetId,
  allPresets,
  onParamsChange,
  onApplyPreset,
  onResetParams,
  onOpenInStudio,
  onCloudUploadComplete,
}) => {
  const { user, profileReady, openAuthModal } = useFirebaseAuth();

  const [devices, setDevices] = useState<MicDevice[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState<string>('');
  const [micActive, setMicActive] = useState(false);
  const [isConnecting, setIsConnecting] = useState(false);
  const [micError, setMicError] = useState<string | null>(null);

  // Capture & live processor settings
  const [inputGainDb, setInputGainDb] = useState(0);
  const [isProcessedMode, setIsProcessedMode] = useState(true);
  const [recordProcessed, setRecordProcessed] = useState(true);
  const [monitorEnabled, setMonitorEnabled] = useState(false);
  const [monitorVolume, setMonitorVolume] = useState(0.75);
  const [echoCancellation, setEchoCancellation] = useState(false);
  const [noiseSuppression, setNoiseSuppression] = useState(false);
  const [autoGainControl, setAutoGainControl] = useState(false);
  const [activeSampleRate, setActiveSampleRate] = useState(48000);
  const [activeChannels, setActiveChannels] = useState(1);

  // Recording state
  const [recState, setRecState] = useState<'idle' | 'recording' | 'paused'>('idle');
  const [recSeconds, setRecSeconds] = useState(0);
  const [recBytes, setRecBytes] = useState(0);
  const [takes, setTakes] = useState<RecordedTake[]>([]);

  const audioCtxRef = useRef<AudioContext | null>(null);
  const graphRef = useRef<LiveAudioGraph | null>(null);
  const rawStreamRef = useRef<MediaStream | null>(null);
  const sourceNodeRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const preampGainRef = useRef<GainNode | null>(null);
  const monitorGainRef = useRef<GainNode | null>(null);
  const recordDestRef = useRef<MediaStreamAudioDestinationNode | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const recBytesRef = useRef(0);
  const recTimerRef = useRef<number | null>(null);
  const recStartedMsRef = useRef(0);
  const recAccumulatedMsRef = useRef(0);
  const takesRef = useRef<RecordedTake[]>([]);
  const activeTakeCounterRef = useRef(1);

  useEffect(() => {
    takesRef.current = takes;
  }, [takes]);

  const enumerateMicrophones = useCallback(async () => {
    if (!navigator.mediaDevices?.enumerateDevices) return;
    try {
      const list = await navigator.mediaDevices.enumerateDevices();
      const inputs = list
        .filter((d) => d.kind === 'audioinput')
        .map((d, idx) => ({
          deviceId: d.deviceId,
          label: d.label || `Microfone ${idx + 1}`,
        }));
      setDevices(inputs);
      setSelectedDeviceId((prev) => {
        if (prev && inputs.some((i) => i.deviceId === prev)) return prev;
        return inputs[0]?.deviceId ?? '';
      });
    } catch {
      // Ignore enumeration errors before permissions
    }
  }, []);

  useEffect(() => {
    void enumerateMicrophones();
    if (!navigator.mediaDevices?.addEventListener) return;
    const onChange = () => void enumerateMicrophones();
    navigator.mediaDevices.addEventListener('devicechange', onChange);
    return () => {
      navigator.mediaDevices.removeEventListener('devicechange', onChange);
    };
  }, [enumerateMicrophones]);

  const stopTimer = useCallback(() => {
    if (recTimerRef.current) {
      window.clearInterval(recTimerRef.current);
      recTimerRef.current = null;
    }
  }, []);

  const stopMicrophone = useCallback(() => {
    stopTimer();
    if (recorderRef.current && recorderRef.current.state !== 'inactive') {
      try {
        recorderRef.current.stop();
      } catch {
        // Ignore already stopped
      }
    }
    recorderRef.current = null;
    setRecState('idle');

    if (sourceNodeRef.current) {
      try {
        sourceNodeRef.current.disconnect();
      } catch {
        // Ignore
      }
      sourceNodeRef.current = null;
    }
    if (rawStreamRef.current) {
      rawStreamRef.current.getTracks().forEach((t) => t.stop());
      rawStreamRef.current = null;
    }
    if (monitorGainRef.current && audioCtxRef.current) {
      monitorGainRef.current.gain.setValueAtTime(0, audioCtxRef.current.currentTime);
    }
    setMicActive(false);
    setMonitorEnabled(false);
  }, [stopTimer]);

  const startMicrophone = useCallback(
    async (deviceIdOverride?: string) => {
      if (!navigator.mediaDevices?.getUserMedia) {
        setMicError('Seu navegador não permite acesso ao microfone.');
        return;
      }

      setIsConnecting(true);
      setMicError(null);

      try {
        // Clean up any existing stream before opening the selected device
        if (sourceNodeRef.current) {
          try {
            sourceNodeRef.current.disconnect();
          } catch {
            // Ignore
          }
          sourceNodeRef.current = null;
        }
        if (rawStreamRef.current) {
          rawStreamRef.current.getTracks().forEach((t) => t.stop());
          rawStreamRef.current = null;
        }

        const targetDeviceId = deviceIdOverride ?? selectedDeviceId;
        const audioConstraints: MediaTrackConstraints = {
          echoCancellation,
          noiseSuppression,
          autoGainControl,
          ...(targetDeviceId ? { deviceId: { exact: targetDeviceId } } : {}),
        };

        const stream = await navigator.mediaDevices.getUserMedia({ audio: audioConstraints });
        rawStreamRef.current = stream;

        const track = stream.getAudioTracks()[0];
        const settings = track?.getSettings?.();
        if (settings?.deviceId) {
          setSelectedDeviceId(settings.deviceId);
        }
        const sr = settings?.sampleRate || 48000;
        const ch = Math.max(1, Math.min(2, settings?.channelCount || 1));
        setActiveSampleRate(sr);
        setActiveChannels(ch);

        // Unlock friendly hardware labels now that permission is granted
        void enumerateMicrophones();

        if (!audioCtxRef.current || audioCtxRef.current.state === 'closed') {
          const AudioCtx =
            window.AudioContext ||
            (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
          const ctx = new AudioCtx();
          // Feedback-safe: do NOT connect directly to context.destination
          const graph = new LiveAudioGraph(ctx, { connectToDestination: false });
          const preamp = ctx.createGain();
          const monitorGain = ctx.createGain();
          const recDest = ctx.createMediaStreamDestination();

          preamp.connect(graph.input);
          graph.masterGain.connect(monitorGain);
          monitorGain.connect(ctx.destination);
          graph.masterGain.connect(recDest);

          monitorGain.gain.value = 0;

          audioCtxRef.current = ctx;
          graphRef.current = graph;
          preampGainRef.current = preamp;
          monitorGainRef.current = monitorGain;
          recordDestRef.current = recDest;
        }

        const ctx = audioCtxRef.current;
        if (ctx.state === 'suspended') {
          await ctx.resume();
        }
        setActiveSampleRate(ctx.sampleRate || sr);

        const source = ctx.createMediaStreamSource(stream);
        source.connect(preampGainRef.current!);
        sourceNodeRef.current = source;

        preampGainRef.current!.gain.setValueAtTime(dbToLinear(inputGainDb), ctx.currentTime);
        graphRef.current!.applyParams(params, -12);
        graphRef.current!.setBypass(!isProcessedMode);
        graphRef.current!.setVolume(1, false);
        monitorGainRef.current!.gain.setValueAtTime(
          monitorEnabled ? monitorVolume : 0,
          ctx.currentTime
        );

        setMicActive(true);
      } catch (err) {
        const name = (err as { name?: string })?.name ?? '';
        if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
          setMicError('Permissão do microfone negada. Autorize o acesso no ícone de cadeado do navegador.');
        } else if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
          setMicError('Nenhum microfone encontrado. Conecte um dispositivo de entrada e clique em Atualizar.');
        } else if (name === 'OverconstrainedError') {
          setMicError('O microfone selecionado não está disponível. Escolha outro dispositivo na lista.');
        } else {
          setMicError('Não foi possível iniciar o microfone selecionado.');
        }
        setMicActive(false);
      } finally {
        setIsConnecting(false);
      }
    },
    [
      selectedDeviceId,
      echoCancellation,
      noiseSuppression,
      autoGainControl,
      enumerateMicrophones,
      inputGainDb,
      params,
      isProcessedMode,
      monitorEnabled,
      monitorVolume,
    ]
  );

  // Real-time DSP parameter sync (zero allocations while speaking/recording)
  useEffect(() => {
    graphRef.current?.applyParams(params, -12);
  }, [params]);

  useEffect(() => {
    graphRef.current?.setBypass(!isProcessedMode);
  }, [isProcessedMode]);

  useEffect(() => {
    if (preampGainRef.current && audioCtxRef.current) {
      preampGainRef.current.gain.setTargetAtTime(
        dbToLinear(inputGainDb),
        audioCtxRef.current.currentTime,
        0.015
      );
    }
  }, [inputGainDb]);

  useEffect(() => {
    if (monitorGainRef.current && audioCtxRef.current) {
      monitorGainRef.current.gain.setTargetAtTime(
        micActive && monitorEnabled ? monitorVolume : 0,
        audioCtxRef.current.currentTime,
        0.02
      );
    }
  }, [micActive, monitorEnabled, monitorVolume]);

  // Cleanup microphone & object URLs on unmount
  useEffect(() => {
    return () => {
      stopTimer();
      if (recorderRef.current && recorderRef.current.state !== 'inactive') {
        try {
          recorderRef.current.stop();
        } catch {
          // Ignore
        }
      }
      if (rawStreamRef.current) {
        rawStreamRef.current.getTracks().forEach((t) => t.stop());
      }
      if (audioCtxRef.current && audioCtxRef.current.state !== 'closed') {
        void audioCtxRef.current.close().catch(() => {});
      }
      takesRef.current.forEach((t) => URL.revokeObjectURL(t.url));
    };
  }, [stopTimer]);

  const handleDeviceChange = (nextDeviceId: string) => {
    setSelectedDeviceId(nextDeviceId);
    if (micActive && recState === 'idle') {
      void startMicrophone(nextDeviceId);
    }
  };

  const handleToggleCaptureFlag = (
    flag: 'echo' | 'noise' | 'agc',
    nextValue: boolean
  ) => {
    if (flag === 'echo') setEchoCancellation(nextValue);
    if (flag === 'noise') setNoiseSuppression(nextValue);
    if (flag === 'agc') setAutoGainControl(nextValue);

    const track = rawStreamRef.current?.getAudioTracks()[0];
    if (track && micActive && recState === 'idle' && track.applyConstraints) {
      void track
        .applyConstraints({
          echoCancellation: flag === 'echo' ? nextValue : echoCancellation,
          noiseSuppression: flag === 'noise' ? nextValue : noiseSuppression,
          autoGainControl: flag === 'agc' ? nextValue : autoGainControl,
        })
        .catch(() => {
          // Re-acquire stream cleanly if driver rejects live constraint change
          void startMicrophone(selectedDeviceId);
        });
    }
  };

  const startRecording = async () => {
    setMicError(null);
    if (!micActive) {
      await startMicrophone(selectedDeviceId);
    }

    const sourceStream = recordProcessed
      ? recordDestRef.current?.stream
      : rawStreamRef.current;

    if (!sourceStream || !recordDestRef.current || !rawStreamRef.current) {
      return;
    }

    const { mimeType, ext } = pickSupportedRecorderMime();
    try {
      chunksRef.current = [];
      recBytesRef.current = 0;
      setRecBytes(0);
      setRecSeconds(0);
      recAccumulatedMsRef.current = 0;
      recStartedMsRef.current = Date.now();

      const recorder = mimeType
        ? new MediaRecorder(sourceStream, { mimeType, audioBitsPerSecond: 192000 })
        : new MediaRecorder(sourceStream);
      recorderRef.current = recorder;

      const capturedProcessed = recordProcessed && isProcessedMode;
      const takeNumber = activeTakeCounterRef.current++;

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          chunksRef.current.push(ev.data);
          recBytesRef.current += ev.data.size;
          setRecBytes(recBytesRef.current);
        }
      };

      recorder.onstop = () => {
        stopTimer();
        const finalMime = recorder.mimeType || mimeType || 'audio/webm';
        const blob = new Blob(chunksRef.current, { type: finalMime });
        const elapsedSec = Math.max(
          0.3,
          (recAccumulatedMsRef.current + (recStartedMsRef.current > 0 ? Date.now() - recStartedMsRef.current : 0)) / 1000
        );
        recStartedMsRef.current = 0;
        recAccumulatedMsRef.current = 0;
        setRecState('idle');

        if (blob.size > 0) {
          const suffix = capturedProcessed ? '_processado' : '_original';
          const name = `gravacao_${takeNumber}${suffix}.${ext}`;
          const file = new File([blob], name, { type: finalMime });
          const url = URL.createObjectURL(blob);
          setTakes((prev) => [
            {
              id: makeSafeDocId('take'),
              file,
              blob,
              url,
              name,
              mimeType: finalMime,
              formatExt: ext,
              durationSec: elapsedSec,
              processed: capturedProcessed,
              createdAtMs: Date.now(),
              uploadStatus: 'idle',
              uploadProgress: 0,
            },
            ...prev,
          ]);
        }
      };

      recorder.start(400);
      setRecState('recording');

      recTimerRef.current = window.setInterval(() => {
        const running = recStartedMsRef.current > 0 ? Date.now() - recStartedMsRef.current : 0;
        setRecSeconds((recAccumulatedMsRef.current + running) / 1000);
      }, 100);
    } catch {
      setMicError('Não foi possível iniciar a gravação neste navegador.');
      setRecState('idle');
    }
  };

  const pauseOrResumeRecording = () => {
    const rec = recorderRef.current;
    if (!rec) return;
    if (rec.state === 'recording') {
      rec.pause();
      recAccumulatedMsRef.current += Date.now() - recStartedMsRef.current;
      recStartedMsRef.current = 0;
      setRecState('paused');
    } else if (rec.state === 'paused') {
      rec.resume();
      recStartedMsRef.current = Date.now();
      setRecState('recording');
    }
  };

  const stopRecording = () => {
    const rec = recorderRef.current;
    if (rec && rec.state !== 'inactive') {
      rec.stop();
    } else {
      stopTimer();
      setRecState('idle');
    }
  };

  const handleSaveTakeWav = async (take: RecordedTake) => {
    setTakes((prev) =>
      prev.map((t) => (t.id === take.id ? { ...t, isExportingWav: true } : t))
    );
    try {
      const ctx = audioCtxRef.current ?? new AudioContext();
      const arr = await take.blob.arrayBuffer();
      const decoded = await ctx.decodeAudioData(arr);
      const wavBlob = encodeWavExtended(decoded, 24);
      const wavName = take.name.replace(/\.[^.]+$/, '.wav');
      await saveBlobToFile(wavBlob, wavName, 'wav');
    } catch {
      // Fallback to raw format if browser cannot decode container
      await saveBlobToFile(take.blob, take.name, formatHistoryOutputFormat(take.formatExt));
    } finally {
      setTakes((prev) =>
        prev.map((t) => (t.id === take.id ? { ...t, isExportingWav: false } : t))
      );
    }
  };

  const handleUploadTake = async (take: RecordedTake) => {
    if (!user || !profileReady) {
      if (!user) openAuthModal('login');
      return;
    }

    setTakes((prev) =>
      prev.map((t) =>
        t.id === take.id
          ? { ...t, uploadStatus: 'uploading', uploadProgress: 1, uploadError: undefined }
          : t
      )
    );

    try {
      const entryId = makeSafeDocId('hist');
      const uploaded = await uploadAudioFileToCloud(user.uid, entryId, take.blob, take.name, {
        onProgress: (pct) => {
          setTakes((prev) =>
            prev.map((t) => (t.id === take.id ? { ...t, uploadProgress: pct } : t))
          );
        },
      });

      const activePresetLabel =
        activePresetId === 'auto'
          ? 'Ajuste automático'
          : allPresets.find((p) => p.id === activePresetId)?.name ?? '';

      await onCloudUploadComplete(
        {
          kind: take.processed ? 'enhance' : 'convert',
          sourceName: take.name,
          outputName: take.name,
          sourceFormat: 'MIC',
          outputFormat: formatHistoryOutputFormat(take.formatExt),
          sourceSizeBytes: take.blob.size,
          outputSizeBytes: uploaded.sizeBytes,
          durationSec: take.durationSec,
          presetName: take.processed ? activePresetLabel || 'Microfone ao vivo' : 'Microfone puro',
          storagePath: uploaded.storagePath,
          downloadUrl: uploaded.downloadUrl,
        },
        entryId
      );

      setTakes((prev) =>
        prev.map((t) =>
          t.id === take.id
            ? {
                ...t,
                uploadStatus: 'uploaded',
                uploadProgress: 100,
                cloudDownloadUrl: uploaded.downloadUrl,
              }
            : t
        )
      );
    } catch (err) {
      setTakes((prev) =>
        prev.map((t) =>
          t.id === take.id
            ? {
                ...t,
                uploadStatus: 'error',
                uploadProgress: 0,
                uploadError: describeStorageError(err),
              }
            : t
        )
      );
    }
  };

  const handleDeleteTake = (id: string) => {
    setTakes((prev) => {
      const found = prev.find((t) => t.id === id);
      if (found) URL.revokeObjectURL(found.url);
      return prev.filter((t) => t.id !== id);
    });
  };

  return (
    <div className="mx-auto flex w-full max-w-[1280px] flex-col gap-8 px-6 py-8 lg:px-10">
      {/* Header & Transport */}
      <div className="flex flex-col gap-5 border-b border-[#252A35] pb-6 lg:flex-row lg:items-end lg:justify-between">
        <div className="max-w-2xl">
          <h1 className="font-display text-3xl font-semibold tracking-tight text-[#ECEEF2]">
            Gravar e processar microfone
          </h1>
          <p className="mt-1.5 text-sm leading-relaxed text-[#9AA1B2]">
            Selecione seu microfone local, USB ou interface de áudio e ajuste limpeza de ruído, EQ e compressão ao vivo antes e durante a gravação.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          {!micActive ? (
            <button
              type="button"
              disabled={isConnecting}
              onClick={() => void startMicrophone()}
              className="inline-flex h-10 items-center gap-2 whitespace-nowrap rounded-lg border border-[#2E3442] bg-[#15181F] px-4 text-xs font-semibold text-[#ECEEF2] transition-colors hover:border-[#E59A34] hover:text-[#E59A34] disabled:opacity-50"
            >
              <Mic className="h-4 w-4" />
              {isConnecting ? 'Conectando…' : 'Ativar microfone'}
            </button>
          ) : (
            <button
              type="button"
              disabled={recState !== 'idle'}
              onClick={stopMicrophone}
              className="inline-flex h-10 items-center gap-2 whitespace-nowrap rounded-lg border border-[#2E3442] bg-[#15181F] px-4 text-xs font-medium text-[#9AA1B2] transition-colors hover:text-[#ECEEF2] disabled:opacity-40"
            >
              <MicOff className="h-4 w-4" />
              Desligar mic
            </button>
          )}

          {recState === 'idle' ? (
            <button
              type="button"
              disabled={isConnecting}
              onClick={() => void startRecording()}
              className="inline-flex h-10 items-center gap-2 whitespace-nowrap rounded-lg bg-[#E59A34] px-5 text-xs font-semibold text-[#0E1014] transition-colors hover:bg-[#F0AB4C] disabled:opacity-50"
            >
              <Mic className="h-4 w-4" />
              Gravar
            </button>
          ) : (
            <>
              <button
                type="button"
                onClick={pauseOrResumeRecording}
                className="inline-flex h-10 items-center gap-1.5 whitespace-nowrap rounded-lg border border-[#2E3442] bg-[#15181F] px-3.5 text-xs font-medium text-[#ECEEF2] hover:border-[#3A4150]"
              >
                {recState === 'paused' ? (
                  <Play className="h-3.5 w-3.5 fill-current" />
                ) : (
                  <Pause className="h-3.5 w-3.5 fill-current" />
                )}
                {recState === 'paused' ? 'Retomar' : 'Pausar'}
              </button>
              <button
                type="button"
                onClick={stopRecording}
                className="inline-flex h-10 items-center gap-2 whitespace-nowrap rounded-lg border border-[#E06D53]/50 bg-[#E06D53]/15 px-4 text-xs font-semibold text-[#F5B0A1] transition-colors hover:bg-[#E06D53]/25"
              >
                <Square className="h-3.5 w-3.5 fill-current" />
                Parar ·{' '}
                <span className="font-mono tabular-nums">{formatTime(recSeconds)}</span>
              </button>
            </>
          )}
        </div>
      </div>

      {micError && (
        <p
          role="alert"
          className="rounded-lg border border-[#E06D53]/40 bg-[#E06D53]/10 px-4 py-3 text-sm text-[#F5B0A1]"
        >
          {micError}
        </p>
      )}

      {/* Microphone Input & Live Controls Strip */}
      <section
        aria-label="Configurações do microfone"
        className="grid grid-cols-1 gap-6 border-b border-[#252A35] pb-7 lg:grid-cols-[1.35fr_0.9fr_1fr]"
      >
        <div className="flex flex-col gap-3">
          <div className="flex items-center justify-between gap-2">
            <label htmlFor="mic-device-select" className="text-xs font-medium text-[#9AA1B2]">
              Entrada de áudio (local ou conectada)
            </label>
            <button
              type="button"
              onClick={() => void enumerateMicrophones()}
              className="inline-flex items-center gap-1 text-[11px] font-medium text-[#9AA1B2] hover:text-[#ECEEF2]"
            >
              <RefreshCw className="h-3 w-3" />
              Atualizar lista
            </button>
          </div>
          <select
            id="mic-device-select"
            value={selectedDeviceId}
            disabled={recState !== 'idle'}
            onChange={(e) => handleDeviceChange(e.target.value)}
            className="h-10 rounded-lg border border-[#252A35] bg-[#15181F] px-3 text-xs text-[#ECEEF2] focus:border-[#E59A34] focus:outline-none disabled:opacity-50"
          >
            {devices.length === 0 ? (
              <option value="">Microfone padrão do sistema</option>
            ) : (
              devices.map((d) => (
                <option key={d.deviceId || d.label} value={d.deviceId}>
                  {d.label}
                </option>
              ))
            )}
          </select>

          <div className="flex flex-wrap items-center gap-4 pt-1 text-xs text-[#9AA1B2]">
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={echoCancellation}
                disabled={recState !== 'idle'}
                onChange={(e) => handleToggleCaptureFlag('echo', e.target.checked)}
                className="accent-[#E59A34]"
              />
              <span>Cancelar eco</span>
            </label>
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={noiseSuppression}
                disabled={recState !== 'idle'}
                onChange={(e) => handleToggleCaptureFlag('noise', e.target.checked)}
                className="accent-[#E59A34]"
              />
              <span>Supressão nativa</span>
            </label>
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={autoGainControl}
                disabled={recState !== 'idle'}
                onChange={(e) => handleToggleCaptureFlag('agc', e.target.checked)}
                className="accent-[#E59A34]"
              />
              <span>Ganho auto (AGC)</span>
            </label>
          </div>
        </div>

        <div className="flex flex-col justify-between gap-3">
          <ParameterSlider
            label="Ganho de entrada (Preamp)"
            value={inputGainDb}
            min={-12}
            max={24}
            step={0.5}
            defaultValue={0}
            formatValue={(v) => `${v > 0 ? '+' : ''}${v.toFixed(1)} dB`}
            onChange={setInputGainDb}
            hint="Ajuste o volume bruto do microfone antes do processador"
          />

          <div className="flex items-center justify-between gap-3 text-[11px] text-[#697082]">
            <span className="font-mono tabular-nums">
              {micActive
                ? `${(activeSampleRate / 1000).toFixed(1)} kHz · ${activeChannels > 1 ? 'Estéreo' : 'Mono'}`
                : 'Microfone em espera'}
            </span>
            {recState !== 'idle' && (
              <span className="font-mono tabular-nums text-[#E59A34]">
                {formatBytes(recBytes)}
              </span>
            )}
          </div>
        </div>

        <div className="flex flex-col justify-between gap-3">
          <div className="flex flex-col gap-1.5">
            <span className="text-xs font-medium text-[#9AA1B2]">Sinal da gravação e A/B</span>
            <div className="grid grid-cols-2 gap-1 rounded-lg border border-[#252A35] bg-[#15181F] p-1">
              <button
                type="button"
                onClick={() => {
                  setIsProcessedMode(false);
                  if (recState === 'idle') setRecordProcessed(false);
                }}
                className={`whitespace-nowrap rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors ${
                  !isProcessedMode
                    ? 'bg-[#2A303D] text-[#ECEEF2]'
                    : 'text-[#9AA1B2] hover:text-[#ECEEF2]'
                }`}
              >
                Original (puro)
              </button>
              <button
                type="button"
                onClick={() => {
                  setIsProcessedMode(true);
                  if (recState === 'idle') setRecordProcessed(true);
                }}
                className={`whitespace-nowrap rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors ${
                  isProcessedMode
                    ? 'bg-[#E59A34] text-[#0E1014]'
                    : 'text-[#9AA1B2] hover:text-[#ECEEF2]'
                }`}
              >
                Processado
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <button
              type="button"
              onClick={() => setMonitorEnabled((v) => !v)}
              aria-pressed={monitorEnabled}
              className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors ${
                monitorEnabled
                  ? 'border-[#4EB89A]/60 bg-[#4EB89A]/15 text-[#4EB89A]'
                  : 'border-[#252A35] bg-[#15181F] text-[#9AA1B2] hover:text-[#ECEEF2]'
              }`}
            >
              <Headphones className="h-3.5 w-3.5" />
              {monitorEnabled ? 'Monitor ligado' : 'Monitorar (use fones)'}
            </button>

            {monitorEnabled && (
              <input
                type="range"
                aria-label="Volume do retorno nos fones"
                className="studio-slider w-24"
                min={0}
                max={1}
                step={0.02}
                value={monitorVolume}
                onChange={(e) => setMonitorVolume(parseFloat(e.target.value))}
              />
            )}
          </div>
        </div>
      </section>

      {/* Live Spectrum & Peak/RMS Meters */}
      <SpectrumAnalyzer
        analyserLeft={graphRef.current?.analyserLeft ?? null}
        analyserRight={graphRef.current?.analyserRight ?? null}
        sampleRate={activeSampleRate}
        params={params}
        isPlaying={micActive}
        isEnhancedActive={isProcessedMode}
      />

      {/* Recorded Takes List */}
      {takes.length > 0 && (
        <section aria-label="Gravações recentes" className="flex flex-col gap-3 border-y border-[#252A35] py-5">
          <h2 className="font-display text-base font-semibold text-[#ECEEF2]">
            Gravações desta sessão
          </h2>
          <div className="divide-y divide-[#252A35]">
            {takes.map((take) => (
              <div key={take.id} className="flex flex-col gap-3 py-4">
                <div className="flex flex-col gap-2 lg:flex-row lg:items-center lg:justify-between">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="truncate text-sm font-medium text-[#ECEEF2]">
                        {take.name}
                      </span>
                      <span className="text-[11px] text-[#9AA1B2]">
                        {take.processed ? 'Com processador ao vivo' : 'Áudio puro'}
                      </span>
                    </div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-2 font-mono text-[11px] tabular-nums text-[#697082]">
                      <span>{formatTime(take.durationSec)}</span>
                      <span aria-hidden="true">·</span>
                      <span>{formatBytes(take.blob.size)}</span>
                      <span aria-hidden="true">·</span>
                      <span className="uppercase">{take.formatExt}</span>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => onOpenInStudio(take.file)}
                      className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-md px-2.5 py-1.5 text-xs font-medium text-[#9AA1B2] hover:bg-[#1B1F28] hover:text-[#ECEEF2]"
                    >
                      <SlidersHorizontal className="h-3.5 w-3.5" />
                      Melhorar
                    </button>

                    <button
                      type="button"
                      disabled={take.isExportingWav}
                      onClick={() => void handleSaveTakeWav(take)}
                      className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-md border border-[#2E3442] bg-[#1B1F28] px-3 py-1.5 text-xs font-medium text-[#ECEEF2] hover:border-[#4EB89A] hover:text-[#4EB89A] disabled:opacity-50"
                    >
                      <Download className="h-3.5 w-3.5" />
                      {take.isExportingWav ? 'Gerando WAV…' : 'Salvar WAV'}
                    </button>

                    <button
                      type="button"
                      onClick={() =>
                        void saveBlobToFile(
                          take.blob,
                          take.name,
                          formatHistoryOutputFormat(take.formatExt)
                        )
                      }
                      className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-md bg-[#4EB89A]/15 px-3 py-1.5 text-xs font-semibold text-[#4EB89A] hover:bg-[#4EB89A]/25"
                    >
                      <Download className="h-3.5 w-3.5" />
                      Salvar
                    </button>

                    {take.uploadStatus === 'uploaded' && take.cloudDownloadUrl ? (
                      <a
                        href={take.cloudDownloadUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-md border border-[#4EB89A]/40 bg-[#4EB89A]/10 px-3 py-1.5 text-xs font-medium text-[#4EB89A]"
                      >
                        <Check className="h-3.5 w-3.5" />
                        Na nuvem
                      </a>
                    ) : (
                      <button
                        type="button"
                        disabled={take.uploadStatus === 'uploading'}
                        onClick={() => void handleUploadTake(take)}
                        className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-md border border-[#2E3442] bg-[#1B1F28] px-3 py-1.5 text-xs font-medium text-[#ECEEF2] hover:border-[#E59A34] hover:text-[#E59A34] disabled:opacity-50"
                      >
                        <CloudUpload className="h-3.5 w-3.5" />
                        {take.uploadStatus === 'uploading'
                          ? `${take.uploadProgress}%`
                          : 'Upload'}
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => handleDeleteTake(take.id)}
                      aria-label={`Remover ${take.name}`}
                      className="rounded-md p-1.5 text-[#697082] hover:text-[#E06D53]"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>

                {take.uploadStatus === 'error' && take.uploadError && (
                  <p className="text-xs text-[#F08E77]">{take.uploadError}</p>
                )}

                <audio controls preload="metadata" src={take.url} className="h-9 w-full max-w-xl" />
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Presets Strip for Live Microphone */}
      <section aria-label="Perfis para o microfone" className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-display text-base font-semibold text-[#ECEEF2]">
            Perfis ao vivo para o microfone
          </h2>
          <button
            type="button"
            onClick={onResetParams}
            className="inline-flex items-center gap-1.5 whitespace-nowrap text-xs font-medium text-[#9AA1B2] transition-colors hover:text-[#ECEEF2]"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Zerar controles
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {allPresets.map((preset) => {
            const isActive = activePresetId === preset.id;
            return (
              <button
                key={preset.id}
                type="button"
                onClick={() => {
                  onApplyPreset(preset);
                  setIsProcessedMode(true);
                }}
                title={preset.description}
                className={`whitespace-nowrap rounded-md border px-3.5 py-2 text-xs font-medium transition-colors ${
                  isActive
                    ? 'border-[#E59A34] bg-[#E59A34]/15 text-[#FCE7C6]'
                    : 'border-[#252A35] bg-[#15181F] text-[#9AA1B2] hover:border-[#3A4150] hover:text-[#ECEEF2]'
                }`}
              >
                {preset.name}
              </button>
            );
          })}
        </div>
      </section>

      {/* Full Real-Time DSP Rack */}
      <ProcessingRack
        params={params}
        channels={activeChannels}
        onChange={(patch) => {
          onParamsChange(patch);
          if (!isProcessedMode && patch.cleanupEnabled === undefined && patch.eqEnabled === undefined) {
            setIsProcessedMode(true);
          }
        }}
      />

      <p className="border-t border-[#1E222B] pt-5 text-xs text-[#697082]">
        Dica: ative o monitor apenas com fones de ouvido para evitar microfonia. Todos os ajustes usam o mesmo processador em tempo real do estúdio ({DEFAULT_PARAMS.highPassFreq} Hz+ e limitador de segurança ativos).
      </p>
    </div>
  );
};
