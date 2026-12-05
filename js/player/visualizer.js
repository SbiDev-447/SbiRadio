/*
  SbiRadio - Tu Emisora · audio spectrum display.
*/

'use strict';

import {
  audio,
  visualizerCanvas,
  visualizerDisplay,
  visualizerModeButtons,
  visualizerModeControls,
} from "./elements.js";

const BAR_COUNT = 20;
const MOBILE_BAR_COUNT = 12;
const IDLE_SEGMENT_COLOR = "#173b2b";
const PEAK_COLOR = "#e0b84c";
const SEGMENTED_ATTACK = 0.32;
const SEGMENTED_RELEASE = 0.08;
const SEGMENTED_PEAK_HOLD_FRAMES = 8;
const SEGMENTED_PEAK_FALL_RATE = 0.018;
const LOWER_CUTOFF_FREQUENCY = 50;
const UPPER_CUTOFF_FREQUENCY = 10000;
const FREQUENCY_EQ_EXPONENT = 0.85;
const NOISE_REDUCTION = 0.78;
const NOISE_FLOOR_DB = -85;
const FALL_STEP = 0.028;
const AUTOSENS_TARGET_LEVEL = 0.82;
const AUTOSENS_ENVELOPE_ATTACK = 0.18;
const AUTOSENS_ENVELOPE_RELEASE = 0.04;
const AUTOSENS_GAIN_ATTACK = 0.15;
const AUTOSENS_GAIN_RELEASE = 0.02;
const MAX_SENSITIVITY = 1000;

let audioContext;
let analyser;
let frequencyData;
let timeDomainData;
let bandMagnitudes;
let barLevels;
let barPeaks;
let barFalls;
let previousFrameLevels;
let segmentedBarLevels;
let segmentedPeakLevels;
let segmentedPeakTimers;
let canvasContext;
let animationFrame = 0;
let barColor = "#7dffa8";
let barGradient;
let gradientHeight = 0;
let analysisUnavailable = false;
let currentBarCount = BAR_COUNT;
let sensitivity = 1;
let magnitudeEnvelope = 0;
let lastFrameTime = 0;
let visualizerMode = "cava";

const setVisualizerMode = (mode) => {
  if (
    !["cava", "segmented", "wave", "matrix", "circular"].includes(mode) ||
    !visualizerDisplay
  ) {
    return;
  }

  if (mode !== visualizerMode) {
    barLevels?.fill(0);
    barPeaks?.fill(0);
    barFalls?.fill(0);
    previousFrameLevels?.fill(0);
    segmentedBarLevels?.fill(0);
    segmentedPeakLevels?.fill(0);
    segmentedPeakTimers?.fill(0);
  }

  visualizerMode = mode;
  visualizerDisplay.dataset.mode = mode;
  visualizerModeButtons.forEach((button) => {
    button.setAttribute(
      "aria-pressed",
      String(button.dataset.visualizerMode === mode),
    );
  });
};

const updateBarGradient = (height) => {
  if (!canvasContext || height <= 0 || gradientHeight === height) return;

  barGradient = canvasContext.createLinearGradient(0, height, 0, 0);
  barGradient.addColorStop(0, "#176341");
  barGradient.addColorStop(0.55, barColor);
  barGradient.addColorStop(1, "#e0ffe8");
  gradientHeight = height;
};

const drawCircularWaveform = (timeDomainData, width, height) => {
  const centerX = width / 2;
  const centerY = height / 2;
  const minDimension = Math.min(width, height);
  const baseRadius = minDimension * 0.3;
  const radialRange = minDimension * 0.14;
  const gridRadius = minDimension * 0.46;
  const sampleCount = Math.min(160, timeDomainData.length);
  const colorStops = [
    [0, 195],
    [0.23, 185],
    [0.39, 35],
    [0.62, 95],
    [0.81, 150],
    [1, 195],
  ];
  const hueAt = (progress) => {
    for (let index = 1; index < colorStops.length; index += 1) {
      const [endPosition, endHue] = colorStops[index];
      if (progress <= endPosition) {
        const [startPosition, startHue] = colorStops[index - 1];
        const blend =
          (progress - startPosition) / (endPosition - startPosition);
        return startHue + (endHue - startHue) * blend;
      }
    }

    return colorStops[colorStops.length - 1][1];
  };
  const createWavePoints = (sampleOffset, radialOffset, amplitudeScale) => {
    const amplitudes = new Float32Array(sampleCount);
    for (let index = 0; index < sampleCount; index += 1) {
      const sampleIndex =
        (Math.floor((index / sampleCount) * timeDomainData.length) +
          sampleOffset) %
        timeDomainData.length;
      amplitudes[index] = (timeDomainData[sampleIndex] - 128) / 128;
    }

    const seamAmplitude =
      (amplitudes[0] + amplitudes[amplitudes.length - 1]) / 2;
    return Array.from(amplitudes, (signalAmplitude, index) => {
      const progress = index / sampleCount;
      const seamBlend = Math.min(1, Math.min(progress, 1 - progress) / 0.06);
      const amplitude =
        seamAmplitude * (1 - seamBlend) + signalAmplitude * seamBlend;
      const waveShape = Math.tanh(amplitude * 2.2) * amplitudeScale;
      const angle = progress * Math.PI * 2 - Math.PI / 2;
      const radius =
        baseRadius + radialOffset + waveShape * radialRange;

      return {
        x: centerX + Math.cos(angle) * radius,
        y: centerY + Math.sin(angle) * radius,
      };
    });
  };
  const points = createWavePoints(0, 0, 1);
  const surroundingWaves = [
    {
      points: createWavePoints(360, -minDimension * 0.075, 0.5),
      color: "#7dffa8",
      opacity: 0.52,
    },
    {
      points: createWavePoints(720, minDimension * 0.075, 0.5),
      color: "#72d7ee",
      opacity: 0.58,
    },
  ];

  canvasContext.save();
  canvasContext.strokeStyle = "#54717d";
  canvasContext.lineWidth = 0.8;
  canvasContext.globalAlpha = 0.3;
  canvasContext.shadowBlur = 0;

  for (let ring = 1; ring <= 5; ring += 1) {
    canvasContext.beginPath();
    canvasContext.arc(
      centerX,
      centerY,
      (gridRadius * ring) / 5,
      0,
      Math.PI * 2,
    );
    canvasContext.stroke();
  }

  for (let spoke = 0; spoke < 32; spoke += 1) {
    const angle = (spoke / 32) * Math.PI * 2;
    canvasContext.beginPath();
    canvasContext.moveTo(centerX, centerY);
    canvasContext.lineTo(
      centerX + Math.cos(angle) * gridRadius,
      centerY + Math.sin(angle) * gridRadius,
    );
    canvasContext.stroke();
  }

  canvasContext.beginPath();
  canvasContext.moveTo(points[0].x, points[0].y);
  for (let index = 1; index < points.length; index += 1) {
    canvasContext.lineTo(points[index].x, points[index].y);
  }
  canvasContext.closePath();
  canvasContext.fillStyle = "#27636b";
  canvasContext.globalAlpha = 0.1;
  canvasContext.fill();

  for (const wave of surroundingWaves) {
    canvasContext.beginPath();
    canvasContext.moveTo(wave.points[0].x, wave.points[0].y);
    for (let index = 1; index < wave.points.length; index += 1) {
      canvasContext.lineTo(wave.points[index].x, wave.points[index].y);
    }
    canvasContext.closePath();
    canvasContext.strokeStyle = wave.color;
    canvasContext.globalAlpha = wave.opacity;
    canvasContext.lineWidth = 1.25;
    canvasContext.shadowColor = wave.color;
    canvasContext.shadowBlur = 5;
    canvasContext.stroke();
  }

  canvasContext.beginPath();
  canvasContext.moveTo(points[0].x, points[0].y);
  for (let index = 1; index < points.length; index += 1) {
    canvasContext.lineTo(points[index].x, points[index].y);
  }
  canvasContext.closePath();
  canvasContext.strokeStyle = "#8ae8ed";
  canvasContext.globalAlpha = 0.28;
  canvasContext.lineWidth = 4;
  canvasContext.shadowColor = "#65d9e5";
  canvasContext.shadowBlur = 12;
  canvasContext.stroke();

  canvasContext.lineWidth = 1.5;
  canvasContext.globalAlpha = 0.95;
  canvasContext.lineCap = "round";
  canvasContext.shadowBlur = 7;
  for (let index = 0; index < points.length; index += 1) {
    const point = points[index];
    const nextPoint = points[(index + 1) % points.length];
    const hue = hueAt(index / points.length);
    const spectrumColor = `hsl(${hue}, 88%, 68%)`;

    canvasContext.beginPath();
    canvasContext.moveTo(point.x, point.y);
    canvasContext.lineTo(nextPoint.x, nextPoint.y);
    canvasContext.strokeStyle = spectrumColor;
    canvasContext.shadowColor = spectrumColor;
    canvasContext.stroke();
  }

  canvasContext.beginPath();
  canvasContext.arc(centerX, centerY, 2, 0, Math.PI * 2);
  canvasContext.fillStyle = "#b8f5ff";
  canvasContext.globalAlpha = 0.8;
  canvasContext.shadowColor = "#6bd9f1";
  canvasContext.shadowBlur = 8;
  canvasContext.fill();
  canvasContext.restore();
};

const resizeCanvas = () => {
  if (!canvasContext || !visualizerCanvas) return;

  const { width, height } = visualizerCanvas.getBoundingClientRect();
  const pixelRatio = Math.max(1, window.devicePixelRatio || 1);
  const pixelWidth = Math.max(1, Math.round(width * pixelRatio));
  const pixelHeight = Math.max(1, Math.round(height * pixelRatio));
  if (
    visualizerCanvas.width !== pixelWidth ||
    visualizerCanvas.height !== pixelHeight
  ) {
    visualizerCanvas.width = pixelWidth;
    visualizerCanvas.height = pixelHeight;
    gradientHeight = 0;
  }
  canvasContext.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
  updateBarGradient(height);
};

const createAudioGraph = () => {
  if (analyser) return true;
  if (analysisUnavailable) return false;

  const AudioContextConstructor =
    window.AudioContext || window.webkitAudioContext;
  if (!audio || !AudioContextConstructor) return false;

  let context;
  let source;
  let nextAnalyser;

  try {
    context = new AudioContextConstructor();
    source = context.createMediaElementSource(audio);
    nextAnalyser = context.createAnalyser();
    nextAnalyser.fftSize = 4096;
    nextAnalyser.smoothingTimeConstant = 0.25;
    nextAnalyser.minDecibels = -100;
    nextAnalyser.maxDecibels = 0;
    source.connect(nextAnalyser);
    nextAnalyser.connect(context.destination);
    audioContext = context;
    analyser = nextAnalyser;
    frequencyData = new Float32Array(analyser.frequencyBinCount);
    timeDomainData = new Uint8Array(analyser.fftSize);
    bandMagnitudes = new Float32Array(BAR_COUNT);
    barLevels = new Float32Array(BAR_COUNT);
    barPeaks = new Float32Array(BAR_COUNT);
    barFalls = new Float32Array(BAR_COUNT);
    previousFrameLevels = new Float32Array(BAR_COUNT);
    segmentedBarLevels = new Float32Array(BAR_COUNT);
    segmentedPeakLevels = new Float32Array(BAR_COUNT);
    segmentedPeakTimers = new Uint8Array(BAR_COUNT);
    return true;
  } catch {
    if (source && context) {
      try {
        source.disconnect();
        source.connect(context.destination);
        audioContext = context;
        void audioContext.resume().catch(() => {});
      } catch {
        // Leave the context open if the media source has already been created.
      }
      analysisUnavailable = true;
    }
    if (!source && context) void context.close().catch(() => {});
    return false;
  }
};

const stopVisualizer = () => {
  if (animationFrame) {
    window.cancelAnimationFrame(animationFrame);
    animationFrame = 0;
  }

  barLevels?.fill(0);
  barPeaks?.fill(0);
  barFalls?.fill(0);
  previousFrameLevels?.fill(0);
  segmentedBarLevels?.fill(0);
  segmentedPeakLevels?.fill(0);
  segmentedPeakTimers?.fill(0);
  lastFrameTime = 0;
  if (!canvasContext || !visualizerCanvas) return;

  canvasContext.setTransform(1, 0, 0, 1, 0, 0);
  canvasContext.clearRect(
    0,
    0,
    visualizerCanvas.width,
    visualizerCanvas.height,
  );
  resizeCanvas();
};

const drawFrame = () => {
  animationFrame = 0;
  if (!audio || audio.paused || audio.ended || !analyser || !canvasContext) {
    stopVisualizer();
    return;
  }

  const { width, height } = visualizerCanvas.getBoundingClientRect();
  if (width <= 0 || height <= 0) {
    animationFrame = window.requestAnimationFrame(drawFrame);
    return;
  }

  const now = performance.now();
  const frameScale = lastFrameTime
    ? Math.min(3, Math.max(0.25, (now - lastFrameTime) / (1000 / 60)))
    : 1;
  lastFrameTime = now;
  const frameRateMod = (66 / 60) * frameScale;
  const gravityMod =
    frameRateMod ** 2.5 * 2 / NOISE_REDUCTION;

  canvasContext.clearRect(0, 0, width, height);
  updateBarGradient(height);
  canvasContext.fillStyle = barGradient || barColor;
  canvasContext.shadowColor = barColor;
  canvasContext.shadowBlur = 5;

  if (visualizerMode === "wave" || visualizerMode === "circular") {
    analyser.getByteTimeDomainData(timeDomainData);
    if (visualizerMode === "circular") {
      drawCircularWaveform(timeDomainData, width, height);
      animationFrame = window.requestAnimationFrame(drawFrame);
      return;
    }

    const sampleCount = Math.min(
      timeDomainData.length,
      Math.max(2, Math.floor(width * 2)),
    );

    canvasContext.beginPath();
    for (let index = 0; index < sampleCount; index += 1) {
      const sampleIndex = Math.floor(
        (index / (sampleCount - 1)) * (timeDomainData.length - 1),
      );
      const x = (index / (sampleCount - 1)) * width;
      const amplitude = (timeDomainData[sampleIndex] - 128) / 128;
      const y = height * 0.5 - amplitude * height * 0.42;

      if (index === 0) {
        canvasContext.moveTo(x, y);
      } else {
        canvasContext.lineTo(x, y);
      }
    }

    canvasContext.strokeStyle = barColor;
    canvasContext.lineWidth = 2;
    canvasContext.lineCap = "round";
    canvasContext.lineJoin = "round";
    canvasContext.shadowBlur = 8;
    canvasContext.stroke();
    animationFrame = window.requestAnimationFrame(drawFrame);
    return;
  }

  analyser.getFloatFrequencyData(frequencyData);

  const isMobile = window.matchMedia?.("(max-width: 760px)")?.matches ?? false;
  const barCount = isMobile ? MOBILE_BAR_COUNT : BAR_COUNT;
  if (barCount !== currentBarCount) {
    barLevels.fill(0);
    barPeaks.fill(0);
    barFalls.fill(0);
    previousFrameLevels.fill(0);
    segmentedBarLevels.fill(0);
    segmentedPeakLevels.fill(0);
    segmentedPeakTimers.fill(0);
    currentBarCount = barCount;
  }

  const barGap = Math.min(5, Math.max(2, width / (barCount * 6)));
  const barWidth = (width - barGap * (barCount + 1)) / barCount;
  const segmentGap = 2;
  const segmentHeight = Math.max(3, Math.min(8, height / 30));
  const verticalPadding = 8;
  const segmentCount = Math.max(
    1,
    Math.floor(
      (height - verticalPadding * 2 + segmentGap) /
        (segmentHeight + segmentGap),
    ),
  );
  const binFrequency = audioContext.sampleRate / analyser.fftSize;
  const lowerCutoff = Math.max(LOWER_CUTOFF_FREQUENCY, binFrequency);
  const upperCutoff = Math.min(
    UPPER_CUTOFF_FREQUENCY,
    audioContext.sampleRate / 2,
  );
  const highestBin = Math.min(
    frequencyData.length - 1,
    Math.floor(upperCutoff / binFrequency),
  );
  const actualUpperCutoff = highestBin * binFrequency;
  const logRange = Math.log(actualUpperCutoff / lowerCutoff);
  let maxBandMagnitude = 0;
  for (let index = 0; index < barCount; index += 1) {
    const lowerFrequency =
      lowerCutoff * Math.exp((index / barCount) * logRange);
    const upperFrequency =
      lowerCutoff * Math.exp(((index + 1) / barCount) * logRange);
    const firstBin = Math.max(
      1,
      Math.min(highestBin, Math.ceil(lowerFrequency / binFrequency)),
    );
    const lastBin = Math.min(
      highestBin,
      Math.max(firstBin, Math.floor(upperFrequency / binFrequency)),
    );
    let magnitudeSum = 0;
    let binCount = 0;
    for (let bin = firstBin; bin <= lastBin; bin += 1) {
      const decibels = frequencyData[bin];
      if (!Number.isFinite(decibels) || decibels <= NOISE_FLOOR_DB) {
        continue;
      }

      magnitudeSum += 10 ** (decibels / 20);
      binCount += 1;
    }

    const meanMagnitude = binCount > 0 ? magnitudeSum / binCount : 0;
    const equalizer = (upperFrequency / LOWER_CUTOFF_FREQUENCY) ** FREQUENCY_EQ_EXPONENT;
    bandMagnitudes[index] = meanMagnitude * equalizer;
    maxBandMagnitude = Math.max(maxBandMagnitude, bandMagnitudes[index]);
  }

  if (maxBandMagnitude > 0.00005) {
    const envelopeRate =
      maxBandMagnitude > magnitudeEnvelope
        ? AUTOSENS_ENVELOPE_ATTACK
        : AUTOSENS_ENVELOPE_RELEASE;
    const envelopeBlend = 1 - (1 - envelopeRate) ** frameScale;
    magnitudeEnvelope +=
      (maxBandMagnitude - magnitudeEnvelope) * envelopeBlend;

    const targetSensitivity = Math.min(
      MAX_SENSITIVITY,
      AUTOSENS_TARGET_LEVEL / Math.max(magnitudeEnvelope, 0.00001),
    );
    const sensitivityRate =
      targetSensitivity < sensitivity
        ? AUTOSENS_GAIN_ATTACK
        : AUTOSENS_GAIN_RELEASE;
    const sensitivityBlend = 1 - (1 - sensitivityRate) ** frameScale;
    sensitivity += (targetSensitivity - sensitivity) * sensitivityBlend;
  }
  sensitivity = Math.max(0.001, Math.min(MAX_SENSITIVITY, sensitivity));

  for (let index = 0; index < barCount; index += 1) {
    const targetLevel = Math.min(1, bandMagnitudes[index] * sensitivity);
    const segmentedSmoothing =
      targetLevel > segmentedBarLevels[index]
        ? SEGMENTED_ATTACK
        : SEGMENTED_RELEASE;
    segmentedBarLevels[index] +=
      (targetLevel - segmentedBarLevels[index]) * segmentedSmoothing;

    if (segmentedBarLevels[index] >= segmentedPeakLevels[index]) {
      segmentedPeakLevels[index] = segmentedBarLevels[index];
      segmentedPeakTimers[index] = SEGMENTED_PEAK_HOLD_FRAMES;
    } else if (segmentedPeakTimers[index] > 0) {
      segmentedPeakTimers[index] -= 1;
    } else {
      segmentedPeakLevels[index] = Math.max(
        segmentedBarLevels[index],
        segmentedPeakLevels[index] - SEGMENTED_PEAK_FALL_RATE * frameScale,
      );
    }

    let falloffLevel = targetLevel;

    if (targetLevel < previousFrameLevels[index]) {
      barFalls[index] += FALL_STEP * frameScale;
      falloffLevel =
        barPeaks[index] *
        (1 - barFalls[index] ** 2 * gravityMod);
      falloffLevel = Math.max(0, falloffLevel);
    } else {
      barPeaks[index] = targetLevel;
      barFalls[index] = 0;
    }
    previousFrameLevels[index] = falloffLevel;

    barLevels[index] = Math.min(
      1,
      Math.max(
        0,
        barLevels[index] * NOISE_REDUCTION +
          falloffLevel * (1 - NOISE_REDUCTION),
      ),
    );
    const level = barLevels[index];
    const x = barGap + index * (barWidth + barGap);

    if (visualizerMode === "segmented") {
      const segmentedLevel = segmentedBarLevels[index];
      const activeSegments = Math.round(segmentedLevel * segmentCount);
      const peakSegment = Math.min(
        segmentCount - 1,
        Math.floor(segmentedPeakLevels[index] * segmentCount),
      );

      for (let segment = 0; segment < segmentCount; segment += 1) {
        const y =
          height -
          verticalPadding -
          segmentHeight -
          segment * (segmentHeight + segmentGap);
        const isPeak =
          segmentedPeakLevels[index] > 0.02 && segment === peakSegment;
        const isActive = segment < activeSegments;

        canvasContext.fillStyle = isPeak
          ? PEAK_COLOR
          : isActive
            ? barGradient || barColor
            : IDLE_SEGMENT_COLOR;
        canvasContext.shadowColor = isPeak ? PEAK_COLOR : barColor;
        canvasContext.shadowBlur = isPeak || isActive ? 5 : 0;
        canvasContext.fillRect(x, y, barWidth, segmentHeight);
      }
    } else if (visualizerMode !== "matrix") {
      const barHeight = Math.max(1.5, level * height * 0.82);
      canvasContext.fillStyle = barGradient || barColor;
      canvasContext.shadowColor = barColor;
      canvasContext.shadowBlur = 5;
      canvasContext.fillRect(x, height - barHeight - 2, barWidth, barHeight);
    }
  }

  if (visualizerMode === "matrix") {
    const matrixColumnCount = isMobile ? 18 : 32;
    const matrixGap = Math.min(
      4,
      Math.max(1.5, width / (matrixColumnCount * 7)),
    );
    const matrixColumnWidth =
      (width - matrixGap * (matrixColumnCount + 1)) / matrixColumnCount;
    const dotRadius = Math.max(
      1.25,
      Math.min(3, matrixColumnWidth * 0.2, segmentHeight * 0.38),
    );
    const dotStep = segmentHeight + segmentGap;

    for (let column = 0; column < matrixColumnCount; column += 1) {
      const bandPosition =
        (column / (matrixColumnCount - 1)) * (barCount - 1);
      const lowerBand = Math.floor(bandPosition);
      const upperBand = Math.min(barCount - 1, lowerBand + 1);
      const blend = bandPosition - lowerBand;
      const level =
        segmentedBarLevels[lowerBand] * (1 - blend) +
        segmentedBarLevels[upperBand] * blend;
      const activeDots = Math.round(level * segmentCount);
      const x = matrixGap + column * (matrixColumnWidth + matrixGap);

      for (let dot = 0; dot < segmentCount; dot += 1) {
        const y = height - verticalPadding - dotRadius - dot * dotStep;
        const isActive = dot < activeDots;

        canvasContext.beginPath();
        canvasContext.arc(
          x + matrixColumnWidth / 2,
          y,
          dotRadius,
          0,
          Math.PI * 2,
        );
        canvasContext.fillStyle = isActive
          ? barGradient || barColor
          : IDLE_SEGMENT_COLOR;
        canvasContext.shadowColor = barColor;
        canvasContext.shadowBlur = isActive ? 4 : 0;
        canvasContext.fill();
      }
    }
  }

  animationFrame = window.requestAnimationFrame(drawFrame);
};

export const startVisualizer = () => {
  if (!visualizerDisplay || !visualizerCanvas || !createAudioGraph()) return;

  if (audioContext.state === "suspended") {
    void audioContext.resume().catch(() => {});
  }

  if (!audio || audio.paused || audio.ended) return;

  if (!animationFrame) {
    animationFrame = window.requestAnimationFrame(drawFrame);
  }
};

export const initVisualizer = () => {
  if (!audio || !visualizerDisplay || !visualizerCanvas) return;

  try {
    canvasContext = visualizerCanvas.getContext("2d");
  } catch {
    return;
  }
  if (!canvasContext) return;

  barColor =
    getComputedStyle(visualizerDisplay)
      .getPropertyValue("--visualizer-color")
      .trim() || barColor;
  setVisualizerMode("cava");
  if (visualizerModeControls && visualizerModeButtons.length > 0) {
    visualizerModeControls.hidden = false;
    visualizerModeButtons.forEach((button) => {
      button.addEventListener("click", () => {
        setVisualizerMode(button.dataset.visualizerMode);
      });
    });
  }
  resizeCanvas();
  window.addEventListener("resize", resizeCanvas);
  audio.addEventListener("play", startVisualizer);
  audio.addEventListener("pause", stopVisualizer);
  audio.addEventListener("ended", stopVisualizer);

  if (!audio.paused) startVisualizer();
};
