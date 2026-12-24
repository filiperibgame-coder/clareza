import type { User } from 'firebase/auth';
import {
  Timestamp,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import {
  UploadTask,
  deleteObject,
  getDownloadURL,
  ref as storageRef,
  uploadBytesResumable,
} from 'firebase/storage';
import { OperationType, db, handleFirestoreError, storage } from '../firebase';
import {
  AudioOutputFormat,
  AudioParams,
  AudioPreset,
  ConversionOptions,
  ExportBitDepth,
  Mp3Bitrate,
  TargetChannels,
  TargetSampleRate,
} from '../types/audio';
import { DEFAULT_CONVERSION_OPTIONS } from './audioConverter';
import { DEFAULT_PARAMS } from './audioEngine';

export const MAX_CLOUD_UPLOAD_BYTES = 1024 * 1024 * 1024; // 1 GB (alinhado com storage.rules)

export interface HistoryEntry {
  id: string;
  kind: 'enhance' | 'convert';
  sourceName: string;
  outputName: string;
  sourceFormat: string;
  outputFormat: AudioOutputFormat;
  sourceSizeBytes: number;
  outputSizeBytes?: number;
  durationSec: number;
  presetName: string;
  storagePath?: string;
  downloadUrl?: string;
  createdAtMs: number;
}

export interface CloudStudioSettings {
  activePresetId: string | null;
  params: AudioParams;
  exportOptions: ConversionOptions;
  converterOptions: ConversionOptions;
}

const VALID_ID_RE = /^[a-zA-Z0-9_-]+$/;
const MP3_BITRATES: readonly Mp3Bitrate[] = [96, 128, 192, 256, 320];
const WAV_DEPTHS: readonly ExportBitDepth[] = [16, 24, 32];
const AIFF_DEPTHS: readonly (16 | 24)[] = [16, 24];
const SAMPLE_RATES: readonly TargetSampleRate[] = ['original', 48000, 44100, 22050, 16000];
const CHANNELS: readonly TargetChannels[] = ['original', 2, 1];
const OUTPUT_FORMATS: readonly AudioOutputFormat[] = ['mp3', 'wav', 'aiff'];
const HUM_FREQS: readonly (0 | 50 | 60)[] = [0, 50, 60];

function clampNumber(val: unknown, min: number, max: number, fallback: number): number {
  if (typeof val !== 'number' || !Number.isFinite(val)) return fallback;
  const clamped = Math.max(min, Math.min(max, val));
  return Math.round(clamped * 100) / 100;
}

function clampString(val: unknown, maxLen: number, fallback = ''): string {
  if (typeof val !== 'string') return fallback;
  return val.trim().slice(0, maxLen);
}

const FILTER_SLOPES: readonly (12 | 24)[] = [12, 24];

export function sanitizeAudioParams(input: Partial<AudioParams> | undefined | null): AudioParams {
  const src = input ?? {};
  const hum = HUM_FREQS.includes(src.humFilterFreq as 0 | 50 | 60)
    ? (src.humFilterFreq as 0 | 50 | 60)
    : DEFAULT_PARAMS.humFilterFreq;
  const slope = FILTER_SLOPES.includes(src.filterSlope as 12 | 24)
    ? (src.filterSlope as 12 | 24)
    : DEFAULT_PARAMS.filterSlope;

  return {
    cleanupEnabled:
      typeof src.cleanupEnabled === 'boolean' ? src.cleanupEnabled : DEFAULT_PARAMS.cleanupEnabled,
    noiseReduction: clampNumber(src.noiseReduction, 0, 100, DEFAULT_PARAMS.noiseReduction),
    highPassFreq: clampNumber(src.highPassFreq, 20, 240, DEFAULT_PARAMS.highPassFreq),
    lowPassFreq: clampNumber(src.lowPassFreq, 6000, 20000, DEFAULT_PARAMS.lowPassFreq),
    filterSlope: slope,
    humFilterFreq: hum,
    roomCutFreq: clampNumber(src.roomCutFreq, 120, 1200, DEFAULT_PARAMS.roomCutFreq),
    roomCutGain: clampNumber(src.roomCutGain, 0, 12, DEFAULT_PARAMS.roomCutGain),
    noiseGateThreshold: clampNumber(
      src.noiseGateThreshold,
      -80,
      -20,
      DEFAULT_PARAMS.noiseGateThreshold
    ),
    eqEnabled: typeof src.eqEnabled === 'boolean' ? src.eqEnabled : DEFAULT_PARAMS.eqEnabled,
    subGain: clampNumber(src.subGain, -12, 12, DEFAULT_PARAMS.subGain),
    lowGain: clampNumber(src.lowGain, -12, 12, DEFAULT_PARAMS.lowGain),
    mudCut: clampNumber(src.mudCut, -12, 6, DEFAULT_PARAMS.mudCut),
    midGain: clampNumber(src.midGain, -12, 12, DEFAULT_PARAMS.midGain),
    presenceGain: clampNumber(src.presenceGain, -12, 12, DEFAULT_PARAMS.presenceGain),
    trebleGain: clampNumber(src.trebleGain, -12, 12, DEFAULT_PARAMS.trebleGain),
    deEsser: clampNumber(src.deEsser, 0, 12, DEFAULT_PARAMS.deEsser),
    deEsserFreq: clampNumber(src.deEsserFreq, 4000, 9000, DEFAULT_PARAMS.deEsserFreq),
    airGain: clampNumber(src.airGain, -12, 12, DEFAULT_PARAMS.airGain),
    dynamicsEnabled:
      typeof src.dynamicsEnabled === 'boolean'
        ? src.dynamicsEnabled
        : DEFAULT_PARAMS.dynamicsEnabled,
    compThreshold: clampNumber(src.compThreshold, -40, 0, DEFAULT_PARAMS.compThreshold),
    compRatio: clampNumber(src.compRatio, 1, 12, DEFAULT_PARAMS.compRatio),
    compKnee: clampNumber(src.compKnee, 0, 40, DEFAULT_PARAMS.compKnee),
    compAttack: clampNumber(src.compAttack, 2, 80, DEFAULT_PARAMS.compAttack),
    compRelease: clampNumber(src.compRelease, 40, 500, DEFAULT_PARAMS.compRelease),
    warmth: clampNumber(src.warmth, 0, 100, DEFAULT_PARAMS.warmth),
    exciter: clampNumber(src.exciter, 0, 100, DEFAULT_PARAMS.exciter),
    reverbMix: clampNumber(src.reverbMix, 0, 50, DEFAULT_PARAMS.reverbMix),
    outputEnabled:
      typeof src.outputEnabled === 'boolean' ? src.outputEnabled : DEFAULT_PARAMS.outputEnabled,
    stereoWidth: clampNumber(src.stereoWidth, 0, 160, DEFAULT_PARAMS.stereoWidth),
    pan: clampNumber(src.pan, -100, 100, DEFAULT_PARAMS.pan),
    makeupGain: clampNumber(src.makeupGain, 0, 12, DEFAULT_PARAMS.makeupGain),
    normalizeTarget: clampNumber(src.normalizeTarget, -6, -0.1, DEFAULT_PARAMS.normalizeTarget),
    normalizeEnabled:
      typeof src.normalizeEnabled === 'boolean'
        ? src.normalizeEnabled
        : DEFAULT_PARAMS.normalizeEnabled,
    limiterEnabled:
      typeof src.limiterEnabled === 'boolean'
        ? src.limiterEnabled
        : DEFAULT_PARAMS.limiterEnabled,
    outputGain: clampNumber(src.outputGain, -12, 12, DEFAULT_PARAMS.outputGain),
  };
}

export function sanitizeConversionOptions(
  input: Partial<ConversionOptions> | undefined | null
): ConversionOptions {
  const src = input ?? {};
  return {
    format: OUTPUT_FORMATS.includes(src.format as AudioOutputFormat)
      ? (src.format as AudioOutputFormat)
      : DEFAULT_CONVERSION_OPTIONS.format,
    mp3Bitrate: MP3_BITRATES.includes(src.mp3Bitrate as Mp3Bitrate)
      ? (src.mp3Bitrate as Mp3Bitrate)
      : DEFAULT_CONVERSION_OPTIONS.mp3Bitrate,
    wavBitDepth: WAV_DEPTHS.includes(src.wavBitDepth as ExportBitDepth)
      ? (src.wavBitDepth as ExportBitDepth)
      : DEFAULT_CONVERSION_OPTIONS.wavBitDepth,
    aiffBitDepth: AIFF_DEPTHS.includes(src.aiffBitDepth as 16 | 24)
      ? (src.aiffBitDepth as 16 | 24)
      : DEFAULT_CONVERSION_OPTIONS.aiffBitDepth,
    sampleRate: SAMPLE_RATES.includes(src.sampleRate as TargetSampleRate)
      ? (src.sampleRate as TargetSampleRate)
      : DEFAULT_CONVERSION_OPTIONS.sampleRate,
    channels: CHANNELS.includes(src.channels as TargetChannels)
      ? (src.channels as TargetChannels)
      : DEFAULT_CONVERSION_OPTIONS.channels,
  };
}

export function makeSafeDocId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 9);
  const raw = `${prefix}_${Date.now()}_${rand}`.replace(/[^a-zA-Z0-9_-]/g, '');
  return raw.slice(0, 64);
}

function toSafePresetId(id: string): string {
  if (VALID_ID_RE.test(id) && id.length >= 1 && id.length <= 64) {
    return id;
  }
  return makeSafeDocId('custom');
}

function timestampToMs(ts: unknown): number {
  if (ts instanceof Timestamp) return ts.toMillis();
  return Date.now();
}

export async function ensureUserProfile(user: User): Promise<void> {
  if (!user.email || !user.emailVerified) return;
  const path = `users/${user.uid}`;
  const ref = doc(db, 'users', user.uid);
  const displayName = clampString(user.displayName ?? '', 100);
  const email = clampString(user.email, 200);
  const photoURL = user.photoURL ? clampString(user.photoURL, 500) : undefined;

  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, {
        uid: user.uid,
        displayName,
        email,
        ...(photoURL ? { photoURL } : {}),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      return;
    }

    const data = snap.data();
    const changed =
      data.displayName !== displayName ||
      data.email !== email ||
      (photoURL ?? undefined) !== (data.photoURL ?? undefined);

    if (changed) {
      await updateDoc(ref, {
        displayName,
        email,
        ...(photoURL ? { photoURL } : {}),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(
      error,
      OperationType.WRITE,
      path
    );
  }
}

export async function loadStudioSettingsCloud(
  uid: string
): Promise<CloudStudioSettings | null> {
  const path = `users/${uid}/settings/studio`;
  const ref = doc(db, 'users', uid, 'settings', 'studio');
  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) return null;
    const data = snap.data();
    return {
      activePresetId:
        typeof data.activePresetId === 'string' && data.activePresetId.length > 0
          ? data.activePresetId
          : null,
      params: sanitizeAudioParams(data.params as Partial<AudioParams>),
      exportOptions: sanitizeConversionOptions(data.exportOptions as Partial<ConversionOptions>),
      converterOptions: sanitizeConversionOptions(
        data.converterOptions as Partial<ConversionOptions>
      ),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function saveStudioSettingsCloud(
  uid: string,
  settings: CloudStudioSettings
): Promise<void> {
  const path = `users/${uid}/settings/studio`;
  const ref = doc(db, 'users', uid, 'settings', 'studio');
  const payload = {
    activePresetId: clampString(settings.activePresetId ?? '', 64),
    params: sanitizeAudioParams(settings.params),
    exportOptions: sanitizeConversionOptions(settings.exportOptions),
    converterOptions: sanitizeConversionOptions(settings.converterOptions),
  };

  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, {
        ownerId: uid,
        ...payload,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        ...payload,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function loadCustomPresetsCloud(uid: string): Promise<AudioPreset[]> {
  const path = `users/${uid}/presets`;
  try {
    const q = query(collection(db, 'users', uid, 'presets'), where('ownerId', '==', uid), limit(50));
    const snap = await getDocs(q);
    const items: { preset: AudioPreset; createdAtMs: number }[] = [];
    snap.forEach((docSnap) => {
      const data = docSnap.data();
      items.push({
        preset: {
          id: docSnap.id,
          name: clampString(data.name, 32, 'Perfil salvo'),
          description: clampString(data.description, 140, 'Perfil personalizado salvo na nuvem.'),
          isCustom: true,
          params: sanitizeAudioParams(data.params as Partial<AudioParams>),
        },
        createdAtMs: timestampToMs(data.createdAt),
      });
    });
    items.sort((a, b) => a.createdAtMs - b.createdAtMs);
    return items.map((i) => i.preset);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function saveCustomPresetCloud(uid: string, preset: AudioPreset): Promise<AudioPreset> {
  const presetId = toSafePresetId(preset.id);
  const path = `users/${uid}/presets/${presetId}`;
  const ref = doc(db, 'users', uid, 'presets', presetId);
  const cleanName = clampString(preset.name, 32, 'Perfil');
  const cleanDesc = clampString(
    preset.description || 'Perfil personalizado salvo na nuvem.',
    140
  );
  const cleanParams = sanitizeAudioParams(preset.params);

  try {
    await setDoc(ref, {
      ownerId: uid,
      name: cleanName,
      description: cleanDesc,
      params: cleanParams,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return {
      id: presetId,
      name: cleanName,
      description: cleanDesc,
      isCustom: true,
      params: cleanParams,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function deleteCustomPresetCloud(uid: string, presetId: string): Promise<void> {
  if (!VALID_ID_RE.test(presetId)) return;
  const path = `users/${uid}/presets/${presetId}`;
  const ref = doc(db, 'users', uid, 'presets', presetId);
  try {
    await deleteDoc(ref);
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

function sanitizeStorageFileName(fileName: string): string {
  const cleaned = fileName
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9._-]/g, '_')
    .replace(/_+/g, '_')
    .slice(0, 120);
  return cleaned.length > 0 ? cleaned : 'audio.wav';
}

export function describeStorageError(error: unknown): string {
  const code = (error as { code?: string })?.code ?? '';
  const msg = error instanceof Error ? error.message : String(error);

  if (code === 'storage/canceled') {
    return 'Envio cancelado.';
  }
  if (code === 'storage/unauthorized' || code === 'storage/unauthenticated') {
    return 'Sem permissão no Firebase Storage. Publique as regras do arquivo storage.rules no Console do Firebase (Storage > Rules) e confirme que sua conta está verificada.';
  }
  if (code === 'storage/bucket-not-found' || code === 'storage/project-not-found') {
    return 'Firebase Storage ainda não foi ativado neste projeto. Ative o Storage no Console do Firebase para habilitar uploads na nuvem.';
  }
  if (code === 'storage/quota-exceeded') {
    return 'Cota do Firebase Storage atingida neste projeto.';
  }
  if (code === 'storage/retry-limit-exceeded') {
    return 'Falha de conexão durante o upload. Tente novamente.';
  }
  if (msg.includes('1 GB')) {
    return msg;
  }
  return 'Não foi possível enviar o arquivo para a nuvem. Verifique se o Firebase Storage e as regras (storage.rules) estão ativos.';
}

export async function uploadAudioFileToCloud(
  uid: string,
  entryId: string,
  blob: Blob,
  fileName: string,
  options?: {
    onProgress?: (percent: number, transferredBytes: number, totalBytes: number) => void;
    onTaskCreated?: (task: UploadTask) => void;
  }
): Promise<{ storagePath: string; downloadUrl: string; sizeBytes: number }> {
  if (blob.size <= 0) {
    throw new Error('O arquivo está vazio.');
  }
  if (blob.size > MAX_CLOUD_UPLOAD_BYTES) {
    throw new Error('O upload direto na nuvem suporta arquivos de até 1 GB por envio. Use "Salvar no computador" para arquivos maiores.');
  }

  const safeEntryId = toSafePresetId(entryId);
  const safeName = sanitizeStorageFileName(fileName);
  const storagePath = `users/${uid}/audio/${safeEntryId}/${safeName}`;
  const fileRef = storageRef(storage, storagePath);

  const contentType =
    blob.type && blob.type.startsWith('audio/') ? blob.type : 'application/octet-stream';

  const task = uploadBytesResumable(fileRef, blob, { contentType });
  options?.onTaskCreated?.(task);

  await new Promise<void>((resolve, reject) => {
    task.on(
      'state_changed',
      (snapshot) => {
        const total = snapshot.totalBytes || blob.size || 1;
        const pct = Math.min(100, Math.round((snapshot.bytesTransferred / total) * 100));
        options?.onProgress?.(pct, snapshot.bytesTransferred, total);
      },
      (err) => reject(err),
      () => resolve()
    );
  });

  const downloadUrl = await getDownloadURL(task.snapshot.ref);
  return {
    storagePath,
    downloadUrl,
    sizeBytes: blob.size,
  };
}

export async function deleteAudioFileFromCloud(storagePath?: string): Promise<void> {
  if (!storagePath) return;
  try {
    await deleteObject(storageRef(storage, storagePath));
  } catch (err) {
    const code = (err as { code?: string })?.code ?? '';
    // Ignore missing object so history entry can still be deleted cleanly
    if (code !== 'storage/object-not-found') {
      console.warn('Falha ao remover arquivo do Storage:', err);
    }
  }
}

export async function loadHistoryCloud(uid: string): Promise<HistoryEntry[]> {
  const path = `users/${uid}/history`;
  try {
    const q = query(collection(db, 'users', uid, 'history'), where('ownerId', '==', uid), limit(30));
    const snap = await getDocs(q);
    const list: HistoryEntry[] = [];
    snap.forEach((docSnap) => {
      const data = docSnap.data();
      const outputSizeBytes =
        typeof data.outputSizeBytes === 'number' && Number.isFinite(data.outputSizeBytes)
          ? clampNumber(data.outputSizeBytes, 0, 200_000_000_000, 0)
          : undefined;
      const storagePath =
        typeof data.storagePath === 'string' && data.storagePath.length > 0
          ? clampString(data.storagePath, 360)
          : undefined;
      const downloadUrl =
        typeof data.downloadUrl === 'string' && data.downloadUrl.startsWith('https://')
          ? clampString(data.downloadUrl, 1000)
          : undefined;

      list.push({
        id: docSnap.id,
        kind: data.kind === 'convert' ? 'convert' : 'enhance',
        sourceName: clampString(data.sourceName, 160, 'audio'),
        outputName: clampString(data.outputName, 180, 'saida'),
        sourceFormat: clampString(data.sourceFormat, 20, 'AUDIO'),
        outputFormat: OUTPUT_FORMATS.includes(data.outputFormat as AudioOutputFormat)
          ? (data.outputFormat as AudioOutputFormat)
          : 'wav',
        sourceSizeBytes: clampNumber(data.sourceSizeBytes, 0, 200_000_000_000, 0),
        ...(outputSizeBytes !== undefined ? { outputSizeBytes } : {}),
        durationSec: clampNumber(data.durationSec, 0, 604_800, 0),
        presetName: clampString(data.presetName, 48, ''),
        ...(storagePath ? { storagePath } : {}),
        ...(downloadUrl ? { downloadUrl } : {}),
        createdAtMs: timestampToMs(data.createdAt),
      });
    });
    list.sort((a, b) => b.createdAtMs - a.createdAtMs);
    return list;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function logHistoryEntryCloud(
  uid: string,
  entry: Omit<HistoryEntry, 'id' | 'createdAtMs'>,
  explicitEntryId?: string
): Promise<HistoryEntry> {
  const entryId = explicitEntryId ? toSafePresetId(explicitEntryId) : makeSafeDocId('hist');
  const path = `users/${uid}/history/${entryId}`;
  const ref = doc(db, 'users', uid, 'history', entryId);

  const outputSizeBytes =
    typeof entry.outputSizeBytes === 'number' && Number.isFinite(entry.outputSizeBytes)
      ? Math.round(clampNumber(entry.outputSizeBytes, 0, 200_000_000_000, 0))
      : undefined;
  const storagePath =
    entry.storagePath && entry.storagePath.startsWith(`users/${uid}/audio/`)
      ? clampString(entry.storagePath, 360)
      : undefined;
  const downloadUrl =
    entry.downloadUrl && entry.downloadUrl.startsWith('https://')
      ? clampString(entry.downloadUrl, 1000)
      : undefined;

  const payload = {
    kind: (entry.kind === 'convert' ? 'convert' : 'enhance') as 'enhance' | 'convert',
    sourceName: clampString(entry.sourceName, 160, 'audio'),
    outputName: clampString(entry.outputName, 180, 'saida'),
    sourceFormat: clampString(entry.sourceFormat, 20, 'AUDIO'),
    outputFormat: OUTPUT_FORMATS.includes(entry.outputFormat) ? entry.outputFormat : 'wav',
    sourceSizeBytes: Math.round(clampNumber(entry.sourceSizeBytes, 0, 200_000_000_000, 0)),
    durationSec: clampNumber(entry.durationSec, 0, 604_800, 0),
    presetName: clampString(entry.presetName, 48, ''),
    ...(outputSizeBytes !== undefined ? { outputSizeBytes } : {}),
    ...(storagePath ? { storagePath } : {}),
    ...(downloadUrl ? { downloadUrl } : {}),
  };

  try {
    await setDoc(ref, {
      ownerId: uid,
      ...payload,
      createdAt: serverTimestamp(),
    });
    return {
      id: entryId,
      ...payload,
      createdAtMs: Date.now(),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function deleteHistoryEntryCloud(
  uid: string,
  entryId: string,
  storagePath?: string
): Promise<void> {
  if (!VALID_ID_RE.test(entryId)) return;
  const path = `users/${uid}/history/${entryId}`;
  const ref = doc(db, 'users', uid, 'history', entryId);
  try {
    if (storagePath) {
      await deleteAudioFileFromCloud(storagePath);
    }
    await deleteDoc(ref);
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}
