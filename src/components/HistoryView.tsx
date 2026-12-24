import React, { useRef, useState } from 'react';
import {
  ArrowRight,
  CloudUpload,
  Download,
  LogIn,
  Pause,
  Play,
  RefreshCw,
  Trash2,
  X,
} from 'lucide-react';
import type { UploadTask } from 'firebase/storage';
import { AudioOutputFormat } from '../types/audio';
import { formatBytes, formatTime } from '../utils/audioEngine';
import {
  HistoryEntry,
  describeStorageError,
  makeSafeDocId,
  uploadAudioFileToCloud,
} from '../utils/cloudSync';
import { getFormatLabel, probeAudioFileMetadata } from '../utils/fileProbe';
import { useFirebaseAuth } from './FirebaseProvider';

interface HistoryViewProps {
  entries: HistoryEntry[];
  isLoading: boolean;
  onRefresh: () => void;
  onDelete: (entry: HistoryEntry) => void;
  onUploadedEntry: (entry: Omit<HistoryEntry, 'id' | 'createdAtMs'>, explicitId: string) => Promise<void>;
}

function formatDatePtBr(ms: number): string {
  try {
    return new Intl.DateTimeFormat('pt-BR', {
      day: '2-digit',
      month: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(ms));
  } catch {
    return '';
  }
}

function inferOutputFormat(fileName: string): AudioOutputFormat {
  const ext = fileName.split('.').pop()?.toLowerCase() ?? '';
  if (ext === 'mp3') return 'mp3';
  if (ext === 'aiff' || ext === 'aif') return 'aiff';
  return 'wav';
}

export const HistoryView: React.FC<HistoryViewProps> = ({
  entries,
  isLoading,
  onRefresh,
  onDelete,
  onUploadedEntry,
}) => {
  const { user, profileReady, isSigningIn, openAuthModal } = useFirebaseAuth();
  const uploadInputRef = useRef<HTMLInputElement>(null);
  const uploadTaskRef = useRef<UploadTask | null>(null);

  const [isUploading, setIsUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [uploadFileName, setUploadFileName] = useState<string | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [playingEntryId, setPlayingEntryId] = useState<string | null>(null);

  const handleManualUpload = async (file: File) => {
    if (!user || !profileReady) return;
    setIsUploading(true);
    setUploadProgress(1);
    setUploadFileName(file.name);
    setUploadError(null);

    try {
      const meta = await probeAudioFileMetadata(file, file.name);
      const entryId = makeSafeDocId('hist');
      const uploaded = await uploadAudioFileToCloud(user.uid, entryId, file, file.name, {
        onTaskCreated: (task) => {
          uploadTaskRef.current = task;
        },
        onProgress: (pct) => {
          setUploadProgress(pct);
        },
      });

      await onUploadedEntry(
        {
          kind: file.name.toLowerCase().includes('_melhorado') ? 'enhance' : 'convert',
          sourceName: file.name,
          outputName: file.name,
          sourceFormat: meta.formatLabel || getFormatLabel(file.name, file.type),
          outputFormat: inferOutputFormat(file.name),
          sourceSizeBytes: file.size,
          outputSizeBytes: uploaded.sizeBytes,
          durationSec: meta.duration,
          presetName: 'Upload direto',
          storagePath: uploaded.storagePath,
          downloadUrl: uploaded.downloadUrl,
        },
        entryId
      );
    } catch (err) {
      setUploadError(describeStorageError(err));
    } finally {
      uploadTaskRef.current = null;
      setIsUploading(false);
      setUploadProgress(0);
      setUploadFileName(null);
    }
  };

  if (!user) {
    return (
      <div className="mx-auto flex w-full max-w-[760px] flex-col items-center justify-center px-6 py-24 text-center">
        <h1 className="font-display text-3xl font-semibold tracking-tight text-[#ECEEF2]">
          Histórico e arquivos na nuvem
        </h1>
        <p className="mt-3 max-w-md text-sm leading-relaxed text-[#9AA1B2]">
          Crie sua conta gratuita ou entre para salvar seus perfis personalizados, enviar áudios melhorados ou convertidos para a nuvem e baixar em qualquer dispositivo.
        </p>
        <div className="mt-7 flex flex-wrap items-center justify-center gap-3">
          <button
            type="button"
            disabled={isSigningIn}
            onClick={() => openAuthModal('signup')}
            className="inline-flex items-center gap-2 whitespace-nowrap rounded-lg bg-[#E59A34] px-5 py-2.5 text-sm font-semibold text-[#0E1014] transition-colors hover:bg-[#F0AB4C] disabled:opacity-60"
          >
            Criar conta
          </button>
          <button
            type="button"
            disabled={isSigningIn}
            onClick={() => openAuthModal('login')}
            className="inline-flex items-center gap-2 whitespace-nowrap rounded-lg border border-[#2A303D] bg-[#15181F] px-5 py-2.5 text-sm font-medium text-[#ECEEF2] transition-colors hover:border-[#3A4150] hover:bg-[#1B1F28] disabled:opacity-60"
          >
            <LogIn className="h-4 w-4 text-[#9AA1B2]" />
            Entrar
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto flex w-full max-w-[1040px] flex-col gap-8 px-6 py-10 lg:px-10 lg:py-14">
      <input
        ref={uploadInputRef}
        type="file"
        accept="audio/*,.wav,.mp3,.m4a,.ogg,.flac,.webm,.aac,.aiff"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void handleManualUpload(f);
          e.target.value = '';
        }}
      />

      <div className="flex flex-col gap-4 border-b border-[#252A35] pb-6 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="font-display text-3xl font-semibold tracking-tight text-[#ECEEF2]">
            Arquivos e histórico na nuvem
          </h1>
          <p className="mt-1.5 text-sm text-[#9AA1B2]">
            Últimas 30 exportações, conversões e uploads (máx. 1 GB por arquivo enviado ao Storage).
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 self-start sm:self-auto">
          <button
            type="button"
            disabled={isUploading || !profileReady}
            onClick={() => uploadInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg bg-[#E59A34] px-3.5 py-2 text-xs font-semibold text-[#0E1014] transition-colors hover:bg-[#F0AB4C] disabled:opacity-50"
          >
            <CloudUpload className="h-3.5 w-3.5" />
            Upload de arquivo
          </button>
          <button
            type="button"
            disabled={isLoading}
            onClick={onRefresh}
            className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-[#2A303D] bg-[#15181F] px-3.5 py-2 text-xs font-medium text-[#ECEEF2] transition-colors hover:border-[#3A4150] disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${isLoading ? 'animate-spin' : ''}`} />
            Atualizar
          </button>
        </div>
      </div>

      {isUploading && (
        <div className="flex flex-col gap-2 rounded-xl border border-[#2A303D] bg-[#15181F] p-4">
          <div className="flex items-center justify-between gap-4">
            <span className="truncate text-xs font-medium text-[#ECEEF2]">
              Enviando {uploadFileName}…
            </span>
            <div className="flex items-center gap-3 shrink-0">
              <span className="font-mono text-xs tabular-nums text-[#E59A34]">
                {uploadProgress}%
              </span>
              <button
                type="button"
                onClick={() => uploadTaskRef.current?.cancel()}
                className="text-xs text-[#9AA1B2] hover:text-[#ECEEF2]"
              >
                Cancelar
              </button>
            </div>
          </div>
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#252A35]">
            <div
              style={{ width: `${uploadProgress}%` }}
              className="h-full bg-[#E59A34] transition-[width] duration-150"
            />
          </div>
        </div>
      )}

      {uploadError && (
        <div
          role="alert"
          className="flex items-start justify-between gap-4 rounded-lg border border-[#E06D53]/40 bg-[#E06D53]/10 px-4 py-3 text-xs text-[#F5B0A1]"
        >
          <p className="leading-relaxed">{uploadError}</p>
          <button
            type="button"
            onClick={() => setUploadError(null)}
            aria-label="Fechar aviso"
            className="text-[#9AA1B2] hover:text-[#ECEEF2]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {isLoading && entries.length === 0 ? (
        <p className="py-12 text-center text-sm text-[#9AA1B2]">Carregando histórico…</p>
      ) : entries.length === 0 ? (
        <p className="py-12 text-center text-sm text-[#9AA1B2]">
          Nenhuma exportação, conversão ou upload registrado ainda nesta conta.
        </p>
      ) : (
        <div className="divide-y divide-[#252A35] border-b border-[#252A35]">
          {entries.map((entry) => {
            const isPreviewOpen = playingEntryId === entry.id && !!entry.downloadUrl;
            return (
              <div key={entry.id} className="flex flex-col gap-3 py-4">
                <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="truncate text-sm font-medium text-[#ECEEF2]">
                        {entry.outputName}
                      </span>
                      <span className="text-[11px] font-medium text-[#9AA1B2]">
                        {entry.kind === 'enhance' ? 'Melhoria' : 'Conversão'}
                      </span>
                      {entry.downloadUrl && (
                        <span className="text-[11px] font-medium text-[#4EB89A]">
                          · Salvo na nuvem
                        </span>
                      )}
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[12px] text-[#9AA1B2]">
                      <span className="font-mono">{entry.sourceFormat}</span>
                      <ArrowRight className="h-3 w-3 text-[#697082]" />
                      <span className="font-mono uppercase text-[#E59A34]">{entry.outputFormat}</span>
                      {entry.durationSec > 0 && (
                        <>
                          <span aria-hidden="true" className="text-[#3A4150]">·</span>
                          <span className="font-mono tabular-nums">{formatTime(entry.durationSec)}</span>
                        </>
                      )}
                      {(entry.outputSizeBytes ?? entry.sourceSizeBytes) > 0 && (
                        <>
                          <span aria-hidden="true" className="text-[#3A4150]">·</span>
                          <span className="font-mono tabular-nums">
                            {formatBytes(entry.outputSizeBytes ?? entry.sourceSizeBytes)}
                          </span>
                        </>
                      )}
                      {entry.presetName && (
                        <>
                          <span aria-hidden="true" className="text-[#3A4150]">·</span>
                          <span>{entry.presetName}</span>
                        </>
                      )}
                    </div>
                  </div>

                  <div className="flex shrink-0 flex-wrap items-center gap-2.5">
                    {entry.downloadUrl && (
                      <>
                        <button
                          type="button"
                          onClick={() =>
                            setPlayingEntryId((prev) => (prev === entry.id ? null : entry.id))
                          }
                          className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-md border border-[#2A303D] bg-[#15181F] px-2.5 py-1.5 text-xs font-medium text-[#ECEEF2] transition-colors hover:border-[#3A4150]"
                        >
                          {isPreviewOpen ? (
                            <Pause className="h-3 w-3 fill-current" />
                          ) : (
                            <Play className="h-3 w-3 fill-current" />
                          )}
                          {isPreviewOpen ? 'Fechar player' : 'Ouvir'}
                        </button>
                        <a
                          href={entry.downloadUrl}
                          download={entry.outputName}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-md border border-[#2E3442] bg-[#1B1F28] px-2.5 py-1.5 text-xs font-medium text-[#4EB89A] transition-colors hover:border-[#4EB89A]/60"
                        >
                          <Download className="h-3.5 w-3.5" />
                          Baixar
                        </a>
                      </>
                    )}
                    <span className="font-mono text-[11px] tabular-nums text-[#697082]">
                      {formatDatePtBr(entry.createdAtMs)}
                    </span>
                    <button
                      type="button"
                      onClick={() => onDelete(entry)}
                      aria-label={`Remover ${entry.outputName} do histórico`}
                      className="rounded-md p-1.5 text-[#697082] transition-colors hover:text-[#E06D53]"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>

                {isPreviewOpen && entry.downloadUrl && (
                  <audio
                    controls
                    preload="metadata"
                    src={entry.downloadUrl}
                    className="h-9 w-full max-w-xl"
                  />
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
