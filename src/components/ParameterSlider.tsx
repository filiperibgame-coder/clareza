import React from 'react';

interface ParameterSliderProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  defaultValue?: number;
  unit?: string;
  disabled?: boolean;
  formatValue?: (value: number) => string;
  onChange: (value: number) => void;
  hint?: string;
}

export const ParameterSlider: React.FC<ParameterSliderProps> = ({
  label,
  value,
  min,
  max,
  step,
  defaultValue,
  unit = '',
  disabled = false,
  formatValue,
  onChange,
  hint,
}) => {
  const display = formatValue ? formatValue(value) : `${value}${unit}`;
  const isModified = defaultValue !== undefined && Math.abs(value - defaultValue) > step * 0.4;

  return (
    <div className={`flex flex-col gap-1 ${disabled ? 'opacity-45' : ''}`}>
      <div className="flex items-baseline justify-between gap-2">
        <label
          title={defaultValue !== undefined ? 'Clique duas vezes no controle para restaurar' : undefined}
          className="text-[13px] font-medium text-[#D2D6DF] whitespace-nowrap"
        >
          {label}
        </label>
        <span
          className={`font-mono text-[12px] tabular-nums whitespace-nowrap ${
            isModified && !disabled ? 'text-[#E59A34]' : 'text-[#9AA1B2]'
          }`}
        >
          {display}
        </span>
      </div>
      <input
        type="range"
        className="studio-slider"
        min={min}
        max={max}
        step={step}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(parseFloat(e.target.value))}
        onDoubleClick={() => {
          if (defaultValue !== undefined && !disabled) {
            onChange(defaultValue);
          }
        }}
        aria-label={label}
      />
      {hint && <span className="text-[11px] leading-snug text-[#697082]">{hint}</span>}
    </div>
  );
};
