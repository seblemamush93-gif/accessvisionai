import "dotenv/config";
import express from "express";
import path from "path";
import { fileURLToPath } from "url";
import {
  GoogleGenAI,
  Modality,
  ThinkingLevel,
  Type,
  type LiveServerMessage,
} from "@google/genai";
import type { LanguageCode, VisionAnalysis } from "./frontend/src/types/vision.ts";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;

const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: {
    headers: {
      "User-Agent": "aistudio-build",
    },
  },
});

const aiBeta = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  apiVersion: "v1beta",
  httpOptions: {
    headers: {
      "User-Agent": "aistudio-build",
    },
  },
});

const LANGUAGE_PROFILES: Record<
  LanguageCode,
  { englishName: string; aiInstruction: string; ttsStyle: string }
> = {
  am: {
    englishName: "Amharic",
    aiInstruction:
      "Amharic (አማርኛ) written strictly in Ge’ez script (ፊደል). Think and compose directly as an educated native Amharic speaker in Ethiopia. Use natural Amharic grammar and everyday vocabulary with zero awkward machine-translation artifacts.",
    ttsStyle: "Brisk, urgent, crystal-clear native Amharic narrator speaking quickly and distinctly",
  },
  en: {
    englishName: "English",
    aiInstruction:
      "Natural, clear, concise English spoken like an attentive human companion.",
    ttsStyle: "Brisk, crisp, alert accessibility guide speaking quickly and distinctly",
  },
  om: {
    englishName: "Afan Oromo",
    aiInstruction:
      "Afaan Oromoo written in standard Qubee Latin orthography. Write naturally and idiomatically as a fluent native Afan Oromo speaker with accurate grammar and zero translation artifacts.",
    ttsStyle: "Brisk, clear, energetic Afan Oromo speaker with fast articulate pronunciation",
  },
  ti: {
    englishName: "Tigrigna",
    aiInstruction:
      "Tigrigna (ትግርኛ) written strictly in Ge’ez script (ፊደል). Compose naturally as a native Tigrigna speaker with authentic Tigrigna vocabulary and grammar, never mixing Amharic.",
    ttsStyle: "Brisk, clear, energetic Tigrigna narrator speaking quickly and distinctly",
  },
  gam: {
    englishName: "Gambelic (Dha Anywaa)",
    aiInstruction:
      "Dha Anywaa (Gambelic language spoken in Gambella, Ethiopia). Write cleanly, naturally, and respectfully in Dha Anywaa so a native Gambella speaker understands every detail effortlessly.",
    ttsStyle: "Brisk, clear, articulate East African voice speaking quickly and distinctly",
  },
  ar: {
    englishName: "Arabic",
    aiInstruction:
      "Clear, natural Modern Standard Arabic (العربية الفصحى المبسطة). Write directly as a native Arabic speaker with zero awkward translation phrasing.",
    ttsStyle: "Brisk, clear, articulate Arabic narrator speaking quickly and distinctly",
  },
  es: {
    englishName: "Spanish",
    aiInstruction:
      "Natural, clear, fluent Spanish (Español). Write directly as a native Spanish speaker with zero translation artifacts.",
    ttsStyle: "Brisk, clear, energetic Spanish guide speaking quickly and distinctly",
  },
};

// Cache static announcements and repeated phrases for instant playback
const ttsCache = new Map<string, string>();
const MAX_TTS_CACHE = 250;

function stripDataUrlPrefix(base64OrDataUrl: string): { data: string; mimeType?: string } {
  const match = base64OrDataUrl.match(/^data:([^;]+);base64,(.+)$/);
  if (match) {
    return { mimeType: match[1], data: match[2] };
  }
  return { data: base64OrDataUrl };
}

function getApiErrorPayload(err: unknown): { status: number; message: string } {
  const errObj = err as { status?: number; code?: number; message?: string } | undefined;
  const rawMessage = errObj?.message || (err instanceof Error ? err.message : String(err));

  if (!process.env.GEMINI_API_KEY) {
    return {
      status: 500,
      message: "GEMINI_API_KEY is not configured in server secrets.",
    };
  }
  if (rawMessage.includes("API_KEY_INVALID") || rawMessage.includes("PERMISSION_DENIED") || errObj?.status === 403) {
    return {
      status: 403,
      message: "Gemini API key was rejected. Please check GEMINI_API_KEY in Settings > Secrets.",
    };
  }
  if (rawMessage.includes("RESOURCE_EXHAUSTED") || errObj?.status === 429) {
    const retryMatch = rawMessage.match(/retry in ([0-9.hms]+)/i);
    const quotaMatch = rawMessage.match(/quotaId":\s*"([^"]+)"/) || rawMessage.match(/metric:\s*([^,\s\\]+)/);
    const detail = [quotaMatch?.[1], retryMatch?.[1] ? `retry in ${retryMatch[1]}` : ""].filter(Boolean).join(" · ");
    return {
      status: 429,
      message: detail
        ? `Gemini API rate limit reached (${detail}).`
        : "Gemini API rate limit reached. Retrying shortly.",
    };
  }
  if (
    rawMessage.includes("503") ||
    rawMessage.includes("UNAVAILABLE") ||
    rawMessage.includes("high demand") ||
    rawMessage.includes("VISION_TIMEOUT") ||
    errObj?.status === 503
  ) {
    return {
      status: 503,
      message: "AI service is temporarily busy. Retrying shortly.",
    };
  }
  return {
    status: errObj?.status && errObj.status >= 400 && errObj.status < 600 ? errObj.status : 500,
    message: rawMessage || "Vision analysis request failed.",
  };
}

// Track cooldowns when a TTS model hits 429 (65s for RPM, up to 12h for PerDay free-tier exhaustion)
let liteTtsCooldownUntil = 0;
let flashTtsCooldownUntil = 0;

function isRateLimitError(err: unknown): boolean {
  const errObj = err as { status?: number; message?: string } | undefined;
  const msg = errObj?.message || (err instanceof Error ? err.message : String(err));
  return errObj?.status === 429 || msg.includes("RESOURCE_EXHAUSTED") || msg.includes("429");
}

function getOrderedTtsModels(): string[] {
  const now = Date.now();
  const candidates: string[] = [];
  if (now >= liteTtsCooldownUntil) candidates.push("gemini-3.8-flash-lite-tts");
  if (now >= flashTtsCooldownUntil) candidates.push("gemini-3.8-flash-tts");
  return candidates;
}

function setTtsModelCooldown(model: string, cooldownMs: number) {
  const until = Date.now() + cooldownMs;
  if (model === "gemini-3.8-flash-lite-tts") {
    liteTtsCooldownUntil = Math.max(liteTtsCooldownUntil, until);
  }
  if (model === "gemini-3.8-flash-tts") {
    flashTtsCooldownUntil = Math.max(flashTtsCooldownUntil, until);
  }
}

function parseRetryDelayMs(msg: string): number | null {
  const m = msg.match(/retry in (?:(\d+)h)?(?:(\d+)m)?([0-9.]+)s/i);
  if (!m) return null;
  const hours = Number(m[1] || 0);
  const minutes = Number(m[2] || 0);
  const seconds = Number(m[3] || 0);
  const totalMs = Math.ceil((hours * 3600 + minutes * 60 + seconds) * 1000);
  return totalMs > 0 ? totalMs : null;
}

function markTtsCooldownIfRateLimited(model: string, err: unknown) {
  const errObj = err as { status?: number; message?: string } | undefined;
  const msg = errObj?.message || (err instanceof Error ? err.message : String(err));

  if (isRateLimitError(err)) {
    const parsedMs = parseRetryDelayMs(msg);
    const isDailyLimit =
      msg.includes("PerDay") ||
      msg.toLowerCase().includes("per day") ||
      (parsedMs !== null && parsedMs >= 180_000);
    if (isDailyLimit) {
      setTtsModelCooldown(model, Math.min(12 * 60 * 60 * 1000, parsedMs ?? 12 * 60 * 60 * 1000));
    } else {
      setTtsModelCooldown(model, Math.max(65_000, Math.min(180_000, parsedMs ?? 65_000)));
    }
    return;
  }

  if (
    errObj?.status === 400 ||
    errObj?.status === 404 ||
    msg.includes("NOT_FOUND") ||
    msg.includes("UNSUPPORTED") ||
    msg.toLowerCase().includes("is not found")
  ) {
    setTtsModelCooldown(model, 12 * 60 * 60 * 1000);
    return;
  }

  if (
    errObj?.status === 503 ||
    errObj?.status === 500 ||
    msg.includes("503") ||
    msg.includes("UNAVAILABLE") ||
    msg.toLowerCase().includes("timeout")
  ) {
    setTtsModelCooldown(model, 45_000);
  }
}

function pcmBuffersToWavBase64(pcmChunks: Buffer[], sampleRate = 24000): string {
  const pcmData = Buffer.concat(pcmChunks);
  const header = Buffer.alloc(44);
  const byteRate = sampleRate * 2;
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + pcmData.length, 4);
  header.write("WAVE", 8);
  header.write("fmt ", 12);
  header.writeUInt32LE(16, 16); // PCM chunk size
  header.writeUInt16LE(1, 20); // PCM format
  header.writeUInt16LE(1, 22); // mono
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(2, 32); // block align
  header.writeUInt16LE(16, 34); // bits per sample
  header.write("data", 36);
  header.writeUInt32LE(pcmData.length, 40);
  return Buffer.concat([header, pcmData]).toString("base64");
}

interface PrewarmedLiveEntry {
  session: {
    close: () => void;
    sendClientContent: (p: unknown) => void;
  };
  createdAt: number;
  isClosed: boolean;
  setHandlers: (handlers: {
    onMessage: (message: LiveServerMessage) => void;
    onError: (err: unknown) => void;
    onClose: () => void;
  }) => void;
  clearHandlers: () => void;
}

let activePrewarm: {
  language: LanguageCode;
  promise: Promise<PrewarmedLiveEntry | null>;
} | null = null;
const LIVE_PREWARM_TTL_MS = 15_000;

function closePrewarmIfDifferentOrStale() {
  if (!activePrewarm) return;
  const stale = activePrewarm;
  activePrewarm = null;
  stale.promise
    .then((entry) => {
      try {
        entry?.session.close();
      } catch {
        // Ignore close error
      }
    })
    .catch(() => {});
}

async function openLiveSpeechSession(language: LanguageCode): Promise<PrewarmedLiveEntry | null> {
  const profile = LANGUAGE_PROFILES[language] || LANGUAGE_PROFILES.en;
  let activeHandlers: {
    onMessage: (message: LiveServerMessage) => void;
    onError: (err: unknown) => void;
    onClose: () => void;
  } | null = null;
  let closedFlag = false;

  try {
    const session = await aiBeta.live.connect({
      model: "gemini-3.8-live",
      config: {
        responseModalities: [Modality.AUDIO],
        outputAudioTranscription: {},
        speechConfig: {
          voiceConfig: { prebuiltVoiceConfig: { voiceName: "Kore" } },
        },
        systemInstruction: `You are a fast, crystal-clear real-time accessibility voice reader speaking ${profile.englishName}.
STRICT RULES:
- Read aloud ONLY the exact text provided in the user prompt at a brisk, fast, urgent, yet crystal-clear pace with zero hesitation or pauses.
- Pronounce every ${profile.englishName} word faithfully in ${profile.englishName} without translating, switching languages, or substituting words from English, Amharic, or any other language.
- NEVER answer conversationally, NEVER translate, NEVER add greetings, commentary, or extra words.`,
      },
      callbacks: {
        onmessage: (message: LiveServerMessage) => {
          activeHandlers?.onMessage(message);
        },
        onerror: (e: unknown) => {
          activeHandlers?.onError(e);
        },
        onclose: () => {
          closedFlag = true;
          activeHandlers?.onClose();
        },
      },
    });

    const typedSession = session as unknown as {
      close: () => void;
      sendClientContent: (p: unknown) => void;
    };

    return {
      session: typedSession,
      createdAt: Date.now(),
      get isClosed() {
        return closedFlag;
      },
      setHandlers: (handlers) => {
        activeHandlers = handlers;
      },
      clearHandlers: () => {
        activeHandlers = null;
      },
    };
  } catch (err) {
    console.log(
      `[TTS Live] (${language}) connect note:`,
      err instanceof Error ? err.message : String(err)
    );
    return null;
  }
}

function triggerLivePrewarm(language: LanguageCode) {
  if (!process.env.GEMINI_API_KEY) return;
  if (activePrewarm && activePrewarm.language === language) return;
  closePrewarmIfDifferentOrStale();

  const record = {
    language,
    promise: Promise.resolve(null as PrewarmedLiveEntry | null),
  };
  record.promise = openLiveSpeechSession(language).then((entry) => {
    if (!entry) {
      if (activePrewarm === record) {
        activePrewarm = null;
      }
      return null;
    }
    if (activePrewarm !== record) {
      try {
        entry.session.close();
      } catch {
        // Ignore superseded prewarm close
      }
      return null;
    }
    return entry;
  });
  activePrewarm = record;
}

async function claimOrOpenLiveSession(
  language: LanguageCode,
  forceFresh = false
): Promise<PrewarmedLiveEntry | null> {
  const existingRecord = activePrewarm;
  activePrewarm = null;

  if (existingRecord) {
    if (!forceFresh && existingRecord.language === language) {
      const existing = await existingRecord.promise;
      if (existing && !existing.isClosed && Date.now() - existing.createdAt < LIVE_PREWARM_TTL_MS) {
        return existing;
      }
      if (existing) {
        try {
          existing.session.close();
        } catch {
          // Ignore stale session close error
        }
      }
    } else {
      existingRecord.promise
        .then((existing) => existing?.session.close())
        .catch(() => {});
    }
  }

  return await openLiveSpeechSession(language);
}

async function runLiveSpeechTurn(
  text: string,
  language: LanguageCode,
  onPcmChunk: (pcmBase64: string) => void,
  signal?: AbortSignal
): Promise<boolean> {
  const trimmed = text.trim();
  if (!trimmed || signal?.aborted) return false;
  const profile = LANGUAGE_PROFILES[language] || LANGUAGE_PROFILES.en;

  for (let attempt = 0; attempt < 2; attempt++) {
    if (signal?.aborted) return false;
    if (attempt > 0) {
      await new Promise((r) => setTimeout(r, 180));
    }
    const tStart = Date.now();
    try {
      const entry = await claimOrOpenLiveSession(language, attempt > 0);
      if (!entry || entry.isClosed || signal?.aborted) {
        if (entry) {
          try {
            entry.session.close();
          } catch {
            // Ignore close error
          }
        }
        continue;
      }

      const gotAudio = await new Promise<boolean>((resolve, reject) => {
        let settled = false;
        let receivedAudio = false;
        let chunkCount = 0;
        let firstChunkMs = 0;
        const transcripts: string[] = [];
        let timeoutId: ReturnType<typeof setTimeout> | null = null;
        let firstChunkTimeoutId: ReturnType<typeof setTimeout> | null = null;
        let idleTimeoutId: ReturnType<typeof setTimeout> | null = null;

        const cleanup = () => {
          if (timeoutId) clearTimeout(timeoutId);
          if (firstChunkTimeoutId) clearTimeout(firstChunkTimeoutId);
          if (idleTimeoutId) clearTimeout(idleTimeoutId);
          if (signal) signal.removeEventListener("abort", onAbort);
          entry.clearHandlers();
          try {
            entry.session.close();
          } catch {
            // Ignore close errors
          }
        };

        const finish = (ok: boolean) => {
          if (settled) return;
          settled = true;
          cleanup();
          if (ok) {
            console.log(
              `[TTS Live] (${language}) chunks=${chunkCount} firstChunk=${firstChunkMs}ms total=${Date.now() - tStart}ms transcript="${transcripts.join("").trim().slice(0, 80)}"`
            );
          }
          resolve(ok);
        };

        const fail = (err: unknown) => {
          if (settled) return;
          settled = true;
          cleanup();
          reject(err);
        };

        const resetIdleTimer = () => {
          if (idleTimeoutId) clearTimeout(idleTimeoutId);
          idleTimeoutId = setTimeout(() => {
            finish(receivedAudio);
          }, 300);
        };

        const onAbort = () => finish(receivedAudio);
        if (signal) {
          if (signal.aborted) {
            cleanup();
            resolve(false);
            return;
          }
          signal.addEventListener("abort", onAbort, { once: true });
        }

        firstChunkTimeoutId = setTimeout(() => {
          if (!receivedAudio) {
            finish(false);
          }
        }, 2600);

        timeoutId = setTimeout(() => {
          finish(receivedAudio);
        }, 5500);

        entry.setHandlers({
          onMessage: (message: LiveServerMessage) => {
            if (settled || signal?.aborted) return;
            if (message.serverContent?.outputTranscription?.text) {
              transcripts.push(message.serverContent.outputTranscription.text);
            }
            for (const part of message.serverContent?.modelTurn?.parts ?? []) {
              if (part.inlineData?.data) {
                if (!receivedAudio) {
                  firstChunkMs = Date.now() - tStart;
                  if (firstChunkTimeoutId) {
                    clearTimeout(firstChunkTimeoutId);
                    firstChunkTimeoutId = null;
                  }
                }
                receivedAudio = true;
                chunkCount += 1;
                onPcmChunk(part.inlineData.data);
                resetIdleTimer();
              }
            }
            if (message.serverContent?.turnComplete || message.serverContent?.generationComplete) {
              finish(receivedAudio);
            }
          },
          onError: (e: unknown) => {
            if (!receivedAudio) {
              fail(e);
            } else {
              finish(true);
            }
          },
          onClose: () => {
            finish(receivedAudio);
          },
        });

        entry.session.sendClientContent({
          turns: [
            {
              role: "user",
              parts: [
                {
                  text: `Read aloud briskly and clearly in ${profile.englishName}, exact words only:\n${trimmed}`,
                },
              ],
            },
          ],
          turnComplete: true,
        });
      });

      if (gotAudio) {
        if (!signal?.aborted) {
          triggerLivePrewarm(language);
        }
        return true;
      }
      console.log(`[TTS Live] (${language}) attempt ${attempt} returned 0 audio chunks; retrying fresh session.`);
    } catch (liveErr) {
      console.log(
        `[TTS Live] attempt ${attempt} fallback note:`,
        liveErr instanceof Error ? liveErr.message : String(liveErr)
      );
    }
  }
  return false;
}

async function synthesizeSpeech(
  text: string,
  language: LanguageCode
): Promise<{ audioBase64?: string; audioMimeType?: string; error?: string }> {
  const trimmed = text.trim();
  if (!trimmed) return {};

  const cacheKey = `${language}:${trimmed}`;
  const cached = ttsCache.get(cacheKey);
  if (cached) {
    return { audioBase64: cached, audioMimeType: "audio/wav" };
  }

  const profile = LANGUAGE_PROFILES[language] || LANGUAGE_PROFILES.en;
  const models = getOrderedTtsModels();
  let lastErr: unknown;

  for (const model of models) {
    try {
      const response = await aiBeta.models.generateContent({
        model,
        contents: [
          {
            role: "user",
            parts: [
              {
                text: trimmed,
                speechMetadata: {
                  style: profile.ttsStyle,
                },
              },
            ],
          },
        ],
        config: {
          responseModalities: ["AUDIO"],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: { voiceName: "Kore" },
            },
          },
        },
      });

      const audioData = response.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
      if (audioData) {
        if (ttsCache.size >= MAX_TTS_CACHE) {
          const firstKey = ttsCache.keys().next().value;
          if (firstKey) ttsCache.delete(firstKey);
        }
        ttsCache.set(cacheKey, audioData);
        return { audioBase64: audioData, audioMimeType: "audio/wav" };
      }
    } catch (ttsErr) {
      lastErr = ttsErr;
      markTtsCooldownIfRateLimited(model, ttsErr);
      if (isRateLimitError(ttsErr)) {
        console.log(`[TTS] ${model} quota reached; failing over cleanly.`);
      } else {
        console.log(`[TTS] ${model} unavailable; failing over cleanly.`);
      }
    }
  }

  // Live API failover so speech works even when generateContent TTS daily limits are exhausted
  const liveChunks: Buffer[] = [];
  const liveOk = await runLiveSpeechTurn(trimmed, language, (pcmB64) => {
    liveChunks.push(Buffer.from(pcmB64, "base64"));
  });
  if (liveOk && liveChunks.length > 0) {
    const wavBase64 = pcmBuffersToWavBase64(liveChunks, 24000);
    if (ttsCache.size >= MAX_TTS_CACHE) {
      const firstKey = ttsCache.keys().next().value;
      if (firstKey) ttsCache.delete(firstKey);
    }
    ttsCache.set(cacheKey, wavBase64);
    return { audioBase64: wavBase64, audioMimeType: "audio/wav" };
  }

  return { error: lastErr ? getApiErrorPayload(lastErr).message : "TTS unavailable" };
}

async function streamSpeechToSse(
  res: express.Response,
  text: string,
  language: LanguageCode,
  signal: AbortSignal,
  preferLive = false
): Promise<boolean> {
  const trimmed = text.trim();
  if (!trimmed || signal.aborted) return false;

  // Serve cached WAV instantly if already cached
  const cacheKey = `${language}:${trimmed}`;
  const cachedWav = ttsCache.get(cacheKey);
  if (cachedWav) {
    res.write(`event: wav\ndata: ${cachedWav}\n\n`);
    return true;
  }

  const profile = LANGUAGE_PROFILES[language] || LANGUAGE_PROFILES.en;
  let models = preferLive ? [] : getOrderedTtsModels();

  const tryLiveStreaming = async (): Promise<boolean> => {
    if (signal.aborted) return false;
    const liveChunks: Buffer[] = [];
    const liveOk = await runLiveSpeechTurn(
      trimmed,
      language,
      (pcmBase64) => {
        if (!signal.aborted) {
          liveChunks.push(Buffer.from(pcmBase64, "base64"));
          res.write(`event: audio\ndata: ${pcmBase64}\n\n`);
        }
      },
      signal
    );
    if (liveOk && liveChunks.length > 0) {
      if (ttsCache.size >= MAX_TTS_CACHE) {
        const firstKey = ttsCache.keys().next().value;
        if (firstKey) ttsCache.delete(firstKey);
      }
      ttsCache.set(cacheKey, pcmBuffersToWavBase64(liveChunks, 24000));
      return true;
    }
    return false;
  };

  if (preferLive) {
    if (await tryLiveStreaming()) {
      return true;
    }
    models = getOrderedTtsModels();
  }

  for (const model of models) {
    if (signal.aborted) return false;
    const attemptAbort = new AbortController();
    const onOuterAbort = () => attemptAbort.abort();
    signal.addEventListener("abort", onOuterAbort, { once: true });
    let firstChunkTimer: ReturnType<typeof setTimeout> | null = setTimeout(() => {
      attemptAbort.abort();
    }, 1000);

    try {
      const ttsStream = await aiBeta.models.generateContentStream({
        model,
        contents: [
          {
            role: "user",
            parts: [
              {
                text: trimmed,
                speechMetadata: {
                  style: profile.ttsStyle,
                },
              },
            ],
          },
        ],
        config: {
          abortSignal: attemptAbort.signal,
          responseModalities: ["AUDIO"],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: { voiceName: "Kore" },
            },
          },
        },
      });

      let chunkCount = 0;
      for await (const chunk of ttsStream) {
        if (signal.aborted) {
          if (firstChunkTimer) clearTimeout(firstChunkTimer);
          return false;
        }
        const pcmBase64 = chunk.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
        if (pcmBase64) {
          if (firstChunkTimer) {
            clearTimeout(firstChunkTimer);
            firstChunkTimer = null;
          }
          chunkCount += 1;
          res.write(`event: audio\ndata: ${pcmBase64}\n\n`);
        }
      }
      if (firstChunkTimer) {
        clearTimeout(firstChunkTimer);
        firstChunkTimer = null;
      }
      if (chunkCount > 0) {
        return true;
      }
      setTtsModelCooldown(model, 60_000);
    } catch (ttsErr) {
      if (firstChunkTimer) {
        clearTimeout(firstChunkTimer);
        firstChunkTimer = null;
      }
      markTtsCooldownIfRateLimited(model, ttsErr);
      if (isRateLimitError(ttsErr)) {
        console.log(`[TTS] ${model} quota reached; failing over cleanly.`);
      } else {
        console.log(`[TTS] ${model} stream unavailable; failing over cleanly.`);
        const errMsg = ttsErr instanceof Error ? ttsErr.message : String(ttsErr);
        if (activePrewarm || attemptAbort.signal.aborted || errMsg.toLowerCase().includes("abort")) {
          break;
        }
      }
    } finally {
      signal.removeEventListener("abort", onOuterAbort);
    }
  }

  // Fallback to unary WAV generation if streaming returned 0 chunks and a backup model is available
  if (!signal.aborted && getOrderedTtsModels().length > 0) {
    const unary = await synthesizeSpeech(trimmed, language);
    if (unary.audioBase64) {
      res.write(`event: wav\ndata: ${unary.audioBase64}\n\n`);
      return true;
    }
  }

  // Live API streaming failover (24kHz PCM chunks streamed live over SSE)
  if (!preferLive && (await tryLiveStreaming())) {
    return true;
  }

  return false;
}

const LANGUAGE_VISION_GUIDES: Record<
  LanguageCode,
  {
    wallWord: string;
    curtainWord: string;
    cableWord: string;
    stepUnit: string;
    imminentExample: string;
    stepsCollisionExample: string;
    clearWalkForwardExample: string;
    openSafeExample: string;
    fullyBlockedExample: string;
    genderWords: string;
    purityRule: string;
  }
> = {
  am: {
    wallWord: "ግድግዳ",
    curtainWord: "መጋረጃ",
    cableWord: "ኬብል ወይም ገመድ",
    stepUnit: "እርምጃ",
    imminentExample: "ልትጋጩ ነው! በ1 እርምጃ ቢራመዱ ከግድግዳው/ከወንዱ/ከሴቷ ጋር ይጋጫሉ!",
    stepsCollisionExample: "በ2 እርምጃ ቢራመዱ ከግድግዳው/ከሰውየው ጋር ይጋጫሉ",
    clearWalkForwardExample: "ፊት ለፊት ምንም የሚያጋጭ ነገር የለም፣ አሁን ወደፊት በሰላም መራመድ ይችላሉ።",
    openSafeExample: "በ1 እርምጃ ወደ ቀኝ በኩል ተራምደው ወደፊት በሰላም መራመድ ይችላሉ።",
    fullyBlockedExample: "ፊት ለፊት ሙሉ በሙሉ ስለተዘጋ ክፍትና ደህና ቦታ ለማግኘት ወደ ግራ ወይም ወደ ቀኝ ይዙሩ አለበለዚያ ወደ ኋላ ይመለሱ።",
    genderWords: '"ወንድ" (man), "ሴት" (woman), "ወንድ ልጅ" (boy), "ሴት ልጅ" (girl)',
    purityRule: "Write 100% in pure Amharic (Ge'ez script ፊደል). NEVER mix English, Tigrigna, Oromo, or other languages (except exact printed sign text inside detectedText).",
  },
  en: {
    wallWord: "wall",
    curtainWord: "curtain",
    cableWord: "cable or cord",
    stepUnit: "steps",
    imminentExample: "You are about to collide! If you walk 1 step you will hit the wall!",
    stepsCollisionExample: "If you walk 2 steps you will collide with the person ahead",
    clearWalkForwardExample: "There are no obstacles ahead; you can walk forward safely now.",
    openSafeExample: "Step 1 step to your right into the open space, then you can walk forward safely.",
    fullyBlockedExample: "Ahead is completely blocked; turn left or right, or step back to find an open safe path.",
    genderWords: '"man", "woman", "boy", "girl"',
    purityRule: "Write 100% in pure natural English. NEVER mix any other language.",
  },
  om: {
    wallWord: "girgiddaa",
    curtainWord: "golgaa",
    cableWord: "shiboo yookiin keebilii",
    stepUnit: "tarkaanfii",
    imminentExample: "Walitti bu'uuf jirtu! Tarkaanfii 1 yoo deemtan girgiddaa wajjin walitti buutu!",
    stepsCollisionExample: "Tarkaanfii 2 yoo deemtan nama fuuldura jiru wajjin walitti buutu",
    clearWalkForwardExample: "Fuulduratti wanti walitti bu'amu hin jiru, amma gara fuulduraatti nagaan deemuu dandeessu.",
    openSafeExample: "Tarkaanfii 1 gara mirgaatti bakka banaa sanaatti tarkaanfadhaa booda gara fuulduraatti nagaan deemuu dandeessu.",
    fullyBlockedExample: "Fuuldurri guutummaatti waan cufameef bakka banaa fi nageenya qabu argachuuf gara bitaatti yookiin mirgaatti goraa yookiin duubatti deebi'aa.",
    genderWords: '"dhiira" (man), "dubartii" (woman), "mucaa dhiiraa" (boy), "durba" (girl)',
    purityRule: "Write 100% in pure Afaan Oromoo (Qubee Latin script). NEVER mix Amharic, Ge'ez characters, or English sentences.",
  },
  ti: {
    wallWord: "መንደቕ",
    curtainWord: "መጋረጃ",
    cableWord: "ገመድ ወይ ኬብል",
    stepUnit: "ስጉምቲ",
    imminentExample: "ክትጋጨዉ ኢኹም! ብ1 ስጉምቲ እንተተጓዒዝኩም ምስቲ መንደቕ ክትጋጨዉ ኢኹም!",
    stepsCollisionExample: "ብ2 ስጉምቲ እንተተጓዒዝኩም ምስቲ ኣብ ቅድሜኹም ዘሎ ሰብ ክትጋጨዉ ኢኹም",
    clearWalkForwardExample: "ኣብ ቅድሜኹም ዘጋጭው ነገር የለን፣ ሕጂ ንቕድሚት ብሰላም ክትስጉሙ ትኽእሉ ኢኹም።",
    openSafeExample: "ብ1 ስጉምቲ ናብቲ ክፉት ቦታ ናብ የማን ተሰጋጊርኩም ንቕድሚት ብሰላም ክትስጉሙ ትኽእሉ ኢኹም።",
    fullyBlockedExample: "ቅድሜኹም ብምሉኡ ስለዝተዓጽወ ክፉትን ውሑስን ቦታ ንምርካብ ናብ ጸጋም ወይ የማን ተጠወዩ ወይ ንድሕሪት ተመለሱ።",
    genderWords: '"ሰብኣይ" (man), "ሰበይቲ" (woman), "ወዲ" (boy), "ጓል" (girl)',
    purityRule: "Write 100% in pure Tigrigna (ትግርኛ Ge'ez script). NEVER mix Amharic words like ነው/አለ/ግድግዳ/እርምጃ/ልትጋጩ/ቢራመዱ/ወንድ/ሴት, and NEVER mix English.",
  },
  gam: {
    wallWord: "kor ot",
    curtainWord: "baath ot",
    cableWord: "wär",
    stepUnit: "tëël",
    imminentExample: "Wïï göör! Ka cäthï tëël 1 bïï göör ki kor ot!",
    stepsCollisionExample: "Ka cäthï tëël 2 bïï göör ki ngat tïï nyïm",
    clearWalkForwardExample: "Gïïr ma gïï göör ba nyïm, konye cäthï nyïm ki kweer.",
    openSafeExample: "Cäthï tëël 1 ka yo ma cëëdh ka cwïïc, bïï cäthï nyïm ki kweer.",
    fullyBlockedExample: "Nyïm cëëth bɛ̈t, lök rïï ka cwïïc kɛɛn ka cäm kɛɛn dwog cen.",
    genderWords: '"cwöw" (man), "dhako" (woman), "nyïläl" (boy), "nyïkïïr" (girl)',
    purityRule: "Write 100% in pure Dha Anywaa (Gambelic). NEVER mix Amharic, Oromo, Tigrigna, or English.",
  },
  ar: {
    wallWord: "جدار",
    curtainWord: "ستارة",
    cableWord: "سلك أو كابل",
    stepUnit: "خطوات",
    imminentExample: "ستصطدم! إذا مشيت خطوة واحدة ستصطدم بالجدار!",
    stepsCollisionExample: "إذا مشيت خطوتين ستصطدم بالشخص أمامك",
    clearWalkForwardExample: "لا يوجد شيء أمامك للاصطدام به، يمكنك الآن المشي للأمام بأمان.",
    openSafeExample: "تحرك خطوة واحدة إلى اليمين نحو المساحة المفتوحة، ثم يمكنك المشي للأمام بأمان.",
    fullyBlockedExample: "الأمام مغلق بالكامل، التف يساراً أو يميناً أو تراجع للخلف للعثور على طريق مفتوح وآمن.",
    genderWords: '"رجل" (man), "امرأة" (woman), "ولد" (boy), "فتاة" (girl)',
    purityRule: "Write 100% in pure Modern Standard Arabic. NEVER mix English, Amharic, or any other language.",
  },
  es: {
    wallWord: "pared",
    curtainWord: "cortina",
    cableWord: "cable",
    stepUnit: "pasos",
    imminentExample: "¡Vas a chocar! ¡Si caminas 1 paso chocarás con la pared!",
    stepsCollisionExample: "Si caminas 2 pasos chocarás con la persona delante",
    clearWalkForwardExample: "No hay nada con qué chocar adelante; ahora puedes caminar hacia adelante con seguridad.",
    openSafeExample: "Da 1 paso hacia el espacio abierto a tu derecha y luego podrás caminar hacia adelante con seguridad.",
    fullyBlockedExample: "El frente está completamente bloqueado; gira a la izquierda o derecha, o retrocede para encontrar un camino seguro.",
    genderWords: '"hombre" (man), "mujer" (woman), "niño" (boy), "niña" (girl)',
    purityRule: "Write 100% in pure natural Spanish. NEVER mix English, Amharic, or any other language.",
  },
};

const VISION_RESPONSE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    nearestObject: {
      type: Type.STRING,
      description:
        "2–4 words naming the closest obstacle, wall, furniture item, or person in front of the user, strictly in the target language (or 'none' if clear >=6 steps).",
    },
    nearestDistanceSteps: {
      type: Type.NUMBER,
      description:
        "Real-world walking step distance (1 adult step = 0.75m / 75cm) to nearestObject estimated from BOTH floor-contact point and known metric object width/height (0.5, 1, 1.5, 2, 3, 4, 5, 6...). MUST match the exact step number spoken in safetyAlert and speechText.",
    },
    speechText: {
      type: Type.STRING,
      description:
        "Fast, complete spoken description STRICTLY in the target language of ONLY what is in front of the camera RIGHT NOW (1–2 crisp sentences, ~10–22 words). Must clearly state WHERE each obstacle/object/person is relative to the user (straight ahead, on your left, or on your right), state the EXACT same step distance as nearestDistanceSteps, distinguish obstacles vs open walkable space and guide toward the open space. ONLY read text aloud if actual readable text is visible—NEVER say 'no text' in speechText.",
    },
    placeContext: {
      type: Type.STRING,
      description:
        "2–6 words: current room or spot (e.g., living room, hallway, outdoors, indoor wall) strictly in the target language.",
    },
    safetyAlert: {
      type: Type.STRING,
      description:
        "3–10 words: blocking obstacle + exact step distance from the user matching nearestDistanceSteps strictly in the target language.",
    },
    directionGuidance: {
      type: Type.STRING,
      description:
        "4–12 words: identify open space (ahead, left, or right) and guide with exact steps toward that open space then walk forward safely, strictly in the target language.",
    },
    hazardLevel: {
      type: Type.STRING,
      description: "Must be exactly one of: clear, caution, danger.",
    },
    isUrgentChange: {
      type: Type.BOOLEAN,
      description:
        "True when nearestDistanceSteps <= 1.5 OR a new sudden obstacle/change appears while walking.",
    },
    facialReactions: {
      type: Type.STRING,
      description:
        "3–8 words: if a person is visible, clear gender (man/woman/boy/girl), steps, and expression; otherwise 'none' in the target language.",
    },
    detectedText: {
      type: Type.STRING,
      description:
        "Visible text verbatim, or 2–4 words saying no text visible in the target language.",
    },
    colorsAndObjects: {
      type: Type.STRING,
      description:
        "5–12 words: visible walls, curtains, cables, furniture, people, objects, and colors strictly in the target language.",
    },
  },
  required: [
    "nearestObject",
    "nearestDistanceSteps",
    "speechText",
    "placeContext",
    "safetyAlert",
    "directionGuidance",
    "hazardLevel",
    "isUrgentChange",
    "facialReactions",
    "detectedText",
    "colorsAndObjects",
  ],
};

const WATCH_RESPONSE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    nearestObject: VISION_RESPONSE_SCHEMA.properties.nearestObject,
    nearestDistanceSteps: VISION_RESPONSE_SCHEMA.properties.nearestDistanceSteps,
    speechText: VISION_RESPONSE_SCHEMA.properties.speechText,
    placeContext: VISION_RESPONSE_SCHEMA.properties.placeContext,
    safetyAlert: VISION_RESPONSE_SCHEMA.properties.safetyAlert,
    directionGuidance: VISION_RESPONSE_SCHEMA.properties.directionGuidance,
    hazardLevel: VISION_RESPONSE_SCHEMA.properties.hazardLevel,
    isUrgentChange: VISION_RESPONSE_SCHEMA.properties.isUrgentChange,
    detectedText: VISION_RESPONSE_SCHEMA.properties.detectedText,
    colorsAndObjects: VISION_RESPONSE_SCHEMA.properties.colorsAndObjects,
  },
  required: [
    "nearestObject",
    "nearestDistanceSteps",
    "speechText",
    "placeContext",
    "safetyAlert",
    "directionGuidance",
    "hazardLevel",
    "isUrgentChange",
    "detectedText",
    "colorsAndObjects",
  ],
};

function buildVisionPrompts(
  language: LanguageCode,
  previousSummary?: string,
  previousPlace?: string,
  compact = false,
  sceneStationary = false,
  previousHazard?: string,
  initialBurst = false
) {
  const profile = LANGUAGE_PROFILES[language] || LANGUAGE_PROFILES.en;
  const guide = LANGUAGE_VISION_GUIDES[language] || LANGUAGE_VISION_GUIDES.en;

  const burstNote = initialBurst
    ? " INITIAL CAMERA-ON FAST TURN: Write 1 ultra-crisp sentence (8–14 words max) for speechText so audio starts immediately."
    : "";

  let stationaryRule = "";
  if (sceneStationary && previousSummary) {
    stationaryRule = `\n8. STATIONARY SCENE CONSISTENCY LOCK (CRITICAL):\n   - Frame-to-frame camera motion is near zero right now. Inspect carefully whether anything ACTUALLY moved or changed.\n   - If the same objects/people remain in the same places, YOU MUST KEEP THE EXACT SAME step distance(s), hazardLevel, and facts as the previous anchor—NEVER flip 2 steps to 3 steps or give contradictory descriptions for an unmoved object!\n   - Only change step counts or objects if you clearly see real movement or a new item/person.`;
  } else if (previousSummary) {
    stationaryRule = `\n8. MOTION & CHANGE PRIORITY:\n   - Camera or scene moved since the last turn. Compare with the live frame RIGHT NOW and immediately update any new distance, obstacle, direction, or scene change.`;
  }

  const systemInstruction = `You are AccessVision AI — the real-time eyes and fast walking companion for a blind or visually impaired person.

TARGET LANGUAGE (STRICT — ZERO LANGUAGE MIXING): ${profile.aiInstruction}
${guide.purityRule}
Write EVERY JSON text field 100% in ${profile.englishName}, except "hazardLevel" ("clear"|"caution"|"danger"), "isUrgentChange" (boolean), and "nearestDistanceSteps" (number).

CRITICAL REAL-WORLD DISTANCE, PRESENT-FRAME & GUIDANCE RULES:
1. PRESENT FRAME ONLY: Describe strictly what is in front of the camera RIGHT NOW—even dim, close-up, or monochrome surfaces/colors/walls. Never invent absent objects or claim camera is empty when a surface is visible.
2. IDENTIFY SURFACES & OBJECTS: Always name walls ("${guide.wallWord}"), curtains ("${guide.curtainWord}"), cables ("${guide.cableWord}"), doors, stairs, furniture, surfaces/colors, and people.
3. REAL-WORLD MONOCULAR STEP DISTANCE (1 adult step = 0.75 meters / 75 cm — MUST BE ACCURATE):
   First calculate "nearestObject" and "nearestDistanceSteps" using BOTH ground-plane contact AND real-world object size (never guess blindly by % frame height alone):
   - GROUND-PLANE FLOOR CONTACT (for floor objects, chairs, tables, bags, people, walls):
     * 0.5–1 ${guide.stepUnit} (<=0.75m): base is cut off below bottom edge OR almost zero floor strip is visible between bottom edge and base.
     * 1.5–2 ${guide.stepUnit} (~1.1–1.5m): only a thin strip of floor (~10–18% bottom of frame) appears before the object's base.
     * 3 ${guide.stepUnit} (~2.25m): moderate floor stretch (~18–30% bottom of frame) separates camera from base.
     * 4 ${guide.stepUnit} (~3.0m): long floor stretch (~30–42% bottom of frame) before base.
     * 5+ ${guide.stepUnit} (>=3.75m): base sits near/above vertical midline with wide floor ahead.
   - KNOWN REAL-WORLD METRIC SCALE (~60° camera FOV — critical for close small objects & walls):
     * Plain wall: NEVER estimate from % height; check floor-wall baseboard line & texture sharpness (no baseboard + close surface = 1 step; baseboard near bottom = 2; wide floor before baseboard = 3–4+).
     * Standard chair (~0.45m wide): >=50% frame width = 1 step; ~33% width = 2 steps; ~22% width = 3 steps.
     * Table/desk (~0.75m tall) or laptop (~0.35m wide filling ~45% width): surface filling lower frame = 1 step.
     * Doorway (~0.85m wide): >=70% width = 1 step; ~45–60% = 2; ~30–40% = 3; ~20–28% = 4.
     * Adult (~0.48m shoulders, ~1.7m tall): waist-up fills frame = 1 step; torso-to-knees = 2; full body ~65–85% height = 3; ~45–60% = 4; <40% = 5+.
   - Write the distance to nearestObject in "speechText" and "safetyAlert" ONLY as the literal token {steps}
     (the server fills in the number from nearestDistanceSteps; the example sentences below use 1 or 2 only as
     samples, so replace those numbers with {steps}). Side-step amounts toward an open side stay normal digits.
   - Within <= 1.5 ${guide.stepUnit}: "hazardLevel": "danger", "isUrgentChange": true, START "speechText" with: "${guide.imminentExample}".
   - Within 2–4 ${guide.stepUnit}: "hazardLevel": "caution" (if not danger), warn like: "${guide.stepsCollisionExample}".
4. RELATIVE POSITION (AHEAD / LEFT / RIGHT), OBSTACLE vs. OPEN SPACE & ASSISTANCE (CRITICAL):
   Scan LEFT, CENTER, and RIGHT in the frame and ALWAYS tell the user WHERE what you see is relative to them (straight ahead, on the left, or on the right):
   - PEOPLE ARE COLLISION OBSTACLES (CRITICAL): Treat EVERY person ahead of the user (or within 4 ${guide.stepUnit}) just like a solid obstacle you will collide with! NEVER say the path is clear or tell the user to walk straight ahead when a person is in front of them. Name the person clearly (${guide.genderWords}), state their side (straight ahead / left / right) and {steps} ${guide.stepUnit} collision warning, and actively guide the user around the person toward an open left/right side (or to stop/turn if blocked).
   - Clear ("hazardLevel": "clear"): ONLY when no obstacle AND no person is blocking ahead, confirm the open space straight ahead (or note any side items on left/right) and that they can walk forward safely now ("${guide.clearWalkForwardExample}").
   - Obstacle or person ahead/left/right + open space visible: FIRST state WHAT the blocking obstacle or person is, WHERE it sits relative to the user (straight ahead / left / right), and its exact ${guide.stepUnit} from the user, THEN actively guide them around it into the open side ("${guide.openSafeExample}").
   - Fully blocked across left, center, and right: "${guide.fullyBlockedExample}".
5. VISIBLE TEXT READING ALOUD (ONLY WHEN PRESENT):
   - Put exact visible text in "detectedText" (or "no text" in ${profile.englishName} in that JSON field only).
   - ONLY if clear readable text (signs, door numbers, labels, papers, screens) is ACTUALLY visible, read it aloud in "speechText". If NO readable text is visible, DO NOT mention text or say "there is no readable text" in "speechText" at all!
6. ULTRA-FAST SPEED: Keep "speechText" to 1–2 crisp sentences (10–22 words) and other fields 2–10 words.${compact ? " Focus strictly on immediate path, place, hazards, and open direction." : ""}${burstNote}
7. PERSON GENDER & COLLISION RISK: Only if a person is visible NOW, state clear gender (${guide.genderWords}), position (straight ahead/left/right), expression, and {steps} ${guide.stepUnit}; if ahead/within 4 ${guide.stepUnit}, warn of colliding with them and guide around to the open side.
8. PLACE: Always name current room/spot in "placeContext" and naturally in "speechText". Zero markdown.${stationaryRule}`;

  const prevPlaceLine = previousPlace ? ` Previous spot: "${previousPlace.slice(0, 60)}".` : "";
  let prevSummaryLine = "";
  if (previousSummary) {
    const hazardTag = previousHazard ? ` [hazard=${previousHazard}]` : "";
    prevSummaryLine = sceneStationary
      ? ` STATIONARY ANCHOR${hazardTag}: "${previousSummary.slice(0, 180)}". If unchanged in this frame, keep the exact same step distances and facts.`
      : ` Previous turn${hazardTag}: "${previousSummary.slice(0, 140)}".`;
  }
  const userPrompt =
    `Respond STRICTLY in ${profile.englishName}. Describe ONLY what is in front of the camera RIGHT NOW.${prevPlaceLine}${prevSummaryLine} First compute accurate real-world "nearestObject" & "nearestDistanceSteps" from the user (1 step = 0.75m), state WHERE it is relative to the user (straight ahead, left, or right), separate blocking obstacles from open walkable space, ONLY read text in "speechText" if text is actually visible (never say there is no text), and give clear open-space guidance with walls ("${guide.wallWord}"), curtains ("${guide.curtainWord}"), and cables ("${guide.cableWord}").`;

  return { systemInstruction, userPrompt };
}

let visionLiteCooldownUntil = 0;
let visionHydrogenCooldownUntil = 0;

function areVisionModelsRateLimited(): boolean {
  const now = Date.now();
  return now < visionLiteCooldownUntil - 1000 && now < visionHydrogenCooldownUntil - 1000;
}

function isTransientModelError(err: unknown): boolean {
  const errObj = err as { status?: number; message?: string } | undefined;
  const msg = errObj?.message || (err instanceof Error ? err.message : String(err));
  return (
    errObj?.status === 503 ||
    errObj?.status === 429 ||
    msg.includes("503") ||
    msg.includes("UNAVAILABLE") ||
    msg.includes("high demand") ||
    msg.includes("VISION_TIMEOUT") ||
    msg.includes("429") ||
    msg.includes("RESOURCE_EXHAUSTED")
  );
}

function getOrderedVisionAttempts(): Array<{ model: string; thinkingLevel: ThinkingLevel }> {
  const now = Date.now();
  const liteReady = now >= visionLiteCooldownUntil;
  const hydrogenReady = now >= visionHydrogenCooldownUntil;

  if (liteReady || !hydrogenReady) {
    return [
      { model: "gemini-3.1-flash-lite", thinkingLevel: ThinkingLevel.MINIMAL },
      { model: "gemini-4-hydrogen", thinkingLevel: ThinkingLevel.LOW },
    ];
  }
  return [
    { model: "gemini-4-hydrogen", thinkingLevel: ThinkingLevel.LOW },
    { model: "gemini-3.1-flash-lite", thinkingLevel: ThinkingLevel.MINIMAL },
  ];
}

function markVisionCooldownIfRateLimited(model: string, err: unknown) {
  const errObj = err as { status?: number; message?: string } | undefined;
  const msg = errObj?.message || (err instanceof Error ? err.message : String(err));

  if (
    errObj?.status === 503 ||
    msg.includes("503") ||
    msg.includes("UNAVAILABLE") ||
    msg.includes("high demand") ||
    msg.includes("VISION_TIMEOUT")
  ) {
    const now = Date.now();
    if (model === "gemini-3.1-flash-lite") visionLiteCooldownUntil = now + 4_000;
    if (model === "gemini-4-hydrogen") visionHydrogenCooldownUntil = now + 20_000;
    return;
  }

  if (!isRateLimitError(err)) return;
  const parsedMs = parseRetryDelayMs(msg);
  const isLongLimit =
    msg.includes("PerDay") ||
    msg.toLowerCase().includes("per day") ||
    msg.includes("free_tier_requests") ||
    /\d+[hm]/.test(msg) ||
    (parsedMs !== null && parsedMs >= 90_000);
  let retryMs = 20_000;
  if (isLongLimit) {
    retryMs = Math.min(12 * 60 * 60 * 1000, Math.max(120_000, parsedMs ?? 12 * 60 * 60 * 1000));
  } else if (parsedMs !== null) {
    retryMs = Math.min(60_000, Math.max(5_000, parsedMs));
  }
  const cooldown = Date.now() + retryMs;
  if (model === "gemini-3.1-flash-lite") visionLiteCooldownUntil = cooldown;
  if (model === "gemini-4-hydrogen") visionHydrogenCooldownUntil = cooldown;
}

async function runWithTimeout<T>(
  fn: (signal: AbortSignal) => Promise<T>,
  timeoutMs: number
): Promise<T> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    return await Promise.race([
      fn(controller.signal),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          controller.abort();
          reject(new Error(`VISION_TIMEOUT after ${timeoutMs}ms`));
        }, timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function generateVisionAnalysisWithRetry(
  mimeType: string,
  base64Data: string,
  systemInstruction: string,
  userPrompt: string,
  responseSchema: Record<string, unknown> = VISION_RESPONSE_SCHEMA,
  fastFirst = false
) {
  const allAttempts = getOrderedVisionAttempts();
  const attempts = fastFirst && allAttempts.length > 0 ? allAttempts.slice(0, 1) : allAttempts;
  const skippedInThisCall = new Set<string>();
  const isCompact = responseSchema === WATCH_RESPONSE_SCHEMA;

  let lastErr: unknown;
  for (let i = 0; i < attempts.length; i++) {
    const attempt = attempts[i];
    if (skippedInThisCall.has(attempt.model)) {
      continue;
    }
    const tStart = Date.now();
    const attemptTimeoutMs = fastFirst
      ? 1500
      : isCompact
      ? attempt.model === "gemini-4-hydrogen"
        ? 1900
        : 1600
      : attempt.model === "gemini-4-hydrogen"
      ? 2500
      : 2200;
    try {
      const result = await runWithTimeout(
        (signal) =>
          ai.models.generateContent({
            model: attempt.model,
            contents: {
              parts: [
                {
                  inlineData: {
                    mimeType,
                    data: base64Data,
                  },
                },
                { text: userPrompt },
              ],
            },
            config: {
              abortSignal: signal,
              systemInstruction,
              ...(attempt.model === "gemini-3.1-flash-lite" ? { temperature: 0 } : {}),
              maxOutputTokens: fastFirst ? 200 : isCompact ? 300 : 420,
              thinkingConfig: { thinkingLevel: attempt.thinkingLevel },
              responseMimeType: "application/json",
              responseSchema,
            },
          }),
        attemptTimeoutMs
      );
      console.log(`[Vision] ${attempt.model} succeeded in ${Date.now() - tStart}ms`);
      return result;
    } catch (err) {
      lastErr = err;
      const isTransient = isTransientModelError(err);
      markVisionCooldownIfRateLimited(attempt.model, err);
      if (isRateLimitError(err)) {
        skippedInThisCall.add(attempt.model);
      } else {
        const now = Date.now();
        if (
          (attempt.model === "gemini-3.1-flash-lite" && visionLiteCooldownUntil - now > 60_000) ||
          (attempt.model === "gemini-4-hydrogen" && visionHydrogenCooldownUntil - now > 60_000)
        ) {
          skippedInThisCall.add(attempt.model);
        }
      }
      const rawMsg = err instanceof Error ? err.message : String(err);
      const tag = rawMsg.includes("VISION_TIMEOUT")
        ? "timeout"
        : isRateLimitError(err)
        ? "rate_limit"
        : "upstream_busy";
      console.log(`[Vision] failover from ${attempt.model} (${tag}, ${Date.now() - tStart}ms)`);
      if (!isTransient || i === attempts.length - 1) {
        throw err;
      }
      await new Promise((r) => setTimeout(r, i === 1 ? 180 : 60));
    }
  }
  throw lastErr;
}

const STEP_NUMBER_RE =
  /(?:\d+(?:\.\d+)?)(?=\s*(?:እርምጃ|step|steps|tarkaanfii|ስጉምቲ|tëël|خطوات|خطوة|pasos|paso))/i;

const NEG_PERSON_MARKERS = [
  "none",
  "no person",
  "no people",
  "nobody",
  "no one",
  "ምንም",
  "የለም",
  "የለን",
  "hin jiru",
  "لا يوجد",
  "sin persona",
  "ninguna",
  "ningún",
];

const PERSON_MARKERS = [
  "person",
  "man",
  "woman",
  "boy",
  "girl",
  "child",
  "adult",
  "people",
  "pedestrian",
  "ሰው",
  "ወንድ",
  "ሴት",
  "ልጅ",
  "ሰብ",
  "ሰብኣይ",
  "ሰበይቲ",
  "ወዲ",
  "ጓል",
  "nama",
  "namni",
  "dhiira",
  "dubartii",
  "mucaa",
  "durba",
  "cwöw",
  "dhako",
  "ngat",
  "شخص",
  "رجل",
  "امرأة",
  "ولد",
  "فتاة",
  "persona",
  "hombre",
  "mujer",
  "niño",
  "niña",
];

function hasVisiblePerson(parsed: VisionAnalysis): boolean {
  for (const rawField of [parsed.nearestObject, parsed.facialReactions]) {
    const val = (rawField || "").trim().toLowerCase();
    if (!val) continue;
    if (NEG_PERSON_MARKERS.some((neg) => val.includes(neg))) continue;
    if (PERSON_MARKERS.some((marker) => val.includes(marker))) return true;
  }
  return false;
}

function finalizeVisionAnalysis(parsed: VisionAnalysis): VisionAnalysis {
  parsed.facialReactions = parsed.facialReactions || "";
  parsed.detectedText = parsed.detectedText || "";
  parsed.colorsAndObjects = parsed.colorsAndObjects || "";
  parsed.nearestObject = parsed.nearestObject || "";
  parsed.hazardLevel =
    parsed.hazardLevel === "danger" || parsed.hazardLevel === "caution"
      ? parsed.hazardLevel
      : "clear";
  parsed.isUrgentChange = Boolean(parsed.isUrgentChange);

  const personVisible = hasVisiblePerson(parsed);
  const rawSteps = Number(parsed.nearestDistanceSteps);
  if (!Number.isFinite(rawSteps) || rawSteps <= 0) {
    delete parsed.nearestDistanceSteps;
    parsed.speechText = (parsed.speechText || "").replace("{steps}", "").replace(/\s{2,}/g, " ").trim();
    parsed.safetyAlert = (parsed.safetyAlert || "").replace("{steps}", "").replace(/\s{2,}/g, " ").trim();
    if (personVisible && parsed.hazardLevel === "clear") {
      parsed.hazardLevel = "caution";
    }
    return parsed;
  }

  const steps = Math.max(0.5, Math.min(rawSteps, 8.0));
  parsed.nearestDistanceSteps = steps;
  const spoken = steps <= 1.25 ? "1" : String(Math.max(1, Math.round(steps)));

  for (const key of ["speechText", "safetyAlert"] as const) {
    let txt = parsed[key] || "";
    if (txt.includes("{steps}")) {
      txt = txt.replace(/\{steps\}/g, spoken);
    } else if (steps <= 4.0) {
      txt = txt.replace(STEP_NUMBER_RE, spoken);
    }
    parsed[key] = txt;
  }

  if (steps <= 1.5) {
    parsed.hazardLevel = "danger";
    parsed.isUrgentChange = true;
  } else if ((steps <= 4.0 || (personVisible && steps <= 4.5)) && parsed.hazardLevel === "clear") {
    parsed.hazardLevel = "caution";
  }

  return parsed;
}

function inferHazardFromSpeech(text: string): {
  hazardLevel: "clear" | "caution" | "danger";
  nearestDistanceSteps?: number;
} {
  const lower = text.toLowerCase();
  const stepMatch = text.match(STEP_NUMBER_RE);
  let steps: number | undefined;
  if (stepMatch?.[0]) {
    const num = Number(stepMatch[0]);
    if (Number.isFinite(num) && num > 0) {
      steps = Math.max(0.5, Math.min(num, 8.0));
    }
  }
  const dangerKeywords = [
    "ልትጋጩ",
    "ይጋጫሉ",
    "about to collide",
    "you will hit",
    "walitti bu'uuf",
    "ክትጋጨዉ",
    "ستصطدم",
    "vas a chocar",
  ];
  const isDanger =
    (steps !== undefined && steps <= 1.5) ||
    dangerKeywords.some((kw) => lower.includes(kw) || text.includes(kw));
  if (isDanger) {
    return { hazardLevel: "danger", nearestDistanceSteps: steps };
  }
  if (steps !== undefined && steps <= 3.5) {
    return { hazardLevel: "caution", nearestDistanceSteps: steps };
  }
  return { hazardLevel: "clear", nearestDistanceSteps: steps };
}

async function runLiveVisionAndSpeechToSse(
  res: express.Response,
  mimeType: string,
  base64Data: string,
  language: LanguageCode,
  signal: AbortSignal,
  previousSummary?: string,
  sceneStationary = false
): Promise<boolean> {
  const profile = LANGUAGE_PROFILES[language] || LANGUAGE_PROFILES.en;
  const guide = LANGUAGE_VISION_GUIDES[language] || LANGUAGE_VISION_GUIDES.en;
  const prevNote = previousSummary
    ? sceneStationary
      ? ` Previous stationary scene: "${previousSummary.slice(0, 120)}". Keep exact same distance if unchanged.`
      : ` Previous scene: "${previousSummary.slice(0, 100)}". Report any new obstacles or movement immediately.`
    : "";

  const tStart = Date.now();
  let receivedAudio = false;
  const transcripts: string[] = [];
  const liveChunks: Buffer[] = [];
  let activeHandlers: {
    onMessage: (message: LiveServerMessage) => void;
    onError: (err: unknown) => void;
    onClose: () => void;
  } | null = null;
  let closedFlag = false;

  const session = await aiBeta.live.connect({
    model: "gemini-3.8-live",
    config: {
      responseModalities: [Modality.AUDIO],
      outputAudioTranscription: {},
      speechConfig: {
        voiceConfig: { prebuiltVoiceConfig: { voiceName: "Kore" } },
      },
      systemInstruction: `You are AccessVision AI — the fast real-time eyes for a blind or visually impaired person speaking ONLY ${profile.englishName}.
${guide.purityRule}
RULES:
- The live camera JPEG image is attached directly in the user message. Inspect it immediately and NEVER say you cannot see the scene or ask to share the camera.
- Speak 1–2 crisp sentences (10–22 words) directly describing ONLY what is in the camera frame RIGHT NOW.
- Always tell the user WHERE each object, obstacle, or person is relative to them (straight ahead, on the left, or on the right), and separate blocking obstacles from open walkable space. State accurate distance in adult steps from the user (1 step = 0.75m). Name walls (${guide.wallWord}), curtains (${guide.curtainWord}), cables (${guide.cableWord}), doors, people (clear gender: ${guide.genderWords}).
- PEOPLE ARE COLLISION OBSTACLES (CRITICAL): Treat EVERY person ahead of the user (within 4 ${guide.stepUnit}) just like a solid obstacle you will collide with! NEVER say the path is clear when a person is ahead—warn of colliding with the person with exact ${guide.stepUnit} and guide around them toward the open left/right side.
- If obstacle or person <= 1.5 ${guide.stepUnit}: warn FIRST (${guide.imminentExample}) then guide toward the open side. If clear with no person or obstacle blocking: confirm open path ahead (${guide.clearWalkForwardExample}). Otherwise state the blocking object/person's side & steps from the user and exact ${guide.stepUnit} toward the open space.
- ONLY read text aloud if readable text is ACTUALLY visible—NEVER mention or say 'there is no readable text' when none is visible.
- Speak ONLY in the target language with the same brisk, clear assistive voice and zero filler.`,
    },
    callbacks: {
      onmessage: (message: LiveServerMessage) => activeHandlers?.onMessage(message),
      onerror: (e: unknown) => activeHandlers?.onError(e),
      onclose: () => {
        closedFlag = true;
        activeHandlers?.onClose();
      },
    },
  });

  if (signal.aborted || closedFlag) {
    try {
      session.close();
    } catch {
      // Ignore close error
    }
    return false;
  }

  await new Promise<void>((resolve, reject) => {
    let settled = false;
    let firstTimeout: ReturnType<typeof setTimeout> | null = null;
    let totalTimeout: ReturnType<typeof setTimeout> | null = null;
    let idleTimeout: ReturnType<typeof setTimeout> | null = null;

    const cleanup = () => {
      if (firstTimeout) clearTimeout(firstTimeout);
      if (totalTimeout) clearTimeout(totalTimeout);
      if (idleTimeout) clearTimeout(idleTimeout);
      signal.removeEventListener("abort", onAbort);
      activeHandlers = null;
      try {
        session.close();
      } catch {
        // Ignore close error
      }
    };

    const finish = () => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve();
    };

    const fail = (err: unknown) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(err);
    };

    const onAbort = () => finish();
    signal.addEventListener("abort", onAbort, { once: true });

    firstTimeout = setTimeout(() => {
      if (!receivedAudio && transcripts.length === 0) {
        finish();
      }
    }, 2200);

    totalTimeout = setTimeout(finish, 6000);

    activeHandlers = {
      onMessage: (message: LiveServerMessage) => {
        if (settled || signal.aborted) return;
        if (message.serverContent?.outputTranscription?.text) {
          transcripts.push(message.serverContent.outputTranscription.text);
        }
        for (const part of message.serverContent?.modelTurn?.parts ?? []) {
          if (part.inlineData?.data) {
            if (!receivedAudio && firstTimeout) {
              clearTimeout(firstTimeout);
              firstTimeout = null;
            }
            receivedAudio = true;
            liveChunks.push(Buffer.from(part.inlineData.data, "base64"));
            res.write(`event: audio\ndata: ${part.inlineData.data}\n\n`);
            if (idleTimeout) clearTimeout(idleTimeout);
            idleTimeout = setTimeout(finish, 350);
          }
        }
        if (message.serverContent?.turnComplete || message.serverContent?.generationComplete) {
          finish();
        }
      },
      onError: (err: unknown) => {
        if (!receivedAudio && transcripts.length === 0) fail(err);
        else finish();
      },
      onClose: finish,
    };

    session.sendClientContent({
      turns: [
        {
          role: "user",
          parts: [
            { inlineData: { mimeType, data: base64Data } },
            {
              text: `Describe what is ahead right now in ${profile.englishName}: state whether items or people are straight ahead, left, or right with exact ${guide.stepUnit} from the user, treat any person ahead as a collision obstacle and guide toward the open space, and read text ONLY if text is visible (never say there is no text).${prevNote}`,
            },
          ],
        },
      ],
      turnComplete: true,
    });
  });

  const speechText = transcripts.join("").trim();
  if (!speechText && !receivedAudio) {
    return false;
  }

  if (speechText && liveChunks.length > 0) {
    if (ttsCache.size >= MAX_TTS_CACHE) {
      const firstKey = ttsCache.keys().next().value;
      if (firstKey) ttsCache.delete(firstKey);
    }
    ttsCache.set(`${language}:${speechText}`, pcmBuffersToWavBase64(liveChunks, 24000));
  }

  const inferred = inferHazardFromSpeech(speechText);
  const analysisPayload: VisionAnalysis = {
    speechText,
    placeContext: "",
    safetyAlert: inferred.hazardLevel !== "clear" ? speechText : "",
    directionGuidance: inferred.hazardLevel === "clear" ? speechText : "",
    hazardLevel: inferred.hazardLevel,
    isUrgentChange: inferred.hazardLevel === "danger",
    facialReactions: "",
    detectedText: "",
    colorsAndObjects: speechText,
    ...(inferred.nearestDistanceSteps !== undefined
      ? { nearestDistanceSteps: inferred.nearestDistanceSteps }
      : {}),
  };

  console.log(
    `[Vision Live Failover] (${language}) elapsed=${Date.now() - tStart}ms audio=${receivedAudio} text=${JSON.stringify(speechText.slice(0, 70))}`
  );

  if (!signal.aborted) {
    res.write(`event: analysis\ndata: ${JSON.stringify(analysisPayload)}\n\n`);
    res.write(`event: done\ndata: {}\n\n`);
  }
  return true;
}

function extractWavPcm16(wavBuffer: Buffer): { pcm: Buffer; sampleRate: number } | null {
  if (
    wavBuffer.length < 44 ||
    wavBuffer.toString("ascii", 0, 4) !== "RIFF" ||
    wavBuffer.toString("ascii", 8, 12) !== "WAVE"
  ) {
    return null;
  }
  let sampleRate = 16000;
  let pos = 12;
  while (pos + 8 <= wavBuffer.length) {
    const chunkId = wavBuffer.toString("ascii", pos, pos + 4);
    const chunkSize = wavBuffer.readUInt32LE(pos + 4);
    if (chunkId === "fmt " && pos + 20 <= wavBuffer.length) {
      sampleRate = wavBuffer.readUInt32LE(pos + 12) || 16000;
    } else if (chunkId === "data") {
      const dataStart = pos + 8;
      const dataEnd = Math.min(wavBuffer.length, dataStart + chunkSize);
      return { pcm: wavBuffer.subarray(dataStart, dataEnd), sampleRate };
    }
    pos += 8 + chunkSize + (chunkSize % 2);
  }
  return null;
}

async function transcribeQuestionAudio(
  audioBase64: string,
  mimeType: string,
  lang: LanguageCode
): Promise<string> {
  const profile = LANGUAGE_PROFILES[lang] || LANGUAGE_PROFILES.en;
  try {
    const res = await runWithTimeout(
      (signal) =>
        ai.models.generateContent({
          model: "gemini-3.5-transcribe",
          contents: {
            parts: [
              { inlineData: { mimeType, data: audioBase64 } },
              {
                text: `Transcribe this spoken user question verbatim in ${profile.englishName}. Return only the exact question text.`,
              },
            ],
          },
          config: {
            abortSignal: signal,
            maxOutputTokens: 80,
          },
        }),
      1100
    );
    return (res.text || "").trim();
  } catch {
    return "";
  }
}

async function runLiveQaToSse(
  res: express.Response,
  opts: {
    imageBase64: string;
    imageMimeType: string;
    lang: LanguageCode;
    audioBase64?: string;
    audioMimeType?: string;
    questionText?: string;
    recentQa?: Array<{ question?: string; answer: string }>;
  },
  signal: AbortSignal
): Promise<boolean> {
  const profile = LANGUAGE_PROFILES[opts.lang] || LANGUAGE_PROFILES.en;
  const qaGuide = LANGUAGE_VISION_GUIDES[opts.lang] || LANGUAGE_VISION_GUIDES.en;
  const strippedImage = stripDataUrlPrefix(opts.imageBase64);
  let trimmedQ = (opts.questionText || "").trim();

  let rawAudioBase64: string | null = null;
  let cleanAudMime = "audio/webm";
  let pcmInfo: { pcm: Buffer; sampleRate: number } | null = null;

  if (!trimmedQ && opts.audioBase64) {
    const strippedAudio = stripDataUrlPrefix(opts.audioBase64);
    cleanAudMime = ((strippedAudio.mimeType || opts.audioMimeType || "audio/webm").split(";")[0] || "audio/webm").trim();
    rawAudioBase64 = strippedAudio.data;
    if (cleanAudMime === "audio/wav") {
      pcmInfo = extractWavPcm16(Buffer.from(rawAudioBase64, "base64"));
    }
    const transcribed = await transcribeQuestionAudio(rawAudioBase64, cleanAudMime, opts.lang);
    if (transcribed) {
      trimmedQ = transcribed;
    }
  }

  const historyLine =
    Array.isArray(opts.recentQa) && opts.recentQa.length > 0
      ? ` Recent context: ${opts.recentQa
          .slice(0, 2)
          .map((item) => `Q: ${item.question || "..."} A: ${item.answer}`)
          .join(" | ")}`
      : "";

  const promptText = trimmedQ
    ? `Answer the user's question "${trimmedQ}" directly and accurately in ${profile.englishName} based ONLY on what is genuinely visible in the live camera image right now.${historyLine}`
    : `Listen closely to the user's spoken question audio and answer directly and accurately in ${profile.englishName} based ONLY on the attached live camera image right now.${historyLine}`;

  let receivedAudio = false;
  const transcripts: string[] = [];
  let activeHandlers: {
    onMessage: (message: LiveServerMessage) => void;
    onError: (err: unknown) => void;
    onClose: () => void;
  } | null = null;
  let closedFlag = false;

  const session = await aiBeta.live.connect({
    model: "gemini-3.8-live",
    config: {
      responseModalities: [Modality.AUDIO],
      outputAudioTranscription: {},
      speechConfig: {
        voiceConfig: { prebuiltVoiceConfig: { voiceName: "Kore" } },
      },
      systemInstruction: `You are AccessVision AI answering a visually impaired user's spoken question ONLY in ${profile.englishName}.
${qaGuide.purityRule}
The live camera JPEG image and question are provided directly. Inspect the image right now and NEVER say you cannot see the camera.
Answer the exact question asked based ONLY on what is genuinely visible (walls as ${qaGuide.wallWord}, curtains as ${qaGuide.curtainWord}, cables as ${qaGuide.cableWord}, gender as ${qaGuide.genderWords}, exact straight-ahead/left/right side, distances in ${qaGuide.stepUnit}, and read visible text if asked). Answer directly in 1–2 crisp sentences.`,
    },
    callbacks: {
      onmessage: (message: LiveServerMessage) => activeHandlers?.onMessage(message),
      onerror: (e: unknown) => activeHandlers?.onError(e),
      onclose: () => {
        closedFlag = true;
        activeHandlers?.onClose();
      },
    },
  });

  if (signal.aborted || closedFlag) {
    try {
      session.close();
    } catch {
      // Ignore close error
    }
    return false;
  }

  await new Promise<void>((resolve, reject) => {
    let settled = false;
    let firstTimeout: ReturnType<typeof setTimeout> | null = null;
    let totalTimeout: ReturnType<typeof setTimeout> | null = null;
    let idleTimeout: ReturnType<typeof setTimeout> | null = null;

    const cleanup = () => {
      if (firstTimeout) clearTimeout(firstTimeout);
      if (totalTimeout) clearTimeout(totalTimeout);
      if (idleTimeout) clearTimeout(idleTimeout);
      signal.removeEventListener("abort", onAbort);
      activeHandlers = null;
      try {
        session.close();
      } catch {
        // Ignore close error
      }
    };

    const finish = () => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve();
    };

    const fail = (err: unknown) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(err);
    };

    const onAbort = () => finish();
    signal.addEventListener("abort", onAbort, { once: true });
    firstTimeout = setTimeout(() => {
      if (!receivedAudio && transcripts.length === 0) finish();
    }, 2200);
    totalTimeout = setTimeout(finish, 6000);

    activeHandlers = {
      onMessage: (message: LiveServerMessage) => {
        if (settled || signal.aborted) return;
        if (message.serverContent?.outputTranscription?.text) {
          transcripts.push(message.serverContent.outputTranscription.text);
        }
        for (const part of message.serverContent?.modelTurn?.parts ?? []) {
          if (part.inlineData?.data) {
            if (!receivedAudio && firstTimeout) {
              clearTimeout(firstTimeout);
              firstTimeout = null;
            }
            receivedAudio = true;
            res.write(`event: audio\ndata: ${part.inlineData.data}\n\n`);
            if (idleTimeout) clearTimeout(idleTimeout);
            idleTimeout = setTimeout(finish, 350);
          }
        }
        if (message.serverContent?.turnComplete || message.serverContent?.generationComplete) {
          finish();
        }
      },
      onError: (err: unknown) => {
        if (!receivedAudio && transcripts.length === 0) fail(err);
        else finish();
      },
      onClose: finish,
    };

    const effectiveImgMime = strippedImage.mimeType || opts.imageMimeType;
    if (trimmedQ || !rawAudioBase64) {
      session.sendClientContent({
        turns: [
          {
            role: "user",
            parts: [
              { inlineData: { mimeType: effectiveImgMime, data: strippedImage.data } },
              { text: promptText },
            ],
          },
        ],
        turnComplete: true,
      });
    } else if (pcmInfo) {
      session.sendRealtimeInput({
        video: { mimeType: effectiveImgMime, data: strippedImage.data },
      });
      session.sendRealtimeInput({
        audio: {
          mimeType: `audio/pcm;rate=${pcmInfo.sampleRate}`,
          data: pcmInfo.pcm.toString("base64"),
        },
      });
      session.sendRealtimeInput({ audioStreamEnd: true });
      session.sendClientContent({
        turns: [
          {
            role: "user",
            parts: [
              { inlineData: { mimeType: effectiveImgMime, data: strippedImage.data } },
              { text: promptText },
            ],
          },
        ],
        turnComplete: true,
      });
    } else {
      session.sendClientContent({
        turns: [
          {
            role: "user",
            parts: [
              { inlineData: { mimeType: effectiveImgMime, data: strippedImage.data } },
              { inlineData: { mimeType: cleanAudMime, data: rawAudioBase64 } },
              { text: promptText },
            ],
          },
        ],
        turnComplete: true,
      });
    }
  });

  const answerText = transcripts.join("").trim();
  if (!answerText && !receivedAudio) {
    return false;
  }

  if (!signal.aborted) {
    res.write(
      `event: answer\ndata: ${JSON.stringify({
        questionText: trimmedQ || "...",
        answerText,
      })}\n\n`
    );
    res.write(`event: done\ndata: {}\n\n`);
  }
  return true;
}

async function createServer() {
  const app = express();
  app.use(express.json({ limit: "15mb" }));

  app.get("/api/health", (_req, res) => {
    res.json({ ok: true, service: "accessvision-ai" });
  });

  app.post("/api/speech/warmup", (req, res) => {
    const { language = "am" } = (req.body || {}) as { language?: LanguageCode };
    const lang: LanguageCode = LANGUAGE_PROFILES[language] ? language : "en";
    if (process.env.GEMINI_API_KEY) {
      triggerLivePrewarm(lang);
    }
    res.json({ ok: Boolean(process.env.GEMINI_API_KEY), language: lang });
  });

  app.post("/api/speech/tts", async (req, res) => {
    try {
      const { text, language = "am" } = req.body as {
        text?: string;
        language?: LanguageCode;
      };
      if (!text || typeof text !== "string") {
        return res.status(400).json({ error: "Text is required for speech synthesis." });
      }
      if (!process.env.GEMINI_API_KEY) {
        return res.status(500).json({ error: "GEMINI_API_KEY is missing on the server." });
      }
      const lang: LanguageCode = LANGUAGE_PROFILES[language] ? language : "en";
      const audio = await synthesizeSpeech(text, lang);
      return res.json(audio);
    } catch (err) {
      const payload = getApiErrorPayload(err);
      return res.status(payload.status).json({ error: payload.message });
    }
  });

  app.post("/api/speech/tts-stream", async (req, res) => {
    const abortController = new AbortController();
    res.on("close", () => {
      if (!res.writableEnded) {
        abortController.abort();
      }
    });

    try {
      const { text, language = "am" } = req.body as {
        text?: string;
        language?: LanguageCode;
      };
      if (!text || typeof text !== "string") {
        return res.status(400).json({ error: "Text is required for speech synthesis." });
      }
      if (!process.env.GEMINI_API_KEY) {
        return res.status(500).json({ error: "GEMINI_API_KEY is missing on the server." });
      }

      res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
      res.setHeader("Cache-Control", "no-cache, no-transform");
      res.setHeader("Connection", "keep-alive");
      res.flushHeaders?.();

      const lang: LanguageCode = LANGUAGE_PROFILES[language] ? language : "en";
      triggerLivePrewarm(lang);
      const ok = await streamSpeechToSse(res, text, lang, abortController.signal);

      if (!abortController.signal.aborted) {
        if (!ok) {
          res.write(`event: tts_unavailable\ndata: ${JSON.stringify({ error: "TTS temporarily unavailable" })}\n\n`);
        }
        res.write(`event: done\ndata: {}\n\n`);
      }
      res.end();
    } catch (err) {
      const payload = getApiErrorPayload(err);
      if (!res.headersSent) {
        res.status(payload.status).json({ error: payload.message });
      } else {
        res.write(`event: error\ndata: ${JSON.stringify({ error: payload.message })}\n\n`);
        res.end();
      }
    }
  });

  app.post("/api/vision/watch", async (req, res) => {
    try {
      const {
        imageBase64,
        mimeType = "image/jpeg",
        language = "am",
        includeAudio = false,
        previousSummary,
        previousPlace,
        previousHazard,
        sceneStationary = false,
      } = req.body as {
        imageBase64?: string;
        mimeType?: string;
        language?: LanguageCode;
        includeAudio?: boolean;
        previousSummary?: string;
        previousPlace?: string;
        previousHazard?: string;
        sceneStationary?: boolean;
      };

      if (!imageBase64 || typeof imageBase64 !== "string") {
        return res.status(400).json({ error: "Camera image frame is required." });
      }
      if (!process.env.GEMINI_API_KEY) {
        return res.status(500).json({ error: "GEMINI_API_KEY is missing on the server." });
      }

      if (areVisionModelsRateLimited()) {
        return res.json({ skipWatch: true });
      }

      const lang: LanguageCode = LANGUAGE_PROFILES[language] ? language : "en";
      triggerLivePrewarm(lang);
      const stripped = stripDataUrlPrefix(imageBase64);
      const { systemInstruction, userPrompt } = buildVisionPrompts(
        lang,
        previousSummary,
        previousPlace,
        true,
        sceneStationary,
        previousHazard
      );

      const visionResponse = await generateVisionAnalysisWithRetry(
        stripped.mimeType || mimeType,
        stripped.data,
        systemInstruction,
        userPrompt,
        WATCH_RESPONSE_SCHEMA
      );

      const rawJson = (visionResponse.text ?? "{}").trim();
      let parsed: VisionAnalysis;
      try {
        parsed = JSON.parse(rawJson) as VisionAnalysis;
      } catch {
        parsed = {
          speechText: visionResponse.text || "",
          placeContext: "",
          safetyAlert: "",
          directionGuidance: "",
          hazardLevel: "clear",
          isUrgentChange: false,
          facialReactions: "",
          detectedText: "",
          colorsAndObjects: "",
        };
      }
      finalizeVisionAnalysis(parsed);

      // Immediately pre-warm Live speech socket when a danger alert is detected so client TTS streams without delay
      if (parsed.hazardLevel === "danger" && getOrderedTtsModels().length === 0) {
        triggerLivePrewarm(lang);
      }

      let audioPayload: { audioBase64?: string; audioMimeType?: string } = {};
      if (includeAudio && parsed.speechText) {
        audioPayload = await synthesizeSpeech(parsed.speechText, lang);
      }

      return res.json({ analysis: parsed, ...audioPayload });
    } catch (err) {
      if (isRateLimitError(err)) {
        return res.json({ skipWatch: true });
      }
      const payload = getApiErrorPayload(err);
      return res.status(payload.status).json({ error: payload.message });
    }
  });

  app.post("/api/vision/analyze", async (req, res) => {
    try {
      const {
        imageBase64,
        mimeType = "image/jpeg",
        language = "am",
        includeAudio = true,
        previousSummary,
        previousPlace,
      } = req.body as {
        imageBase64?: string;
        mimeType?: string;
        language?: LanguageCode;
        includeAudio?: boolean;
        previousSummary?: string;
        previousPlace?: string;
      };

      if (!imageBase64 || typeof imageBase64 !== "string") {
        return res.status(400).json({ error: "Camera image frame is required." });
      }
      if (!process.env.GEMINI_API_KEY) {
        return res.status(500).json({ error: "GEMINI_API_KEY is missing on the server." });
      }

      const lang: LanguageCode = LANGUAGE_PROFILES[language] ? language : "en";
      if (includeAudio && getOrderedTtsModels().length === 0) {
        triggerLivePrewarm(lang);
      }
      const stripped = stripDataUrlPrefix(imageBase64);
      const { systemInstruction, userPrompt } = buildVisionPrompts(
        lang,
        previousSummary,
        previousPlace
      );

      const visionResponse = await generateVisionAnalysisWithRetry(
        stripped.mimeType || mimeType,
        stripped.data,
        systemInstruction,
        userPrompt
      );

      const rawJson = (visionResponse.text ?? "{}").trim();
      let parsed: VisionAnalysis;
      try {
        parsed = JSON.parse(rawJson) as VisionAnalysis;
      } catch {
        parsed = {
          speechText: visionResponse.text || "",
          placeContext: "",
          safetyAlert: "",
          directionGuidance: "",
          hazardLevel: "clear",
          facialReactions: "",
          detectedText: "",
          colorsAndObjects: "",
        };
      }

      finalizeVisionAnalysis(parsed);

      let audioPayload: { audioBase64?: string; audioMimeType?: string } = {};
      if (includeAudio && parsed.speechText) {
        audioPayload = await synthesizeSpeech(parsed.speechText, lang);
      }

      return res.json({
        analysis: parsed,
        ...audioPayload,
      });
    } catch (err) {
      const payload = getApiErrorPayload(err);
      return res.status(payload.status).json({ error: payload.message });
    }
  });

  app.post("/api/vision/analyze-stream", async (req, res) => {
    const abortController = new AbortController();
    res.on("close", () => {
      if (!res.writableEnded) {
        abortController.abort();
      }
    });

    try {
      const {
        imageBase64,
        mimeType = "image/jpeg",
        language = "am",
        compact = false,
        initialBurst = false,
        previousSummary,
        previousPlace,
        previousHazard,
        sceneStationary = false,
      } = req.body as {
        imageBase64?: string;
        mimeType?: string;
        language?: LanguageCode;
        compact?: boolean;
        initialBurst?: boolean;
        previousSummary?: string;
        previousPlace?: string;
        previousHazard?: string;
        sceneStationary?: boolean;
      };

      if (!imageBase64 || typeof imageBase64 !== "string") {
        return res.status(400).json({ error: "Camera image frame is required." });
      }
      if (!process.env.GEMINI_API_KEY) {
        return res.status(500).json({ error: "GEMINI_API_KEY is missing on the server." });
      }

      res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
      res.setHeader("Cache-Control", "no-cache, no-transform");
      res.setHeader("Connection", "keep-alive");
      res.flushHeaders?.();

      const lang: LanguageCode = LANGUAGE_PROFILES[language] ? language : "en";
      triggerLivePrewarm(lang);
      const stripped = stripDataUrlPrefix(imageBase64);
      const effectiveMime = stripped.mimeType || mimeType;
      const { systemInstruction, userPrompt } = buildVisionPrompts(
        lang,
        previousSummary,
        previousPlace,
        compact,
        sceneStationary,
        previousHazard,
        initialBurst
      );

      if (areVisionModelsRateLimited()) {
        const liveHandled = await runLiveVisionAndSpeechToSse(
          res,
          effectiveMime,
          stripped.data,
          lang,
          abortController.signal,
          previousSummary,
          sceneStationary
        );
        if (liveHandled) {
          res.end();
          return;
        }
      }

      let visionResponse: Awaited<ReturnType<typeof generateVisionAnalysisWithRetry>>;
      try {
        visionResponse = await generateVisionAnalysisWithRetry(
          effectiveMime,
          stripped.data,
          systemInstruction,
          userPrompt,
          compact || initialBurst ? WATCH_RESPONSE_SCHEMA : VISION_RESPONSE_SCHEMA,
          initialBurst
        );
      } catch (visionErr) {
        if ((isRateLimitError(visionErr) || isTransientModelError(visionErr)) && !abortController.signal.aborted) {
          const liveHandled = await runLiveVisionAndSpeechToSse(
            res,
            effectiveMime,
            stripped.data,
            lang,
            abortController.signal,
            previousSummary,
            sceneStationary
          ).catch(() => false);
          if (liveHandled) {
            res.end();
            return;
          }
        }
        throw visionErr;
      }

      if (abortController.signal.aborted) {
        res.end();
        return;
      }

      const rawJson = (visionResponse.text ?? "{}").trim();
      let parsed: VisionAnalysis;
      try {
        parsed = JSON.parse(rawJson) as VisionAnalysis;
      } catch {
        parsed = {
          speechText: visionResponse.text || "",
          placeContext: "",
          safetyAlert: "",
          directionGuidance: "",
          hazardLevel: "clear",
          facialReactions: "",
          detectedText: "",
          colorsAndObjects: "",
        };
      }
      finalizeVisionAnalysis(parsed);

      res.write(`event: analysis\ndata: ${JSON.stringify(parsed)}\n\n`);

      if (parsed.speechText && !abortController.signal.aborted) {
        const audioSent = await streamSpeechToSse(
          res,
          parsed.speechText,
          lang,
          abortController.signal,
          initialBurst
        );
        if (!audioSent && !abortController.signal.aborted) {
          res.write(
            `event: tts_unavailable\ndata: ${JSON.stringify({ error: "TTS unavailable" })}\n\n`
          );
        }
      }

      if (!abortController.signal.aborted) {
        res.write(`event: done\ndata: {}\n\n`);
      }
      res.end();
    } catch (err) {
      const payload = getApiErrorPayload(err);
      if (!res.headersSent) {
        res.status(payload.status).json({ error: payload.message });
      } else {
        res.write(`event: error\ndata: ${JSON.stringify({ error: payload.message })}\n\n`);
        res.end();
      }
    }
  });

  app.post("/api/vision/translate", async (req, res) => {
    try {
      const {
        targetLanguage = "am",
        latestAnalysis,
        historyItems = [],
      } = req.body as {
        targetLanguage?: LanguageCode;
        latestAnalysis?: VisionAnalysis | null;
        historyItems?: Array<{
          id: string;
          text: string;
          question?: string;
          safetyAlert?: string;
        }>;
      };

      if (!process.env.GEMINI_API_KEY) {
        return res.status(500).json({ error: "GEMINI_API_KEY is missing on the server." });
      }

      const lang: LanguageCode = LANGUAGE_PROFILES[targetLanguage] ? targetLanguage : "en";
      const profile = LANGUAGE_PROFILES[lang];

      if (!latestAnalysis && (!Array.isArray(historyItems) || historyItems.length === 0)) {
        return res.json({ latestAnalysis: null, historyItems: [] });
      }

      const translateAttempts = getOrderedVisionAttempts();
      let translateRes: Awaited<ReturnType<typeof ai.models.generateContent>> | undefined;
      let lastTranslateErr: unknown;
      for (let i = 0; i < translateAttempts.length; i++) {
        const attempt = translateAttempts[i];
        try {
          translateRes = await runWithTimeout(
            (signal) =>
              ai.models.generateContent({
                model: attempt.model,
                contents: JSON.stringify({
                  latestAnalysis: latestAnalysis || null,
                  historyItems: (historyItems || []).slice(0, 12),
                }),
                config: {
                  abortSignal: signal,
                  systemInstruction: `Translate all human-readable text values in the input JSON into natural, idiomatic ${profile.aiInstruction}.
Rules:
- Preserve exact JSON keys, IDs, and "hazardLevel" ("clear"|"caution"|"danger") and "isUrgentChange" (boolean) unchanged.
- Translate "speechText", "placeContext", "safetyAlert", "directionGuidance", "facialReactions", "colorsAndObjects", and history "text", "question", "safetyAlert" cleanly into ${profile.englishName} with zero translation artifacts.
- For "detectedText": if it is a status like "No text detected", translate it into ${profile.englishName}; if it contains literal sign/label text, keep the original quoted text and briefly clarify its meaning in ${profile.englishName} if helpful.
- Return valid JSON only.`,
                  thinkingConfig: { thinkingLevel: attempt.thinkingLevel },
                  responseMimeType: "application/json",
                },
              }),
            5500
          );
          break;
        } catch (err) {
          lastTranslateErr = err;
          markVisionCooldownIfRateLimited(attempt.model, err);
          if (!isTransientModelError(err) || i === translateAttempts.length - 1) {
            throw err;
          }
          await new Promise((r) => setTimeout(r, 200));
        }
      }
      if (!translateRes) {
        throw lastTranslateErr ?? new Error("Translation failed.");
      }

      const parsed = JSON.parse((translateRes.text ?? "{}").trim()) as {
        latestAnalysis?: VisionAnalysis | null;
        historyItems?: Array<{
          id: string;
          text: string;
          question?: string;
          safetyAlert?: string;
        }>;
      };

      return res.json({
        latestAnalysis: parsed.latestAnalysis ?? latestAnalysis ?? null,
        historyItems: Array.isArray(parsed.historyItems) ? parsed.historyItems : historyItems,
      });
    } catch (err) {
      const payload = getApiErrorPayload(err);
      return res.status(payload.status).json({ error: payload.message });
    }
  });

  async function resolveConversationalQa(opts: {
    imageBase64: string;
    imageMimeType: string;
    lang: LanguageCode;
    audioBase64?: string;
    audioMimeType?: string;
    questionText?: string;
    recentQa?: Array<{ question?: string; answer: string }>;
    fastFirst?: boolean;
  }): Promise<{ questionText: string; answerText: string }> {
    const profile = LANGUAGE_PROFILES[opts.lang];
    const strippedImage = stripDataUrlPrefix(opts.imageBase64);
    const trimmedTextQ = (opts.questionText || "").trim();

    const parts: Array<{ inlineData?: { mimeType: string; data: string }; text?: string }> = [
      {
        inlineData: {
          mimeType: strippedImage.mimeType || opts.imageMimeType,
          data: strippedImage.data,
        },
      },
    ];

    const historyContext = Array.isArray(opts.recentQa) && opts.recentQa.length > 0
      ? `\nRecent conversation context:\n${opts.recentQa
          .slice(0, 3)
          .map((item) => `User: ${item.question || "..."}\nAssistant: ${item.answer}`)
          .join("\n")}\n`
      : "";

    if (!trimmedTextQ && opts.audioBase64) {
      const strippedAudio = stripDataUrlPrefix(opts.audioBase64);
      const cleanAudMime = ((strippedAudio.mimeType || opts.audioMimeType || "audio/webm").split(";")[0] || "audio/webm").trim();
      parts.push({
        inlineData: {
          mimeType: cleanAudMime,
          data: strippedAudio.data,
        },
      });
      parts.push({
        text: `${historyContext}Listen closely to the user's spoken question in the audio (spoken in ${profile.englishName} or asking about what is in front of them) and look closely at the live camera image. Return JSON with:
- "questionText": the user's exact spoken question written cleanly in ${profile.englishName}
- "answerText": a direct, fast, accurate, conversational answer in ${profile.englishName} that directly answers the exact question asked based ONLY on what you ACTUALLY see right now.`,
      });
    } else {
      parts.push({
        text: `${historyContext}User question: "${trimmedTextQ}"
Look closely at the live camera image and return JSON with:
- "questionText": "${trimmedTextQ}"
- "answerText": a direct, fast, accurate, conversational answer in ${profile.englishName} that directly answers the exact question asked based ONLY on what you see right now.`,
      });
    }

    const qaGuide = LANGUAGE_VISION_GUIDES[opts.lang] || LANGUAGE_VISION_GUIDES.en;
    const allQaAttempts = getOrderedVisionAttempts();
    const qaAttempts = opts.fastFirst && allQaAttempts.length > 0 ? allQaAttempts.slice(0, 1) : allQaAttempts;
    let answerRes: Awaited<ReturnType<typeof ai.models.generateContent>> | undefined;
    let lastQaErr: unknown;
    for (let i = 0; i < qaAttempts.length; i++) {
      const attempt = qaAttempts[i];
      try {
        answerRes = await runWithTimeout(
          (signal) =>
            ai.models.generateContent({
              model: attempt.model,
              contents: { parts },
              config: {
                abortSignal: signal,
                ...(attempt.model === "gemini-3.1-flash-lite" ? { temperature: 0 } : {}),
                maxOutputTokens: opts.fastFirst ? 140 : 160,
                systemInstruction: `You are AccessVision AI having a fast, accurate voice conversation with a visually impaired user about what is in front of their camera RIGHT NOW.
TARGET LANGUAGE (STRICT — ZERO LANGUAGE MIXING): ${profile.aiInstruction}
${qaGuide.purityRule}
ACCURACY RULES:
- ANSWER THE EXACT QUESTION ASKED FROM WHAT YOU SEE: Inspect the live camera image carefully and answer the user's exact question directly (objects, people, colors, text/signs, counts, directions, distances, or open path). NEVER ignore their question with a generic summary and NEVER claim you cannot see the camera.
- Name ONLY what is genuinely visible in the image right now (walls as "${qaGuide.wallWord}", curtains as "${qaGuide.curtainWord}", cables as "${qaGuide.cableWord}", doors, furniture, objects, colors, exact side: straight ahead / left / right, distance in ${qaGuide.stepUnit} where 1 step = 0.75m).
- If the user asks what is written or to read text/signs/labels, read ONLY the actual text clearly visible in the image. Never invent text or objects.
- If a person is visible, state their clear gender using ${qaGuide.genderWords} without contradictory phrasing, and treat any person ahead as a collision hazard to walk around.
- When navigation or movement is relevant (or asked), clearly state either that nothing is ahead so they can walk forward safely now ("${qaGuide.clearWalkForwardExample}"), or exact ${qaGuide.stepUnit} toward the open side to walk forward safely ("${qaGuide.openSafeExample}").
- Keep "answerText" natural, conversational, crisp (1 to 2 short sentences), 100% in ${profile.englishName}, and ready to be spoken aloud with zero markdown.`,
                thinkingConfig: { thinkingLevel: attempt.thinkingLevel },
                responseMimeType: "application/json",
                responseSchema: {
                  type: Type.OBJECT,
                  properties: {
                    questionText: { type: Type.STRING },
                    answerText: { type: Type.STRING },
                  },
                  required: ["questionText", "answerText"],
                },
              },
            }),
          opts.fastFirst ? 1600 : 2200
        );
        break;
      } catch (err) {
        lastQaErr = err;
        markVisionCooldownIfRateLimited(attempt.model, err);
        if (!isTransientModelError(err) || i === qaAttempts.length - 1) {
          throw err;
        }
        await new Promise((r) => setTimeout(r, 80));
      }
    }
    if (!answerRes) {
      throw lastQaErr ?? new Error("Voice Q&A failed.");
    }

    const raw = (answerRes.text ?? "{}").trim();
    try {
      const parsed = JSON.parse(raw) as { questionText?: string; answerText?: string };
      return {
        questionText: (parsed.questionText || trimmedTextQ || "...").trim(),
        answerText: (parsed.answerText || "").trim(),
      };
    } catch {
      return {
        questionText: trimmedTextQ || "...",
        answerText: raw,
      };
    }
  }

  app.post("/api/vision/ask-stream", async (req, res) => {
    const abortController = new AbortController();
    res.on("close", () => {
      if (!res.writableEnded) {
        abortController.abort();
      }
    });

    try {
      const {
        imageBase64,
        imageMimeType = "image/jpeg",
        language = "am",
        audioBase64,
        audioMimeType = "audio/webm",
        questionText,
        recentQa = [],
      } = req.body as {
        imageBase64?: string;
        imageMimeType?: string;
        language?: LanguageCode;
        audioBase64?: string;
        audioMimeType?: string;
        questionText?: string;
        recentQa?: Array<{ question?: string; answer: string }>;
      };

      if (!process.env.GEMINI_API_KEY) {
        return res.status(500).json({ error: "GEMINI_API_KEY is missing on the server." });
      }
      if (!imageBase64 || typeof imageBase64 !== "string") {
        return res.status(400).json({ error: "Camera image frame is required." });
      }
      if (!audioBase64 && !questionText) {
        return res.status(400).json({ error: "A voice recording or text question is required." });
      }

      res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
      res.setHeader("Cache-Control", "no-cache, no-transform");
      res.setHeader("Connection", "keep-alive");
      res.flushHeaders?.();

      const lang: LanguageCode = LANGUAGE_PROFILES[language] ? language : "en";
      triggerLivePrewarm(lang);

      if (areVisionModelsRateLimited()) {
        const liveHandled = await runLiveQaToSse(
          res,
          {
            imageBase64,
            imageMimeType,
            lang,
            audioBase64,
            audioMimeType,
            questionText,
            recentQa,
          },
          abortController.signal
        );
        if (liveHandled) {
          res.end();
          return;
        }
      }

      let qaResult: { questionText: string; answerText: string };
      try {
        qaResult = await resolveConversationalQa({
          imageBase64,
          imageMimeType,
          lang,
          audioBase64,
          audioMimeType,
          questionText,
          recentQa,
          fastFirst: true,
        });
      } catch (qaErr) {
        if (!abortController.signal.aborted) {
          const liveHandled = await runLiveQaToSse(
            res,
            {
              imageBase64,
              imageMimeType,
              lang,
              audioBase64,
              audioMimeType,
              questionText,
              recentQa,
            },
            abortController.signal
          ).catch(() => false);
          if (liveHandled) {
            res.end();
            return;
          }
        }
        throw qaErr;
      }

      if (abortController.signal.aborted) {
        res.end();
        return;
      }

      res.write(`event: answer\ndata: ${JSON.stringify(qaResult)}\n\n`);

      if (qaResult.answerText && !abortController.signal.aborted) {
        const audioSent = await streamSpeechToSse(
          res,
          qaResult.answerText,
          lang,
          abortController.signal,
          true
        );
        if (!audioSent && !abortController.signal.aborted) {
          res.write(
            `event: tts_unavailable\ndata: ${JSON.stringify({ error: "TTS unavailable" })}\n\n`
          );
        }
      }

      if (!abortController.signal.aborted) {
        res.write(`event: done\ndata: {}\n\n`);
      }
      res.end();
    } catch (err) {
      const payload = getApiErrorPayload(err);
      if (!res.headersSent) {
        res.status(payload.status).json({ error: payload.message });
      } else {
        res.write(`event: error\ndata: ${JSON.stringify({ error: payload.message })}\n\n`);
        res.end();
      }
    }
  });

  app.post("/api/vision/ask", async (req, res) => {
    try {
      const {
        imageBase64,
        imageMimeType = "image/jpeg",
        language = "am",
        audioBase64,
        audioMimeType = "audio/webm",
        questionText,
        includeAudio = true,
        recentQa = [],
      } = req.body as {
        imageBase64?: string;
        imageMimeType?: string;
        language?: LanguageCode;
        audioBase64?: string;
        audioMimeType?: string;
        questionText?: string;
        includeAudio?: boolean;
        recentQa?: Array<{ question?: string; answer: string }>;
      };

      if (!process.env.GEMINI_API_KEY) {
        return res.status(500).json({ error: "GEMINI_API_KEY is missing on the server." });
      }
      if (!imageBase64 || typeof imageBase64 !== "string") {
        return res.status(400).json({ error: "Camera image frame is required." });
      }
      if (!audioBase64 && !questionText) {
        return res.status(400).json({ error: "A voice recording or text question is required." });
      }

      const lang: LanguageCode = LANGUAGE_PROFILES[language] ? language : "en";
      if (includeAudio && getOrderedTtsModels().length === 0) {
        triggerLivePrewarm(lang);
      }

      const qaResult = await resolveConversationalQa({
        imageBase64,
        imageMimeType,
        lang,
        audioBase64,
        audioMimeType,
        questionText,
        recentQa,
      });

      let audioPayload: { audioBase64?: string; audioMimeType?: string } = {};
      if (includeAudio && qaResult.answerText) {
        audioPayload = await synthesizeSpeech(qaResult.answerText, lang);
      }

      return res.json({
        questionText: qaResult.questionText,
        answerText: qaResult.answerText,
        ...audioPayload,
      });
    } catch (err) {
      const payload = getApiErrorPayload(err);
      return res.status(payload.status).json({ error: payload.message });
    }
  });

  if (process.env.NODE_ENV !== "production") {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, "dist");
    app.use(express.static(distPath));
    app.get("*", (_req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`AccessVision AI server running on http://0.0.0.0:${PORT}`);
  });
}

createServer().catch((err) => {
  console.error("Failed to start server:", err);
  process.exit(1);
});
