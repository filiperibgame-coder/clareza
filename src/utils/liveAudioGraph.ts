import { AudioParams } from '../types/audio';
import {
  createStudioRoomImpulseResponse,
  dbToLinear,
  makeExciterCurve,
  makeWarmthCurve,
} from './audioEngine';

const GATE_PROCESSOR_NAME = 'clareza-noise-gate';
const GATE_WORKLET_CODE = `
class ClarezaNoiseGate extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { name: 'thresholdDb', defaultValue: -80, minValue: -80, maxValue: -10, automationRate: 'k-rate' },
    ];
  }
  constructor() {
    super();
    this.env = 0;
    this.gain = 1;
  }
  process(inputs, outputs, parameters) {
    const input = inputs[0];
    const output = outputs[0];
    if (!input || !output || input.length === 0) return true;
    const thrDb = parameters.thresholdDb[0];
    if (thrDb <= -79) {
      this.gain = 1;
      for (let ch = 0; ch < output.length; ch++) {
        const inp = input[ch] || input[0];
        if (inp) output[ch].set(inp);
      }
      return true;
    }
    const threshold = Math.pow(10, thrDb / 20);
    const attack = Math.exp(-1 / Math.max(1, sampleRate * 0.005));
    const release = Math.exp(-1 / Math.max(1, sampleRate * 0.14));
    const floor = 0.04;
    const blockLen = output[0].length;
    const chCount = input.length;

    for (let i = 0; i < blockLen; i++) {
      let peak = 0;
      for (let ch = 0; ch < chCount; ch++) {
        const a = Math.abs(input[ch][i]);
        if (a > peak) peak = a;
      }
      this.env = peak > this.env ? peak : this.env * 0.9992 + peak * 0.0008;
      const target = this.env >= threshold ? 1 : floor;
      const coeff = target > this.gain ? attack : release;
      this.gain = coeff * this.gain + (1 - coeff) * target;
      for (let ch = 0; ch < output.length; ch++) {
        const inp = input[ch] || input[0];
        output[ch][i] = inp ? inp[i] * this.gain : 0;
      }
    }
    return true;
  }
}
registerProcessor('${GATE_PROCESSOR_NAME}', ClarezaNoiseGate);
`;

const gateModulePromises = new WeakMap<AudioContext, Promise<boolean>>();

function ensureGateWorklet(context: AudioContext): Promise<boolean> {
  const existing = gateModulePromises.get(context);
  if (existing) return existing;
  if (!context.audioWorklet || typeof Blob === 'undefined' || typeof URL === 'undefined') {
    const p = Promise.resolve(false);
    gateModulePromises.set(context, p);
    return p;
  }
  const p = (async () => {
    let url = '';
    try {
      const blob = new Blob([GATE_WORKLET_CODE], { type: 'application/javascript' });
      url = URL.createObjectURL(blob);
      await context.audioWorklet.addModule(url);
      return true;
    } catch {
      return false;
    } finally {
      if (url) URL.revokeObjectURL(url);
    }
  })();
  gateModulePromises.set(context, p);
  return p;
}

/**
 * Reusable live Web Audio DSP graph for zero-latency real-time mastering preview
 * and live microphone processing. Supports smooth click-free A/B crossfading
 * (dry vs wet) and instant AudioParam modulation without recreating buffers.
 */
export class LiveAudioGraph {
  readonly context: AudioContext;
  readonly input: GainNode;
  readonly masterGain: GainNode;
  readonly analyserLeft: AnalyserNode;
  readonly analyserRight: AnalyserNode;

  private readonly dryGain: GainNode;
  private readonly wetGain: GainNode;
  private readonly splitter: ChannelSplitterNode;

  // Stage 1: Cleanup filters + optional Noise Gate worklet
  private readonly hpf: BiquadFilterNode;
  private readonly hpf2: BiquadFilterNode;
  private readonly notch1: BiquadFilterNode;
  private readonly notch2: BiquadFilterNode;
  private readonly roomCutEq: BiquadFilterNode;
  private readonly lpf: BiquadFilterNode;
  private readonly lpf2: BiquadFilterNode;
  private gateNode: AudioWorkletNode | null = null;
  private gateThresholdValue = -80;

  // Stage 2: 8-Band Parametric EQ + Tunable De-Esser
  private readonly subEq: BiquadFilterNode;
  private readonly lowEq: BiquadFilterNode;
  private readonly mudEq: BiquadFilterNode;
  private readonly midEq: BiquadFilterNode;
  private readonly presenceEq: BiquadFilterNode;
  private readonly trebleEq: BiquadFilterNode;
  private readonly deEsserEq: BiquadFilterNode;
  private readonly airEq: BiquadFilterNode;

  // Stage 3: Warmth + Parallel Exciter + Dynamics + Studio Room Reverb
  private readonly shaper: WaveShaperNode;
  private readonly exciterHp: BiquadFilterNode;
  private readonly exciterShaper: WaveShaperNode;
  private readonly exciterGain: GainNode;
  private readonly postToneBus: GainNode;
  private readonly compressor: DynamicsCompressorNode;
  private readonly reverbHp: BiquadFilterNode;
  private readonly reverbLp: BiquadFilterNode;
  private readonly reverbConvolver: ConvolverNode;
  private readonly reverbGain: GainNode;
  private readonly postDynBus: GainNode;

  // Stage 4: Mid/Side stereo width, Pan, Makeup/Output & Limiter
  private readonly msSplitter: ChannelSplitterNode;
  private readonly msMerger: ChannelMergerNode;
  private readonly midL: GainNode;
  private readonly midR: GainNode;
  private readonly sideLPos: GainNode;
  private readonly sideRNeg: GainNode;
  private readonly midBus: GainNode;
  private readonly sideBus: GainNode;
  private readonly sideWidthGain: GainNode;
  private readonly invSideWidthGain: GainNode;
  private readonly panner: StereoPannerNode;
  private readonly outputGain: GainNode;
  private readonly safetyLimiter: DynamicsCompressorNode;

  private lastWarmth = -1;
  private lastExciter = -1;

  constructor(context: AudioContext, options?: { connectToDestination?: boolean }) {
    const connectToDestination = options?.connectToDestination !== false;
    this.context = context;
    this.input = context.createGain();
    this.dryGain = context.createGain();
    this.wetGain = context.createGain();
    this.masterGain = context.createGain();

    // Stage 1: Cleanup filters (12 or 24 dB/oct cascaded HPF & LPF)
    this.hpf = context.createBiquadFilter();
    this.hpf.type = 'highpass';
    this.hpf.Q.value = 0.707;

    this.hpf2 = context.createBiquadFilter();
    this.hpf2.type = 'highpass';
    this.hpf2.Q.value = 0.707;
    this.hpf2.frequency.value = 10;

    this.notch1 = context.createBiquadFilter();
    this.notch1.type = 'notch';
    this.notch1.Q.value = 10;

    this.notch2 = context.createBiquadFilter();
    this.notch2.type = 'notch';
    this.notch2.Q.value = 12;

    this.roomCutEq = context.createBiquadFilter();
    this.roomCutEq.type = 'peaking';
    this.roomCutEq.frequency.value = 250;
    this.roomCutEq.Q.value = 4.2;
    this.roomCutEq.gain.value = 0;

    this.lpf = context.createBiquadFilter();
    this.lpf.type = 'lowpass';
    this.lpf.Q.value = 0.707;

    this.lpf2 = context.createBiquadFilter();
    this.lpf2.type = 'lowpass';
    this.lpf2.Q.value = 0.707;
    this.lpf2.frequency.value = 22000;

    // Stage 2: 8-Band Parametric EQ + Tunable De-Esser
    this.subEq = context.createBiquadFilter();
    this.subEq.type = 'lowshelf';
    this.subEq.frequency.value = 60;

    this.lowEq = context.createBiquadFilter();
    this.lowEq.type = 'lowshelf';
    this.lowEq.frequency.value = 120;

    this.mudEq = context.createBiquadFilter();
    this.mudEq.type = 'peaking';
    this.mudEq.frequency.value = 320;
    this.mudEq.Q.value = 1.4;

    this.midEq = context.createBiquadFilter();
    this.midEq.type = 'peaking';
    this.midEq.frequency.value = 850;
    this.midEq.Q.value = 1.1;

    this.presenceEq = context.createBiquadFilter();
    this.presenceEq.type = 'peaking';
    this.presenceEq.frequency.value = 2800;
    this.presenceEq.Q.value = 1.0;

    this.trebleEq = context.createBiquadFilter();
    this.trebleEq.type = 'peaking';
    this.trebleEq.frequency.value = 5000;
    this.trebleEq.Q.value = 1.2;

    this.deEsserEq = context.createBiquadFilter();
    this.deEsserEq.type = 'peaking';
    this.deEsserEq.frequency.value = 6500;
    this.deEsserEq.Q.value = 2.6;

    this.airEq = context.createBiquadFilter();
    this.airEq.type = 'highshelf';
    this.airEq.frequency.value = 10000;

    // Stage 3: Warmth + Parallel High-Band Exciter + Dynamics + Studio Room Reverb
    this.shaper = context.createWaveShaper();
    this.shaper.oversample = 'none';
    this.shaper.curve = makeWarmthCurve(0);
    this.lastWarmth = 0;

    this.exciterHp = context.createBiquadFilter();
    this.exciterHp.type = 'highpass';
    this.exciterHp.frequency.value = 3200;
    this.exciterHp.Q.value = 0.707;

    this.exciterShaper = context.createWaveShaper();
    this.exciterShaper.oversample = 'none';
    this.exciterShaper.curve = makeExciterCurve(0);
    this.lastExciter = 0;

    this.exciterGain = context.createGain();
    this.exciterGain.gain.value = 0;

    this.postToneBus = context.createGain();

    this.compressor = context.createDynamicsCompressor();
    this.compressor.knee.value = 18;

    this.reverbHp = context.createBiquadFilter();
    this.reverbHp.type = 'highpass';
    this.reverbHp.frequency.value = 260;

    this.reverbLp = context.createBiquadFilter();
    this.reverbLp.type = 'lowpass';
    this.reverbLp.frequency.value = 6500;

    this.reverbConvolver = context.createConvolver();
    this.reverbConvolver.buffer = createStudioRoomImpulseResponse(context);

    this.reverbGain = context.createGain();
    this.reverbGain.gain.value = 0;

    this.postDynBus = context.createGain();

    // Stage 4: Mid/Side Stereo Width matrix + Pan + Makeup/Output + Limiter
    this.msSplitter = context.createChannelSplitter(2);
    this.msMerger = context.createChannelMerger(2);
    this.midL = context.createGain();
    this.midL.gain.value = 0.5;
    this.midR = context.createGain();
    this.midR.gain.value = 0.5;
    this.sideLPos = context.createGain();
    this.sideLPos.gain.value = 0.5;
    this.sideRNeg = context.createGain();
    this.sideRNeg.gain.value = -0.5;
    this.midBus = context.createGain();
    this.sideBus = context.createGain();
    this.sideWidthGain = context.createGain();
    this.invSideWidthGain = context.createGain();

    this.panner = context.createStereoPanner();
    this.panner.pan.value = 0;

    this.outputGain = context.createGain();

    this.safetyLimiter = context.createDynamicsCompressor();
    this.safetyLimiter.threshold.value = -1.0;
    this.safetyLimiter.knee.value = 0;
    this.safetyLimiter.ratio.value = 20;
    this.safetyLimiter.attack.value = 0.002;
    this.safetyLimiter.release.value = 0.08;

    // Output metering
    this.splitter = context.createChannelSplitter(2);
    this.analyserLeft = context.createAnalyser();
    this.analyserRight = context.createAnalyser();
    this.analyserLeft.fftSize = 2048;
    this.analyserRight.fftSize = 2048;
    this.analyserLeft.smoothingTimeConstant = 0.8;
    this.analyserRight.smoothingTimeConstant = 0.8;

    // Wire Dry path
    this.input.connect(this.dryGain);
    this.dryGain.connect(this.masterGain);

    // Wire Wet path (Cleanup -> EQ -> Warmth/Exciter -> Comp -> Reverb -> M/S -> Pan -> Out -> Limiter)
    this.input.connect(this.hpf);
    this.hpf.connect(this.hpf2);
    this.hpf2.connect(this.notch1);
    this.notch1.connect(this.notch2);
    this.notch2.connect(this.roomCutEq);
    this.roomCutEq.connect(this.lpf);
    this.lpf.connect(this.lpf2);
    // Direct connection active immediately; Noise Gate worklet splices in once loaded
    this.lpf2.connect(this.subEq);

    this.subEq.connect(this.lowEq);
    this.lowEq.connect(this.mudEq);
    this.mudEq.connect(this.midEq);
    this.midEq.connect(this.presenceEq);
    this.presenceEq.connect(this.trebleEq);
    this.trebleEq.connect(this.deEsserEq);
    this.deEsserEq.connect(this.airEq);

    // Warmth + Parallel Exciter
    this.airEq.connect(this.shaper);
    this.shaper.connect(this.postToneBus);
    this.shaper.connect(this.exciterHp);
    this.exciterHp.connect(this.exciterShaper);
    this.exciterShaper.connect(this.exciterGain);
    this.exciterGain.connect(this.postToneBus);

    // Compressor + Parallel Studio Room Reverb
    this.postToneBus.connect(this.compressor);
    this.compressor.connect(this.postDynBus);
    this.compressor.connect(this.reverbHp);
    this.reverbHp.connect(this.reverbLp);
    this.reverbLp.connect(this.reverbConvolver);
    this.reverbConvolver.connect(this.reverbGain);
    this.reverbGain.connect(this.postDynBus);

    // Encode L/R -> M/S
    this.postDynBus.connect(this.msSplitter);
    this.msSplitter.connect(this.midL, 0);
    this.msSplitter.connect(this.midR, 1);
    this.midL.connect(this.midBus);
    this.midR.connect(this.midBus);

    this.msSplitter.connect(this.sideLPos, 0);
    this.msSplitter.connect(this.sideRNeg, 1);
    this.sideLPos.connect(this.sideBus);
    this.sideRNeg.connect(this.sideBus);

    // Decode M/S -> L/R with width scaling
    this.sideBus.connect(this.sideWidthGain);
    this.sideBus.connect(this.invSideWidthGain);

    this.midBus.connect(this.msMerger, 0, 0);
    this.sideWidthGain.connect(this.msMerger, 0, 0);

    this.midBus.connect(this.msMerger, 0, 1);
    this.invSideWidthGain.connect(this.msMerger, 0, 1);

    this.msMerger.connect(this.panner);
    this.panner.connect(this.outputGain);
    this.outputGain.connect(this.safetyLimiter);
    this.safetyLimiter.connect(this.wetGain);
    this.wetGain.connect(this.masterGain);

    // Wire Master -> Analysers & (optionally) Destination
    this.masterGain.connect(this.splitter);
    this.splitter.connect(this.analyserLeft, 0);
    this.splitter.connect(this.analyserRight, 1);
    if (connectToDestination) {
      this.masterGain.connect(context.destination);
    }

    // Initial A/B state
    this.dryGain.gain.value = 0;
    this.wetGain.gain.value = 1;
    this.masterGain.gain.value = 1;

    // Load real-time Noise Gate AudioWorklet asynchronously (zero blocking)
    void ensureGateWorklet(context).then((ready) => {
      if (!ready || this.gateNode || this.context.state === 'closed') return;
      try {
        const node = new AudioWorkletNode(this.context, GATE_PROCESSOR_NAME, {
          numberOfInputs: 1,
          numberOfOutputs: 1,
          outputChannelCount: [2],
        });
        const thrParam = node.parameters.get('thresholdDb');
        if (thrParam) {
          thrParam.setValueAtTime(this.gateThresholdValue, this.context.currentTime);
        }
        this.lpf2.disconnect(this.subEq);
        this.lpf2.connect(node);
        node.connect(this.subEq);
        this.gateNode = node;
      } catch {
        // Keep direct bypass if AudioWorklet instantiation fails on older browser
      }
    });
  }

  /**
   * Smoothly updates all DSP parameters in real time (zero clicks, zero allocations).
   */
  applyParams(params: AudioParams, peakDbEstimate = -6): void {
    const now = this.context.currentTime;
    const tau = 0.018;

    // 1. Cleanup filters & noise gate
    if (params.cleanupEnabled) {
      const hpfFreq = Math.max(10, params.highPassFreq);
      const lpfFreq = params.lowPassFreq >= 19900 ? 22000 : Math.max(2000, params.lowPassFreq);
      this.hpf.frequency.setTargetAtTime(hpfFreq, now, tau);
      this.lpf.frequency.setTargetAtTime(lpfFreq, now, tau);

      if (params.filterSlope === 24) {
        this.hpf2.frequency.setTargetAtTime(hpfFreq, now, tau);
        this.lpf2.frequency.setTargetAtTime(lpfFreq, now, tau);
      } else {
        this.hpf2.frequency.setTargetAtTime(10, now, tau);
        this.lpf2.frequency.setTargetAtTime(22000, now, tau);
      }

      if (params.humFilterFreq === 50 || params.humFilterFreq === 60) {
        this.notch1.frequency.setTargetAtTime(params.humFilterFreq, now, tau);
        this.notch1.Q.setTargetAtTime(10, now, tau);
        this.notch2.frequency.setTargetAtTime(params.humFilterFreq * 2, now, tau);
        this.notch2.Q.setTargetAtTime(12, now, tau);
      } else {
        this.notch1.frequency.setTargetAtTime(22000, now, tau);
        this.notch1.Q.setTargetAtTime(40, now, tau);
        this.notch2.frequency.setTargetAtTime(22000, now, tau);
        this.notch2.Q.setTargetAtTime(40, now, tau);
      }

      this.roomCutEq.frequency.setTargetAtTime(
        Math.max(120, Math.min(1200, params.roomCutFreq)),
        now,
        tau
      );
      this.roomCutEq.gain.setTargetAtTime(
        params.roomCutGain > 0.1 ? -params.roomCutGain : 0,
        now,
        tau
      );

      this.gateThresholdValue = params.noiseGateThreshold;
    } else {
      this.hpf.frequency.setTargetAtTime(10, now, tau);
      this.hpf2.frequency.setTargetAtTime(10, now, tau);
      this.lpf.frequency.setTargetAtTime(22000, now, tau);
      this.lpf2.frequency.setTargetAtTime(22000, now, tau);
      this.notch1.frequency.setTargetAtTime(22000, now, tau);
      this.notch1.Q.setTargetAtTime(40, now, tau);
      this.notch2.frequency.setTargetAtTime(22000, now, tau);
      this.notch2.Q.setTargetAtTime(40, now, tau);
      this.roomCutEq.gain.setTargetAtTime(0, now, tau);
      this.gateThresholdValue = -80;
    }

    if (this.gateNode) {
      const thrParam = this.gateNode.parameters.get('thresholdDb');
      if (thrParam) {
        thrParam.setTargetAtTime(this.gateThresholdValue, now, tau);
      }
    }

    // 2. 8-Band Parametric EQ + Tunable De-Esser
    if (params.eqEnabled) {
      this.subEq.gain.setTargetAtTime(params.subGain, now, tau);
      this.lowEq.gain.setTargetAtTime(params.lowGain, now, tau);
      this.mudEq.gain.setTargetAtTime(params.mudCut, now, tau);
      this.midEq.gain.setTargetAtTime(params.midGain, now, tau);
      this.presenceEq.gain.setTargetAtTime(params.presenceGain, now, tau);
      this.trebleEq.gain.setTargetAtTime(params.trebleGain, now, tau);
      this.deEsserEq.frequency.setTargetAtTime(
        Math.max(4000, Math.min(9000, params.deEsserFreq)),
        now,
        tau
      );
      this.deEsserEq.gain.setTargetAtTime(params.deEsser > 0.1 ? -params.deEsser : 0, now, tau);
      this.airEq.gain.setTargetAtTime(params.airGain, now, tau);
    } else {
      this.subEq.gain.setTargetAtTime(0, now, tau);
      this.lowEq.gain.setTargetAtTime(0, now, tau);
      this.mudEq.gain.setTargetAtTime(0, now, tau);
      this.midEq.gain.setTargetAtTime(0, now, tau);
      this.presenceEq.gain.setTargetAtTime(0, now, tau);
      this.trebleEq.gain.setTargetAtTime(0, now, tau);
      this.deEsserEq.gain.setTargetAtTime(0, now, tau);
      this.airEq.gain.setTargetAtTime(0, now, tau);
    }

    // 3. Dynamics, warmth, parallel exciter & studio room reverb
    if (params.dynamicsEnabled) {
      const wRounded = Math.round(params.warmth);
      if (wRounded !== this.lastWarmth) {
        this.shaper.curve = makeWarmthCurve(wRounded);
        this.lastWarmth = wRounded;
      }

      const exRounded = Math.round(params.exciter);
      if (exRounded !== this.lastExciter) {
        this.exciterShaper.curve = makeExciterCurve(exRounded);
        this.lastExciter = exRounded;
      }
      this.exciterGain.gain.setTargetAtTime((exRounded / 100) * 0.28, now, tau);

      this.compressor.threshold.setTargetAtTime(params.compThreshold, now, tau);
      this.compressor.knee.setTargetAtTime(Math.max(0, Math.min(40, params.compKnee)), now, tau);
      this.compressor.ratio.setTargetAtTime(Math.max(1, params.compRatio), now, tau);
      this.compressor.attack.setTargetAtTime(Math.max(0.001, params.compAttack / 1000), now, tau);
      this.compressor.release.setTargetAtTime(Math.max(0.02, params.compRelease / 1000), now, tau);

      const wetRev = Math.max(0, Math.min(0.5, params.reverbMix / 100)) * 0.65;
      this.reverbGain.gain.setTargetAtTime(wetRev, now, tau);
    } else {
      if (this.lastWarmth !== 0) {
        this.shaper.curve = makeWarmthCurve(0);
        this.lastWarmth = 0;
      }
      this.exciterGain.gain.setTargetAtTime(0, now, tau);
      this.compressor.threshold.setTargetAtTime(0, now, tau);
      this.compressor.ratio.setTargetAtTime(1, now, tau);
      this.reverbGain.gain.setTargetAtTime(0, now, tau);
    }

    // 4. Stereo width, Pan, Makeup/Output Gain & Safety Limiter
    if (params.outputEnabled) {
      const width = Math.max(0, Math.min(1.6, params.stereoWidth / 100));
      this.sideWidthGain.gain.setTargetAtTime(width, now, tau);
      this.invSideWidthGain.gain.setTargetAtTime(-width, now, tau);
      this.panner.pan.setTargetAtTime(Math.max(-1, Math.min(1, params.pan / 100)), now, tau);

      let totalGainDb = params.outputGain + params.makeupGain;
      if (params.normalizeEnabled) {
        const needed = Math.max(-6, Math.min(16, params.normalizeTarget - peakDbEstimate));
        totalGainDb += needed;
      }
      this.outputGain.gain.setTargetAtTime(dbToLinear(totalGainDb), now, tau);

      if (params.limiterEnabled) {
        this.safetyLimiter.threshold.setTargetAtTime(
          params.normalizeEnabled ? Math.min(-0.1, params.normalizeTarget) : -0.3,
          now,
          tau
        );
        this.safetyLimiter.ratio.setTargetAtTime(20, now, tau);
      } else {
        this.safetyLimiter.threshold.setTargetAtTime(0, now, tau);
        this.safetyLimiter.ratio.setTargetAtTime(1, now, tau);
      }
    } else {
      this.sideWidthGain.gain.setTargetAtTime(1, now, tau);
      this.invSideWidthGain.gain.setTargetAtTime(-1, now, tau);
      this.panner.pan.setTargetAtTime(0, now, tau);
      this.outputGain.gain.setTargetAtTime(1, now, tau);
      this.safetyLimiter.threshold.setTargetAtTime(-0.3, now, tau);
      this.safetyLimiter.ratio.setTargetAtTime(20, now, tau);
    }
  }

  setBypass(bypassed: boolean): void {
    const now = this.context.currentTime;
    this.dryGain.gain.setTargetAtTime(bypassed ? 1 : 0, now, 0.015);
    this.wetGain.gain.setTargetAtTime(bypassed ? 0 : 1, now, 0.015);
  }

  setVolume(volume: number, muted: boolean): void {
    const now = this.context.currentTime;
    this.masterGain.gain.setTargetAtTime(muted ? 0 : Math.max(0, Math.min(1, volume)), now, 0.015);
  }
}
