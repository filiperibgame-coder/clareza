import React, { useRef, useState } from 'react';
import {
  ArrowRight,
  Check,
  CloudUpload,
  Download,
  RefreshCw,
  SlidersHorizontal,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  AudioOutputFormat,
  ConversionOptions,
  ConverterQueueItem,
  ExportBitDepth,
  Mp3Bitrate,
  TargetChannels,
  TargetSampleRate,
} from '../types/audio';
import {
  convertAudioBuffer,
  estimateConvertedSizeBytes,
  getOutputFileName,
  resolveEffectiveChannels,
  resolveEffectiveSampleRate,
  saveBlobToFile,
  triggerBlobDownload,
} from '../utils/audioConverter';
import { formatBytes, formatTime } from '../utils/audioEngine';
import {
  HistoryEntry,
  describeStorageError,
  makeSafeDocId,
  uploadAudioFileToCloud,
} from '../utils/cloudSync';
import {
  MAX_SAFE_DECODE_BYTES,
  MAX_SAFE_DECODE_DURATION_SEC,
  getFormatLabel,
  probeAudioFileMetadata,
} from '../utils/fileProbe';
import {
  parseWavHeader,
  streamProcessWavFile,
  supportsDirectDiskStreaming,
} from '../utils/streamingWav';
import { useFirebaseAuth } from './FirebaseProvider';

interface ConverterViewProps {
  ensureAudioContext: () => AudioContext;
  onOpenInStudio: (file: File) => void;
  options: ConversionOptions;
  onOptionsChange: (next: ConversionOptions) => void;
  onConversionComplete?: (info: {
    sourceName: string;
    outputName: string;
    sourceFormat: string;
    outputFormat: AudioOutputFormat;
    sourceSizeBytes: number;
    durationSec: number;
  }) => void;
  onCloudUploadComplete?: (
    entry: Omit<HistoryEntry, 'id' | 'createdAtMs'>,
    explicitId: string
  ) => Promise<void>;
}

const FORMAT_OPTIONS: { id: AudioOutputFormat; label: string; desc: string }[] = [
  { id: 'mp3', label: 'MP3', desc: 'Leve e universal' },
  { id: 'wav', label: 'WAV', desc: 'PCM / RF64 sem perdas' },
  { id: 'aiff', label: 'AIFF', desc: 'Sem perdas (Apple / DAW)' },
];

const MP3_BITRATES: Mp3Bitrate[] = [96, 128, 192, 256, 320];
const WAV_DEPTHS: { value: ExportBitDepth; label: string }[] = [
  { value: 16, label: '16-bit' },
  { value: 24, label: '24-bit' },
  { value: 32, label: '32-bit Float' },
];
const SAMPLE_RATES: { value: TargetSampleRate; label: string }[] = [
  { value: 'original', label: 'Original' },
  { value: 48000, label: '48 kHz' },
  { value: 44100, label: '44.1 kHz' },
  { value: 22050, label: '22.05 kHz' },
  { value: 16000, label: '16 kHz' },
];
const CHANNEL_OPTIONS: { value: TargetChannels; label: string }[] = [
  { value: 'original', label: 'Original' },
  { value: 2, label: 'Estéreo' },
  { value: 1, label: 'Mono' },
];

export const ConverterView: React.FC<ConverterViewProps> = ({
  ensureAudioContext,
  onOpenInStudio,
  options,
  onOptionsChange,
  onConversionComplete,
  onCloudUploadComplete,
}) => {
  const { user, profileReady, openAuthModal } = useFirebaseAuth();
  const inputRef = useRef<HTMLInputElement>(null);
  const [items, setItems] = useState<ConverterQueueItem[]>([]);
  const [isDragging, setIsDragging] = useState(false);
  const [isBatchRunning, setIsBatchRunning] = useState(false);
  const [isBatchUploading, setIsBatchUploading] = useState(false);
  const diskStreamingSupported = supportsDirectDiskStreaming();

  const updateOptions = (patch: Partial<ConversionOptions>) => {
    onOptionsChange({ ...options, ...patch });
    setItems((prev) =>
      prev.map((item) =>
        item.status === 'done'
          ? {
              ...item,
              status: 'ready',
              progress: 0,
              outputBlob: undefined,
              outputName: undefined,
              outputSizeBytes: undefined,
            }
          : item
      )
    );
  };

  /**
   * Zero-RAM file inspection using WAV/RF64 header parsing + HTMLAudioElement metadata.
   * Safe for 100 GB files — NEVER calls file.arrayBuffer() or decodeAudioData() on drop!
   */
  const addFiles = async (fileList: FileList | File[]) => {
    const files = Array.from(fileList);
    if (files.length === 0) return;

    const placeholders: ConverterQueueItem[] = files.map((file, idx) => ({
      id: `${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 7)}`,
      file,
      name: file.name,
      originalFormat: getFormatLabel(file.name, file.type),
      originalSizeBytes: file.size,
      duration: 0,
      sampleRate: 44100,
      channels: 2,
      status: 'decoding',
      progress: 0,
    }));

    setItems((prev) => [...prev, ...placeholders]);

    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      const itemId = placeholders[i].id;
      try {
        const meta = await probeAudioFileMetadata(file, file.name);
        setItems((prev) =>
          prev.map((it) =>
            it.id === itemId
              ? {
                  ...it,
                  originalFormat: meta.formatLabel,
                  duration: meta.duration,
                  sampleRate: meta.sampleRate,
                  channels: meta.channels,
                  status: 'ready',
                }
              : it
          )
        );
      } catch {
        setItems((prev) =>
          prev.map((it) =>
            it.id === itemId
              ? {
                  ...it,
                  status: 'error',
                  errorMessage: 'Não foi possível ler os metadados deste arquivo.',
                }
              : it
          )
        );
      }
      await new Promise((r) => window.setTimeout(r, 0));
    }
  };

  const convertSingleItem = async (
    item: ConverterQueueItem,
    activeOptions: ConversionOptions,
    preferDiskStream: boolean
  ) => {
    setItems((prev) =>
      prev.map((it) =>
        it.id === item.id ? { ...it, status: 'converting', progress: 2, errorMessage: undefined } : it
      )
    );

    try {
      // 1. Check if this is a huge WAV/RF64 -> WAV conversion (constant ~15 MB RAM, works up to 100 GB!)
      const wavInfo = await parseWavHeader(item.file).catch(() => null);
      const isLargeWav =
        wavInfo &&
        wavInfo.isValidWav &&
        activeOptions.format === 'wav' &&
        (activeOptions.sampleRate === 'original' || activeOptions.sampleRate === wavInfo.sampleRate) &&
        (item.file.size > MAX_SAFE_DECODE_BYTES || item.duration > MAX_SAFE_DECODE_DURATION_SEC);

      if (wavInfo && isLargeWav) {
        const outChannels = resolveEffectiveChannels(wavInfo.channels, activeOptions.channels) as 1 | 2;
        const result = await streamProcessWavFile(item.file, wavInfo, {
          params: null,
          outBitDepth: activeOptions.wavBitDepth,
          outChannels,
          saveDirectlyToDisk: preferDiskStream && diskStreamingSupported,
          onProgress: (pct) => {
            setItems((prev) =>
              prev.map((it) => (it.id === item.id ? { ...it, progress: Math.max(2, pct) } : it))
            );
          },
        });

        const outName = getOutputFileName(item.name, 'wav');
        if (result.savedToDisk) {
          setItems((prev) =>
            prev.map((it) =>
              it.id === item.id
                ? {
                    ...it,
                    status: 'done',
                    progress: 100,
                    outputName: outName,
                  }
                : it
            )
          );
          onConversionComplete?.({
            sourceName: item.name,
            outputName: outName,
            sourceFormat: item.originalFormat,
            outputFormat: 'wav',
            sourceSizeBytes: item.originalSizeBytes,
            durationSec: item.duration,
          });
          return null;
        }

        if (result.blob) {
          setItems((prev) =>
            prev.map((it) =>
              it.id === item.id
                ? {
                    ...it,
                    status: 'done',
                    progress: 100,
                    outputBlob: result.blob,
                    outputName: outName,
                    outputSizeBytes: result.blob!.size,
                  }
                : it
            )
          );
          onConversionComplete?.({
            sourceName: item.name,
            outputName: outName,
            sourceFormat: item.originalFormat,
            outputFormat: 'wav',
            sourceSizeBytes: item.originalSizeBytes,
            durationSec: item.duration,
          });
          return { blob: result.blob, outName };
        }
      }

      // 2. Safety guard for browser decodeAudioData memory limit on giant compressed files
      if (item.file.size > MAX_SAFE_DECODE_BYTES || item.duration > MAX_SAFE_DECODE_DURATION_SEC) {
        setItems((prev) =>
          prev.map((it) =>
            it.id === item.id
              ? {
                  ...it,
                  status: 'error',
                  progress: 0,
                  errorMessage: wavInfo
                    ? 'Para arquivos WAV gigantes, escolha saída WAV com taxa Original para converter em streaming direto no disco.'
                    : `Arquivo acima do limite seguro de memória do navegador (${formatBytes(MAX_SAFE_DECODE_BYTES)} / 10 min) para conversão em ${activeOptions.format.toUpperCase()}. Use a aba Melhorar para ouvir e ajustar em streaming sem travar.`,
                }
              : it
          )
        );
        return null;
      }

      // 3. Normal full offline conversion (MP3, WAV, AIFF + resampling)
      const ctx = ensureAudioContext();
      const arr = await item.file.arrayBuffer();
      const decoded = await ctx.decodeAudioData(arr);

      const blob = await convertAudioBuffer(decoded, activeOptions, (progress) => {
        setItems((prev) =>
          prev.map((it) => (it.id === item.id ? { ...it, progress: Math.max(4, progress) } : it))
        );
      });
      const outName = getOutputFileName(item.name, activeOptions.format);

      setItems((prev) =>
        prev.map((it) =>
          it.id === item.id
            ? {
                ...it,
                status: 'done',
                progress: 100,
                outputBlob: blob,
                outputName: outName,
                outputSizeBytes: blob.size,
              }
            : it
        )
      );
      onConversionComplete?.({
        sourceName: item.name,
        outputName: outName,
        sourceFormat: item.originalFormat,
        outputFormat: activeOptions.format,
        sourceSizeBytes: item.originalSizeBytes,
        durationSec: item.duration,
      });
      return { blob, outName };
    } catch {
      setItems((prev) =>
        prev.map((it) =>
          it.id === item.id
            ? {
                ...it,
                status: 'error',
                progress: 0,
                errorMessage: 'Falha ao converter. Verifique se há memória suficiente ou tente em WAV.',
              }
            : it
        )
      );
      return null;
    }
  };

  const handleConvertAll = async () => {
    const pending = items.filter((it) => it.status === 'ready');
    if (pending.length === 0 || isBatchRunning) return;
    setIsBatchRunning(true);
    try {
      for (const item of pending) {
        await convertSingleItem(item, options, pending.length === 1);
      }
    } finally {
      setIsBatchRunning(false);
    }
  };

  const handleUploadItem = async (item: ConverterQueueItem) => {
    if (!item.outputBlob || !item.outputName) return;
    if (!user || !profileReady) {
      if (!user) openAuthModal('login');
      return;
    }

    setItems((prev) =>
      prev.map((it) =>
        it.id === item.id
          ? { ...it, uploadStatus: 'uploading', uploadProgress: 1, uploadError: undefined }
          : it
      )
    );

    try {
      const entryId = makeSafeDocId('hist');
      const uploaded = await uploadAudioFileToCloud(
        user.uid,
        entryId,
        item.outputBlob,
        item.outputName,
        {
          onProgress: (pct) => {
            setItems((prev) =>
              prev.map((it) => (it.id === item.id ? { ...it, uploadProgress: pct } : it))
            );
          },
        }
      );

      await onCloudUploadComplete?.(
        {
          kind: 'convert',
          sourceName: item.name,
          outputName: item.outputName,
          sourceFormat: item.originalFormat,
          outputFormat: options.format,
          sourceSizeBytes: item.originalSizeBytes,
          outputSizeBytes: uploaded.sizeBytes,
          durationSec: item.duration,
          presetName: '',
          storagePath: uploaded.storagePath,
          downloadUrl: uploaded.downloadUrl,
        },
        entryId
      );

      setItems((prev) =>
        prev.map((it) =>
          it.id === item.id
            ? {
                ...it,
                uploadStatus: 'uploaded',
                uploadProgress: 100,
                cloudDownloadUrl: uploaded.downloadUrl,
              }
            : it
        )
      );
    } catch (err) {
      setItems((prev) =>
        prev.map((it) =>
          it.id === item.id
            ? {
                ...it,
                uploadStatus: 'error',
                uploadProgress: 0,
                uploadError: describeStorageError(err),
              }
            : it
        )
      );
    }
  };

  const handleUploadAll = async () => {
    if (!user || !profileReady) {
      if (!user) openAuthModal('login');
      return;
    }
    const targets = items.filter(
      (it) => it.status === 'done' && it.outputBlob && it.outputName && it.uploadStatus !== 'uploaded'
    );
    if (targets.length === 0 || isBatchUploading) return;
    setIsBatchUploading(true);
    try {
      for (const item of targets) {
        await handleUploadItem(item);
      }
    } finally {
      setIsBatchUploading(false);
    }
  };

  const handleDownloadAll = () => {
    const doneItems = items.filter((it) => it.status === 'done' && it.outputBlob && it.outputName);
    doneItems.forEach((it, idx) => {
      window.setTimeout(() => {
        triggerBlobDownload(it.outputBlob!, it.outputName!);
      }, idx * 240);
    });
  };

  const handleRemove = (id: string) => {
    setItems((prev) => prev.filter((it) => it.id !== id));
  };

  const readyCount = items.filter((it) => it.status === 'ready').length;
  const doneWithBlobCount = items.filter((it) => it.status === 'done' && it.outputBlob).length;
  const pendingUploadCount = items.filter(
    (it) => it.status === 'done' && it.outputBlob && it.uploadStatus !== 'uploaded'
  ).length;

  return (
    <div className="mx-auto flex w-full max-w-[1160px] flex-col gap-10 px-6 py-10 lg:px-10 lg:py-14">
      <div className="flex flex-col gap-3 max-w-2xl">
        <h1 className="font-display text-[clamp(2rem,3.6vw,3rem)] font-semibold leading-[1.1] tracking-tight text-[#ECEEF2] [text-wrap:balance]">
          Converter formato de áudio
        </h1>
        <p className="text-[15px] leading-relaxed text-[#9AA1B2]">
          Converta arquivos entre MP3, WAV/RF64 e AIFF com leitura leve sem carregar o arquivo inteiro na memória. Para arquivos WAV muito grandes (até 100 GB), a conversão em WAV usa streaming em blocos direto para o disco.
        </p>
      </div>

      {/* Format & Quality Bar */}
      <section
        aria-label="Configurações de conversão"
        className="grid grid-cols-1 gap-6 border-y border-[#252A35] py-6 md:grid-cols-2 xl:grid-cols-[1.2fr_1.3fr_0.9fr_0.8fr]"
      >
        <div className="flex flex-col gap-2">
          <span className="text-xs font-medium text-[#9AA1B2]">Formato de saída</span>
          <div className="grid grid-cols-3 gap-1.5 rounded-lg border border-[#252A35] bg-[#15181F] p-1">
            {FORMAT_OPTIONS.map((fmt) => (
              <button
                key={fmt.id}
                type="button"
                onClick={() => updateOptions({ format: fmt.id })}
                title={fmt.desc}
                className={`whitespace-nowrap rounded-md px-2 py-2 text-xs font-semibold transition-colors ${
                  options.format === fmt.id
                    ? 'bg-[#E59A34] text-[#0E1014]'
                    : 'text-[#9AA1B2] hover:text-[#ECEEF2]'
                }`}
              >
                {fmt.label}
              </button>
            ))}
          </div>
          <span className="text-[11px] text-[#697082]">
            {FORMAT_OPTIONS.find((f) => f.id === options.format)?.desc}
          </span>
        </div>

        <div className="flex flex-col gap-2">
          <span className="text-xs font-medium text-[#9AA1B2]">
            {options.format === 'mp3' ? 'Taxa de bits (qualidade)' : 'Profundidade de bits'}
          </span>
          {options.format === 'mp3' && (
            <div className="grid grid-cols-5 gap-1 rounded-lg border border-[#252A35] bg-[#15181F] p-1">
              {MP3_BITRATES.map((br) => (
                <button
                  key={br}
                  type="button"
                  onClick={() => updateOptions({ mp3Bitrate: br })}
                  className={`whitespace-nowrap rounded-md px-1 py-2 font-mono text-[11px] tabular-nums transition-colors ${
                    options.mp3Bitrate === br
                      ? 'bg-[#2A303D] text-[#ECEEF2] font-semibold'
                      : 'text-[#9AA1B2] hover:text-[#ECEEF2]'
                  }`}
                >
                  {br}
                </button>
              ))}
            </div>
          )}
          {options.format === 'wav' && (
            <div className="grid grid-cols-3 gap-1 rounded-lg border border-[#252A35] bg-[#15181F] p-1">
              {WAV_DEPTHS.map((d) => (
                <button
                  key={d.value}
                  type="button"
                  onClick={() => updateOptions({ wavBitDepth: d.value })}
                  className={`whitespace-nowrap rounded-md px-2 py-2 font-mono text-[11px] tabular-nums transition-colors ${
                    options.wavBitDepth === d.value
                      ? 'bg-[#2A303D] text-[#ECEEF2] font-semibold'
                      : 'text-[#9AA1B2] hover:text-[#ECEEF2]'
                  }`}
                >
                  {d.label}
                </button>
              ))}
            </div>
          )}
          {options.format === 'aiff' && (
            <div className="grid grid-cols-2 gap-1 rounded-lg border border-[#252A35] bg-[#15181F] p-1">
              {([16, 24] as const).map((bits) => (
                <button
                  key={bits}
                  type="button"
                  onClick={() => updateOptions({ aiffBitDepth: bits })}
                  className={`whitespace-nowrap rounded-md px-2 py-2 font-mono text-[11px] tabular-nums transition-colors ${
                    options.aiffBitDepth === bits
                      ? 'bg-[#2A303D] text-[#ECEEF2] font-semibold'
                      : 'text-[#9AA1B2] hover:text-[#ECEEF2]'
                  }`}
                >
                  {bits}-bit PCM
                </button>
              ))}
            </div>
          )}
          <span className="text-[11px] text-[#697082]">
            {options.format === 'mp3'
              ? `${options.mp3Bitrate} kbps CBR · Indicado para arquivos até 10 min`
              : options.format === 'wav'
                ? 'Suporta RF64 acima de 4 GB (streaming no Chrome/Edge)'
                : 'Qualidade sem perdas de estúdio'}
          </span>
        </div>

        <div className="flex flex-col gap-2">
          <label htmlFor="conv-sample-rate" className="text-xs font-medium text-[#9AA1B2]">
            Taxa de amostragem
          </label>
          <select
            id="conv-sample-rate"
            value={options.sampleRate}
            onChange={(e) => {
              const v = e.target.value;
              updateOptions({
                sampleRate: v === 'original' ? 'original' : (Number(v) as TargetSampleRate),
              });
            }}
            className="h-[42px] rounded-lg border border-[#252A35] bg-[#15181F] px-3 font-mono text-xs text-[#ECEEF2] focus:border-[#E59A34] focus:outline-none"
          >
            {SAMPLE_RATES.map((sr) => (
              <option key={sr.value} value={sr.value}>
                {sr.label}
              </option>
            ))}
          </select>
          <span className="text-[11px] text-[#697082]">Use Original em streaming</span>
        </div>

        <div className="flex flex-col gap-2">
          <label htmlFor="conv-channels" className="text-xs font-medium text-[#9AA1B2]">
            Canais
          </label>
          <select
            id="conv-channels"
            value={options.channels}
            onChange={(e) => {
              const v = e.target.value;
              updateOptions({
                channels: v === 'original' ? 'original' : (Number(v) as TargetChannels),
              });
            }}
            className="h-[42px] rounded-lg border border-[#252A35] bg-[#15181F] px-3 text-xs text-[#ECEEF2] focus:border-[#E59A34] focus:outline-none"
          >
            {CHANNEL_OPTIONS.map((ch) => (
              <option key={ch.value} value={ch.value}>
                {ch.label}
              </option>
            ))}
          </select>
          <span className="text-[11px] text-[#697082]">Mono reduz tamanho pela metade</span>
        </div>
      </section>

      {/* Multi-file Drop Zone */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          if (!isDragging) setIsDragging(true);
        }}
        onDragLeave={() => setIsDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setIsDragging(false);
          if (e.dataTransfer.files?.length) {
            void addFiles(e.dataTransfer.files);
          }
        }}
        className={`flex flex-col items-center justify-center rounded-xl border border-dashed px-6 py-10 text-center transition-colors ${
          isDragging
            ? 'border-[#E59A34] bg-[#E59A34]/[0.06]'
            : 'border-[#2E3442] bg-[#15181F] hover:border-[#40485A]'
        }`}
      >
        <input
          ref={inputRef}
          type="file"
          multiple
          accept="audio/*,.wav,.mp3,.m4a,.ogg,.flac,.webm,.aac,.aiff"
          className="hidden"
          onChange={(e) => {
            if (e.target.files?.length) {
              void addFiles(e.target.files);
            }
            e.target.value = '';
          }}
        />
        <div className="flex h-10 w-10 items-center justify-center rounded-full bg-[#1D222C] text-[#E59A34]">
          <Upload className="h-4 w-4" />
        </div>
        <h2 className="mt-4 font-display text-base font-semibold text-[#ECEEF2]">
          {items.length === 0 ? 'Arraste um ou vários áudios para converter' : 'Adicionar mais arquivos à fila'}
        </h2>
        <p className="mt-1 text-xs text-[#9AA1B2]">
          Entrada aceita: WAV, RF64, MP3, M4A, OGG, FLAC, AIFF, AAC ou WebM
        </p>
        <button
          type="button"
          onClick={() => inputRef.current?.click()}
          className="mt-5 whitespace-nowrap rounded-lg border border-[#2E3442] bg-[#1B1F28] px-4 py-2 text-xs font-semibold text-[#ECEEF2] transition-colors hover:border-[#E59A34]/60 hover:text-[#E59A34]"
        >
          Selecionar arquivos
        </button>
      </div>

      {/* Queue List */}
      {items.length > 0 && (
        <section aria-label="Fila de conversão" className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <h2 className="font-display text-base font-semibold text-[#ECEEF2]">
              Arquivos na fila
              <span className="ml-2 font-mono text-xs font-normal tabular-nums text-[#697082]">
                {items.length}
              </span>
            </h2>

            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                disabled={isBatchRunning}
                onClick={() => setItems([])}
                className="whitespace-nowrap px-2 py-1.5 text-xs font-medium text-[#9AA1B2] hover:text-[#ECEEF2] disabled:opacity-40"
              >
                Limpar fila
              </button>

              {doneWithBlobCount > 1 && (
                <button
                  type="button"
                  onClick={handleDownloadAll}
                  className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-[#2E3442] bg-[#1B1F28] px-3.5 py-2 text-xs font-semibold text-[#ECEEF2] transition-colors hover:border-[#4EB89A]/60 hover:text-[#4EB89A]"
                >
                  <Download className="h-3.5 w-3.5" />
                  Salvar todos ({doneWithBlobCount})
                </button>
              )}

              {pendingUploadCount > 1 && (
                <button
                  type="button"
                  disabled={isBatchUploading}
                  onClick={() => void handleUploadAll()}
                  className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-[#2E3442] bg-[#1B1F28] px-3.5 py-2 text-xs font-semibold text-[#ECEEF2] transition-colors hover:border-[#E59A34]/60 hover:text-[#E59A34] disabled:opacity-50"
                >
                  <CloudUpload className="h-3.5 w-3.5" />
                  {isBatchUploading ? 'Enviando…' : `Upload todos (${pendingUploadCount})`}
                </button>
              )}

              <button
                type="button"
                disabled={readyCount === 0 || isBatchRunning}
                onClick={() => void handleConvertAll()}
                className="inline-flex items-center gap-2 whitespace-nowrap rounded-lg bg-[#E59A34] px-4 py-2 text-xs font-semibold text-[#0E1014] transition-colors hover:bg-[#F0AB4C] disabled:opacity-50"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${isBatchRunning ? 'animate-spin' : ''}`} />
                {isBatchRunning
                  ? 'Convertendo…'
                  : readyCount > 1
                    ? `Converter todos (${readyCount})`
                    : 'Converter'}
              </button>
            </div>
          </div>

          <div className="divide-y divide-[#252A35] border-y border-[#252A35]">
            {items.map((item) => {
              const effRate = resolveEffectiveSampleRate(
                item.sampleRate,
                options.sampleRate,
                options.format
              );
              const estBytes =
                item.duration > 0 && item.status !== 'decoding' && item.status !== 'error'
                  ? estimateConvertedSizeBytes(item.duration, item.sampleRate, item.channels, options)
                  : 0;

              return (
                <div
                  key={item.id}
                  className="flex flex-col gap-3 py-4 md:flex-row md:items-center md:justify-between"
                >
                  <div className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium text-[#ECEEF2]">{item.name}</span>
                    <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[12px] text-[#9AA1B2]">
                      <span className="font-mono tabular-nums">{item.originalFormat}</span>
                      <span aria-hidden="true" className="text-[#3A4150]">·</span>
                      <span className="font-mono tabular-nums">
                        {item.duration > 0 ? formatTime(item.duration) : '—'}
                      </span>
                      <span aria-hidden="true" className="text-[#3A4150]">·</span>
                      <span className="font-mono tabular-nums">{formatBytes(item.originalSizeBytes)}</span>
                      {item.status !== 'decoding' && item.status !== 'error' && (
                        <>
                          <ArrowRight className="mx-0.5 h-3 w-3 text-[#697082]" />
                          <span className="font-mono font-medium uppercase text-[#E59A34]">
                            {options.format}
                          </span>
                          <span aria-hidden="true" className="text-[#3A4150]">·</span>
                          <span className="font-mono tabular-nums">{(effRate / 1000).toFixed(1)} kHz</span>
                          {estBytes > 0 && (
                            <>
                              <span aria-hidden="true" className="text-[#3A4150]">·</span>
                              <span className="font-mono tabular-nums text-[#ECEEF2]">
                                {item.outputSizeBytes ? formatBytes(item.outputSizeBytes) : `~${formatBytes(estBytes)}`}
                              </span>
                            </>
                          )}
                        </>
                      )}
                    </div>

                    {item.status === 'converting' && (
                      <div className="mt-2.5 flex items-center gap-3">
                        <div className="h-1.5 flex-1 max-w-xs overflow-hidden rounded-full bg-[#252A35]">
                          <div
                            style={{ width: `${item.progress}%` }}
                            className="h-full bg-[#E59A34] transition-[width] duration-150"
                          />
                        </div>
                        <span className="font-mono text-[11px] tabular-nums text-[#E59A34]">
                          {item.progress}%
                        </span>
                      </div>
                    )}

                    {item.status === 'decoding' && (
                      <p className="mt-1 text-xs text-[#697082]">Lendo metadados…</p>
                    )}

                    {item.status === 'error' && (
                      <p className="mt-1 text-xs text-[#F08E77]">{item.errorMessage}</p>
                    )}

                    {item.uploadStatus === 'uploading' && (
                      <div className="mt-2 flex items-center gap-3">
                        <div className="h-1.5 flex-1 max-w-xs overflow-hidden rounded-full bg-[#252A35]">
                          <div
                            style={{ width: `${item.uploadProgress ?? 0}%` }}
                            className="h-full bg-[#4EB89A] transition-[width] duration-150"
                          />
                        </div>
                        <span className="font-mono text-[11px] tabular-nums text-[#4EB89A]">
                          Upload {item.uploadProgress ?? 0}%
                        </span>
                      </div>
                    )}

                    {item.uploadStatus === 'error' && item.uploadError && (
                      <p className="mt-1 text-xs text-[#F08E77]">{item.uploadError}</p>
                    )}
                  </div>

                  <div className="flex shrink-0 flex-wrap items-center gap-2">
                    {item.status !== 'decoding' && (
                      <button
                        type="button"
                        disabled={isBatchRunning}
                        onClick={() => onOpenInStudio(item.file)}
                        title="Abrir este arquivo no estúdio em modo streaming"
                        className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-md px-2.5 py-1.5 text-xs font-medium text-[#9AA1B2] transition-colors hover:bg-[#1B1F28] hover:text-[#ECEEF2] disabled:opacity-40"
                      >
                        <SlidersHorizontal className="h-3.5 w-3.5" />
                        Melhorar
                      </button>
                    )}

                    {item.status === 'ready' && (
                      <button
                        type="button"
                        disabled={isBatchRunning}
                        onClick={async () => {
                          const res = await convertSingleItem(item, options, true);
                          if (res) {
                            await saveBlobToFile(res.blob, res.outName, options.format);
                          }
                        }}
                        className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-md border border-[#2E3442] bg-[#1B1F28] px-3 py-1.5 text-xs font-medium text-[#ECEEF2] transition-colors hover:border-[#E59A34] hover:text-[#E59A34] disabled:opacity-50"
                      >
                        <RefreshCw className="h-3.5 w-3.5" />
                        Converter
                      </button>
                    )}

                    {item.status === 'done' && item.outputBlob && item.outputName && (
                      <>
                        <button
                          type="button"
                          onClick={() =>
                            void saveBlobToFile(item.outputBlob!, item.outputName!, options.format)
                          }
                          className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-md bg-[#4EB89A]/15 px-3 py-1.5 text-xs font-semibold text-[#4EB89A] transition-colors hover:bg-[#4EB89A]/25"
                        >
                          <Download className="h-3.5 w-3.5" />
                          Salvar {options.format.toUpperCase()}
                        </button>

                        {item.uploadStatus === 'uploaded' && item.cloudDownloadUrl ? (
                          <a
                            href={item.cloudDownloadUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-md border border-[#4EB89A]/40 bg-[#4EB89A]/10 px-3 py-1.5 text-xs font-medium text-[#4EB89A] transition-colors hover:bg-[#4EB89A]/20"
                          >
                            <Check className="h-3.5 w-3.5" />
                            Na nuvem
                          </a>
                        ) : (
                          <button
                            type="button"
                            disabled={item.uploadStatus === 'uploading' || isBatchUploading}
                            onClick={() => void handleUploadItem(item)}
                            className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-md border border-[#2E3442] bg-[#1B1F28] px-3 py-1.5 text-xs font-medium text-[#ECEEF2] transition-colors hover:border-[#E59A34] hover:text-[#E59A34] disabled:opacity-50"
                          >
                            <CloudUpload className="h-3.5 w-3.5" />
                            {item.uploadStatus === 'uploading' ? 'Enviando…' : 'Upload'}
                          </button>
                        )}
                      </>
                    )}

                    {item.status === 'done' && !item.outputBlob && (
                      <span className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-md bg-[#4EB89A]/12 px-3 py-1.5 text-xs font-medium text-[#4EB89A]">
                        <Check className="h-3.5 w-3.5" />
                        Salvo no disco
                      </span>
                    )}

                    <button
                      type="button"
                      disabled={item.status === 'converting'}
                      onClick={() => handleRemove(item.id)}
                      aria-label={`Remover ${item.name}`}
                      className="rounded-md p-1.5 text-[#697082] transition-colors hover:text-[#E06D53] disabled:opacity-30"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
};
