/*
  SbiRadio - Tu Emisora · audio spectrum display.
*/

import { audio, visualizerCanvas, visualizerDisplay } from "./elements.js";

const BAR_COUNT = 20;
const ATTACK_SMOOTHING = 0.28;
const RELEASE_SMOOTHING = 0.1;
const MAX_VISUAL_FREQUENCY = 8000;

let audioContext;
let analyser;
let frequencyData;
let barLevels;
let canvasContext;
let animationFrame = 0;
let barColor = "#7dffa8";
let barGradient;
let gradientHeight = 0;
let analysisUnavailable = false;

const updateBarGradient = (height) => {
  if (!canvasContext || height <= 0 || gradientHeight === height) return;

  barGradient = canvasContext.createLinearGradient(0, height, 0, 0);
  barGradient.addColorStop(0, "#176341");
  barGradient.addColorStop(0.55, barColor);
  barGradient.addColorStop(1, "#e0ffe8");
  gradientHeight = height;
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
    nextAnalyser.fftSize = 512;
    nextAnalyser.smoothingTimeConstant = 0.84;
    source.connect(nextAnalyser);
    nextAnalyser.connect(context.destination);
    audioContext = context;
    analyser = nextAnalyser;
    frequencyData = new Uint8Array(analyser.frequencyBinCount);
    barLevels = new Float32Array(BAR_COUNT);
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

  analyser.getByteFrequencyData(frequencyData);
  canvasContext.clearRect(0, 0, width, height);
  updateBarGradient(height);
  canvasContext.fillStyle = barGradient || barColor;
  canvasContext.shadowColor = barColor;
  canvasContext.shadowBlur = 5;

  const gap = 2;
  const barWidth = (width - gap * (BAR_COUNT + 1)) / BAR_COUNT;
  const usableBins = Math.max(1, Math.floor(frequencyData.length * 0.85));
  const binFrequency = audioContext.sampleRate / analyser.fftSize;
  const maxBin = Math.max(
    1,
    Math.min(
      usableBins - 1,
      Math.floor(MAX_VISUAL_FREQUENCY / binFrequency),
    ),
  );
  const maxLogBin = Math.log(maxBin);
  const bandCount = BAR_COUNT / 2;

  for (let index = 0; index < BAR_COUNT; index += 1) {
    const distanceFromCenter = Math.abs(index - (BAR_COUNT - 1) / 2);
    const pairIndex = Math.floor(distanceFromCenter);
    const firstBin = Math.max(
      1,
      Math.floor(Math.exp((pairIndex / bandCount) * maxLogBin)),
    );
    const lastBin = Math.max(
      firstBin,
      Math.min(
        maxBin,
        Math.ceil(Math.exp(((pairIndex + 1) / bandCount) * maxLogBin)),
      ),
    );
    let targetLevel = 0;
    for (let bin = firstBin; bin <= lastBin; bin += 1) {
      targetLevel = Math.max(targetLevel, frequencyData[bin] / 255);
    }

    const smoothing =
      targetLevel > barLevels[index]
        ? ATTACK_SMOOTHING
        : RELEASE_SMOOTHING;
    barLevels[index] += (targetLevel - barLevels[index]) * smoothing;
    const level = barLevels[index];
    const barHeight = Math.max(1.5, level * height * 0.82);
    const x = gap + index * (barWidth + gap);
    canvasContext.fillRect(x, height - barHeight - 2, barWidth, barHeight);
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
  resizeCanvas();
  window.addEventListener("resize", resizeCanvas);
  audio.addEventListener("play", startVisualizer);
  audio.addEventListener("pause", stopVisualizer);
  audio.addEventListener("ended", stopVisualizer);

  if (!audio.paused) startVisualizer();
};
