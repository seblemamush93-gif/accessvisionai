import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Camera,
  CameraOff,
  Eye,
  Mic,
  Square,
} from 'lucide-react';
import { CameraViewfinder } from './components/CameraViewfinder';
import { DescriptionPanel } from './components/DescriptionPanel';
import { LANGUAGE_LIST, LANGUAGES } from './i18n/languages';
import type {
  AskResponse,
  HazardLevel,
  HistoryItem,
  LanguageCode,
  VisionAnalysis,
} from './types/vision';
import {
  getOrUnlockAudioContext,
  playCameraStartCue,
  playCameraStopCue,
  playHazardAlertCue,
  playListeningCue,
} from './utils/soundCues';

function formatTime(): string {
  const now = new Date();
  return now.toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const base64 = result.includes(',') ? result.split(',')[1] : result;
      resolve(base64);
    };
    reader.onerror = () => reject(new Error('Failed to read audio recording'));
    reader.readAsDataURL(blob);
  });
}

function resampleTo16kPcm16(input: Float32Array, inputSampleRate: number): Int16Array {
  const targetRate = 16000;
  if (inputSampleRate === targetRate) {
    const out = new Int16Array(input.length);
    for (let i = 0; i < input.length; i++) {
      const s = Math.max(-1, Math.min(1, input[i]));
      out[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
    }
    return out;
  }
  const ratio = inputSampleRate / targetRate;
  const newLength = Math.max(1, Math.round(input.length / ratio));
  const out = new Int16Array(newLength);
  for (let i = 0; i < newLength; i++) {
    const srcIdx = i * ratio;
    const i0 = Math.floor(srcIdx);
    const i1 = Math.min(input.length - 1, i0 + 1);
    const frac = srcIdx - i0;
    const sample = input[i0] * (1 - frac) + input[i1] * frac;
    const s = Math.max(-1, Math.min(1, sample));
    out[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
  }
  return out;
}

function encodePcmChunksToWavBase64(chunks: Int16Array[], sampleRate = 16000): string {
  let totalSamples = 0;
  for (const c of chunks) {
    totalSamples += c.length;
  }
  const dataBytes = totalSamples * 2;
  const buffer = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(buffer);
  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };
  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataBytes, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, dataBytes, true);

  let byteOffset = 44;
  for (const c of chunks) {
    for (let i = 0; i < c.length; i++) {
      view.setInt16(byteOffset, c[i], true);
      byteOffset += 2;
    }
  }

  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

export default function App() {
  const [language, setLanguage] = useState<LanguageCode>('am');
  const [isCameraActive, setIsCameraActive] = useState(false);
  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [isListening, setIsListening] = useState(false);
  const [isAnswering, setIsAnswering] = useState(false);
  const [latestAnalysis, setLatestAnalysis] = useState<VisionAnalysis | null>(null);
  const [latestAudioBase64, setLatestAudioBase64] = useState<string | undefined>(undefined);
  const [history, setHistory] = useState<HistoryItem[]>([]);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const langConfig = LANGUAGES[language];
  const { ui } = langConfig;

  // Refs for race-free async camera & audio lifecycle
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const isCameraActiveRef = useRef(false);
  const cameraStartedAtRef = useRef(0);
  const languageRef = useRef<LanguageCode>('am');
  const facingModeRef = useRef<'environment' | 'user'>('environment');
  const sessionIdRef = useRef(0);
  const lastSpeechRef = useRef<string>('');
  const lastSpokenPlaceRef = useRef<string>('');

  const loopTimerRef = useRef<number | null>(null);
  const watchTimerRef = useRef<number | null>(null);
  const watchdogTimerRef = useRef<number | null>(null);
  const prefetchTimerRef = useRef<number | null>(null);
  const analyzeAbortRef = useRef<AbortController | null>(null);
  const watchAbortRef = useRef<AbortController | null>(null);
  const speakAbortRef = useRef<AbortController | null>(null);
  const askAbortRef = useRef<AbortController | null>(null);
  const ttsAbortRef = useRef<AbortController | null>(null);
  const prefetchAbortRef = useRef<AbortController | null>(null);

  // Real-time barge-in & continuous speech refs
  const speechEpochRef = useRef(0);
  const activeTurnIdRef = useRef(0);
  const speechStartedAtRef = useRef(0);
  const isSpeakingRef = useRef(false);
  const narrationBusyRef = useRef(false);
  const isListeningRef = useRef(false);
  const isAnsweringRef = useRef(false);
  const watchInFlightRef = useRef(false);
  const lastSpokenHazardRef = useRef<HazardLevel>('clear');
  const pendingAnalysisRef = useRef<{
    analysis: VisionAnalysis;
    capturedAt: number;
    capturedLuma?: Uint8Array | null;
  } | null>(null);
  const prefetchedTurnRef = useRef<{
    analysis: VisionAnalysis;
    audioBase64?: string;
    audioPromise?: Promise<string | undefined>;
    capturedAt: number;
    language: LanguageCode;
    capturedLuma?: Uint8Array | null;
  } | null>(null);
  const prefetchPromiseRef = useRef<
    Promise<{
      analysis: VisionAnalysis;
      audioBase64?: string;
      audioPromise?: Promise<string | undefined>;
      capturedAt: number;
      language: LanguageCode;
      capturedLuma?: Uint8Array | null;
    } | null> | null
  >(null);
  const latestAnalysisRef = useRef<VisionAnalysis | null>(null);
  const historyRef = useRef<HistoryItem[]>([]);
  const analysisVersionRef = useRef(0);
  const lastVisionCallAtRef = useRef(0);
  const lastWatchCallAtRef = useRef(0);
  const lastSpokenAnalysisRef = useRef<VisionAnalysis | null>(null);
  const lastSpokenLanguageRef = useRef<LanguageCode>('am');
  const lastStationarySpokenAtRef = useRef(0);
  const stationaryReuseCountRef = useRef(0);
  const diffCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const lastWatchLumaRef = useRef<Uint8Array | null>(null);
  const lastSpokenLumaRef = useRef<Uint8Array | null>(null);
  const lastProgressAtRef = useRef<number>(Date.now());

  // Audio playback refs (AudioBufferSourceNode + streaming queue + HTMLAudio fallback)
  const activeBufferSourceRef = useRef<AudioBufferSourceNode | null>(null);
  const scheduledSourcesRef = useRef<AudioBufferSourceNode[]>([]);
  const activeAudioRef = useRef<HTMLAudioElement | null>(null);
  const activeAudioUrlRef = useRef<string | null>(null);
  const speechResolveRef = useRef<(() => void) | null>(null);
  const speechSafetyTimerRef = useRef<number | null>(null);
  const announcementAudioCacheRef = useRef<Map<LanguageCode, string>>(new Map());
  const translateAbortRef = useRef<AbortController | null>(null);

  // Voice recording & hands-free VAD refs
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const micStreamRef = useRef<MediaStream | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const pcmChunksRef = useRef<Int16Array[]>([]);
  const listenTimeoutRef = useRef<number | null>(null);
  const vadTimerRef = useRef<number | null>(null);
  const vadCleanupRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    languageRef.current = language;
  }, [language]);

  useEffect(() => {
    facingModeRef.current = facingMode;
  }, [facingMode]);

  useEffect(() => {
    latestAnalysisRef.current = latestAnalysis;
  }, [latestAnalysis]);

  useEffect(() => {
    historyRef.current = history;
  }, [history]);

  useEffect(() => {
    isListeningRef.current = isListening;
  }, [isListening]);

  useEffect(() => {
    isAnsweringRef.current = isAnswering;
  }, [isAnswering]);

  const clearPlaybackHandles = useCallback(() => {
    if (speechSafetyTimerRef.current !== null) {
      window.clearTimeout(speechSafetyTimerRef.current);
      speechSafetyTimerRef.current = null;
    }
    if (scheduledSourcesRef.current.length > 0) {
      for (const src of scheduledSourcesRef.current) {
        try {
          src.onended = null;
          src.stop();
          src.disconnect();
        } catch {
          // Ignore already-stopped source
        }
      }
      scheduledSourcesRef.current = [];
    }
    if (activeBufferSourceRef.current) {
      try {
        activeBufferSourceRef.current.onended = null;
        activeBufferSourceRef.current.stop();
        activeBufferSourceRef.current.disconnect();
      } catch {
        // Ignore already-stopped source
      }
      activeBufferSourceRef.current = null;
    }
    if (activeAudioRef.current) {
      try {
        activeAudioRef.current.onended = null;
        activeAudioRef.current.onerror = null;
        activeAudioRef.current.pause();
        activeAudioRef.current.src = '';
      } catch {
        // Ignore cleanup errors
      }
      activeAudioRef.current = null;
    }
    if (activeAudioUrlRef.current) {
      URL.revokeObjectURL(activeAudioUrlRef.current);
      activeAudioUrlRef.current = null;
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // Ignore speechSynthesis errors
      }
    }
    if (speechResolveRef.current) {
      const resolve = speechResolveRef.current;
      speechResolveRef.current = null;
      resolve();
    }
  }, []);

  const stopAllSpeech = useCallback(() => {
    speechEpochRef.current += 1;
    isSpeakingRef.current = false;
    clearPlaybackHandles();
  }, [clearPlaybackHandles]);

  const cancelPrefetch = useCallback(() => {
    if (prefetchTimerRef.current !== null) {
      window.clearTimeout(prefetchTimerRef.current);
      prefetchTimerRef.current = null;
    }
    prefetchAbortRef.current?.abort();
    prefetchAbortRef.current = null;
    prefetchPromiseRef.current = null;
    prefetchedTurnRef.current = null;
  }, []);

  const playAudioOrFallback = useCallback(
    (
      text: string,
      audioBase64?: string,
      bcp47 = 'en-US',
      opts?: { preserveEpoch?: boolean }
    ): Promise<void> => {
      if (opts?.preserveEpoch) {
        clearPlaybackHandles();
      } else {
        stopAllSpeech();
      }
      if (!text.trim()) {
        return Promise.resolve();
      }

      return new Promise((resolve) => {
        speechResolveRef.current = resolve;

        const finish = () => {
          if (speechSafetyTimerRef.current !== null) {
            window.clearTimeout(speechSafetyTimerRef.current);
            speechSafetyTimerRef.current = null;
          }
          if (speechResolveRef.current === resolve) {
            speechResolveRef.current = null;
            resolve();
          }
        };

        // Hard safety net so browser audio/speechSynthesis quirks can never stall continuous narration
        const safetyWaitMs = Math.max(5000, Math.min(20000, text.trim().length * 165));
        speechSafetyTimerRef.current = window.setTimeout(finish, safetyWaitMs);

        if (audioBase64) {
          const playWithHtmlAudio = (bytes: Uint8Array<ArrayBuffer>) => {
            try {
              const blob = new Blob([bytes], { type: 'audio/wav' });
              const url = URL.createObjectURL(blob);
              activeAudioUrlRef.current = url;

              const audio = new Audio(url);
              audio.playbackRate = 1.28;
              activeAudioRef.current = audio;

              audio.onended = () => {
                if (activeAudioUrlRef.current === url) {
                  URL.revokeObjectURL(url);
                  activeAudioUrlRef.current = null;
                }
                finish();
              };
              audio.onerror = finish;
              audio.play().catch(finish);
            } catch {
              finish();
            }
          };

          try {
            const binary = atob(audioBase64);
            const buffer = new ArrayBuffer(binary.length);
            const bytes = new Uint8Array(buffer);
            for (let i = 0; i < binary.length; i++) {
              bytes[i] = binary.charCodeAt(i);
            }

            const ctx = getOrUnlockAudioContext();
            if (ctx) {
              if (ctx.state === 'suspended') {
                ctx.resume().catch(() => {});
              }
              const decodeBuffer = buffer.slice(0);
              ctx
                .decodeAudioData(decodeBuffer)
                .then((audioBuffer) => {
                  // Guard if speech was already cancelled while decoding
                  if (speechResolveRef.current !== resolve) return;
                  const source = ctx.createBufferSource();
                  source.buffer = audioBuffer;
                  source.playbackRate.value = 1.28;
                  source.connect(ctx.destination);
                  activeBufferSourceRef.current = source;
                  source.onended = () => {
                    if (activeBufferSourceRef.current === source) {
                      activeBufferSourceRef.current = null;
                    }
                    finish();
                  };
                  source.start(0);
                })
                .catch(() => {
                  if (speechResolveRef.current === resolve) {
                    playWithHtmlAudio(bytes);
                  }
                });
              return;
            }

            playWithHtmlAudio(bytes);
            return;
          } catch {
            // Fall through to speechSynthesis fallback if WAV decode fails
          }
        }

        // Browser Web Speech fallback if server TTS audio was unavailable
        if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
          const voices = window.speechSynthesis.getVoices();
          const langPrefix = bcp47.split('-')[0].toLowerCase();
          const hasMatchingVoice = voices.some((v) =>
            v.lang.toLowerCase().startsWith(langPrefix)
          );

          if (hasMatchingVoice || langPrefix === 'en' || langPrefix === 'es' || langPrefix === 'ar') {
            const utterance = new SpeechSynthesisUtterance(text);
            utterance.lang = bcp47;
            utterance.rate = 1.15;
            utterance.onend = finish;
            utterance.onerror = finish;
            window.speechSynthesis.speak(utterance);
            return;
          }
        }

        // Readable pacing delay when no voice synthesizer is available so UI updates stay brisk
        const readableWaitMs = Math.min(1200, Math.max(450, text.trim().length * 20));
        window.setTimeout(finish, readableWaitMs);
      });
    },
    [clearPlaybackHandles, stopAllSpeech]
  );

  const sampleVideoLumaStats = useCallback((): {
    luma: Uint8Array;
    meanLuma: number;
    maxLuma: number;
  } | null => {
    const video = videoRef.current;
    if (!video || video.videoWidth === 0 || video.videoHeight === 0) {
      return null;
    }
    if (!diffCanvasRef.current) {
      diffCanvasRef.current = document.createElement('canvas');
      diffCanvasRef.current.width = 32;
      diffCanvasRef.current.height = 24;
    }
    const ctx = diffCanvasRef.current.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;
    ctx.drawImage(video, 0, 0, 32, 24);
    const data = ctx.getImageData(0, 0, 32, 24).data;
    const pixelCount = 32 * 24;
    const luma = new Uint8Array(pixelCount);
    let sum = 0;
    let max = 0;
    for (let i = 0; i < pixelCount; i++) {
      const idx = i * 4;
      const y = (data[idx] * 3 + data[idx + 1] * 6 + data[idx + 2]) / 10;
      luma[i] = y;
      sum += y;
      if (y > max) max = y;
    }
    return {
      luma,
      meanLuma: sum / pixelCount,
      maxLuma: max,
    };
  }, []);

  const captureCurrentFrameBase64 = useCallback(
    (fast = false, ultraFast = false): string | null => {
      const video = videoRef.current;
      const canvas = canvasRef.current;
      if (isCameraActiveRef.current && video && canvas && video.videoWidth > 0 && video.videoHeight > 0) {
        const stats = sampleVideoLumaStats();
        // Skip only truly dead-black initial hardware frames within first 50ms
        if (
          stats &&
          stats.maxLuma < 3 &&
          stats.meanLuma < 1.5 &&
          Date.now() - cameraStartedAtRef.current < 50
        ) {
          return null;
        }

        const maxDim = ultraFast ? 384 : fast ? 448 : 512;
        const targetWidth = Math.min(maxDim, video.videoWidth);
        const scale = targetWidth / video.videoWidth;
        const targetHeight = Math.round(video.videoHeight * scale);
        canvas.width = targetWidth;
        canvas.height = targetHeight;
        const ctx = canvas.getContext('2d');
        if (!ctx) return null;

        // Gently lift dim indoor lighting for Vision clarity without affecting the live display
        if (stats && stats.meanLuma >= 3 && stats.meanLuma < 32) {
          ctx.filter = 'brightness(1.9) contrast(1.25)';
        } else if (stats && stats.meanLuma >= 32 && stats.meanLuma < 65) {
          ctx.filter = 'brightness(1.45) contrast(1.16)';
        } else {
          ctx.filter = 'none';
        }
        ctx.drawImage(video, 0, 0, targetWidth, targetHeight);
        ctx.filter = 'none';
        const dataUrl = canvas.toDataURL('image/jpeg', ultraFast ? 0.64 : fast ? 0.68 : 0.74);
        return dataUrl.split(',')[1] || null;
      }

      return null;
    },
    [sampleVideoLumaStats]
  );

  const captureLumaGrid = useCallback((): Uint8Array | null => {
    if (!isCameraActiveRef.current) return null;
    return sampleVideoLumaStats()?.luma ?? null;
  }, [sampleVideoLumaStats]);

  const computeLumaDiff = useCallback((a: Uint8Array | null, b: Uint8Array | null): number => {
    if (!a || !b || a.length !== b.length || a.length === 0) return 0;
    let totalDiff = 0;
    for (let i = 0; i < a.length; i++) {
      totalDiff += Math.abs(a[i] - b[i]);
    }
    return totalDiff / a.length;
  }, []);

  const computeFrameMotionScore = useCallback(
    (resetBaseline = false): { stepDiff: number; anchorDiff: number } => {
      const luma = captureLumaGrid();
      if (!luma) {
        return { stepDiff: 0, anchorDiff: 0 };
      }

      const prevStep = lastWatchLumaRef.current;
      const prevAnchor = lastSpokenLumaRef.current;
      lastWatchLumaRef.current = luma;

      if (resetBaseline || !prevStep || !prevAnchor) {
        lastSpokenLumaRef.current = luma;
        return { stepDiff: 0, anchorDiff: 0 };
      }

      return {
        stepDiff: computeLumaDiff(luma, prevStep),
        anchorDiff: computeLumaDiff(luma, prevAnchor),
      };
    },
    [captureLumaGrid, computeLumaDiff]
  );

  const getSceneContext = useCallback(
    (ignorePrevious = false) => {
      const luma = captureLumaGrid();
      const anchorDiff =
        luma && lastSpokenLumaRef.current ? computeLumaDiff(luma, lastSpokenLumaRef.current) : 999;
      const prev = lastSpokenAnalysisRef.current;
      const sameLang = lastSpokenLanguageRef.current === languageRef.current;
      const hasAnchor = !ignorePrevious && Boolean(prev) && sameLang;
      const sceneStationary = Boolean(hasAnchor && anchorDiff < 2.8);
      const previousSummary = hasAnchor && prev
        ? [prev.safetyAlert, prev.colorsAndObjects, prev.speechText]
            .filter(Boolean)
            .join(' | ')
            .slice(0, 180)
        : undefined;
      return {
        anchorDiff,
        sceneStationary,
        previousSummary,
        previousPlace: hasAnchor ? lastSpokenPlaceRef.current || prev?.placeContext || undefined : undefined,
        previousHazard: hasAnchor ? prev?.hazardLevel : undefined,
      };
    },
    [captureLumaGrid, computeLumaDiff]
  );

  const stabilizeAnalysisIfStationary = useCallback(
    (next: VisionAnalysis, sceneStationary: boolean, anchorDiff: number, lang: LanguageCode): VisionAnalysis => {
      const prev = lastSpokenAnalysisRef.current;
      if (
        !sceneStationary ||
        !prev ||
        lastSpokenLanguageRef.current !== lang ||
        next.hazardLevel !== prev.hazardLevel ||
        next.isUrgentChange
      ) {
        return next;
      }
      const sameSteps =
        typeof prev.nearestDistanceSteps === 'number' &&
        typeof next.nearestDistanceSteps === 'number' &&
        Math.abs(prev.nearestDistanceSteps - next.nearestDistanceSteps) <= 0.6;
      const samePlace = !next.placeContext || next.placeContext === prev.placeContext;
      const sameObject = !next.nearestObject || next.nearestObject === prev.nearestObject;
      // Only lock identical speech when place, object, step distance, and luma all stayed truly unmoved
      if (anchorDiff < 1.3 && samePlace && sameObject && sameSteps && prev.speechText) {
        return {
          ...next,
          speechText: prev.speechText,
          safetyAlert: prev.safetyAlert || next.safetyAlert,
          directionGuidance: prev.directionGuidance || next.directionGuidance,
          placeContext: prev.placeContext || next.placeContext,
          nearestObject: prev.nearestObject || next.nearestObject,
          nearestDistanceSteps: prev.nearestDistanceSteps ?? next.nearestDistanceSteps,
        };
      }
      return next;
    },
    []
  );

  const recordAnalysisInUi = useCallback(
    (analysis: VisionAnalysis, lang: LanguageCode) => {
      analysisVersionRef.current += 1;
      lastProgressAtRef.current = Date.now();
      setLatestAnalysis(analysis);
      setLatestAudioBase64(undefined);
      lastSpeechRef.current = analysis.speechText;
      lastSpokenAnalysisRef.current = analysis;
      lastSpokenLanguageRef.current = lang;
      lastStationarySpokenAtRef.current = Date.now();
      if (analysis.placeContext) {
        lastSpokenPlaceRef.current = analysis.placeContext;
      }
      lastSpokenHazardRef.current = analysis.hazardLevel;
      computeFrameMotionScore(true);
      setIsAnalyzing(false);
      setErrorMessage(null);

      setHistory((prev) => [
        {
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          kind: 'scene',
          timestamp: formatTime(),
          language: lang,
          text: analysis.speechText,
          hazardLevel: analysis.hazardLevel,
          safetyAlert: analysis.safetyAlert,
        },
        ...prev.slice(0, 14),
      ]);

      if (analysis.hazardLevel === 'danger') {
        playHazardAlertCue();
      }
    },
    [computeFrameMotionScore]
  );

  const consumeSseStreamAndPlay = useCallback(
    async (
      res: Response,
      opts: {
        sessionId: number;
        speechEpoch: number;
        continuous: boolean;
        language?: LanguageCode;
        onAnalysis?: (analysis: VisionAnalysis) => void;
        onAnswer?: (qa: { questionText: string; answerText: string }) => void;
        onActivity?: () => void;
        onPlaybackTailStart?: (remainingMs: number) => void;
        fallbackText?: string;
        bcp47: string;
      }
    ): Promise<boolean> => {
      const {
        sessionId,
        speechEpoch,
        continuous,
        onAnalysis,
        onAnswer,
        onActivity,
        onPlaybackTailStart,
        bcp47,
      } = opts;
      const reader = res.body?.getReader();
      if (!reader) return false;

      const markActivity = () => {
        lastProgressAtRef.current = Date.now();
        onActivity?.();
      };

      const decoder = new TextDecoder();
      let buffer = '';
      let speechText = opts.fallbackText || '';
      let leftoverByte: number | null = null;
      let nextScheduleTime = 0;
      let playedAnyPcmChunk = false;
      let wavBase64: string | undefined;
      let tailStarted = false;
      const playbackRate = 1.28;
      const audioCtx = getOrUnlockAudioContext();

      const triggerTailPrefetch = (estRemainingMs: number) => {
        if (!tailStarted && continuous) {
          tailStarted = true;
          onPlaybackTailStart?.(estRemainingMs);
        }
      };

      const isStillValid = () =>
        sessionId === sessionIdRef.current &&
        speechEpoch === speechEpochRef.current &&
        (!continuous || isCameraActiveRef.current);

      const schedulePcmChunk = (pcmBase64: string) => {
        if (!audioCtx || !isStillValid()) return;
        if (audioCtx.state === 'suspended') {
          audioCtx.resume().catch(() => {});
        }

        const binary = atob(pcmBase64);
        const rawLen = binary.length;
        const totalLen = rawLen + (leftoverByte !== null ? 1 : 0);
        const merged = new Uint8Array(totalLen);
        let offset = 0;
        if (leftoverByte !== null) {
          merged[0] = leftoverByte;
          offset = 1;
          leftoverByte = null;
        }
        for (let i = 0; i < rawLen; i++) {
          merged[offset + i] = binary.charCodeAt(i);
        }

        if (totalLen % 2 === 1) {
          leftoverByte = merged[totalLen - 1];
        }

        const sampleCount = Math.floor(totalLen / 2);
        if (sampleCount <= 0) return;

        const float32 = new Float32Array(sampleCount);
        const view = new DataView(merged.buffer, merged.byteOffset, sampleCount * 2);
        for (let i = 0; i < sampleCount; i++) {
          float32[i] = view.getInt16(i * 2, true) / 32768;
        }

        const audioBuffer = audioCtx.createBuffer(1, sampleCount, 24000);
        audioBuffer.copyToChannel(float32, 0);

        const source = audioCtx.createBufferSource();
        source.buffer = audioBuffer;
        source.playbackRate.value = playbackRate;
        source.connect(audioCtx.destination);

        const now = audioCtx.currentTime;
        if (nextScheduleTime < now + 0.01) {
          nextScheduleTime = now + 0.01;
        }
        source.start(nextScheduleTime);
        nextScheduleTime += audioBuffer.duration / playbackRate;

        scheduledSourcesRef.current.push(source);
        if (!playedAnyPcmChunk) {
          speechStartedAtRef.current = Date.now();
          triggerTailPrefetch(Math.max(1500, speechText.length * 56));
        }
        playedAnyPcmChunk = true;

        source.onended = () => {
          scheduledSourcesRef.current = scheduledSourcesRef.current.filter(
            (s) => s !== source
          );
        };
      };

      const processEventBlock = (block: string) => {
        if (!isStillValid()) return;
        let eventName = 'message';
        const dataLines: string[] = [];
        for (const line of block.split('\n')) {
          if (line.startsWith('event:')) {
            eventName = line.slice(6).trim();
          } else if (line.startsWith('data:')) {
            dataLines.push(line.slice(5).trim());
          }
        }
        const dataStr = dataLines.join('\n');
        if (!dataStr) return;

        if (eventName === 'analysis') {
          markActivity();
          const analysis = JSON.parse(dataStr) as VisionAnalysis;
          speechText = analysis.speechText || '';
          isSpeakingRef.current = true;
          speechStartedAtRef.current = Date.now();
          onAnalysis?.(analysis);
        } else if (eventName === 'answer') {
          markActivity();
          const qa = JSON.parse(dataStr) as { questionText?: string; answerText?: string };
          speechText = qa.answerText || '';
          isSpeakingRef.current = true;
          speechStartedAtRef.current = Date.now();
          onAnswer?.({
            questionText: qa.questionText || '...',
            answerText: speechText,
          });
        } else if (eventName === 'audio') {
          markActivity();
          isSpeakingRef.current = true;
          schedulePcmChunk(dataStr);
        } else if (eventName === 'wav') {
          markActivity();
          wavBase64 = dataStr;
        } else if (eventName === 'tts_unavailable') {
          // Server TTS temporarily unavailable; client falls through to fallback
        } else if (eventName === 'error') {
          const errPayload = JSON.parse(dataStr) as { error?: string };
          throw new Error(errPayload.error || 'Vision stream error.');
        }
      };

      while (true) {
        const { value, done } = await reader.read();
        if (!isStillValid()) {
          await reader.cancel().catch(() => {});
          return false;
        }
        if (value) {
          buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n');
          let sepIdx: number;
          while ((sepIdx = buffer.indexOf('\n\n')) !== -1) {
            const block = buffer.slice(0, sepIdx);
            buffer = buffer.slice(sepIdx + 2);
            if (block.trim()) {
              processEventBlock(block);
            }
          }
        }
        if (done) {
          if (buffer.trim()) {
            processEventBlock(buffer);
          }
          break;
        }
      }

      if (!isStillValid()) return false;

      if (playedAnyPcmChunk && audioCtx) {
        const remainingMs = Math.max(
          0,
          Math.round((nextScheduleTime - audioCtx.currentTime) * 1000)
        );
        if (remainingMs > 25) {
          triggerTailPrefetch(remainingMs);
          await new Promise<void>((resolve) => {
            speechResolveRef.current = resolve;
            const waitMs = continuous
              ? Math.min(12000, Math.max(0, remainingMs - 20))
              : Math.min(12000, remainingMs + 120);
            window.setTimeout(() => {
              if (speechResolveRef.current === resolve) {
                speechResolveRef.current = null;
                resolve();
              }
            }, waitMs);
          });
        }
      } else if (wavBase64 && isStillValid()) {
        speechStartedAtRef.current = Date.now();
        triggerTailPrefetch(2400);
        await playAudioOrFallback(speechText, wavBase64, bcp47, { preserveEpoch: true });
      } else if (speechText && isStillValid()) {
        // Server SSE already exhausted streaming TTS & Live API; fall through directly to browser fallback without wasting another 4s
        speechStartedAtRef.current = Date.now();
        triggerTailPrefetch(1400);
        await playAudioOrFallback(speechText, undefined, bcp47, { preserveEpoch: true });
      }

      if (isStillValid()) {
        isSpeakingRef.current = false;
        return true;
      }
      isSpeakingRef.current = false;
      return false;
    },
    [playAudioOrFallback]
  );

  // Ref-bridged cycle functions so watcher + prefetch + narration loop hand off seamlessly with zero gaps
  const analyzeSingleFrameRef = useRef<
    (
      sessionId: number,
      opts?: { continuous?: boolean; ignorePrevious?: boolean; initialBurst?: boolean }
    ) => Promise<void>
  >(async () => {});

  const schedulePrefetch = useCallback(
    (sessionId: number, remainingMs: number) => {
      if (!isCameraActiveRef.current || sessionId !== sessionIdRef.current) return;
      if (isListeningRef.current || isAnsweringRef.current) return;

      cancelPrefetch();
      const sinceLastCall = Date.now() - lastVisionCallAtRef.current;
      const minSpacingDelay = Math.max(0, 180 - sinceLastCall);
      // Fire Vision prefetch early near tail of playback so frame & analysis are fresh yet ready with 0ms wait
      const leadDelayMs = Math.max(minSpacingDelay, Math.min(80, Math.max(0, remainingMs - 1800)));

      prefetchTimerRef.current = window.setTimeout(() => {
        prefetchTimerRef.current = null;
        if (!isCameraActiveRef.current || sessionId !== sessionIdRef.current) return;
        if (isListeningRef.current || isAnsweringRef.current) return;

        const sceneCtx = getSceneContext(false);
        if (
          sceneCtx.sceneStationary &&
          sceneCtx.anchorDiff < 0.9 &&
          stationaryReuseCountRef.current < 1 &&
          lastSpokenAnalysisRef.current &&
          lastSpokenLanguageRef.current === languageRef.current
        ) {
          return;
        }

        const frameBase64 = captureCurrentFrameBase64(true);
        if (!frameBase64) return;

        const capturedLuma = captureLumaGrid();
        const controller = new AbortController();
        prefetchAbortRef.current = controller;
        const targetLang = languageRef.current;
        const capturedAt = Date.now();
        lastVisionCallAtRef.current = capturedAt;

        const p = (async () => {
          try {
            // Fetch Vision JSON ONLY (includeAudio: false) so it resolves in ~350–550ms instead of blocking on full WAV
            const res = await fetch('/api/vision/watch', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              signal: controller.signal,
              body: JSON.stringify({
                imageBase64: frameBase64,
                mimeType: 'image/jpeg',
                language: targetLang,
                includeAudio: false,
                previousSummary: sceneCtx.previousSummary,
                previousPlace: sceneCtx.previousPlace,
                previousHazard: sceneCtx.previousHazard,
                sceneStationary: sceneCtx.sceneStationary,
              }),
            });
            if (!res.ok) return null;
            const data = (await res.json()) as {
              analysis?: VisionAnalysis;
              skipWatch?: boolean;
            };
            if (
              data.skipWatch ||
              !data.analysis ||
              !isCameraActiveRef.current ||
              sessionId !== sessionIdRef.current
            ) {
              return null;
            }
            const stabilized = stabilizeAnalysisIfStationary(
              data.analysis,
              sceneCtx.sceneStationary,
              sceneCtx.anchorDiff,
              targetLang
            );
            const item: {
              analysis: VisionAnalysis;
              audioBase64?: string;
              audioPromise?: Promise<string | undefined>;
              capturedAt: number;
              language: LanguageCode;
              capturedLuma?: Uint8Array | null;
            } = {
              analysis: stabilized,
              capturedAt,
              language: targetLang,
              capturedLuma,
            };

            prefetchedTurnRef.current = item;
            return item;
          } catch {
            return null;
          } finally {
            if (prefetchAbortRef.current === controller) {
              prefetchAbortRef.current = null;
            }
          }
        })();

        prefetchPromiseRef.current = p;
      }, leadDelayMs);
    },
    [cancelPrefetch, captureCurrentFrameBase64, captureLumaGrid, getSceneContext, stabilizeAnalysisIfStationary]
  );

  const playPrefetchedTurn = useCallback(
    async (
      turn: {
        analysis: VisionAnalysis;
        audioBase64?: string;
        audioPromise?: Promise<string | undefined>;
        capturedAt: number;
        language: LanguageCode;
        capturedLuma?: Uint8Array | null;
      },
      sessionId: number
    ) => {
      if (!isCameraActiveRef.current || sessionId !== sessionIdRef.current) return;
      if (turn.language !== languageRef.current) {
        analyzeSingleFrameRef.current(sessionId, { continuous: true, ignorePrevious: true });
        return;
      }

      let readyAudio = turn.audioBase64;
      if (!readyAudio && turn.audioPromise) {
        readyAudio = await Promise.race([
          turn.audioPromise,
          new Promise<undefined>((r) => window.setTimeout(() => r(undefined), 50)),
        ]);
      }

      if (readyAudio && turn.analysis.speechText) {
        const myTurnId = ++activeTurnIdRef.current;
        narrationBusyRef.current = true;
        lastProgressAtRef.current = Date.now();
        cancelPrefetch();
        stopAllSpeech();
        const myEpoch = speechEpochRef.current;
        isSpeakingRef.current = true;
        speechStartedAtRef.current = Date.now();
        recordAnalysisInUi(turn.analysis, turn.language);
        const estDurationMs = Math.max(1500, turn.analysis.speechText.length * 55);
        schedulePrefetch(sessionId, estDurationMs);
        let scheduledNext = false;
        try {
          await playAudioOrFallback(
            turn.analysis.speechText,
            readyAudio,
            LANGUAGES[turn.language].bcp47,
            { preserveEpoch: true }
          );
          if (
            isCameraActiveRef.current &&
            sessionId === sessionIdRef.current &&
            myEpoch === speechEpochRef.current
          ) {
            isSpeakingRef.current = false;
            scheduledNext = true;
            await handoffToNextTurnRef.current(sessionId);
          }
        } catch {
          if (isCameraActiveRef.current && sessionId === sessionIdRef.current) {
            isSpeakingRef.current = false;
            scheduledNext = true;
            await analyzeSingleFrameRef.current(sessionId, { continuous: true });
          }
        } finally {
          if (myTurnId === activeTurnIdRef.current && !scheduledNext) {
            narrationBusyRef.current = false;
            isSpeakingRef.current = false;
          }
        }
        return;
      }
      await speakAnalysisStreamingRef.current(turn.analysis, sessionId);
    },
    [cancelPrefetch, playAudioOrFallback, recordAnalysisInUi, schedulePrefetch, stopAllSpeech]
  );

  const handoffToNextTurnRef = useRef<(sessionId: number) => Promise<void>>(async () => {});

  const handoffToNextTurn = useCallback(
    async (sessionId: number) => {
      if (!isCameraActiveRef.current || sessionId !== sessionIdRef.current) return;
      if (isListeningRef.current || isAnsweringRef.current) return;

      lastProgressAtRef.current = Date.now();
      const isFrameStillCurrent = (
        candidate: {
          capturedAt: number;
          language?: LanguageCode;
          capturedLuma?: Uint8Array | null;
        },
        maxAgeMs: number
      ) => {
        if (candidate.language && candidate.language !== languageRef.current) return false;
        if (Date.now() - candidate.capturedAt >= maxAgeMs) return false;
        // Reject stale prefetch ONLY if a real scene change happened right after prefetch capture
        if (candidate.capturedLuma) {
          const liveLuma = captureLumaGrid();
          if (liveLuma && computeLumaDiff(liveLuma, candidate.capturedLuma) >= 10) {
            return false;
          }
        }
        return true;
      };

      try {
        // 1. Urgent watcher change result ready? Speak immediately!
        const pending = pendingAnalysisRef.current;
        pendingAnalysisRef.current = null;
        if (pending && isFrameStillCurrent(pending, 4000)) {
          await speakAnalysisStreamingRef.current(pending.analysis, sessionId);
          return;
        }

        // Only reuse cache briefly when camera is rock-still (<0.9 luma diff); ANY walking/motion skips waiting completely
        const currentLuma = captureLumaGrid();
        const anchorDiffNow =
          currentLuma && lastSpokenLumaRef.current
            ? computeLumaDiff(currentLuma, lastSpokenLumaRef.current)
            : 999;
        if (
          anchorDiffNow < 0.9 &&
          lastSpokenAnalysisRef.current &&
          lastSpokenLanguageRef.current === languageRef.current &&
          stationaryReuseCountRef.current < 1
        ) {
          const waitDeadline = Date.now() + 180;
          let prevCheckLuma = currentLuma;
          while (
            Date.now() < waitDeadline &&
            isCameraActiveRef.current &&
            sessionId === sessionIdRef.current &&
            !isListeningRef.current &&
            !isAnsweringRef.current
          ) {
            if (pendingAnalysisRef.current) break;
            await new Promise<void>((r) => window.setTimeout(r, 45));
            lastProgressAtRef.current = Date.now();
            const probeLuma = captureLumaGrid();
            if (probeLuma) {
              const probeStep = prevCheckLuma ? computeLumaDiff(probeLuma, prevCheckLuma) : 0;
              const probeAnchor = lastSpokenLumaRef.current
                ? computeLumaDiff(probeLuma, lastSpokenLumaRef.current)
                : 0;
              prevCheckLuma = probeLuma;
              if (probeStep >= 1.2 || probeAnchor >= 1.4) {
                stationaryReuseCountRef.current = 0;
                cancelPrefetch();
                await analyzeSingleFrameRef.current(sessionId, { continuous: true });
                return;
              }
            }
          }

          if (
            !pendingAnalysisRef.current &&
            isCameraActiveRef.current &&
            sessionId === sessionIdRef.current &&
            !isListeningRef.current &&
            !isAnsweringRef.current &&
            lastSpokenAnalysisRef.current &&
            lastSpokenLanguageRef.current === languageRef.current
          ) {
            stationaryReuseCountRef.current += 1;
            await speakAnalysisStreamingRef.current(lastSpokenAnalysisRef.current, sessionId);
            return;
          }
        } else if (anchorDiffNow >= 1.2) {
          stationaryReuseCountRef.current = 0;
        }

        if (!isCameraActiveRef.current || sessionId !== sessionIdRef.current) return;

        // Check pending again in case watcher pushed one during breather
        const pendingAfterWait = pendingAnalysisRef.current as typeof pending;
        pendingAnalysisRef.current = null;
        if (pendingAfterWait && isFrameStillCurrent(pendingAfterWait, 4000)) {
          await speakAnalysisStreamingRef.current(pendingAfterWait.analysis, sessionId);
          return;
        }

        // 2. Pre-fetched Vision analysis already finished? Stream speech instantaneously with 0ms Vision wait!
        const readyPrefetch = prefetchedTurnRef.current;
        const inflightPrefetch = prefetchPromiseRef.current;
        prefetchedTurnRef.current = null;
        prefetchPromiseRef.current = null;

        if (readyPrefetch && isFrameStillCurrent(readyPrefetch, 4200)) {
          await playPrefetchedTurn(readyPrefetch, sessionId);
          return;
        }

        // 3. Wait up to 220ms for in-flight JSON prefetch instead of wasting quota on a duplicate call
        if (inflightPrefetch) {
          const resolved = await Promise.race([
            inflightPrefetch,
            new Promise<null>((r) => window.setTimeout(() => r(null), 220)),
          ]);
          if (
            resolved &&
            isFrameStillCurrent(resolved, 4200) &&
            isCameraActiveRef.current &&
            sessionId === sessionIdRef.current
          ) {
            await playPrefetchedTurn(resolved, sessionId);
            return;
          }
        }
      } catch {
        // Fall through to live capture
      }

      // 4. Stream fresh live frame RIGHT NOW!
      if (isCameraActiveRef.current && sessionId === sessionIdRef.current) {
        await analyzeSingleFrameRef.current(sessionId, { continuous: true });
      }
    },
    [cancelPrefetch, captureLumaGrid, computeLumaDiff, playPrefetchedTurn]
  );

  useEffect(() => {
    handoffToNextTurnRef.current = handoffToNextTurn;
  }, [handoffToNextTurn]);

  const speakAnalysisStreamingRef = useRef<
    (analysis: VisionAnalysis, sessionId: number) => Promise<void>
  >(async () => {});

  const speakAnalysisStreaming = useCallback(
    async (analysis: VisionAnalysis, sessionId: number) => {
      if (!isCameraActiveRef.current || sessionId !== sessionIdRef.current) return;

      const myTurnId = ++activeTurnIdRef.current;
      narrationBusyRef.current = true;
      lastProgressAtRef.current = Date.now();
      cancelPrefetch();
      speakAbortRef.current?.abort();
      const controller = new AbortController();
      speakAbortRef.current = controller;
      let timedOut = false;
      let timeoutId: number | null = window.setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, 11000);

      stopAllSpeech();
      const myEpoch = speechEpochRef.current;
      isSpeakingRef.current = true;
      speechStartedAtRef.current = Date.now();

      const currentLang = languageRef.current;
      const currentLangConfig = LANGUAGES[currentLang];
      recordAnalysisInUi(analysis, currentLang);

      let scheduledNext = false;
      try {
        const res = await fetch('/api/speech/tts-stream', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          body: JSON.stringify({
            text: analysis.speechText,
            language: currentLang,
          }),
        });

        if (!res.ok) {
          throw new Error('TTS stream error');
        }

        const completedCleanly = await consumeSseStreamAndPlay(res, {
          sessionId,
          speechEpoch: myEpoch,
          continuous: true,
          fallbackText: analysis.speechText,
          bcp47: currentLangConfig.bcp47,
          onActivity: () => {
            lastProgressAtRef.current = Date.now();
            if (timeoutId !== null) {
              window.clearTimeout(timeoutId);
            }
            timeoutId = window.setTimeout(() => {
              timedOut = true;
              controller.abort();
            }, 7500);
          },
          onPlaybackTailStart: (remainingMs) => {
            lastProgressAtRef.current = Date.now();
            schedulePrefetch(sessionId, remainingMs);
          },
        });

        if (
          completedCleanly &&
          isCameraActiveRef.current &&
          sessionId === sessionIdRef.current &&
          myEpoch === speechEpochRef.current
        ) {
          scheduledNext = true;
          await handoffToNextTurnRef.current(sessionId);
        }
      } catch (err) {
        if ((err as Error)?.name !== 'AbortError' || timedOut) {
          isSpeakingRef.current = false;
          if (isCameraActiveRef.current && sessionId === sessionIdRef.current) {
            scheduledNext = true;
            analyzeSingleFrameRef.current(sessionId, { continuous: true });
          }
        }
      } finally {
        if (timeoutId !== null) {
          window.clearTimeout(timeoutId);
        }
        if (myTurnId === activeTurnIdRef.current && !scheduledNext) {
          narrationBusyRef.current = false;
          isSpeakingRef.current = false;
          if (
            isCameraActiveRef.current &&
            sessionId === sessionIdRef.current &&
            !isListeningRef.current &&
            !isAnsweringRef.current
          ) {
            loopTimerRef.current = window.setTimeout(() => {
              analyzeSingleFrameRef.current(sessionId, { continuous: true });
            }, 60);
          }
        }
      }
    },
    [cancelPrefetch, consumeSseStreamAndPlay, recordAnalysisInUi, schedulePrefetch, stopAllSpeech]
  );

  useEffect(() => {
    speakAnalysisStreamingRef.current = speakAnalysisStreaming;
  }, [speakAnalysisStreaming]);

  const runWatchTick = useCallback(
    async (sessionId: number) => {
      if (!isCameraActiveRef.current || sessionId !== sessionIdRef.current) return;

      if (
        !isSpeakingRef.current ||
        watchInFlightRef.current ||
        isListeningRef.current ||
        isAnsweringRef.current ||
        Date.now() - lastWatchCallAtRef.current < 300
      ) {
        watchTimerRef.current = window.setTimeout(() => {
          runWatchTick(sessionId);
        }, 70);
        return;
      }

      // Catch walking, camera turns, or new places/obstacles/people immediately while ignoring sensor noise
      const { stepDiff, anchorDiff } = computeFrameMotionScore(false);
      if (stepDiff < 1.0 && anchorDiff < 1.3) {
        watchTimerRef.current = window.setTimeout(() => {
          runWatchTick(sessionId);
        }, 70);
        return;
      }

      const watchLuma = captureLumaGrid();
      const frameBase64 = captureCurrentFrameBase64(true);
      if (!frameBase64) {
        watchTimerRef.current = window.setTimeout(() => {
          runWatchTick(sessionId);
        }, 90);
        return;
      }

      watchInFlightRef.current = true;
      watchAbortRef.current?.abort();
      const controller = new AbortController();
      watchAbortRef.current = controller;
      const watchTimeoutId = window.setTimeout(() => controller.abort(), 3000);

      const currentLang = languageRef.current;
      const sceneCtx = getSceneContext(false);
      const watchCapturedAt = Date.now();
      lastWatchCallAtRef.current = watchCapturedAt;

      try {
        const res = await fetch('/api/vision/watch', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          body: JSON.stringify({
            imageBase64: frameBase64,
            mimeType: 'image/jpeg',
            language: currentLang,
            previousSummary: sceneCtx.previousSummary,
            previousPlace: sceneCtx.previousPlace,
            previousHazard: sceneCtx.previousHazard,
            sceneStationary: sceneCtx.sceneStationary,
          }),
        });

        if (!res.ok) {
          throw new Error('Watch check failed');
        }

        const payload = (await res.json()) as {
          analysis?: VisionAnalysis;
          skipWatch?: boolean;
        };
        if (!isCameraActiveRef.current || sessionId !== sessionIdRef.current) return;
        if (payload.skipWatch) {
          return;
        }

        const rawAnalysis = payload.analysis;
        if (rawAnalysis && rawAnalysis.speechText) {
          const nextAnalysis = stabilizeAnalysisIfStationary(
            rawAnalysis,
            sceneCtx.sceneStationary,
            sceneCtx.anchorDiff,
            currentLang
          );
          analysisVersionRef.current += 1;
          setLatestAnalysis(nextAnalysis);

          const speechElapsedMs = Date.now() - speechStartedAtRef.current;
          const prevSpoken = lastSpokenAnalysisRef.current;
          const hazardChanged = nextAnalysis.hazardLevel !== lastSpokenHazardRef.current;
          const isNewDanger =
            nextAnalysis.hazardLevel === 'danger' &&
            (lastSpokenHazardRef.current !== 'danger' || speechElapsedMs >= 1000);
          const stepsChanged =
            typeof nextAnalysis.nearestDistanceSteps === 'number' &&
            typeof prevSpoken?.nearestDistanceSteps === 'number' &&
            Math.abs(nextAnalysis.nearestDistanceSteps - prevSpoken.nearestDistanceSteps) >= 1.0;
          const sceneMateriallyChanged =
            (anchorDiff >= 1.4 || stepDiff >= 1.2 || stepsChanged) &&
            speechElapsedMs >= 160 &&
            Boolean(
              (nextAnalysis.placeContext && nextAnalysis.placeContext !== lastSpokenPlaceRef.current) ||
                (nextAnalysis.nearestObject && nextAnalysis.nearestObject !== prevSpoken?.nearestObject) ||
                stepsChanged ||
                (nextAnalysis.colorsAndObjects &&
                  nextAnalysis.colorsAndObjects !== prevSpoken?.colorsAndObjects) ||
                (anchorDiff >= 1.7 && nextAnalysis.speechText !== prevSpoken?.speechText)
            );
          const shouldInterruptNow =
            isNewDanger ||
            (hazardChanged && speechElapsedMs >= 260) ||
            (Boolean(nextAnalysis.isUrgentChange) && speechElapsedMs >= 280) ||
            sceneMateriallyChanged;

          if (shouldInterruptNow) {
            cancelPrefetch();
            pendingAnalysisRef.current = null;
            analyzeAbortRef.current?.abort();
            speakAbortRef.current?.abort();
            speakAnalysisStreaming(nextAnalysis, sessionId);
          } else if (nextAnalysis.speechText !== prevSpoken?.speechText) {
            pendingAnalysisRef.current = {
              analysis: nextAnalysis,
              capturedAt: watchCapturedAt,
              capturedLuma: watchLuma,
            };
          }
        }
      } catch {
        // Keep background watcher alive even after transient timeout/abort
      } finally {
        window.clearTimeout(watchTimeoutId);
        watchInFlightRef.current = false;
      }

      if (isCameraActiveRef.current && sessionId === sessionIdRef.current) {
        watchTimerRef.current = window.setTimeout(() => {
          runWatchTick(sessionId);
        }, 110);
      }
    },
    [
      cancelPrefetch,
      captureCurrentFrameBase64,
      captureLumaGrid,
      computeFrameMotionScore,
      getSceneContext,
      speakAnalysisStreaming,
      stabilizeAnalysisIfStationary,
    ]
  );

  const analyzeSingleFrame = useCallback(
    async (
      sessionId: number,
      opts?: { continuous?: boolean; ignorePrevious?: boolean; initialBurst?: boolean }
    ) => {
      const continuous = opts?.continuous ?? false;
      const initialBurst = opts?.initialBurst ?? false;
      if (continuous && (!isCameraActiveRef.current || sessionId !== sessionIdRef.current)) {
        return;
      }

      const frameBase64 = captureCurrentFrameBase64(initialBurst || continuous, initialBurst);
      if (!frameBase64) {
        if (continuous && isCameraActiveRef.current && sessionId === sessionIdRef.current) {
          loopTimerRef.current = window.setTimeout(() => {
            analyzeSingleFrame(sessionId, opts);
          }, 25);
        }
        return;
      }

      const myTurnId = ++activeTurnIdRef.current;
      stationaryReuseCountRef.current = 0;
      if (continuous) {
        narrationBusyRef.current = true;
      }
      lastProgressAtRef.current = Date.now();

      cancelPrefetch();
      analyzeAbortRef.current?.abort();
      const controller = new AbortController();
      analyzeAbortRef.current = controller;
      let timedOut = false;
      let timeoutId: number | null = window.setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, 9000);

      const currentLang = languageRef.current;
      const currentLangConfig = LANGUAGES[currentLang];
      const sceneCtx = getSceneContext(Boolean(opts?.ignorePrevious));
      setIsAnalyzing(true);
      setErrorMessage(null);
      lastVisionCallAtRef.current = Date.now();

      let scheduledNext = false;
      try {
        const res = await fetch('/api/vision/analyze-stream', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          body: JSON.stringify({
            imageBase64: frameBase64,
            mimeType: 'image/jpeg',
            language: currentLang,
            compact: continuous,
            initialBurst,
            previousSummary: sceneCtx.previousSummary,
            previousPlace: sceneCtx.previousPlace,
            previousHazard: sceneCtx.previousHazard,
            sceneStationary: sceneCtx.sceneStationary,
          }),
        });

        if (!res.ok) {
          let errMsg = `Vision analysis failed (HTTP ${res.status}).`;
          try {
            const rawText = await res.text();
            if (rawText) {
              try {
                const errJson = JSON.parse(rawText) as { error?: string; detail?: string };
                if (errJson.error) errMsg = errJson.error;
                else if (errJson.detail) {
                  errMsg =
                    res.status === 404 && String(errJson.detail) === 'Not Found'
                      ? 'Backend endpoint not found on port 8000 (HTTP 404). Another process may be using port 8000—stop it and restart uvicorn inside backend/.'
                      : String(errJson.detail);
                } else errMsg = rawText.slice(0, 180);
              } catch {
                errMsg = rawText.slice(0, 180);
              }
            } else if (res.status >= 500) {
              errMsg =
                'FastAPI backend is not reachable on port 8000. Run uvicorn in backend/ and ensure GEMINI_API_KEY is set in backend/.env.';
            }
          } catch {
            // Keep default HTTP message
          }
          throw new Error(errMsg);
        }

        stopAllSpeech();
        const myEpoch = speechEpochRef.current;
        computeFrameMotionScore(true);

        const completedCleanly = await consumeSseStreamAndPlay(res, {
          sessionId,
          speechEpoch: myEpoch,
          continuous,
          bcp47: currentLangConfig.bcp47,
          onActivity: () => {
            lastProgressAtRef.current = Date.now();
            if (timeoutId !== null) {
              window.clearTimeout(timeoutId);
            }
            timeoutId = window.setTimeout(() => {
              timedOut = true;
              controller.abort();
            }, 7500);
          },
          onAnalysis: (rawAnalysis) => {
            lastProgressAtRef.current = Date.now();
            const stabilized = opts?.ignorePrevious
              ? rawAnalysis
              : stabilizeAnalysisIfStationary(
                  rawAnalysis,
                  sceneCtx.sceneStationary,
                  sceneCtx.anchorDiff,
                  currentLang
                );
            recordAnalysisInUi(stabilized, currentLang);
          },
          onPlaybackTailStart: (remainingMs) => {
            lastProgressAtRef.current = Date.now();
            if (continuous) {
              schedulePrefetch(sessionId, remainingMs);
            }
          },
        });

        if (
          completedCleanly &&
          continuous &&
          isCameraActiveRef.current &&
          sessionId === sessionIdRef.current &&
          myEpoch === speechEpochRef.current
        ) {
          scheduledNext = true;
          await handoffToNextTurnRef.current(sessionId);
        }
      } catch (err) {
        if ((err as Error)?.name !== 'AbortError' || timedOut) {
          isSpeakingRef.current = false;
          if (sessionId === sessionIdRef.current) {
            setIsAnalyzing(false);
            const msg = timedOut
              ? 'Vision request timed out; retrying.'
              : err instanceof Error
              ? err.message
              : 'Vision request failed.';
            if (!timedOut) {
              setErrorMessage(msg);
            }
            if (continuous && isCameraActiveRef.current) {
              scheduledNext = true;
              const lowerMsg = msg.toLowerCase();
              let retryDelay = 100;
              if (lowerMsg.includes('rate limit') || lowerMsg.includes('free_tier')) {
                const isLongQuota = /retry in \d+[hm]/i.test(msg);
                retryDelay = isLongQuota ? 25000 : 4500;
                lastProgressAtRef.current = Date.now() + retryDelay;
              }
              loopTimerRef.current = window.setTimeout(() => {
                analyzeSingleFrame(sessionId, { continuous: true });
              }, retryDelay);
            }
          }
        }
      } finally {
        if (timeoutId !== null) {
          window.clearTimeout(timeoutId);
        }
        if (continuous && myTurnId === activeTurnIdRef.current && !scheduledNext) {
          narrationBusyRef.current = false;
          isSpeakingRef.current = false;
          if (
            isCameraActiveRef.current &&
            sessionId === sessionIdRef.current &&
            !isListeningRef.current &&
            !isAnsweringRef.current
          ) {
            loopTimerRef.current = window.setTimeout(() => {
              analyzeSingleFrame(sessionId, { continuous: true });
            }, 60);
          }
        }
      }
    },
    [
      cancelPrefetch,
      captureCurrentFrameBase64,
      computeFrameMotionScore,
      consumeSseStreamAndPlay,
      getSceneContext,
      recordAnalysisInUi,
      schedulePrefetch,
      stabilizeAnalysisIfStationary,
      stopAllSpeech,
    ]
  );

  useEffect(() => {
    analyzeSingleFrameRef.current = analyzeSingleFrame;
  }, [analyzeSingleFrame]);

  const startWatchdog = useCallback((sessionId: number) => {
    if (watchdogTimerRef.current !== null) {
      window.clearInterval(watchdogTimerRef.current);
      watchdogTimerRef.current = null;
    }
    watchdogTimerRef.current = window.setInterval(() => {
      if (!isCameraActiveRef.current || sessionId !== sessionIdRef.current) {
        if (watchdogTimerRef.current !== null) {
          window.clearInterval(watchdogTimerRef.current);
          watchdogTimerRef.current = null;
        }
        return;
      }
      if (isListeningRef.current || isAnsweringRef.current) return;

      // Hard stall recovery: recover from BOTH pre-audio (>6.5s) and mid-speech (>11.5s) stalls without ever stopping
      const stalledMs = Date.now() - lastProgressAtRef.current;
      if (
        narrationBusyRef.current &&
        ((!isSpeakingRef.current && stalledMs > 6500) || (isSpeakingRef.current && stalledMs > 11500))
      ) {
        analyzeAbortRef.current?.abort();
        speakAbortRef.current?.abort();
        stopAllSpeech();
        narrationBusyRef.current = false;
        lastProgressAtRef.current = Date.now();
        analyzeSingleFrameRef.current(sessionId, { continuous: true });
        return;
      }

      if (!narrationBusyRef.current && !isSpeakingRef.current) {
        analyzeSingleFrameRef.current(sessionId, { continuous: true });
      }
    }, 180);
  }, [stopAllSpeech]);

  const stopCamera = useCallback(() => {
    // Immediately invalidate session and abort all in-flight operations
    isCameraActiveRef.current = false;
    narrationBusyRef.current = false;
    activeTurnIdRef.current += 1;
    sessionIdRef.current += 1;
    pendingAnalysisRef.current = null;
    cancelPrefetch();

    if (loopTimerRef.current !== null) {
      window.clearTimeout(loopTimerRef.current);
      loopTimerRef.current = null;
    }
    if (watchTimerRef.current !== null) {
      window.clearTimeout(watchTimerRef.current);
      watchTimerRef.current = null;
    }
    if (watchdogTimerRef.current !== null) {
      window.clearInterval(watchdogTimerRef.current);
      watchdogTimerRef.current = null;
    }

    analyzeAbortRef.current?.abort();
    analyzeAbortRef.current = null;
    watchAbortRef.current?.abort();
    watchAbortRef.current = null;
    speakAbortRef.current?.abort();
    speakAbortRef.current = null;

    stopAllSpeech();

    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }

    setIsCameraActive(false);
    setIsAnalyzing(false);
    playCameraStopCue();
  }, [cancelPrefetch, stopAllSpeech]);

  const startCameraWithFacing = useCallback(
    async (targetFacing: 'environment' | 'user') => {
      setErrorMessage(null);
      getOrUnlockAudioContext();

      if (streamRef.current) {
        streamRef.current.getTracks().forEach((track) => track.stop());
        streamRef.current = null;
      }
      if (loopTimerRef.current !== null) {
        window.clearTimeout(loopTimerRef.current);
        loopTimerRef.current = null;
      }
      if (watchTimerRef.current !== null) {
        window.clearTimeout(watchTimerRef.current);
        watchTimerRef.current = null;
      }
      cancelPrefetch();
      analyzeAbortRef.current?.abort();
      watchAbortRef.current?.abort();
      speakAbortRef.current?.abort();
      pendingAnalysisRef.current = null;
      narrationBusyRef.current = false;
      activeTurnIdRef.current += 1;
      stopAllSpeech();

      try {
        // Warm up backend Gemini/Live connection concurrently while hardware camera stream opens
        fetch('/api/speech/warmup', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ language: languageRef.current }),
        }).catch(() => {});

        const stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: targetFacing },
            width: { ideal: 640 },
            height: { ideal: 480 },
          },
          audio: false,
        });

        streamRef.current = stream;
        const video = videoRef.current;
        if (!video) return;

        video.srcObject = stream;
        await video.play();

        // Proceed the instant video dimensions exist (capped at 50ms) so first narration begins immediately
        await new Promise<void>((resolve) => {
          let done = false;
          const finishWait = () => {
            if (done) return;
            done = true;
            video.removeEventListener('loadeddata', poll);
            video.removeEventListener('canplay', poll);
            resolve();
          };
          const poll = () => {
            if (done) return;
            if (video.videoWidth > 0 && video.readyState >= 2) {
              const stats = sampleVideoLumaStats();
              if (!stats || stats.maxLuma >= 3 || stats.meanLuma >= 1.5) {
                finishWait();
                return;
              }
            }
            window.setTimeout(poll, 8);
          };
          video.addEventListener('loadeddata', poll);
          video.addEventListener('canplay', poll);
          poll();
          window.setTimeout(finishWait, 35);
        });

        cameraStartedAtRef.current = Date.now();
        isCameraActiveRef.current = true;
        setIsCameraActive(true);
        lastSpeechRef.current = '';
        lastSpokenPlaceRef.current = '';
        lastSpokenAnalysisRef.current = null;
        lastSpokenHazardRef.current = 'clear';
        lastStationarySpokenAtRef.current = 0;
        stationaryReuseCountRef.current = 0;
        lastWatchCallAtRef.current = 0;
        watchInFlightRef.current = false;
        playCameraStartCue();

        const newSession = ++sessionIdRef.current;
        // Mark narration busy BEFORE starting so the 180ms watchdog cannot fire a duplicate analysis on camera open
        narrationBusyRef.current = true;
        lastProgressAtRef.current = Date.now();
        // Start describing IMMEDIATELY as soon as camera turns on AND launch fast background watcher + watchdog!
        analyzeSingleFrame(newSession, { continuous: true, ignorePrevious: true, initialBurst: true });
        startWatchdog(newSession);
        watchTimerRef.current = window.setTimeout(() => {
          runWatchTick(newSession);
        }, 120);
      } catch {
        isCameraActiveRef.current = false;
        setIsCameraActive(false);
        setErrorMessage(LANGUAGES[languageRef.current].ui.cameraPermissionDenied);
      }
    },
    [analyzeSingleFrame, cancelPrefetch, runWatchTick, sampleVideoLumaStats, startWatchdog, stopAllSpeech]
  );

  const handleToggleCamera = useCallback(() => {
    getOrUnlockAudioContext();
    if (isCameraActiveRef.current) {
      stopCamera();
    } else {
      startCameraWithFacing(facingModeRef.current);
    }
  }, [startCameraWithFacing, stopCamera]);

  const handleFlipCamera = useCallback(() => {
    const nextFacing = facingModeRef.current === 'environment' ? 'user' : 'environment';
    setFacingMode(nextFacing);
    facingModeRef.current = nextFacing;
    if (isCameraActiveRef.current) {
      startCameraWithFacing(nextFacing);
    }
  }, [startCameraWithFacing]);

  const translateStoredContent = useCallback(
    async (
      targetLanguage: LanguageCode,
      analysisSnapshot: VisionAnalysis | null,
      historySnapshot: HistoryItem[],
      versionAtSwitch: number
    ) => {
      if (!analysisSnapshot && historySnapshot.length === 0) return;

      translateAbortRef.current?.abort();
      const controller = new AbortController();
      translateAbortRef.current = controller;

      try {
        const res = await fetch('/api/vision/translate', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          body: JSON.stringify({
            targetLanguage,
            latestAnalysis: analysisSnapshot,
            historyItems: historySnapshot.slice(0, 12).map((item) => ({
              id: item.id,
              text: item.text,
              question: item.question,
              safetyAlert: item.safetyAlert,
            })),
          }),
        });

        if (!res.ok) return;
        const payload = (await res.json()) as {
          latestAnalysis?: VisionAnalysis | null;
          historyItems?: Array<{
            id: string;
            text: string;
            question?: string;
            safetyAlert?: string;
          }>;
        };

        if (languageRef.current !== targetLanguage) return;

        // Update latestAnalysis ONLY if no brand-new live analysis in targetLanguage has arrived since switch
        if (payload.latestAnalysis && analysisVersionRef.current === versionAtSwitch) {
          setLatestAnalysis(payload.latestAnalysis);
          setLatestAudioBase64(undefined);
        }

        if (Array.isArray(payload.historyItems) && payload.historyItems.length > 0) {
          const translatedMap = new Map(
            payload.historyItems.map((t) => [t.id, t])
          );
          setHistory((prev) =>
            prev.map((item) => {
              const translated = translatedMap.get(item.id);
              if (!translated) return item;
              return {
                ...item,
                language: targetLanguage,
                text: translated.text || item.text,
                question: translated.question ?? item.question,
                safetyAlert: translated.safetyAlert ?? item.safetyAlert,
                audioBase64: undefined,
              };
            })
          );
        }
      } catch (err) {
        if ((err as Error)?.name === 'AbortError') return;
      }
    },
    []
  );

  const announceLanguageSelection = useCallback(
    async (newLang: LanguageCode, sessionSnapshot: number) => {
      const cfg = LANGUAGES[newLang];
      const announcementText = cfg.languageSelectedSpeech;

      ttsAbortRef.current?.abort();
      const cachedAudio = announcementAudioCacheRef.current.get(newLang);

      let audioBase64 = cachedAudio;
      if (!audioBase64) {
        const controller = new AbortController();
        ttsAbortRef.current = controller;
        try {
          const res = await fetch('/api/speech/tts', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            signal: controller.signal,
            body: JSON.stringify({ text: announcementText, language: newLang }),
          });
          if (res.ok) {
            const data = (await res.json()) as { audioBase64?: string };
            if (data.audioBase64) {
              audioBase64 = data.audioBase64;
              announcementAudioCacheRef.current.set(newLang, audioBase64);
            }
          }
        } catch (err) {
          if ((err as Error)?.name === 'AbortError') return;
        }
      }

      if (sessionSnapshot !== sessionIdRef.current) return;

      await playAudioOrFallback(announcementText, audioBase64, cfg.bcp47);

      // If camera is currently running, immediately describe in the newly selected language & resume watcher!
      if (
        isCameraActiveRef.current &&
        sessionSnapshot === sessionIdRef.current
      ) {
        analyzeSingleFrame(sessionSnapshot, { continuous: true, ignorePrevious: true });
        startWatchdog(sessionSnapshot);
        watchTimerRef.current = window.setTimeout(() => {
          runWatchTick(sessionSnapshot);
        }, 350);
      }
    },
    [analyzeSingleFrame, playAudioOrFallback, runWatchTick, startWatchdog]
  );

  const handleLanguageChange = useCallback(
    (e: React.ChangeEvent<HTMLSelectElement>) => {
      getOrUnlockAudioContext();
      const nextLang = e.target.value as LanguageCode;
      if (!LANGUAGES[nextLang]) return;

      // Snapshot stored UI content BEFORE switching so we can translate it into nextLang
      const analysisSnapshot = latestAnalysisRef.current;
      const historySnapshot = historyRef.current;
      const versionAtSwitch = analysisVersionRef.current;

      // Immediately interrupt ongoing narration / pending fetches / watcher
      if (loopTimerRef.current !== null) {
        window.clearTimeout(loopTimerRef.current);
        loopTimerRef.current = null;
      }
      if (watchTimerRef.current !== null) {
        window.clearTimeout(watchTimerRef.current);
        watchTimerRef.current = null;
      }
      cancelPrefetch();
      analyzeAbortRef.current?.abort();
      watchAbortRef.current?.abort();
      speakAbortRef.current?.abort();
      pendingAnalysisRef.current = null;
      watchInFlightRef.current = false;
      narrationBusyRef.current = false;
      activeTurnIdRef.current += 1;
      stopAllSpeech();

      setLanguage(nextLang);
      languageRef.current = nextLang;
      lastSpeechRef.current = '';
      lastSpokenPlaceRef.current = '';
      lastSpokenHazardRef.current = 'clear';
      stationaryReuseCountRef.current = 0;
      setIsAnalyzing(false);

      const newSession = ++sessionIdRef.current;
      // Translate already-stored descriptions & history into the newly selected language
      translateStoredContent(nextLang, analysisSnapshot, historySnapshot, versionAtSwitch);
      // Immediately announce the selected language in that language with zero translation issues
      announceLanguageSelection(nextLang, newSession);
    },
    [announceLanguageSelection, cancelPrefetch, stopAllSpeech, translateStoredContent]
  );

  const submitQuestion = useCallback(
    async (opts: { audioBase64?: string; audioMimeType?: string; questionText?: string }) => {
      const frameBase64 = captureCurrentFrameBase64(true);
      const currentLang = languageRef.current;
      const currentCfg = LANGUAGES[currentLang];

      if (!frameBase64) {
        setErrorMessage(currentCfg.ui.noFrameForQuestion);
        try {
          const ttsRes = await fetch('/api/speech/tts', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ text: currentCfg.ui.noFrameForQuestion, language: currentLang }),
          });
          if (ttsRes.ok) {
            const ttsData = (await ttsRes.json()) as { audioBase64?: string };
            playAudioOrFallback(currentCfg.ui.noFrameForQuestion, ttsData.audioBase64, currentCfg.bcp47);
            return;
          }
        } catch {
          // Ignore TTS error
        }
        playAudioOrFallback(currentCfg.ui.noFrameForQuestion, undefined, currentCfg.bcp47);
        return;
      }

      // Pause auto-narration & watcher briefly while answering user's question
      if (loopTimerRef.current !== null) {
        window.clearTimeout(loopTimerRef.current);
        loopTimerRef.current = null;
      }
      if (watchTimerRef.current !== null) {
        window.clearTimeout(watchTimerRef.current);
        watchTimerRef.current = null;
      }
      cancelPrefetch();
      analyzeAbortRef.current?.abort();
      watchAbortRef.current?.abort();
      speakAbortRef.current?.abort();
      pendingAnalysisRef.current = null;
      narrationBusyRef.current = false;
      activeTurnIdRef.current += 1;
      stopAllSpeech();

      const askSession = ++sessionIdRef.current;
      const askEpoch = speechEpochRef.current;
      isAnsweringRef.current = true;
      setIsAnswering(true);
      setErrorMessage(null);

      askAbortRef.current?.abort();
      const askController = new AbortController();
      askAbortRef.current = askController;
      let timedOut = false;
      let askTimeoutId: number | null = window.setTimeout(() => {
        timedOut = true;
        askController.abort();
      }, 9000);

      const recentQa = historyRef.current
        .filter((item) => item.kind === 'qa' && item.language === currentLang)
        .slice(0, 3)
        .map((item) => ({ question: item.question, answer: item.text }));

      try {
        const res = await fetch('/api/vision/ask-stream', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: askController.signal,
          body: JSON.stringify({
            imageBase64: frameBase64,
            imageMimeType: 'image/jpeg',
            language: currentLang,
            audioBase64: opts.audioBase64,
            audioMimeType: opts.audioMimeType,
            questionText: opts.questionText,
            recentQa,
          }),
        });

        if (!res.ok) {
          let errMsg = `Could not answer question (HTTP ${res.status}).`;
          try {
            const rawText = await res.text();
            if (rawText) {
              try {
                const errJson = JSON.parse(rawText) as { error?: string; detail?: string };
                if (errJson.error) errMsg = errJson.error;
                else if (errJson.detail) {
                  errMsg =
                    res.status === 404 && String(errJson.detail) === 'Not Found'
                      ? 'Backend endpoint not found on port 8000 (HTTP 404). Another process may be using port 8000—stop it and restart uvicorn inside backend/.'
                      : String(errJson.detail);
                } else errMsg = rawText.slice(0, 180);
              } catch {
                errMsg = rawText.slice(0, 180);
              }
            } else if (res.status >= 500) {
              errMsg =
                'FastAPI backend is not reachable on port 8000. Run uvicorn in backend/ and ensure GEMINI_API_KEY is set in backend/.env.';
            }
          } catch {
            // Keep default HTTP message
          }
          throw new Error(errMsg);
        }

        if (askSession !== sessionIdRef.current) return;

        await consumeSseStreamAndPlay(res, {
          sessionId: askSession,
          speechEpoch: askEpoch,
          continuous: false,
          language: currentLang,
          bcp47: currentCfg.bcp47,
          onActivity: () => {
            if (askTimeoutId !== null) {
              window.clearTimeout(askTimeoutId);
              askTimeoutId = null;
            }
          },
          onAnswer: (payload: Pick<AskResponse, 'questionText' | 'answerText'>) => {
            if (askTimeoutId !== null) {
              window.clearTimeout(askTimeoutId);
              askTimeoutId = null;
            }
            if (askSession !== sessionIdRef.current) return;
            setIsAnswering(false);
            setHistory((prev) => [
              {
                id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                kind: 'qa',
                timestamp: formatTime(),
                language: currentLang,
                question: payload.questionText,
                text: payload.answerText,
              },
              ...prev.slice(0, 14),
            ]);

            setLatestAnalysis((prev) => ({
              speechText: payload.answerText,
              placeContext: prev?.placeContext || '',
              safetyAlert: prev?.safetyAlert || currentCfg.ui.hazardClear,
              directionGuidance: prev?.directionGuidance || '',
              hazardLevel: prev?.hazardLevel || 'clear',
              facialReactions: prev?.facialReactions || '',
              detectedText: prev?.detectedText || '',
              colorsAndObjects: prev?.colorsAndObjects || '',
            }));
            setLatestAudioBase64(undefined);
          },
        });

        isAnsweringRef.current = false;
        setIsAnswering(false);

        // Resume continuous narration + watcher immediately if camera is still active
        if (
          isCameraActiveRef.current &&
          askSession === sessionIdRef.current
        ) {
          analyzeSingleFrame(askSession, { continuous: true });
          startWatchdog(askSession);
          watchTimerRef.current = window.setTimeout(() => {
            runWatchTick(askSession);
          }, 350);
        }
      } catch (err) {
        isAnsweringRef.current = false;
        setIsAnswering(false);
        if ((err as Error)?.name !== 'AbortError' || timedOut) {
          setErrorMessage(
            timedOut
              ? 'Voice answer timed out; please ask again.'
              : err instanceof Error
              ? err.message
              : 'Question failed.'
          );
        }
        if (isCameraActiveRef.current && askSession === sessionIdRef.current) {
          analyzeSingleFrame(askSession, { continuous: true });
        }
      } finally {
        if (askTimeoutId !== null) {
          window.clearTimeout(askTimeoutId);
        }
        if (askAbortRef.current === askController) {
          askAbortRef.current = null;
        }
      }
    },
    [
      analyzeSingleFrame,
      cancelPrefetch,
      captureCurrentFrameBase64,
      consumeSseStreamAndPlay,
      playAudioOrFallback,
      runWatchTick,
      startWatchdog,
      stopAllSpeech,
    ]
  );

  const stopVoiceRecording = useCallback(() => {
    isListeningRef.current = false;
    setIsListening(false);
    if (listenTimeoutRef.current !== null) {
      window.clearTimeout(listenTimeoutRef.current);
      listenTimeoutRef.current = null;
    }
    if (vadTimerRef.current !== null) {
      window.clearInterval(vadTimerRef.current);
      vadTimerRef.current = null;
    }
    if (vadCleanupRef.current) {
      vadCleanupRef.current();
      vadCleanupRef.current = null;
    }
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      try {
        mediaRecorderRef.current.requestData();
      } catch {
        // Ignore requestData error on unsupported browsers
      }
      mediaRecorderRef.current.stop();
    }
  }, []);

  const handleAskByVoiceClick = useCallback(async () => {
    getOrUnlockAudioContext();
    if (isListening || isListeningRef.current) {
      stopVoiceRecording();
      return;
    }

    const currentLang = languageRef.current;
    const currentCfg = LANGUAGES[currentLang];
    const frameCheck = captureCurrentFrameBase64();
    if (!frameCheck) {
      setErrorMessage(currentCfg.ui.noFrameForQuestion);
      try {
        const ttsRes = await fetch('/api/speech/tts', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ text: currentCfg.ui.noFrameForQuestion, language: currentLang }),
        });
        if (ttsRes.ok) {
          const ttsData = (await ttsRes.json()) as { audioBase64?: string };
          playAudioOrFallback(currentCfg.ui.noFrameForQuestion, ttsData.audioBase64, currentCfg.bcp47);
          return;
        }
      } catch {
        // Fall back below
      }
      playAudioOrFallback(currentCfg.ui.noFrameForQuestion, undefined, currentCfg.bcp47);
      return;
    }

    // Prewarm Live WebSocket right on mic tap so voice Q&A speaks immediately once user stops talking
    fetch('/api/speech/warmup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ language: currentLang }),
    }).catch(() => {});

    // Lock listening ref synchronously BEFORE async mic permission so watchdog cannot hijack turn
    isListeningRef.current = true;
    isAnsweringRef.current = false;
    setIsListening(true);

    // Pause active speech & narration while listening to user
    if (loopTimerRef.current !== null) {
      window.clearTimeout(loopTimerRef.current);
      loopTimerRef.current = null;
    }
    if (watchTimerRef.current !== null) {
      window.clearTimeout(watchTimerRef.current);
      watchTimerRef.current = null;
    }
    cancelPrefetch();
    askAbortRef.current?.abort();
    analyzeAbortRef.current?.abort();
    watchAbortRef.current?.abort();
    speakAbortRef.current?.abort();
    pendingAnalysisRef.current = null;
    narrationBusyRef.current = false;
    activeTurnIdRef.current += 1;
    stopAllSpeech();
    setErrorMessage(null);

    try {
      const micStream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      if (!isListeningRef.current) {
        micStream.getTracks().forEach((t) => t.stop());
        return;
      }
      micStreamRef.current = micStream;
      audioChunksRef.current = [];
      pcmChunksRef.current = [];

      const supportedMime = [
        'audio/webm;codecs=opus',
        'audio/webm',
        'audio/ogg;codecs=opus',
        'audio/mp4',
      ].find((t) => typeof MediaRecorder.isTypeSupported === 'function' && MediaRecorder.isTypeSupported(t));
      const recorder = supportedMime
        ? new MediaRecorder(micStream, { mimeType: supportedMime })
        : new MediaRecorder(micStream);
      const cleanMimeType = ((recorder.mimeType || supportedMime || 'audio/webm').split(';')[0] || 'audio/webm').trim();
      mediaRecorderRef.current = recorder;

      recorder.ondataavailable = (event) => {
        if (event.data && event.data.size > 0) {
          audioChunksRef.current.push(event.data);
        }
      };

      recorder.onstop = async () => {
        isListeningRef.current = false;
        setIsListening(false);
        if (vadTimerRef.current !== null) {
          window.clearInterval(vadTimerRef.current);
          vadTimerRef.current = null;
        }
        if (vadCleanupRef.current) {
          vadCleanupRef.current();
          vadCleanupRef.current = null;
        }
        micStream.getTracks().forEach((t) => t.stop());
        micStreamRef.current = null;

        const capturedPcm = pcmChunksRef.current;
        pcmChunksRef.current = [];
        let totalPcmSamples = 0;
        for (const chunk of capturedPcm) {
          totalPcmSamples += chunk.length;
        }

        const recordedBlob = new Blob(audioChunksRef.current, { type: cleanMimeType });
        audioChunksRef.current = [];

        if (totalPcmSamples >= 1600) {
          isAnsweringRef.current = true;
          setIsAnswering(true);
          const wavBase64 = encodePcmChunksToWavBase64(capturedPcm, 16000);
          submitQuestion({ audioBase64: wavBase64, audioMimeType: 'audio/wav' });
          return;
        }

        if (recordedBlob.size < 150) {
          isAnsweringRef.current = false;
          setIsAnswering(false);
          if (isCameraActiveRef.current) {
            analyzeSingleFrame(sessionIdRef.current, { continuous: true });
          }
          return;
        }

        // Lock answering synchronously BEFORE base64 encoding so watchdog cannot start background narration
        isAnsweringRef.current = true;
        setIsAnswering(true);
        const base64 = await blobToBase64(recordedBlob);
        submitQuestion({ audioBase64: base64, audioMimeType: cleanMimeType });
      };

      playListeningCue();
      recorder.start(100);

      // Ultra-responsive VAD + real-time 16kHz PCM capture so both Vision Q&A and Live failover work within <= 4s
      try {
        const vadCtx = getOrUnlockAudioContext();
        if (vadCtx) {
          if (vadCtx.state === 'suspended') {
            vadCtx.resume().catch(() => {});
          }
          const sourceNode = vadCtx.createMediaStreamSource(micStream);
          const analyser = vadCtx.createAnalyser();
          analyser.fftSize = 512;
          sourceNode.connect(analyser);
          const timeData = new Uint8Array(analyser.fftSize);

          let scriptNode: ScriptProcessorNode | null = null;
          let silentGain: GainNode | null = null;
          try {
            scriptNode = vadCtx.createScriptProcessor(2048, 1, 1);
            silentGain = vadCtx.createGain();
            silentGain.gain.value = 0;
            scriptNode.onaudioprocess = (evt) => {
              if (!isListeningRef.current) return;
              const channel = evt.inputBuffer.getChannelData(0);
              if (channel && channel.length > 0) {
                pcmChunksRef.current.push(resampleTo16kPcm16(channel, vadCtx.sampleRate));
              }
            };
            sourceNode.connect(scriptNode);
            scriptNode.connect(silentGain);
            silentGain.connect(vadCtx.destination);
          } catch {
            scriptNode = null;
            silentGain = null;
          }

          let heardSpeech = false;
          let consecutiveSpeechFrames = 0;
          let ambientSum = 0;
          let ambientSamples = 0;
          let lastSpeechAt = Date.now();
          const listenStartedAt = Date.now();

          vadCleanupRef.current = () => {
            try {
              if (scriptNode) {
                scriptNode.onaudioprocess = null;
                scriptNode.disconnect();
              }
              if (silentGain) silentGain.disconnect();
              sourceNode.disconnect();
              analyser.disconnect();
            } catch {
              // Ignore disconnect error
            }
          };

          vadTimerRef.current = window.setInterval(() => {
            if (!mediaRecorderRef.current || mediaRecorderRef.current.state !== 'recording') {
              return;
            }
            analyser.getByteTimeDomainData(timeData);
            let sumSq = 0;
            for (let i = 0; i < timeData.length; i++) {
              const norm = (timeData[i] - 128) / 128;
              sumSq += norm * norm;
            }
            const rms = Math.sqrt(sumSq / timeData.length);
            const now = Date.now();
            const elapsed = now - listenStartedAt;

            // Skip first 200ms (listening chime) and calibrate ambient floor during 100–200ms
            if (elapsed < 200) {
              if (elapsed >= 100) {
                ambientSum += rms;
                ambientSamples += 1;
              }
              return;
            }

            const noiseFloor = ambientSamples > 0 ? ambientSum / ambientSamples : 0.007;
            const speechThreshold = Math.min(0.025, Math.max(0.0055, noiseFloor * 1.5));

            if (rms > speechThreshold) {
              consecutiveSpeechFrames += 1;
              if (rms > speechThreshold * 1.35 || consecutiveSpeechFrames >= 2) {
                heardSpeech = true;
              }
              lastSpeechAt = now;
            } else {
              consecutiveSpeechFrames = 0;
              if (heardSpeech && now - lastSpeechAt >= 360) {
                stopVoiceRecording();
              } else if (!heardSpeech && elapsed >= 3200) {
                stopVoiceRecording();
              }
            }
          }, 45);
        }
      } catch {
        // Fallback to timer-only if AnalyserNode fails
      }

      // Hard cap at 12 seconds so full questions never stall
      listenTimeoutRef.current = window.setTimeout(() => {
        stopVoiceRecording();
      }, 12000);
    } catch {
      isListeningRef.current = false;
      isAnsweringRef.current = false;
      setIsListening(false);
      setErrorMessage(currentCfg.ui.micPermissionDenied);
      if (isCameraActiveRef.current) {
        analyzeSingleFrame(sessionIdRef.current, { continuous: true });
      }
    }
  }, [
    analyzeSingleFrame,
    cancelPrefetch,
    captureCurrentFrameBase64,
    isListening,
    playAudioOrFallback,
    stopAllSpeech,
    stopVoiceRecording,
    submitQuestion,
  ]);

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      isCameraActiveRef.current = false;
      sessionIdRef.current += 1;
      activeTurnIdRef.current += 1;
      if (loopTimerRef.current !== null) window.clearTimeout(loopTimerRef.current);
      if (watchTimerRef.current !== null) window.clearTimeout(watchTimerRef.current);
      if (watchdogTimerRef.current !== null) window.clearInterval(watchdogTimerRef.current);
      if (prefetchTimerRef.current !== null) window.clearTimeout(prefetchTimerRef.current);
      if (speechSafetyTimerRef.current !== null) window.clearTimeout(speechSafetyTimerRef.current);
      if (listenTimeoutRef.current !== null) window.clearTimeout(listenTimeoutRef.current);
      if (vadTimerRef.current !== null) window.clearInterval(vadTimerRef.current);
      if (vadCleanupRef.current) vadCleanupRef.current();
      analyzeAbortRef.current?.abort();
      watchAbortRef.current?.abort();
      speakAbortRef.current?.abort();
      ttsAbortRef.current?.abort();
      prefetchAbortRef.current?.abort();
      translateAbortRef.current?.abort();
      stopAllSpeech();
      streamRef.current?.getTracks().forEach((t) => t.stop());
      micStreamRef.current?.getTracks().forEach((t) => t.stop());
    };
  }, [stopAllSpeech]);

  const canAskQuestion = isCameraActive;

  return (
    <div className="min-h-screen bg-[#050b10] text-slate-50 flex flex-col">
      {/* Top Header Bar */}
      <header className="border-b border-slate-800/80 bg-[#071018]/95 backdrop-blur-md sticky top-0 z-30">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-3.5 flex flex-wrap items-center justify-between gap-4">
          {/* Brand */}
          <div className="flex items-center gap-3.5">
            <div className="w-11 h-11 rounded-xl bg-[#0b1924] border border-cyan-500/35 flex items-center justify-center shrink-0">
              <Eye className="w-6 h-6 text-cyan-400" aria-hidden="true" />
            </div>
            <div>
              <h1 className="text-lg sm:text-xl font-bold tracking-tight text-slate-50 whitespace-nowrap">
                AccessVision AI
              </h1>
              <p
                className="text-xs sm:text-sm text-cyan-400 font-medium"
                dir={langConfig.rtl ? 'rtl' : 'ltr'}
              >
                {ui.subtitle}
              </p>
            </div>
          </div>

          {/* Language Selector & Camera Status */}
          <div className="flex items-center gap-3 flex-wrap">
            <label htmlFor="language-select" className="sr-only">
              Select Language
            </label>
            <select
              id="language-select"
              value={language}
              onChange={handleLanguageChange}
              className="min-h-11 px-4 py-2 rounded-xl bg-[#0b151e] border-2 border-slate-300/80 focus:border-cyan-400 text-sm font-medium text-slate-100 cursor-pointer"
            >
              {LANGUAGE_LIST.map((item) => (
                <option key={item.code} value={item.code} className="bg-[#0b151e] text-slate-100">
                  {item.nativeLabel}
                </option>
              ))}
            </select>

            <span
              className={`min-h-11 px-4 py-2 rounded-xl border text-xs sm:text-sm font-medium inline-flex items-center whitespace-nowrap ${
                isCameraActive
                  ? 'bg-emerald-950/60 border-emerald-500/40 text-emerald-200'
                  : 'bg-[#0b151e] border-slate-700/80 text-slate-300'
              }`}
            >
              {isCameraActive ? ui.cameraOn : ui.cameraOff}
            </span>
          </div>
        </div>
      </header>

      {/* Main Content Grid */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-8">
        {errorMessage && (
          <div
            role="alert"
            className="mb-6 rounded-xl bg-rose-950/70 border border-rose-500/50 px-4 py-3 text-sm text-rose-100 flex items-center justify-between gap-4"
            dir={langConfig.rtl ? 'rtl' : 'ltr'}
          >
            <span>{errorMessage}</span>
            <button
              type="button"
              onClick={() => setErrorMessage(null)}
              className="text-xs font-semibold text-rose-200 hover:text-white underline shrink-0 cursor-pointer"
            >
              OK
            </button>
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-8 items-start">
          {/* Left Column: Viewfinder & Primary Touch/Voice CTAs */}
          <div className="lg:col-span-7 flex flex-col gap-4">
            <CameraViewfinder
              videoRef={videoRef}
              canvasRef={canvasRef}
              isCameraActive={isCameraActive}
              isAnalyzing={isAnalyzing}
              testImageUrl={null}
              hazardLevel={latestAnalysis?.hazardLevel}
              safetyAlert={latestAnalysis?.safetyAlert}
              langConfig={langConfig}
              onFlipCamera={handleFlipCamera}
            />

            {/* Primary CTA 1: Start / Stop Camera */}
            <button
              type="button"
              onClick={handleToggleCamera}
              className={`w-full min-h-14.5 px-6 py-3.5 rounded-full font-bold text-base sm:text-lg flex items-center justify-center gap-3 transition-all shadow-lg cursor-pointer ${
                isCameraActive
                  ? 'bg-linear-to-r from-rose-500 to-red-600 hover:from-rose-400 hover:to-red-500 text-white shadow-rose-950/50'
                  : 'bg-linear-to-r from-cyan-400 to-sky-500 hover:from-cyan-300 hover:to-sky-400 text-slate-950 shadow-cyan-950/50'
              }`}
            >
              {isCameraActive ? (
                <>
                  <CameraOff className="w-5 h-5 shrink-0" aria-hidden="true" />
                  <span>{ui.stopCamera}</span>
                </>
              ) : (
                <>
                  <Camera className="w-5 h-5 shrink-0" aria-hidden="true" />
                  <span>{ui.startCamera}</span>
                </>
              )}
            </button>

            {/* Primary CTA 2: Ask by Voice */}
            <button
              type="button"
              onClick={handleAskByVoiceClick}
              disabled={isAnswering}
              className={`w-full min-h-14.5 px-6 py-3.5 rounded-full font-bold text-base sm:text-lg flex items-center justify-center gap-3 transition-all shadow-lg cursor-pointer disabled:opacity-60 ${
                isListening
                  ? 'bg-linear-to-r from-amber-400 to-orange-500 hover:from-amber-300 hover:to-orange-400 text-slate-950 shadow-amber-950/50'
                  : 'bg-linear-to-r from-cyan-300 to-cyan-500 hover:from-cyan-200 hover:to-cyan-400 text-slate-950 shadow-cyan-950/40'
              }`}
            >
              {isListening ? (
                <>
                  <Square className="w-5 h-5 shrink-0 fill-current" aria-hidden="true" />
                  <span>{ui.stopListening}</span>
                </>
              ) : (
                <>
                  <Mic className="w-5 h-5 shrink-0" aria-hidden="true" />
                  <span>{isAnswering ? ui.processingVoice : ui.askByVoice}</span>
                </>
              )}
            </button>
          </div>

          {/* Right Column: Latest Description, Structured Assistance & Voice History */}
          <div className="lg:col-span-5">
            <DescriptionPanel
              langConfig={langConfig}
              latestAnalysis={latestAnalysis}
              latestAudioBase64={latestAudioBase64}
              isAnalyzing={isAnalyzing}
              isAnswering={isAnswering}
              history={history}
              canAskQuestion={canAskQuestion}
              onReplayAudio={async (text, audio) => {
                getOrUnlockAudioContext();
                if (audio) {
                  playAudioOrFallback(text, audio, langConfig.bcp47);
                  return;
                }
                try {
                  const res = await fetch('/api/speech/tts', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ text, language }),
                  });
                  if (res.ok) {
                    const data = (await res.json()) as { audioBase64?: string };
                    playAudioOrFallback(text, data.audioBase64, langConfig.bcp47);
                    return;
                  }
                } catch {
                  // Fall back below
                }
                playAudioOrFallback(text, undefined, langConfig.bcp47);
              }}
              onSubmitTextQuestion={(q) => submitQuestion({ questionText: q })}
            />
          </div>
        </div>
      </main>
    </div>
  );
}
