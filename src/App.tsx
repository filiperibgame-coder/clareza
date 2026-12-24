import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { UploadTask } from 'firebase/storage';
import {
  BookmarkPlus,
  Check,
  CloudUpload,
  Download,
  FolderOpen,
  Pause,
  Play,
  Repeat,
  RotateCcw,
  SkipBack,
  Trash2,
  Volume2,
  VolumeX,
  Wand2,
  X,
} from 'lucide-react';
import { AccountMenu } from './components/AccountMenu';
import { ConverterView } from './components/ConverterView';
import { useFirebaseAuth } from './components/FirebaseProvider';
import { HistoryView } from './components/HistoryView';
import { ProcessingRack } from './components/ProcessingRack';
import { RecorderView } from './components/RecorderView';
import { SpectrumAnalyzer } from './components/SpectrumAnalyzer';
import { UploadView } from './components/UploadView';
import { WaveformView } from './components/WaveformView';
import { FIREBASE_CONSOLE_UPGRADE_URL, isQuotaExceededError } from './firebase';
import {
  AudioDiagnostics,
  AudioOutputFormat,
  AudioParams,
  AudioPreset,
  ConversionOptions,
  ExportBitDepth,
  Mp3Bitrate,
  TargetChannels,
  TargetSampleRate,
  TrackMetadata,
} from './types/audio';
import {
  DEFAULT_CONVERSION_OPTIONS,
  convertAudioBuffer,
  encodeWavExtended,
  estimateConvertedSizeBytes,
  getOutputFileName,
  resolveEffectiveChannels,
  resolveEffectiveSampleRate,
  saveBlobToFile,
} from './utils/audioConverter';
import {
  BUILT_IN_PRESETS,
  DEFAULT_PARAMS,
  computeAutoEnhanceParams,
  createDemoAudioBuffer,
  formatBytes,
  formatTime,
  renderEnhancedBuffer,
} from './utils/audioEngine';
import {
  MAX_SAFE_DECODE_BYTES,
  MAX_SAFE_DECODE_DURATION_SEC,
  getFormatLabel,
  probeAudioFileMetadata,
} from './utils/fileProbe';
import { LiveAudioGraph } from './utils/liveAudioGraph';
import {
  WavFileInfo,
  extractWavPeaksStreaming,
  streamProcessWavFile,
  supportsDirectDiskStreaming,
} from './utils/streamingWav';
import {
  HistoryEntry,
  MAX_CLOUD_UPLOAD_BYTES,
  deleteCustomPresetCloud,
  deleteHistoryEntryCloud,
  describeStorageError,
  loadCustomPresetsCloud,
  loadHistoryCloud,
  loadStudioSettingsCloud,
  logHistoryEntryCloud,
  makeSafeDocId,
  sanitizeAudioParams,
  sanitizeConversionOptions,
  saveCustomPresetCloud,
  saveStudioSettingsCloud,
  uploadAudioFileToCloud,
} from './utils/cloudSync';

const CUSTOM_PRESETS_KEY = 'clareza_custom_presets_v1';
const SESSION_KEY = 'clareza_session_v2';
const CONVERTER_OPTS_KEY = 'clareza_converter_opts_v1';

interface SavedSession {
  activeView: 'studio' | 'converter' | 'record' | 'history';
  params: AudioParams;
  activePresetId: string | null;
  exportOptions: ConversionOptions;
}

function loadCustomPresets(): AudioPreset[] {
  try {
    const raw = window.localStorage.getItem(CUSTOM_PRESETS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveCustomPresets(presets: AudioPreset[]) {
  try {
    window.localStorage.setItem(CUSTOM_PRESETS_KEY, JSON.stringify(presets));
  } catch {
    // Ignore quota errors
  }
}

function loadSavedSession(): Partial<SavedSession> {
  try {
    const raw = window.localStorage.getItem(SESSION_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function loadConverterOptions(): ConversionOptions {
  try {
    const raw = window.localStorage.getItem(CONVERTER_OPTS_KEY);
    if (!raw) return DEFAULT_CONVERSION_OPTIONS;
    return sanitizeConversionOptions(JSON.parse(raw));
  } catch {
    return DEFAULT_CONVERSION_OPTIONS;
  }
}

export default function App() {
  const { user, profileReady, authError, clearAuthError, openAuthModal } = useFirebaseAuth();
  const initialSession = useMemo(() => loadSavedSession(), []);

  // Active file stored as a lightweight File/Blob handle (never copied into RAM on upload!)
  const [activeFile, setActiveFile] = useState<File | null>(null);
  const [activeWavInfo, setActiveWavInfo] = useState<WavFileInfo | null>(null);
  const [peaks, setPeaks] = useState<Float32Array | null>(null);
  const [originalDiag, setOriginalDiag] = useState<AudioDiagnostics | null>(null);
  const [track, setTrack] = useState<TrackMetadata | null>(null);
  const [streamingNote, setStreamingNote] = useState<string | null>(null);

  const [params, setParams] = useState<AudioParams>(() =>
    sanitizeAudioParams({
      ...BUILT_IN_PRESETS[0].params,
      ...(initialSession.params ?? {}),
    })
  );
  const [activePresetId, setActivePresetId] = useState<string | null>(
    initialSession.activePresetId !== undefined ? initialSession.activePresetId : BUILT_IN_PRESETS[0].id
  );
  const [customPresets, setCustomPresets] = useState<AudioPreset[]>(() => loadCustomPresets());

  const [activeView, setActiveView] = useState<'studio' | 'converter' | 'record' | 'history'>(
    initialSession.activeView === 'converter'
      ? 'converter'
      : initialSession.activeView === 'record'
        ? 'record'
        : initialSession.activeView === 'history'
          ? 'history'
          : 'studio'
  );

  const [isLoadingFile, setIsLoadingFile] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [syncNotice, setSyncNotice] = useState<string | null>(null);
  const [historyEntries, setHistoryEntries] = useState<HistoryEntry[]>([]);
  const [isLoadingHistory, setIsLoadingHistory] = useState(false);
  const [cloudHydratedUid, setCloudHydratedUid] = useState<string | null>(null);

  const [isPlaying, setIsPlaying] = useState(false);
  const [isEnhancedMode, setIsEnhancedMode] = useState(true);
  const [isLooping, setIsLooping] = useState(false);
  const [isMuted, setIsMuted] = useState(false);
  const [volume, setVolume] = useState(1);
  const [currentTime, setCurrentTime] = useState(0);

  const [exportOpen, setExportOpen] = useState(false);
  const [exportOptions, setExportOptions] = useState<ConversionOptions>(() =>
    sanitizeConversionOptions({
      ...DEFAULT_CONVERSION_OPTIONS,
      ...(initialSession.exportOptions ?? {}),
    })
  );
  const [converterOptions, setConverterOptions] = useState<ConversionOptions>(() =>
    loadConverterOptions()
  );
  const [exportSource, setExportSource] = useState<'enhanced' | 'original'>('enhanced');
  const [exportDestination, setExportDestination] = useState<'local' | 'cloud' | 'both'>('local');
  const [exportProgress, setExportProgress] = useState(0);
  const [exportStatusText, setExportStatusText] = useState<string | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  const [isExporting, setIsExporting] = useState(false);

  const [savingPreset, setSavingPreset] = useState(false);
  const [newPresetName, setNewPresetName] = useState('');

  // Reusable streaming HTMLAudioElement + Web Audio DSP graph (near-zero constant RAM!)
  const audioElRef = useRef<HTMLAudioElement | null>(null);
  const mediaSourceRef = useRef<MediaElementAudioSourceNode | null>(null);
  const objectUrlRef = useRef<string | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const liveGraphRef = useRef<LiveAudioGraph | null>(null);
  const rafRef = useRef<number>(0);
  const loadSeqRef = useRef(0);
  const exportCancelRef = useRef(false);
  const uploadTaskRef = useRef<UploadTask | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const lastSyncedSettingsHashRef = useRef<string>('');

  const diskStreamingSupported = supportsDirectDiskStreaming();

  const reportSyncError = useCallback((err: unknown, fallbackMessage: string) => {
    if (isQuotaExceededError(err)) {
      setSyncError(
        `Limite diário gratuito do Firestore atingido. A cota reinicia à meia-noite (Pacífico). Detalhes: ${FIREBASE_CONSOLE_UPGRADE_URL}`
      );
    } else {
      setSyncError(fallbackMessage);
    }
  }, []);

  const refreshHistory = useCallback(
    async (uid: string) => {
      setIsLoadingHistory(true);
      try {
        const list = await loadHistoryCloud(uid);
        setHistoryEntries(list);
      } catch (err) {
        reportSyncError(err, 'Não foi possível carregar seu histórico da nuvem agora.');
      } finally {
        setIsLoadingHistory(false);
      }
    },
    [reportSyncError]
  );

  // Hydrate cloud settings, presets, and history ONCE when signed-in user profile is ready
  const activeUid = user?.uid ?? null;
  useEffect(() => {
    if (!activeUid || !profileReady) {
      if (!activeUid) {
        setCloudHydratedUid(null);
        setHistoryEntries([]);
        lastSyncedSettingsHashRef.current = '';
      }
      return;
    }

    let cancelled = false;
    setIsLoadingHistory(true);
    setSyncError(null);

    Promise.all([
      loadStudioSettingsCloud(activeUid),
      loadCustomPresetsCloud(activeUid),
      loadHistoryCloud(activeUid),
    ])
      .then(([cloudSettings, cloudPresets, cloudHistory]) => {
        if (cancelled) return;
        if (cloudSettings) {
          setParams(cloudSettings.params);
          setActivePresetId(cloudSettings.activePresetId);
          setExportOptions(cloudSettings.exportOptions);
          setConverterOptions(cloudSettings.converterOptions);
          lastSyncedSettingsHashRef.current = JSON.stringify({
            activePresetId: cloudSettings.activePresetId ?? '',
            params: sanitizeAudioParams(cloudSettings.params),
            exportOptions: sanitizeConversionOptions(cloudSettings.exportOptions),
            converterOptions: sanitizeConversionOptions(cloudSettings.converterOptions),
          });
        } else {
          // Force initial settings save on next user edit, or keep local snapshot until changed
          lastSyncedSettingsHashRef.current = '';
        }

        if (cloudPresets.length > 0) {
          setCustomPresets(cloudPresets);
          saveCustomPresets(cloudPresets);
        }

        setHistoryEntries(cloudHistory);
        setCloudHydratedUid(activeUid);
      })
      .catch((err) => {
        if (cancelled) return;
        reportSyncError(
          err,
          'Não foi possível carregar seus dados salvos na nuvem. Seus ajustes locais seguem ativos.'
        );
        setCloudHydratedUid(activeUid);
      })
      .finally(() => {
        if (!cancelled) setIsLoadingHistory(false);
      });

    return () => {
      cancelled = true;
    };
  }, [activeUid, profileReady, reportSyncError]);

  // Auto-save settings locally (always immediate, low-cost)
  useEffect(() => {
    const timer = window.setTimeout(() => {
      try {
        const payload: SavedSession = {
          activeView,
          params,
          activePresetId,
          exportOptions,
        };
        window.localStorage.setItem(SESSION_KEY, JSON.stringify(payload));
        window.localStorage.setItem(CONVERTER_OPTS_KEY, JSON.stringify(converterOptions));
      } catch {
        // Ignore quota errors
      }
    }, 250);
    return () => window.clearTimeout(timer);
  }, [activeView, params, activePresetId, exportOptions, converterOptions]);

  // Debounced cloud sync for studio/converter settings (>= 1.8s, skips no-op writes, never writes on drag tick)
  useEffect(() => {
    if (!activeUid || !profileReady || cloudHydratedUid !== activeUid) return;

    const normalized = {
      activePresetId: activePresetId ?? '',
      params: sanitizeAudioParams(params),
      exportOptions: sanitizeConversionOptions(exportOptions),
      converterOptions: sanitizeConversionOptions(converterOptions),
    };
    const nextHash = JSON.stringify(normalized);
    if (nextHash === lastSyncedSettingsHashRef.current) return;

    const timer = window.setTimeout(() => {
      void saveStudioSettingsCloud(activeUid, {
        activePresetId: normalized.activePresetId || null,
        params: normalized.params,
        exportOptions: normalized.exportOptions,
        converterOptions: normalized.converterOptions,
      })
        .then(() => {
          lastSyncedSettingsHashRef.current = nextHash;
        })
        .catch((err) => {
          reportSyncError(err, 'Falha ao sincronizar ajustes na nuvem. Eles seguem salvos localmente.');
        });
    }, 1800);

    return () => window.clearTimeout(timer);
  }, [activeUid, profileReady, cloudHydratedUid, activePresetId, params, exportOptions, converterOptions, reportSyncError]);

  const ensureAudioContext = useCallback(() => {
    if (!audioCtxRef.current) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new AudioCtx();
      const graph = new LiveAudioGraph(ctx);
      audioCtxRef.current = ctx;
      liveGraphRef.current = graph;
    }
    if (audioCtxRef.current.state === 'suspended') {
      void audioCtxRef.current.resume().catch(() => {});
    }

    // Wire the single <audio> element once to LiveAudioGraph (Web Audio API rule)
    if (audioElRef.current && !mediaSourceRef.current && liveGraphRef.current) {
      try {
        const src = audioCtxRef.current.createMediaElementSource(audioElRef.current);
        src.connect(liveGraphRef.current.input);
        mediaSourceRef.current = src;
      } catch {
        // Already attached
      }
    }

    return audioCtxRef.current;
  }, []);

  // Sync live DSP parameters instantaneously with zero allocations
  useEffect(() => {
    liveGraphRef.current?.applyParams(params, originalDiag?.peakDb ?? -6);
  }, [params, originalDiag]);

  useEffect(() => {
    liveGraphRef.current?.setBypass(!isEnhancedMode);
  }, [isEnhancedMode]);

  useEffect(() => {
    liveGraphRef.current?.setVolume(volume, isMuted);
  }, [isMuted, volume]);

  useEffect(() => {
    if (audioElRef.current) {
      audioElRef.current.loop = isLooping;
    }
  }, [isLooping]);

  // Smooth playhead animation synced directly to native streaming <audio> clock
  useEffect(() => {
    if (!isPlaying) {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      return;
    }
    const tick = () => {
      if (audioElRef.current) {
        setCurrentTime(audioElRef.current.currentTime || 0);
      }
      rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);
    return () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
    };
  }, [isPlaying]);

  // Cleanup URLs & audio context on unmount
  useEffect(() => {
    return () => {
      loadSeqRef.current++;
      exportCancelRef.current = true;
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      if (objectUrlRef.current) {
        URL.revokeObjectURL(objectUrlRef.current);
        objectUrlRef.current = null;
      }
      if (audioCtxRef.current && audioCtxRef.current.state !== 'closed') {
        void audioCtxRef.current.close().catch(() => {});
      }
    };
  }, []);

  /**
   * Streams ANY audio file (3 MB song, 500 MB FLAC, or 100 GB WAV/RF64) via <audio> blob URL.
   * ZERO file.arrayBuffer()! ZERO decodeAudioData() on upload! Constant ~15 MB RAM!
   */
  const openFileStreaming = useCallback(
    async (
      file: File,
      sourceType: TrackMetadata['sourceType'] = 'upload',
      presetOverride?: AudioPreset
    ) => {
      const seq = ++loadSeqRef.current;
      setIsLoadingFile(true);
      setLoadError(null);

      try {
        const el = audioElRef.current;
        if (el) {
          el.pause();
          el.currentTime = 0;
        }
        setIsPlaying(false);
        setCurrentTime(0);

        if (objectUrlRef.current) {
          URL.revokeObjectURL(objectUrlRef.current);
          objectUrlRef.current = null;
        }

        const nextUrl = URL.createObjectURL(file);
        objectUrlRef.current = nextUrl;

        if (el) {
          el.src = nextUrl;
          el.loop = isLooping;
          el.load();
        }

        const meta = await probeAudioFileMetadata(file, file.name);
        if (seq !== loadSeqRef.current) return;

        const trackMeta: TrackMetadata = {
          name: file.name,
          sizeBytes: file.size,
          formatLabel: meta.formatLabel,
          duration: meta.duration,
          sampleRate: meta.sampleRate,
          channels: meta.channels,
          sourceType,
        };

        setActiveFile(file);
        setActiveWavInfo(meta.wavInfo);
        setTrack(trackMeta);
        setPeaks(null);
        setOriginalDiag(null);
        setIsEnhancedMode(true);
        setActiveView('studio');

        if (presetOverride) {
          setParams({ ...presetOverride.params });
          setActivePresetId(presetOverride.id);
        }

        if (meta.wavInfo) {
          setStreamingNote(
            meta.wavInfo.isRf64
              ? 'Streaming RF64 (suporta > 4 GB)'
              : 'Modo streaming (baixo uso de memória)'
          );
          // Read only ~220 tiny 4 KB slices across ANY size WAV/RF64 file (< 1 MB total RAM!)
          const res = await extractWavPeaksStreaming(file, meta.wavInfo, 220);
          if (seq !== loadSeqRef.current) return;
          setPeaks(res.peaks);
          setOriginalDiag({
            peakDb: res.peakDb,
            rmsDb: res.rmsDb,
            crestDb: Math.max(0, res.peakDb - res.rmsDb),
            noiseFloorDb: -54,
            lowRatio: 35,
            midRatio: 45,
            highRatio: 20,
            duration: meta.duration,
            sampleRate: meta.sampleRate,
            channels: meta.channels,
            clippingSamples: res.peakDb > -0.2 ? 1 : 0,
            recommendation:
              res.peakDb < -6
                ? 'Volume médio baixo detectado. Ajuste em tempo real ou use o perfil Música e Master.'
                : 'Pronto em modo streaming. Todos os controles atuam ao vivo sem consumir memória extra.',
          });
        } else {
          // Compressed file (MP3/M4A/OGG/FLAC/WebM): zero-RAM streaming mode!
          setStreamingNote('Modo streaming (economia de memória)');
          setOriginalDiag({
            peakDb: -1.5,
            rmsDb: -14,
            crestDb: 12.5,
            noiseFloorDb: -60,
            lowRatio: 35,
            midRatio: 45,
            highRatio: 20,
            duration: meta.duration,
            sampleRate: meta.sampleRate,
            channels: meta.channels,
            clippingSamples: 0,
            recommendation:
              'Áudio carregado em streaming direto para evitar travamentos em músicas e arquivos grandes. Use EQ, compressor e comparação A/B em tempo real.',
          });
        }
      } catch {
        setLoadError('Não foi possível abrir este arquivo de áudio.');
      } finally {
        if (seq === loadSeqRef.current) {
          setIsLoadingFile(false);
        }
      }
    },
    [isLooping]
  );

  const handleFileSelected = useCallback(
    (file: File) => {
      void openFileStreaming(file, 'upload');
    },
    [openFileStreaming]
  );

  const handleRecordingReady = useCallback(
    (blob: Blob) => {
      const recFile = new File([blob], 'gravacao_microfone.webm', {
        type: blob.type || 'audio/webm',
      });
      void openFileStreaming(recFile, 'recording', BUILT_IN_PRESETS[0]);
    },
    [openFileStreaming]
  );

  const handleLoadDemo = useCallback(() => {
    const ctx = ensureAudioContext();
    const demoBuf = createDemoAudioBuffer(ctx);
    const wavBlob = encodeWavExtended(demoBuf, 16);
    const demoFile = new File([wavBlob], 'exemplo_voz_com_ruido.wav', { type: 'audio/wav' });
    void openFileStreaming(demoFile, 'demo', {
      ...BUILT_IN_PRESETS[0],
      params: {
        ...BUILT_IN_PRESETS[0].params,
        noiseReduction: 55,
        humFilterFreq: 60,
        highPassFreq: 90,
      },
    });
  }, [ensureAudioContext, openFileStreaming]);

  const handlePlayPause = async () => {
    const el = audioElRef.current;
    if (!el || !activeFile) return;

    ensureAudioContext();
    liveGraphRef.current?.setVolume(volume, isMuted);
    liveGraphRef.current?.setBypass(!isEnhancedMode);
    liveGraphRef.current?.applyParams(params, originalDiag?.peakDb ?? -6);

    if (el.paused) {
      try {
        await el.play();
        setIsPlaying(true);
      } catch (err) {
        console.error('Erro ao reproduzir:', err);
        setLoadError('Não foi possível iniciar a reprodução. Verifique se o formato é suportado pelo navegador.');
      }
    } else {
      el.pause();
      setIsPlaying(false);
    }
  };

  const handleToggleMode = (enhanced: boolean) => {
    setIsEnhancedMode(enhanced);
    liveGraphRef.current?.setBypass(!enhanced);
  };

  const handleSeek = (sec: number) => {
    const el = audioElRef.current;
    if (!el || !track) return;
    const clamped = Math.max(0, Math.min(track.duration || sec, sec));
    el.currentTime = clamped;
    setCurrentTime(clamped);
  };

  // Keyboard shortcuts: Space = Play/Pause, C = toggle Original/Melhorado
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return;
      if (activeView !== 'studio' || !activeFile || exportOpen) return;

      if (e.code === 'Space') {
        e.preventDefault();
        void handlePlayPause();
      } else if (e.key.toLowerCase() === 'c' && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        handleToggleMode(!isEnhancedMode);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  const handleParamChange = (patch: Partial<AudioParams>) => {
    setParams((prev) => ({ ...prev, ...patch }));
    setActivePresetId(null);
  };

  const handleAutoEnhance = () => {
    if (!originalDiag) return;
    // Pick gentle musical enhancement for streamed music/large files without triggering heavy FFT noise floor guessing
    if (activeFile && activeFile.size > MAX_SAFE_DECODE_BYTES) {
      setParams({ ...BUILT_IN_PRESETS[2].params });
      setActivePresetId(BUILT_IN_PRESETS[2].id);
    } else {
      setParams(computeAutoEnhanceParams(originalDiag));
      setActivePresetId('auto');
    }
    setIsEnhancedMode(true);
  };

  const handleReset = () => {
    setParams({ ...DEFAULT_PARAMS });
    setActivePresetId(null);
  };

  const handleApplyPreset = (preset: AudioPreset) => {
    setParams({ ...preset.params });
    setActivePresetId(preset.id);
    setIsEnhancedMode(true);
  };

  const handleSaveCustomPreset = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newPresetName.trim().slice(0, 32);
    if (!trimmed) return;
    const basePreset: AudioPreset = {
      id: makeSafeDocId('custom'),
      name: trimmed,
      description: activeUid && profileReady
        ? 'Perfil personalizado salvo na nuvem.'
        : 'Perfil personalizado salvo neste navegador.',
      isCustom: true,
      params: sanitizeAudioParams(params),
    };

    const updated = [...customPresets, basePreset];
    setCustomPresets(updated);
    saveCustomPresets(updated);
    setActivePresetId(basePreset.id);
    setNewPresetName('');
    setSavingPreset(false);

    if (activeUid && profileReady) {
      try {
        await saveCustomPresetCloud(activeUid, basePreset);
      } catch (err) {
        reportSyncError(err, 'Perfil salvo localmente, mas não foi possível enviar para a nuvem.');
      }
    }
  };

  const handleDeleteCustomPreset = async (id: string) => {
    const updated = customPresets.filter((p) => p.id !== id);
    setCustomPresets(updated);
    saveCustomPresets(updated);
    if (activePresetId === id) setActivePresetId(null);

    if (activeUid && profileReady) {
      try {
        await deleteCustomPresetCloud(activeUid, id);
      } catch (err) {
        reportSyncError(err, 'Não foi possível remover o perfil da nuvem.');
      }
    }
  };

  const handleLogHistory = useCallback(
    async (
      entry: Omit<HistoryEntry, 'id' | 'createdAtMs'>,
      explicitEntryId?: string
    ): Promise<void> => {
      if (!activeUid || !profileReady) return;
      try {
        const saved = await logHistoryEntryCloud(activeUid, entry, explicitEntryId);
        setHistoryEntries((prev) => [saved, ...prev.filter((i) => i.id !== saved.id)].slice(0, 30));
      } catch (err) {
        reportSyncError(err, 'Não foi possível registrar no histórico da nuvem.');
      }
    },
    [activeUid, profileReady, reportSyncError]
  );

  const handleDeleteHistory = async (entry: HistoryEntry) => {
    setHistoryEntries((prev) => prev.filter((item) => item.id !== entry.id));
    if (activeUid && profileReady) {
      try {
        await deleteHistoryEntryCloud(activeUid, entry.id, entry.storagePath);
      } catch (err) {
        reportSyncError(err, 'Não foi possível remover este item do histórico.');
      }
    }
  };

  const isLargeFile =
    !!activeFile &&
    !!track &&
    (activeFile.size > MAX_SAFE_DECODE_BYTES || track.duration > MAX_SAFE_DECODE_DURATION_SEC);

  const canStreamExportWav =
    !!activeWavInfo &&
    exportOptions.format === 'wav' &&
    (exportOptions.sampleRate === 'original' || exportOptions.sampleRate === activeWavInfo.sampleRate);

  const handleExportConverted = async () => {
    if (!activeFile || !track) return;
    const wantsLocal = exportDestination === 'local' || exportDestination === 'both';
    const wantsCloud = exportDestination === 'cloud' || exportDestination === 'both';

    if (wantsCloud && (!activeUid || !profileReady)) {
      if (!user) {
        setExportError('Entre ou crie uma conta para enviar arquivos para a nuvem.');
        openAuthModal('login');
      } else {
        setExportError('Confirme seu e-mail pelo link enviado para liberar uploads na nuvem.');
      }
      return;
    }

    exportCancelRef.current = false;
    uploadTaskRef.current = null;
    setIsExporting(true);
    setExportError(null);
    setSyncNotice(null);
    setExportProgress(1);

    const suffix = exportSource === 'enhanced' ? '_melhorado' : '_convertido';
    const activePresetLabel =
      activePresetId === 'auto'
        ? 'Ajuste automático'
        : allPresets.find((p) => p.id === activePresetId)?.name ?? '';

    const finalizeOutput = async (
      blob: Blob | undefined,
      outName: string,
      outFormat: AudioOutputFormat
    ) => {
      let savedLocally = false;
      if (wantsLocal && blob) {
        setExportStatusText('Abrindo janela para salvar…');
        const res = await saveBlobToFile(blob, outName, outFormat);
        savedLocally = res === 'saved';
      } else if (wantsLocal && !blob) {
        savedLocally = true;
      }

      if (wantsCloud && blob && activeUid && profileReady && !exportCancelRef.current) {
        const entryId = makeSafeDocId('hist');
        setExportStatusText('Enviando arquivo para a nuvem…');
        const uploaded = await uploadAudioFileToCloud(activeUid, entryId, blob, outName, {
          onTaskCreated: (task) => {
            uploadTaskRef.current = task;
          },
          onProgress: (pct) => {
            setExportProgress(pct);
            setExportStatusText(`Upload para a nuvem: ${pct}%`);
          },
        });
        await handleLogHistory(
          {
            kind: exportSource === 'enhanced' ? 'enhance' : 'convert',
            sourceName: track.name,
            outputName: outName,
            sourceFormat: track.formatLabel,
            outputFormat: outFormat,
            sourceSizeBytes: track.sizeBytes,
            outputSizeBytes: uploaded.sizeBytes,
            durationSec: track.duration,
            presetName: exportSource === 'enhanced' ? activePresetLabel : '',
            storagePath: uploaded.storagePath,
            downloadUrl: uploaded.downloadUrl,
          },
          entryId
        );
        setSyncNotice(
          savedLocally
            ? `"${outName}" foi salvo no computador e enviado para a nuvem.`
            : `"${outName}" foi enviado para a nuvem.`
        );
      } else if (!exportCancelRef.current) {
        void handleLogHistory({
          kind: exportSource === 'enhanced' ? 'enhance' : 'convert',
          sourceName: track.name,
          outputName: outName,
          sourceFormat: track.formatLabel,
          outputFormat: outFormat,
          sourceSizeBytes: track.sizeBytes,
          ...(blob ? { outputSizeBytes: blob.size } : {}),
          durationSec: track.duration,
          presetName: exportSource === 'enhanced' ? activePresetLabel : '',
        });
      }

      if (!exportCancelRef.current) {
        setExportOpen(false);
      }
    };

    try {
      // PATH 1: Constant-memory 2 MB streaming WAV/RF64 DSP export (works up to 100 GB!)
      if (activeWavInfo && (isLargeFile || (canStreamExportWav && activeFile.size > 20 * 1024 * 1024))) {
        if (exportOptions.format !== 'wav') {
          setExportError(
            'Para arquivos gigantes, escolha formato WAV (com taxa Original) para salvar em streaming direto no disco sem travar o navegador.'
          );
          return;
        }
        if (wantsCloud && activeFile.size > MAX_CLOUD_UPLOAD_BYTES) {
          setExportError(
            `O upload direto na nuvem suporta arquivos de até 1 GB. Escolha "Computador" para salvar "${track.name}" (${formatBytes(activeFile.size)}) em streaming.`
          );
          return;
        }

        setExportStatusText(
          wantsCloud
            ? 'Preparando WAV para salvar e enviar…'
            : 'Processando em streaming direto para o disco…'
        );
        const outChannels = resolveEffectiveChannels(activeWavInfo.channels, exportOptions.channels) as 1 | 2;
        const result = await streamProcessWavFile(activeFile, activeWavInfo, {
          params: exportSource === 'enhanced' ? params : null,
          outBitDepth: exportOptions.wavBitDepth,
          outChannels,
          peakDbEstimate: originalDiag?.peakDb ?? -6,
          saveDirectlyToDisk: !wantsCloud && diskStreamingSupported,
          shouldCancel: () => exportCancelRef.current,
          onProgress: (pct, doneBytes, totalBytes) => {
            setExportProgress(wantsCloud ? Math.round(pct * 0.5) : pct);
            setExportStatusText(`${formatBytes(doneBytes)} / ${formatBytes(totalBytes)}`);
          },
        });
        if (!exportCancelRef.current) {
          const outName = getOutputFileName(track.name, 'wav', suffix);
          await finalizeOutput(result.blob, outName, 'wav');
        }
        return;
      }

      // Guard against browser RAM crash on huge compressed files
      if (isLargeFile) {
        setExportError(
          `Este arquivo (${formatBytes(activeFile.size)}) excede o limite seguro de decodificação em memória do navegador (${formatBytes(MAX_SAFE_DECODE_BYTES)} / 10 min) para conversão em ${exportOptions.format.toUpperCase()}. Você pode continuar ouvindo e ajustando em tempo real normalmente.`
        );
        return;
      }

      // PATH 2: Standard offline mastering & MP3/WAV/AIFF export for normal songs/clips
      setExportStatusText('Decodificando para exportação final…');
      const ctx = ensureAudioContext();
      const arr = await activeFile.arrayBuffer();
      const decoded = await ctx.decodeAudioData(arr);

      let workingBuffer = decoded;
      if (exportSource === 'enhanced') {
        setExportStatusText('Aplicando melhoria e filtros…');
        workingBuffer = await renderEnhancedBuffer(decoded, params, null, (p) => {
          setExportProgress(Math.round(p * (wantsCloud ? 0.25 : 0.45)));
        });
      }

      setExportStatusText(`Codificando ${exportOptions.format.toUpperCase()}…`);
      const blob = await convertAudioBuffer(workingBuffer, exportOptions, (pct) => {
        const base = exportSource === 'enhanced' ? (wantsCloud ? 25 : 45) : 5;
        const span = wantsCloud ? 30 : exportSource === 'enhanced' ? 55 : 95;
        setExportProgress(Math.min(100, base + Math.round((pct / 100) * span)));
      });

      if (exportCancelRef.current) return;
      const outName = getOutputFileName(track.name, exportOptions.format, suffix);
      await finalizeOutput(blob, outName, exportOptions.format);
    } catch (err) {
      console.error('Erro ao exportar:', err);
      const isStorageErr =
        typeof (err as { code?: string })?.code === 'string' &&
        (err as { code: string }).code.startsWith('storage/');
      setExportError(
        isStorageErr || (err instanceof Error && err.message.includes('1 GB'))
          ? describeStorageError(err)
          : 'Não foi possível concluir a exportação. Se for um arquivo muito grande, salve em WAV ou feche outras abas para liberar memória.'
      );
    } finally {
      uploadTaskRef.current = null;
      setIsExporting(false);
      setExportProgress(0);
      setExportStatusText(null);
    }
  };

  const handleSwitchView = (view: 'studio' | 'converter' | 'record' | 'history') => {
    if (view !== 'studio' && audioElRef.current && !audioElRef.current.paused) {
      audioElRef.current.pause();
      setIsPlaying(false);
    }
    setActiveView(view);
  };

  const handleCloseTrack = () => {
    loadSeqRef.current++;
    if (audioElRef.current) {
      audioElRef.current.pause();
      audioElRef.current.removeAttribute('src');
      audioElRef.current.load();
    }
    if (objectUrlRef.current) {
      URL.revokeObjectURL(objectUrlRef.current);
      objectUrlRef.current = null;
    }
    setIsPlaying(false);
    setActiveFile(null);
    setActiveWavInfo(null);
    setPeaks(null);
    setOriginalDiag(null);
    setTrack(null);
    setStreamingNote(null);
    setCurrentTime(0);
    setActiveView('studio');
  };

  const allPresets = useMemo(() => [...BUILT_IN_PRESETS, ...customPresets], [customPresets]);
  const estimatedSize = track && track.duration > 0
    ? estimateConvertedSizeBytes(track.duration, track.sampleRate, track.channels, exportOptions)
    : 0;
  const exportEffectiveRate = track
    ? resolveEffectiveSampleRate(track.sampleRate, exportOptions.sampleRate, exportOptions.format)
    : 44100;
  const exportEffectiveChannels = track
    ? resolveEffectiveChannels(track.channels, exportOptions.channels)
    : 2;

  const previewGainDb = useMemo(() => {
    if (!originalDiag) return 0;
    let g = params.outputEnabled ? params.outputGain + params.makeupGain : 0;
    if (params.outputEnabled && params.normalizeEnabled) {
      g += Math.max(-6, Math.min(14, params.normalizeTarget - originalDiag.peakDb));
    }
    return g;
  }, [
    originalDiag,
    params.outputEnabled,
    params.outputGain,
    params.makeupGain,
    params.normalizeEnabled,
    params.normalizeTarget,
  ]);

  return (
    <div className="min-h-screen bg-[#0E1014] text-[#ECEEF2] flex flex-col">
      {/* Persistent streaming audio element (zero RAM buffer duplication, supports 100 GB files!) */}
      <audio
        ref={audioElRef}
        preload="auto"
        playsInline
        className="hidden"
        onLoadedMetadata={(e) => {
          const d = e.currentTarget.duration;
          if (Number.isFinite(d) && d > 0) {
            setTrack((prev) => (prev && prev.duration === 0 ? { ...prev, duration: d } : prev));
          }
        }}
        onEnded={() => {
          if (!isLooping) {
            setIsPlaying(false);
            setCurrentTime(0);
          }
        }}
        onPause={() => setIsPlaying(false)}
        onPlay={() => setIsPlaying(true)}
        onError={() => {
          if (activeFile) {
            setIsPlaying(false);
            setLoadError('Formato de áudio não suportado para reprodução neste navegador.');
          }
        }}
      />

      <input
        ref={fileInputRef}
        type="file"
        accept="audio/*,.wav,.mp3,.m4a,.ogg,.flac,.webm,.aac,.aiff"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) handleFileSelected(f);
          e.target.value = '';
        }}
      />

      {/* 3-Zone Top Bar Contract */}
      <header className="sticky top-0 z-30 border-b border-[#1E222B] bg-[#0E1014]/92 backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-[1280px] items-center justify-between gap-8 px-6 lg:px-10">
          <button
            type="button"
            onClick={handleCloseTrack}
            className="font-display text-lg font-bold tracking-tight text-[#ECEEF2] whitespace-nowrap shrink-0 hover:text-[#E59A34] transition-colors"
          >
            Clareza
          </button>

          <nav className="flex items-center gap-6 text-sm font-medium text-[#9AA1B2]">
            <button
              type="button"
              onClick={() => handleSwitchView('studio')}
              className={`transition-colors whitespace-nowrap shrink-0 ${
                activeView === 'studio'
                  ? 'text-[#ECEEF2] underline underline-offset-8 decoration-[#E59A34]'
                  : 'hover:text-[#ECEEF2]'
              }`}
            >
              Melhorar
            </button>
            <button
              type="button"
              onClick={() => handleSwitchView('converter')}
              className={`transition-colors whitespace-nowrap shrink-0 ${
                activeView === 'converter'
                  ? 'text-[#ECEEF2] underline underline-offset-8 decoration-[#E59A34]'
                  : 'hover:text-[#ECEEF2]'
              }`}
            >
              Converter
            </button>
            <button
              type="button"
              onClick={() => handleSwitchView('record')}
              className={`transition-colors whitespace-nowrap shrink-0 ${
                activeView === 'record'
                  ? 'text-[#ECEEF2] underline underline-offset-8 decoration-[#E59A34]'
                  : 'hover:text-[#ECEEF2]'
              }`}
            >
              Gravar
            </button>
            <button
              type="button"
              onClick={() => handleSwitchView('history')}
              className={`transition-colors whitespace-nowrap shrink-0 ${
                activeView === 'history'
                  ? 'text-[#ECEEF2] underline underline-offset-8 decoration-[#E59A34]'
                  : 'hover:text-[#ECEEF2]'
              }`}
            >
              Histórico
            </button>
            {activeView === 'studio' && track ? (
              <button
                type="button"
                onClick={handleAutoEnhance}
                className="hidden lg:inline-block hover:text-[#ECEEF2] transition-colors whitespace-nowrap shrink-0"
              >
                Ajuste automático
              </button>
            ) : activeView === 'studio' ? (
              <button
                type="button"
                onClick={handleLoadDemo}
                className="hidden lg:inline-block hover:text-[#ECEEF2] transition-colors whitespace-nowrap shrink-0"
              >
                Ouvir exemplo
              </button>
            ) : null}
          </nav>

          <div className="flex items-center gap-3 shrink-0">
            <AccountMenu onOpenHistory={() => handleSwitchView('history')} />
            {activeView === 'studio' && track ? (
              <button
                type="button"
                onClick={() => {
                  setExportError(null);
                  setExportStatusText(null);
                  setExportSource(isEnhancedMode ? 'enhanced' : 'original');
                  setExportOpen(true);
                }}
                className="inline-flex items-center gap-2 whitespace-nowrap shrink-0 rounded-lg bg-[#E59A34] px-4 py-2 text-xs font-semibold text-[#0E1014] transition-colors hover:bg-[#F0AB4C]"
              >
                <Download className="h-3.5 w-3.5" />
                Exportar
              </button>
            ) : (
              <button
                type="button"
                onClick={() => {
                  handleSwitchView('studio');
                  fileInputRef.current?.click();
                }}
                className="whitespace-nowrap shrink-0 rounded-lg bg-[#E59A34] px-4 py-2 text-xs font-semibold text-[#0E1014] transition-colors hover:bg-[#F0AB4C]"
              >
                Selecionar áudio
              </button>
            )}
          </div>
        </div>
      </header>

      {(authError || syncError) && (
        <div
          role="alert"
          className="mx-auto mt-4 flex w-full max-w-[1280px] items-center justify-between gap-4 px-6 lg:px-10"
        >
          <p className="flex-1 rounded-lg border border-[#E06D53]/40 bg-[#E06D53]/10 px-4 py-2.5 text-xs text-[#F5B0A1] break-words">
            {authError || syncError}
          </p>
          <button
            type="button"
            onClick={() => {
              clearAuthError();
              setSyncError(null);
            }}
            aria-label="Fechar aviso"
            className="text-[#9AA1B2] hover:text-[#ECEEF2]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {syncNotice && (
        <div
          role="status"
          className="mx-auto mt-4 flex w-full max-w-[1280px] items-center justify-between gap-4 px-6 lg:px-10"
        >
          <div className="flex flex-1 flex-wrap items-center justify-between gap-3 rounded-lg border border-[#4EB89A]/40 bg-[#4EB89A]/10 px-4 py-2.5 text-xs text-[#9CE2CE]">
            <span className="inline-flex items-center gap-2">
              <Check className="h-3.5 w-3.5 shrink-0" />
              {syncNotice}
            </span>
            <button
              type="button"
              onClick={() => {
                setSyncNotice(null);
                handleSwitchView('history');
              }}
              className="font-semibold text-[#ECEEF2] underline underline-offset-4 hover:text-[#4EB89A]"
            >
              Ver no Histórico
            </button>
          </div>
          <button
            type="button"
            onClick={() => setSyncNotice(null)}
            aria-label="Fechar confirmação"
            className="text-[#9AA1B2] hover:text-[#ECEEF2]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      <main className="flex-1">
        {activeView === 'history' ? (
          <HistoryView
            entries={historyEntries}
            isLoading={isLoadingHistory}
            onRefresh={() => {
              if (activeUid) void refreshHistory(activeUid);
            }}
            onDelete={(entry) => void handleDeleteHistory(entry)}
            onUploadedEntry={(entry, explicitId) => handleLogHistory(entry, explicitId)}
          />
        ) : activeView === 'converter' ? (
          <ConverterView
            ensureAudioContext={ensureAudioContext}
            onOpenInStudio={(file) => void openFileStreaming(file, 'upload')}
            options={converterOptions}
            onOptionsChange={setConverterOptions}
            onConversionComplete={(info) => {
              void handleLogHistory({
                kind: 'convert',
                ...info,
                presetName: '',
              });
            }}
            onCloudUploadComplete={(entry, explicitId) => handleLogHistory(entry, explicitId)}
          />
        ) : activeView === 'record' ? (
          <RecorderView
            params={params}
            activePresetId={activePresetId}
            allPresets={allPresets}
            onParamsChange={handleParamChange}
            onApplyPreset={handleApplyPreset}
            onResetParams={handleReset}
            onOpenInStudio={(file) => void openFileStreaming(file, 'upload')}
            onCloudUploadComplete={(entry, explicitId) => handleLogHistory(entry, explicitId)}
          />
        ) : !track || !activeFile ? (
          <UploadView
            onFileSelected={handleFileSelected}
            onRecordingReady={handleRecordingReady}
            onOpenRecorder={() => handleSwitchView('record')}
            onLoadDemo={handleLoadDemo}
            isLoading={isLoadingFile}
            errorMessage={loadError}
          />
        ) : (
          <div className="mx-auto flex w-full max-w-[1280px] flex-col gap-8 px-6 py-7 lg:px-10">
            {loadError && (
              <p role="alert" className="rounded-lg border border-[#E06D53]/40 bg-[#E06D53]/10 px-4 py-3 text-sm text-[#F5B0A1]">
                {loadError}
              </p>
            )}

            {/* File title + metadata + Transport / A-B Controls */}
            <div className="flex flex-col gap-5 border-b border-[#252A35] pb-6 lg:flex-row lg:items-center lg:justify-between">
              <div className="min-w-0">
                <h1 className="truncate font-display text-2xl font-semibold tracking-tight text-[#ECEEF2]">
                  {track.name}
                </h1>
                <div className="mt-1 flex flex-wrap items-center gap-2 text-[12px] text-[#9AA1B2]">
                  <span className="font-mono tabular-nums">{track.formatLabel}</span>
                  <span aria-hidden="true" className="text-[#3A4150]">·</span>
                  <span className="font-mono tabular-nums">
                    {track.duration > 0 ? formatTime(track.duration) : '—'}
                  </span>
                  <span aria-hidden="true" className="text-[#3A4150]">·</span>
                  <span className="font-mono tabular-nums">{(track.sampleRate / 1000).toFixed(1)} kHz</span>
                  <span aria-hidden="true" className="text-[#3A4150]">·</span>
                  <span>{track.channels > 1 ? 'Estéreo' : 'Mono'}</span>
                  <span aria-hidden="true" className="text-[#3A4150]">·</span>
                  <span className="font-mono tabular-nums">{formatBytes(track.sizeBytes)}</span>
                </div>
              </div>

              {/* Transport bar */}
              <div className="flex flex-wrap items-center gap-3 shrink-0">
                <button
                  type="button"
                  onClick={() => handleSeek(0)}
                  aria-label="Voltar ao início"
                  className="flex h-10 w-10 items-center justify-center rounded-lg border border-[#252A35] bg-[#15181F] text-[#9AA1B2] transition-colors hover:border-[#3A4150] hover:text-[#ECEEF2]"
                >
                  <SkipBack className="h-4 w-4" />
                </button>

                <button
                  type="button"
                  onClick={() => void handlePlayPause()}
                  className="inline-flex h-10 items-center gap-2 whitespace-nowrap rounded-lg bg-[#ECEEF2] px-4 text-sm font-semibold text-[#0E1014] transition-colors hover:bg-white"
                >
                  {isPlaying ? <Pause className="h-4 w-4 fill-current" /> : <Play className="h-4 w-4 fill-current" />}
                  {isPlaying ? 'Pausar' : 'Ouvir'}
                </button>

                <div
                  role="group"
                  aria-label="Comparação Original e Melhorado"
                  className="flex items-center gap-1 rounded-lg border border-[#252A35] bg-[#15181F] p-1"
                >
                  <button
                    type="button"
                    onClick={() => handleToggleMode(false)}
                    className={`whitespace-nowrap rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                      !isEnhancedMode
                        ? 'bg-[#2A303D] text-[#ECEEF2]'
                        : 'text-[#9AA1B2] hover:text-[#ECEEF2]'
                    }`}
                  >
                    Original
                  </button>
                  <button
                    type="button"
                    onClick={() => handleToggleMode(true)}
                    className={`whitespace-nowrap rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                      isEnhancedMode
                        ? 'bg-[#E59A34] text-[#0E1014]'
                        : 'text-[#9AA1B2] hover:text-[#ECEEF2]'
                    }`}
                  >
                    Melhorado
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => setIsLooping((v) => !v)}
                  aria-pressed={isLooping}
                  aria-label="Repetir áudio"
                  title="Repetir em loop"
                  className={`flex h-10 w-10 items-center justify-center rounded-lg border transition-colors ${
                    isLooping
                      ? 'border-[#E59A34]/50 bg-[#E59A34]/12 text-[#E59A34]'
                      : 'border-[#252A35] bg-[#15181F] text-[#9AA1B2] hover:text-[#ECEEF2]'
                  }`}
                >
                  <Repeat className="h-4 w-4" />
                </button>

                <div className="hidden sm:flex items-center gap-2 pl-1">
                  <button
                    type="button"
                    onClick={() => setIsMuted(!isMuted)}
                    aria-label={isMuted ? 'Ativar som' : 'Silenciar'}
                    className="text-[#9AA1B2] hover:text-[#ECEEF2] transition-colors"
                  >
                    {isMuted || volume === 0 ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
                  </button>
                  <input
                    type="range"
                    aria-label="Volume de monitoração"
                    className="studio-slider w-20"
                    min={0}
                    max={1}
                    step={0.02}
                    value={isMuted ? 0 : volume}
                    onChange={(e) => {
                      const v = parseFloat(e.target.value);
                      setVolume(v);
                      if (v > 0 && isMuted) setIsMuted(false);
                    }}
                  />
                </div>
              </div>
            </div>

            {/* Streaming Waveform / Timeline + Live Spectrum & Meters */}
            <section className="flex flex-col gap-6">
              <WaveformView
                peaks={peaks}
                previewGainDb={previewGainDb}
                compressionRatio={params.dynamicsEnabled ? params.compRatio : 1}
                currentTime={currentTime}
                duration={track.duration}
                isEnhancedActive={isEnhancedMode}
                streamingNote={streamingNote}
                onSeek={handleSeek}
              />

              <SpectrumAnalyzer
                analyserLeft={liveGraphRef.current?.analyserLeft ?? null}
                analyserRight={liveGraphRef.current?.analyserRight ?? null}
                sampleRate={track.sampleRate}
                params={params}
                isPlaying={isPlaying}
                isEnhancedActive={isEnhancedMode}
              />
            </section>

            {/* Measured Signal / Streaming Status Strip */}
            {originalDiag && (
              <section
                aria-label="Resumo do áudio"
                className="flex flex-col gap-5 border-y border-[#252A35] py-5 lg:flex-row lg:items-center lg:justify-between"
              >
                <div className="grid grid-cols-2 gap-x-8 gap-y-4 sm:grid-cols-4">
                  <div>
                    <div className="text-[11px] text-[#697082]">Modo de leitura</div>
                    <div className="mt-0.5 font-mono text-[14px] font-medium text-[#4EB89A]">
                      Streaming
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-[#697082]">Tamanho</div>
                    <div className="mt-0.5 font-mono text-[15px] font-medium tabular-nums text-[#ECEEF2]">
                      {formatBytes(track.sizeBytes)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-[#697082]">Pico estimado</div>
                    <div className="mt-0.5 font-mono text-[15px] font-medium tabular-nums text-[#ECEEF2]">
                      {activeWavInfo ? `${originalDiag.peakDb.toFixed(1)} dBFS` : 'Ao vivo'}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-[#697082]">Exportação streaming</div>
                    <div className="mt-0.5 font-mono text-[14px] font-medium text-[#ECEEF2]">
                      {activeWavInfo ? 'WAV / RF64' : 'Até 10 min'}
                    </div>
                  </div>
                </div>

                <div className="flex flex-col gap-3 sm:flex-row sm:items-center lg:max-w-[440px]">
                  <p className="text-[12px] leading-relaxed text-[#9AA1B2]">
                    {originalDiag.recommendation}
                  </p>
                  <button
                    type="button"
                    onClick={handleAutoEnhance}
                    className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border px-3.5 py-2 text-xs font-medium transition-colors ${
                      activePresetId === 'auto'
                        ? 'border-[#E59A34]/60 bg-[#E59A34]/15 text-[#E59A34]'
                        : 'border-[#2E3442] bg-[#15181F] text-[#ECEEF2] hover:border-[#E59A34]/50 hover:text-[#E59A34]'
                    }`}
                  >
                    <Wand2 className="h-3.5 w-3.5" />
                    Ajuste automático
                  </button>
                </div>
              </section>
            )}

            {/* Presets Strip */}
            <section aria-label="Perfis de melhoria" className="flex flex-col gap-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 className="font-display text-base font-semibold text-[#ECEEF2]">Perfis prontos</h2>
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => setSavingPreset((v) => !v)}
                    className="inline-flex items-center gap-1.5 whitespace-nowrap text-xs font-medium text-[#9AA1B2] transition-colors hover:text-[#ECEEF2]"
                  >
                    <BookmarkPlus className="h-3.5 w-3.5" />
                    Salvar ajuste atual
                  </button>
                  <button
                    type="button"
                    onClick={handleReset}
                    className="inline-flex items-center gap-1.5 whitespace-nowrap text-xs font-medium text-[#9AA1B2] transition-colors hover:text-[#ECEEF2]"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    Zerar tudo
                  </button>
                </div>
              </div>

              {savingPreset && (
                <form onSubmit={handleSaveCustomPreset} className="flex flex-wrap items-center gap-2 pt-1">
                  <input
                    type="text"
                    value={newPresetName}
                    onChange={(e) => setNewPresetName(e.target.value)}
                    placeholder="Nome do perfil (ex: Meu Som)"
                    maxLength={32}
                    autoFocus
                    className="w-64 rounded-lg border border-[#2E3442] bg-[#15181F] px-3 py-1.5 text-sm text-[#ECEEF2] placeholder-[#697082] focus:border-[#E59A34] focus:outline-none"
                  />
                  <button
                    type="submit"
                    className="rounded-lg bg-[#E59A34] px-3.5 py-1.5 text-xs font-semibold text-[#0E1014] hover:bg-[#F0AB4C]"
                  >
                    Salvar
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setSavingPreset(false);
                      setNewPresetName('');
                    }}
                    className="px-2 py-1.5 text-xs text-[#9AA1B2] hover:text-[#ECEEF2]"
                  >
                    Cancelar
                  </button>
                </form>
              )}

              <div className="flex flex-wrap items-center gap-2">
                {allPresets.map((preset) => {
                  const isActive = activePresetId === preset.id;
                  return (
                    <div key={preset.id} className="group flex items-center">
                      <button
                        type="button"
                        onClick={() => handleApplyPreset(preset)}
                        title={preset.description}
                        className={`whitespace-nowrap rounded-md border px-3.5 py-2 text-xs font-medium transition-colors ${
                          isActive
                            ? 'border-[#E59A34] bg-[#E59A34]/15 text-[#FCE7C6]'
                            : 'border-[#252A35] bg-[#15181F] text-[#9AA1B2] hover:border-[#3A4150] hover:text-[#ECEEF2]'
                        } ${preset.isCustom ? 'rounded-r-none border-r-0' : ''}`}
                      >
                        {preset.name}
                      </button>
                      {preset.isCustom && (
                        <button
                          type="button"
                          onClick={() => handleDeleteCustomPreset(preset.id)}
                          aria-label={`Remover perfil ${preset.name}`}
                          className={`rounded-r-md border px-2 py-2 text-[#697082] transition-colors hover:text-[#E06D53] ${
                            isActive
                              ? 'border-[#E59A34] bg-[#E59A34]/15'
                              : 'border-[#252A35] bg-[#15181F]'
                          }`}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            </section>

            {/* 4-Column Processing Rack */}
            <div className="pt-2">
              <ProcessingRack
                params={params}
                channels={track.channels}
                onChange={handleParamChange}
              />
            </div>

            <footer className="mt-4 flex flex-wrap items-center justify-between gap-4 border-t border-[#1E222B] pt-6 text-xs text-[#697082]">
              <span>
                {activeUid && profileReady
                  ? 'Ajustes e perfis sincronizados na nuvem · Espaço reproduz/pausa · Tecla C compara Original / Melhorado'
                  : 'Ajustes salvos neste navegador · Espaço reproduz/pausa · Tecla C compara Original / Melhorado'}
              </span>
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 text-[#9AA1B2] hover:text-[#ECEEF2] transition-colors"
              >
                <FolderOpen className="h-3.5 w-3.5" />
                Abrir outro arquivo
              </button>
            </footer>
          </div>
        )}
      </main>

      {/* Export & Convert Modal */}
      {exportOpen && track && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="export-dialog-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
          onClick={(e) => {
            if (e.target === e.currentTarget && !isExporting) setExportOpen(false);
          }}
        >
          <div className="w-full max-w-lg rounded-xl border border-[#2A303D] bg-[#15181F] p-6 shadow-2xl">
            <div className="flex items-start justify-between gap-4">
              <div>
                <h2 id="export-dialog-title" className="font-display text-lg font-semibold text-[#ECEEF2]">
                  Exportar e converter áudio
                </h2>
                <p className="mt-1 text-xs text-[#9AA1B2]">
                  {activeWavInfo && isLargeFile
                    ? 'Streaming direto em blocos de 2 MB (suporta arquivos WAV/RF64 até 100 GB sem travar).'
                    : 'Escolha o formato, qualidade, taxa de amostragem e canais antes de baixar.'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  if (isExporting) {
                    exportCancelRef.current = true;
                    uploadTaskRef.current?.cancel();
                  } else {
                    setExportOpen(false);
                  }
                }}
                aria-label="Fechar janela de exportação"
                className="text-[#697082] hover:text-[#ECEEF2] transition-colors"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="mt-6 flex flex-col gap-5">
              <div>
                <span className="text-xs font-medium text-[#D2D6DF]">Versão do áudio</span>
                <div className="mt-2 grid grid-cols-2 gap-1.5 rounded-lg border border-[#252A35] bg-[#11141A] p-1">
                  {([
                    { id: 'enhanced', label: 'Áudio melhorado' },
                    { id: 'original', label: 'Áudio original' },
                  ] as const).map((src) => (
                    <button
                      key={src.id}
                      type="button"
                      onClick={() => setExportSource(src.id)}
                      className={`whitespace-nowrap rounded-md px-3 py-2 text-xs font-medium transition-colors ${
                        exportSource === src.id
                          ? 'bg-[#2A303D] text-[#ECEEF2]'
                          : 'text-[#9AA1B2] hover:text-[#ECEEF2]'
                      }`}
                    >
                      {src.label}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <span className="text-xs font-medium text-[#D2D6DF]">Destino (salvar / upload)</span>
                <div className="mt-2 grid grid-cols-3 gap-1.5 rounded-lg border border-[#252A35] bg-[#11141A] p-1">
                  {([
                    { id: 'local', label: 'Computador' },
                    { id: 'cloud', label: 'Nuvem' },
                    { id: 'both', label: 'Ambos' },
                  ] as const).map((dest) => (
                    <button
                      key={dest.id}
                      type="button"
                      onClick={() => setExportDestination(dest.id)}
                      className={`whitespace-nowrap rounded-md px-2.5 py-2 text-xs font-medium transition-colors ${
                        exportDestination === dest.id
                          ? 'bg-[#2A303D] text-[#ECEEF2]'
                          : 'text-[#9AA1B2] hover:text-[#ECEEF2]'
                      }`}
                    >
                      {dest.label}
                    </button>
                  ))}
                </div>
                {exportDestination !== 'local' && !activeUid && (
                  <p className="mt-1.5 text-[11px] text-[#E59A34]">
                    Requer login com Google para salvar o arquivo no Firebase Storage (até 1 GB).
                  </p>
                )}
              </div>

              <div>
                <span className="text-xs font-medium text-[#D2D6DF]">Formato</span>
                <div className="mt-2 grid grid-cols-3 gap-2">
                  {([
                    { id: 'mp3', label: 'MP3', desc: 'Leve e compatível' },
                    { id: 'wav', label: 'WAV', desc: isLargeFile ? 'Streaming / RF64' : 'PCM sem perdas' },
                    { id: 'aiff', label: 'AIFF', desc: 'Apple / DAW' },
                  ] as const).map((fmt) => (
                    <button
                      key={fmt.id}
                      type="button"
                      onClick={() =>
                        setExportOptions((prev) => ({
                          ...prev,
                          format: fmt.id as AudioOutputFormat,
                        }))
                      }
                      className={`rounded-lg border px-3 py-2.5 text-left transition-colors ${
                        exportOptions.format === fmt.id
                          ? 'border-[#E59A34] bg-[#E59A34]/12 text-[#ECEEF2]'
                          : 'border-[#252A35] bg-[#11141A] text-[#9AA1B2] hover:border-[#3A4150]'
                      }`}
                    >
                      <div className="font-mono text-sm font-semibold">{fmt.label}</div>
                      <div className="mt-0.5 text-[11px] text-[#9AA1B2]">{fmt.desc}</div>
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <span className="text-xs font-medium text-[#D2D6DF]">
                  {exportOptions.format === 'mp3' ? 'Taxa de bits (kbps)' : 'Profundidade de bits'}
                </span>
                {exportOptions.format === 'mp3' && (
                  <div className="mt-2 grid grid-cols-5 gap-1.5">
                    {([96, 128, 192, 256, 320] as Mp3Bitrate[]).map((br) => (
                      <button
                        key={br}
                        type="button"
                        onClick={() =>
                          setExportOptions((prev) => ({ ...prev, mp3Bitrate: br }))
                        }
                        className={`rounded-md border px-2 py-2 font-mono text-xs tabular-nums transition-colors ${
                          exportOptions.mp3Bitrate === br
                            ? 'border-[#E59A34] bg-[#E59A34]/15 text-[#FCE7C6]'
                            : 'border-[#252A35] bg-[#11141A] text-[#9AA1B2] hover:border-[#3A4150]'
                        }`}
                      >
                        {br}
                      </button>
                    ))}
                  </div>
                )}
                {exportOptions.format === 'wav' && (
                  <div className="mt-2 grid grid-cols-3 gap-2">
                    {([
                      { bits: 16, desc: 'Menor tamanho' },
                      { bits: 24, desc: 'Estúdio' },
                      { bits: 32, desc: 'IEEE Float' },
                    ] as { bits: ExportBitDepth; desc: string }[]).map(({ bits, desc }) => (
                      <button
                        key={bits}
                        type="button"
                        onClick={() =>
                          setExportOptions((prev) => ({ ...prev, wavBitDepth: bits }))
                        }
                        className={`rounded-md border px-2.5 py-2 text-left transition-colors ${
                          exportOptions.wavBitDepth === bits
                            ? 'border-[#E59A34] bg-[#E59A34]/15 text-[#FCE7C6]'
                            : 'border-[#252A35] bg-[#11141A] text-[#9AA1B2] hover:border-[#3A4150]'
                        }`}
                      >
                        <div className="font-mono text-xs font-semibold tabular-nums">{bits}-bit</div>
                        <div className="text-[10px] text-[#9AA1B2]">{desc}</div>
                      </button>
                    ))}
                  </div>
                )}
                {exportOptions.format === 'aiff' && (
                  <div className="mt-2 grid grid-cols-2 gap-2">
                    {([16, 24] as const).map((bits) => (
                      <button
                        key={bits}
                        type="button"
                        onClick={() =>
                          setExportOptions((prev) => ({ ...prev, aiffBitDepth: bits }))
                        }
                        className={`rounded-md border px-3 py-2 text-left transition-colors ${
                          exportOptions.aiffBitDepth === bits
                            ? 'border-[#E59A34] bg-[#E59A34]/15 text-[#FCE7C6]'
                            : 'border-[#252A35] bg-[#11141A] text-[#9AA1B2] hover:border-[#3A4150]'
                        }`}
                      >
                        <div className="font-mono text-xs font-semibold tabular-nums">{bits}-bit PCM</div>
                        <div className="text-[10px] text-[#9AA1B2]">
                          {bits === 24 ? 'Qualidade de estúdio' : 'Padrão CD'}
                        </div>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="flex flex-col gap-1.5">
                  <label htmlFor="exp-rate" className="text-xs font-medium text-[#D2D6DF]">
                    Taxa de amostragem
                  </label>
                  <select
                    id="exp-rate"
                    value={exportOptions.sampleRate}
                    onChange={(e) => {
                      const v = e.target.value;
                      setExportOptions((prev) => ({
                        ...prev,
                        sampleRate: v === 'original' ? 'original' : (Number(v) as TargetSampleRate),
                      }));
                    }}
                    className="h-9 rounded-lg border border-[#252A35] bg-[#11141A] px-2.5 font-mono text-xs text-[#ECEEF2] focus:border-[#E59A34] focus:outline-none"
                  >
                    <option value="original">Original</option>
                    <option value="48000">48 kHz</option>
                    <option value="44100">44.1 kHz</option>
                    <option value="22050">22.05 kHz</option>
                    <option value="16000">16 kHz</option>
                  </select>
                </div>
                <div className="flex flex-col gap-1.5">
                  <label htmlFor="exp-ch" className="text-xs font-medium text-[#D2D6DF]">
                    Canais
                  </label>
                  <select
                    id="exp-ch"
                    value={exportOptions.channels}
                    onChange={(e) => {
                      const v = e.target.value;
                      setExportOptions((prev) => ({
                        ...prev,
                        channels: v === 'original' ? 'original' : (Number(v) as TargetChannels),
                      }));
                    }}
                    className="h-9 rounded-lg border border-[#252A35] bg-[#11141A] px-2.5 text-xs text-[#ECEEF2] focus:border-[#E59A34] focus:outline-none"
                  >
                    <option value="original">Original</option>
                    <option value="2">Estéreo</option>
                    <option value="1">Mono</option>
                  </select>
                </div>
              </div>

              <div className="flex flex-col gap-2 border-y border-[#252A35] py-3.5 text-xs">
                <div className="flex justify-between gap-2">
                  <span className="text-[#9AA1B2]">Arquivo de saída</span>
                  <span className="max-w-[240px] truncate font-mono text-[#ECEEF2]">
                    {getOutputFileName(
                      track.name,
                      exportOptions.format,
                      exportSource === 'enhanced' ? '_melhorado' : '_convertido'
                    )}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[#9AA1B2]">Saída</span>
                  <span className="font-mono tabular-nums text-[#ECEEF2]">
                    {(exportEffectiveRate / 1000).toFixed(1)} kHz · {exportEffectiveChannels > 1 ? 'Estéreo' : 'Mono'}
                  </span>
                </div>
                {estimatedSize > 0 && (
                  <div className="flex justify-between">
                    <span className="text-[#9AA1B2]">Tamanho estimado</span>
                    <span className="font-mono tabular-nums text-[#ECEEF2]">
                      {exportOptions.format === 'mp3' ? '~' : ''}{formatBytes(estimatedSize)}
                    </span>
                  </div>
                )}
              </div>

              {exportError && (
                <p role="alert" className="text-xs leading-relaxed text-[#F08E77]">
                  {exportError}
                </p>
              )}

              {isExporting && (
                <div className="flex flex-col gap-1.5">
                  <div className="flex items-center gap-3">
                    <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-[#252A35]">
                      <div
                        style={{ width: `${exportProgress}%` }}
                        className="h-full bg-[#E59A34] transition-[width] duration-150"
                      />
                    </div>
                    <span className="font-mono text-[11px] tabular-nums text-[#E59A34]">
                      {exportProgress}%
                    </span>
                  </div>
                  {exportStatusText && (
                    <span className="text-[11px] text-[#9AA1B2]">{exportStatusText}</span>
                  )}
                </div>
              )}

              <div className="flex items-center justify-end gap-3 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    if (isExporting) {
                      exportCancelRef.current = true;
                      uploadTaskRef.current?.cancel();
                    } else {
                      setExportOpen(false);
                    }
                  }}
                  className="rounded-lg px-4 py-2 text-sm font-medium text-[#9AA1B2] hover:text-[#ECEEF2]"
                >
                  {isExporting ? 'Cancelar' : 'Fechar'}
                </button>
                <button
                  type="button"
                  disabled={isExporting}
                  onClick={() => void handleExportConverted()}
                  className="inline-flex items-center gap-2 rounded-lg bg-[#E59A34] px-5 py-2 text-sm font-semibold text-[#0E1014] transition-colors hover:bg-[#F0AB4C] disabled:opacity-60"
                >
                  {exportDestination === 'cloud' ? (
                    <CloudUpload className="h-4 w-4" />
                  ) : (
                    <Download className="h-4 w-4" />
                  )}
                  {isExporting
                    ? 'Processando…'
                    : exportDestination === 'cloud'
                      ? `Enviar ${exportOptions.format.toUpperCase()}`
                      : exportDestination === 'both'
                        ? `Salvar e enviar ${exportOptions.format.toUpperCase()}`
                        : `Salvar ${exportOptions.format.toUpperCase()}`}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
