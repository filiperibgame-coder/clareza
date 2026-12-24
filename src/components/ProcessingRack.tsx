import React, { useState } from 'react';
import { AudioParams } from '../types/audio';
import { DEFAULT_PARAMS } from '../utils/audioEngine';
import { ParameterSlider } from './ParameterSlider';

interface ProcessingRackProps {
  params: AudioParams;
  channels: number;
  onChange: (patch: Partial<AudioParams>) => void;
}

interface ModuleHeaderProps {
  index: string;
  title: string;
  subtitle: string;
  enabled: boolean;
  onToggle: () => void;
}

const ModuleHeader: React.FC<ModuleHeaderProps> = ({ index, title, subtitle, enabled, onToggle }) => (
  <div className="mb-5 flex items-start justify-between gap-3 border-b border-[#252A35] pb-3.5">
    <div className="min-w-0">
      <h3 className="font-display text-[15px] font-semibold tracking-tight text-[#ECEEF2]">
        <span className="mr-2 font-mono text-[12px] font-normal text-[#697082] tabular-nums">{index}.</span>
        {title}
      </h3>
      <p className="mt-0.5 text-[12px] text-[#9AA1B2]">{subtitle}</p>
    </div>
    <button
      type="button"
      onClick={onToggle}
      aria-pressed={enabled}
      className={`shrink-0 whitespace-nowrap rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors ${
        enabled
          ? 'bg-[#E59A34]/15 text-[#E59A34] hover:bg-[#E59A34]/25'
          : 'bg-[#1F242E] text-[#697082] hover:text-[#9AA1B2]'
      }`}
    >
      {enabled ? 'Ativo' : 'Desativado'}
    </button>
  </div>
);

const formatSignedDb = (v: number) => `${v > 0 ? '+' : ''}${v.toFixed(1)} dB`;
const formatFreq = (v: number) => (v >= 1000 ? `${(v / 1000).toFixed(1)} kHz` : `${Math.round(v)} Hz`);
const formatPan = (v: number) => {
  if (Math.abs(v) < 1) return 'Centro';
  return v < 0 ? `${Math.round(Math.abs(v))}% E` : `${Math.round(v)}% D`;
};

export const ProcessingRack: React.FC<ProcessingRackProps> = ({ params, channels, onChange }) => {
  const [showAdvanced, setShowAdvanced] = useState(true);

  return (
    <section aria-label="Controles de processamento" className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#1E222B] pb-3">
        <span className="text-[12px] text-[#9AA1B2]">
          {showAdvanced
            ? 'Modo completo · 32 ajustes em tempo real (limpeza, EQ de 8 bandas, dinâmica, exciter, sala e saída)'
            : 'Modo essencial · Controles principais'}
        </span>
        <div className="inline-flex rounded-md border border-[#252A35] bg-[#11141A] p-0.5 text-[11px] font-medium">
          <button
            type="button"
            onClick={() => setShowAdvanced(false)}
            className={`whitespace-nowrap rounded px-3 py-1 transition-colors ${
              !showAdvanced ? 'bg-[#252A35] text-[#ECEEF2]' : 'text-[#697082] hover:text-[#D2D6DF]'
            }`}
          >
            Essencial
          </button>
          <button
            type="button"
            onClick={() => setShowAdvanced(true)}
            className={`whitespace-nowrap rounded px-3 py-1 transition-colors ${
              showAdvanced ? 'bg-[#E59A34]/20 text-[#E59A34]' : 'text-[#697082] hover:text-[#D2D6DF]'
            }`}
          >
            Completo
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-x-8 gap-y-10 md:grid-cols-2 xl:grid-cols-4">
        {/* 01. Limpeza e Ruído */}
        <div className="flex flex-col">
          <ModuleHeader
            index="01"
            title="Limpeza e Ruído"
            subtitle="Chiado, vento, eco e zumbido elétrico"
            enabled={params.cleanupEnabled}
            onToggle={() => onChange({ cleanupEnabled: !params.cleanupEnabled })}
          />
          <div className="flex flex-col gap-4">
            <ParameterSlider
              label="Redução de ruído"
              value={params.noiseReduction}
              min={0}
              max={100}
              step={1}
              defaultValue={DEFAULT_PARAMS.noiseReduction}
              disabled={!params.cleanupEnabled}
              formatValue={(v) => `${Math.round(v)}%`}
              onChange={(noiseReduction) => onChange({ noiseReduction })}
              hint="Atenua chiado contínuo preservando o timbre"
            />
            <ParameterSlider
              label="Corte grave (High-Pass)"
              value={params.highPassFreq}
              min={20}
              max={240}
              step={1}
              defaultValue={DEFAULT_PARAMS.highPassFreq}
              disabled={!params.cleanupEnabled}
              formatValue={formatFreq}
              onChange={(highPassFreq) => onChange({ highPassFreq })}
            />
            <ParameterSlider
              label="Corte agudo (Low-Pass)"
              value={params.lowPassFreq}
              min={6000}
              max={20000}
              step={100}
              defaultValue={DEFAULT_PARAMS.lowPassFreq}
              disabled={!params.cleanupEnabled}
              formatValue={(v) => (v >= 19900 ? 'Desligado' : formatFreq(v))}
              onChange={(lowPassFreq) => onChange({ lowPassFreq })}
            />
            <div className={`flex flex-col gap-1.5 pt-1 ${!params.cleanupEnabled ? 'opacity-45' : ''}`}>
              <span className="text-[13px] font-medium text-[#D2D6DF]">Filtro de zumbido da rede</span>
              <div className="grid grid-cols-3 gap-1 rounded-md border border-[#252A35] bg-[#11141A] p-1">
                {([0, 50, 60] as const).map((freq) => (
                  <button
                    key={freq}
                    type="button"
                    disabled={!params.cleanupEnabled}
                    onClick={() => onChange({ humFilterFreq: freq })}
                    className={`whitespace-nowrap rounded px-2 py-1.5 font-mono text-[11px] tabular-nums transition-colors ${
                      params.humFilterFreq === freq
                        ? 'bg-[#252A35] font-medium text-[#ECEEF2]'
                        : 'text-[#697082] hover:text-[#D2D6DF]'
                    }`}
                  >
                    {freq === 0 ? 'Desl.' : `${freq} Hz`}
                  </button>
                ))}
              </div>
              <span className="text-[11px] text-[#697082]">Use 60 Hz no Brasil para ruído de tomada</span>
            </div>

            {showAdvanced && (
              <div className="mt-1 flex flex-col gap-4 border-t border-[#1E222B] pt-4">
                <div className={`flex flex-col gap-1.5 ${!params.cleanupEnabled ? 'opacity-45' : ''}`}>
                  <span className="text-[13px] font-medium text-[#D2D6DF]">Inclinação dos cortes</span>
                  <div className="grid grid-cols-2 gap-1 rounded-md border border-[#252A35] bg-[#11141A] p-1">
                    {([12, 24] as const).map((slope) => (
                      <button
                        key={slope}
                        type="button"
                        disabled={!params.cleanupEnabled}
                        onClick={() => onChange({ filterSlope: slope })}
                        className={`whitespace-nowrap rounded px-2 py-1.5 font-mono text-[11px] tabular-nums transition-colors ${
                          params.filterSlope === slope
                            ? 'bg-[#252A35] font-medium text-[#ECEEF2]'
                            : 'text-[#697082] hover:text-[#D2D6DF]'
                        }`}
                      >
                        {slope} dB/oit
                      </button>
                    ))}
                  </div>
                </div>
                <ParameterSlider
                  label="Portão de ruído (Gate)"
                  value={params.noiseGateThreshold}
                  min={-80}
                  max={-20}
                  step={1}
                  defaultValue={DEFAULT_PARAMS.noiseGateThreshold}
                  disabled={!params.cleanupEnabled}
                  formatValue={(v) => (v <= -79 ? 'Desligado' : `${Math.round(v)} dB`)}
                  onChange={(noiseGateThreshold) => onChange({ noiseGateThreshold })}
                  hint="Silencia chiado de sala nas pausas entre frases"
                />
                <ParameterSlider
                  label="Ressonância / eco de sala"
                  value={params.roomCutGain}
                  min={0}
                  max={12}
                  step={0.1}
                  defaultValue={DEFAULT_PARAMS.roomCutGain}
                  disabled={!params.cleanupEnabled}
                  formatValue={(v) => (v < 0.1 ? '0.0 dB' : `-${v.toFixed(1)} dB`)}
                  onChange={(roomCutGain) => onChange({ roomCutGain })}
                />
                <ParameterSlider
                  label="Frequência da ressonância"
                  value={params.roomCutFreq}
                  min={120}
                  max={1200}
                  step={10}
                  defaultValue={DEFAULT_PARAMS.roomCutFreq}
                  disabled={!params.cleanupEnabled || params.roomCutGain < 0.1}
                  formatValue={formatFreq}
                  onChange={(roomCutFreq) => onChange({ roomCutFreq })}
                  hint="Remove som de caixa ou vibração da mesa"
                />
              </div>
            )}
          </div>
        </div>

        {/* 02. Equalização e Voz */}
        <div className="flex flex-col">
          <ModuleHeader
            index="02"
            title="Equalização e Voz"
            subtitle="8 bandas tonais e controle de sibilância"
            enabled={params.eqEnabled}
            onToggle={() => onChange({ eqEnabled: !params.eqEnabled })}
          />
          <div className="flex flex-col gap-4">
            {showAdvanced && (
              <ParameterSlider
                label="Subgraves / peso (60 Hz)"
                value={params.subGain}
                min={-12}
                max={12}
                step={0.1}
                defaultValue={DEFAULT_PARAMS.subGain}
                disabled={!params.eqEnabled}
                formatValue={formatSignedDb}
                onChange={(subGain) => onChange({ subGain })}
              />
            )}
            <ParameterSlider
              label="Graves (120 Hz)"
              value={params.lowGain}
              min={-12}
              max={12}
              step={0.1}
              defaultValue={DEFAULT_PARAMS.lowGain}
              disabled={!params.eqEnabled}
              formatValue={formatSignedDb}
              onChange={(lowGain) => onChange({ lowGain })}
            />
            <ParameterSlider
              label="Limpar abafamento (320 Hz)"
              value={params.mudCut}
              min={-12}
              max={6}
              step={0.1}
              defaultValue={DEFAULT_PARAMS.mudCut}
              disabled={!params.eqEnabled}
              formatValue={formatSignedDb}
              onChange={(mudCut) => onChange({ mudCut })}
            />
            {showAdvanced && (
              <ParameterSlider
                label="Corpo / médios (850 Hz)"
                value={params.midGain}
                min={-12}
                max={12}
                step={0.1}
                defaultValue={DEFAULT_PARAMS.midGain}
                disabled={!params.eqEnabled}
                formatValue={formatSignedDb}
                onChange={(midGain) => onChange({ midGain })}
              />
            )}
            <ParameterSlider
              label="Presença e clareza (2.8 kHz)"
              value={params.presenceGain}
              min={-12}
              max={12}
              step={0.1}
              defaultValue={DEFAULT_PARAMS.presenceGain}
              disabled={!params.eqEnabled}
              formatValue={formatSignedDb}
              onChange={(presenceGain) => onChange({ presenceGain })}
            />
            {showAdvanced && (
              <ParameterSlider
                label="Agudos / definição (5 kHz)"
                value={params.trebleGain}
                min={-12}
                max={12}
                step={0.1}
                defaultValue={DEFAULT_PARAMS.trebleGain}
                disabled={!params.eqEnabled}
                formatValue={formatSignedDb}
                onChange={(trebleGain) => onChange({ trebleGain })}
              />
            )}
            <ParameterSlider
              label={`De-Esser (${formatFreq(params.deEsserFreq)})`}
              value={params.deEsser}
              min={0}
              max={12}
              step={0.1}
              defaultValue={DEFAULT_PARAMS.deEsser}
              disabled={!params.eqEnabled}
              formatValue={(v) => (v < 0.1 ? '0.0 dB' : `-${v.toFixed(1)} dB`)}
              onChange={(deEsser) => onChange({ deEsser })}
            />
            {showAdvanced && (
              <ParameterSlider
                label="Frequência do De-Esser"
                value={params.deEsserFreq}
                min={4000}
                max={9000}
                step={100}
                defaultValue={DEFAULT_PARAMS.deEsserFreq}
                disabled={!params.eqEnabled || params.deEsser < 0.1}
                formatValue={formatFreq}
                onChange={(deEsserFreq) => onChange({ deEsserFreq })}
              />
            )}
            <ParameterSlider
              label="Ar e brilho (10 kHz)"
              value={params.airGain}
              min={-12}
              max={12}
              step={0.1}
              defaultValue={DEFAULT_PARAMS.airGain}
              disabled={!params.eqEnabled}
              formatValue={formatSignedDb}
              onChange={(airGain) => onChange({ airGain })}
            />
          </div>
        </div>

        {/* 03. Dinâmica e Calor */}
        <div className="flex flex-col">
          <ModuleHeader
            index="03"
            title="Dinâmica e Calor"
            subtitle="Compressão, harmônicos e ambiência"
            enabled={params.dynamicsEnabled}
            onToggle={() => onChange({ dynamicsEnabled: !params.dynamicsEnabled })}
          />
          <div className="flex flex-col gap-4">
            <ParameterSlider
              label="Limiar (Threshold)"
              value={params.compThreshold}
              min={-40}
              max={0}
              step={0.5}
              defaultValue={DEFAULT_PARAMS.compThreshold}
              disabled={!params.dynamicsEnabled}
              formatValue={(v) => `${v.toFixed(1)} dB`}
              onChange={(compThreshold) => onChange({ compThreshold })}
            />
            <ParameterSlider
              label="Taxa (Ratio)"
              value={params.compRatio}
              min={1}
              max={12}
              step={0.1}
              defaultValue={DEFAULT_PARAMS.compRatio}
              disabled={!params.dynamicsEnabled}
              formatValue={(v) => `${v.toFixed(1)}:1`}
              onChange={(compRatio) => onChange({ compRatio })}
            />
            {showAdvanced && (
              <ParameterSlider
                label="Curva suave (Knee)"
                value={params.compKnee}
                min={0}
                max={40}
                step={1}
                defaultValue={DEFAULT_PARAMS.compKnee}
                disabled={!params.dynamicsEnabled}
                formatValue={(v) => `${Math.round(v)} dB`}
                onChange={(compKnee) => onChange({ compKnee })}
              />
            )}
            <ParameterSlider
              label="Ataque"
              value={params.compAttack}
              min={2}
              max={80}
              step={1}
              defaultValue={DEFAULT_PARAMS.compAttack}
              disabled={!params.dynamicsEnabled}
              formatValue={(v) => `${Math.round(v)} ms`}
              onChange={(compAttack) => onChange({ compAttack })}
            />
            <ParameterSlider
              label="Liberação (Release)"
              value={params.compRelease}
              min={40}
              max={500}
              step={5}
              defaultValue={DEFAULT_PARAMS.compRelease}
              disabled={!params.dynamicsEnabled}
              formatValue={(v) => `${Math.round(v)} ms`}
              onChange={(compRelease) => onChange({ compRelease })}
            />
            <ParameterSlider
              label="Calor analógico"
              value={params.warmth}
              min={0}
              max={100}
              step={1}
              defaultValue={DEFAULT_PARAMS.warmth}
              disabled={!params.dynamicsEnabled}
              formatValue={(v) => `${Math.round(v)}%`}
              onChange={(warmth) => onChange({ warmth })}
            />
            {showAdvanced && (
              <div className="mt-1 flex flex-col gap-4 border-t border-[#1E222B] pt-4">
                <ParameterSlider
                  label="Brilho harmônico (Exciter)"
                  value={params.exciter}
                  min={0}
                  max={100}
                  step={1}
                  defaultValue={DEFAULT_PARAMS.exciter}
                  disabled={!params.dynamicsEnabled}
                  formatValue={(v) => `${Math.round(v)}%`}
                  onChange={(exciter) => onChange({ exciter })}
                  hint="Realça clareza nos agudos sem amplificar graves"
                />
                <ParameterSlider
                  label="Ambiência de sala (Reverb)"
                  value={params.reverbMix}
                  min={0}
                  max={50}
                  step={1}
                  defaultValue={DEFAULT_PARAMS.reverbMix}
                  disabled={!params.dynamicsEnabled}
                  formatValue={(v) => `${Math.round(v)}%`}
                  onChange={(reverbMix) => onChange({ reverbMix })}
                  hint="Toque sutil de sala tratada para voz muito seca"
                />
              </div>
            )}
          </div>
        </div>

        {/* 04. Saída e Espaço */}
        <div className="flex flex-col">
          <ModuleHeader
            index="04"
            title="Saída e Espaço"
            subtitle="Normalização, limitador e imagem estéreo"
            enabled={params.outputEnabled}
            onToggle={() => onChange({ outputEnabled: !params.outputEnabled })}
          />
          <div className="flex flex-col gap-4">
            <div className={`flex items-center justify-between gap-2 pb-1 ${!params.outputEnabled ? 'opacity-45' : ''}`}>
              <span className="text-[13px] font-medium text-[#D2D6DF]">Normalizar pico</span>
              <button
                type="button"
                disabled={!params.outputEnabled}
                onClick={() => onChange({ normalizeEnabled: !params.normalizeEnabled })}
                className={`whitespace-nowrap rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors ${
                  params.normalizeEnabled
                    ? 'bg-[#4EB89A]/15 text-[#4EB89A] hover:bg-[#4EB89A]/25'
                    : 'bg-[#1F242E] text-[#697082] hover:text-[#9AA1B2]'
                }`}
              >
                {params.normalizeEnabled ? 'Ligado' : 'Desligado'}
              </button>
            </div>
            <ParameterSlider
              label="Teto de pico (Ceiling)"
              value={params.normalizeTarget}
              min={-6}
              max={-0.1}
              step={0.1}
              defaultValue={DEFAULT_PARAMS.normalizeTarget}
              disabled={!params.outputEnabled || !params.normalizeEnabled}
              formatValue={(v) => `${v.toFixed(1)} dBFS`}
              onChange={(normalizeTarget) => onChange({ normalizeTarget })}
              hint="Recomendado: -1.0 dBFS para streaming e podcasts"
            />
            {showAdvanced && (
              <div className={`flex items-center justify-between gap-2 pb-1 ${!params.outputEnabled ? 'opacity-45' : ''}`}>
                <span className="text-[13px] font-medium text-[#D2D6DF]">Limitador de proteção</span>
                <button
                  type="button"
                  disabled={!params.outputEnabled}
                  onClick={() => onChange({ limiterEnabled: !params.limiterEnabled })}
                  className={`whitespace-nowrap rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors ${
                    params.limiterEnabled
                      ? 'bg-[#4EB89A]/15 text-[#4EB89A] hover:bg-[#4EB89A]/25'
                      : 'bg-[#1F242E] text-[#697082] hover:text-[#9AA1B2]'
                  }`}
                >
                  {params.limiterEnabled ? 'Ligado' : 'Desligado'}
                </button>
              </div>
            )}
            <ParameterSlider
              label="Largura estéreo"
              value={params.stereoWidth}
              min={0}
              max={160}
              step={1}
              defaultValue={DEFAULT_PARAMS.stereoWidth}
              disabled={!params.outputEnabled || channels < 2}
              formatValue={(v) => (channels < 2 ? 'Mono' : `${Math.round(v)}%`)}
              onChange={(stereoWidth) => onChange({ stereoWidth })}
              hint={channels < 2 ? 'Arquivo mono não possui canais separados' : '0% centraliza em mono; acima de 100% abre o palco'}
            />
            {showAdvanced && (
              <ParameterSlider
                label="Balanço (Pan E / D)"
                value={params.pan}
                min={-100}
                max={100}
                step={1}
                defaultValue={DEFAULT_PARAMS.pan}
                disabled={!params.outputEnabled}
                formatValue={formatPan}
                onChange={(pan) => onChange({ pan })}
              />
            )}
            {showAdvanced && (
              <ParameterSlider
                label="Compensação (Makeup)"
                value={params.makeupGain}
                min={0}
                max={12}
                step={0.1}
                defaultValue={DEFAULT_PARAMS.makeupGain}
                disabled={!params.outputEnabled}
                formatValue={(v) => `+${v.toFixed(1)} dB`}
                onChange={(makeupGain) => onChange({ makeupGain })}
                hint="Recupera volume após compressão intensa"
              />
            )}
            <ParameterSlider
              label="Ajuste manual de ganho"
              value={params.outputGain}
              min={-12}
              max={12}
              step={0.1}
              defaultValue={DEFAULT_PARAMS.outputGain}
              disabled={!params.outputEnabled}
              formatValue={formatSignedDb}
              onChange={(outputGain) => onChange({ outputGain })}
            />
          </div>
        </div>
      </div>
    </section>
  );
};
