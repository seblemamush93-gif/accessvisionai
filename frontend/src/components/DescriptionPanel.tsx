import React, { useState } from 'react';
import {
  AlertTriangle,
  Check,
  Compass,
  Copy,
  FileText,
  MapPin,
  OctagonAlert,
  Palette,
  Send,
  ShieldCheck,
  Smile,
  Sparkles,
  Volume2,
} from 'lucide-react';
import type { LanguageConfig } from '../i18n/languages';
import type { HistoryItem, VisionAnalysis } from '../types/vision';

interface DescriptionPanelProps {
  langConfig: LanguageConfig;
  latestAnalysis: VisionAnalysis | null;
  latestAudioBase64?: string;
  isAnalyzing: boolean;
  isAnswering: boolean;
  history: HistoryItem[];
  canAskQuestion: boolean;
  onReplayAudio: (text: string, audioBase64?: string) => void;
  onSubmitTextQuestion: (question: string) => void;
}

export const DescriptionPanel: React.FC<DescriptionPanelProps> = ({
  langConfig,
  latestAnalysis,
  latestAudioBase64,
  isAnalyzing,
  isAnswering,
  history,
  canAskQuestion,
  onReplayAudio,
  onSubmitTextQuestion,
}) => {
  const { ui } = langConfig;
  const [questionInput, setQuestionInput] = useState('');
  const [copiedText, setCopiedText] = useState(false);

  const handleCopyDetectedText = async () => {
    if (!latestAnalysis?.detectedText) return;
    try {
      await navigator.clipboard.writeText(latestAnalysis.detectedText);
      setCopiedText(true);
      setTimeout(() => setCopiedText(false), 1800);
    } catch {
      // Ignore clipboard failures
    }
  };

  const handleAskSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = questionInput.trim();
    if (!trimmed || isAnswering) return;
    onSubmitTextQuestion(trimmed);
    setQuestionInput('');
  };

  const hazardLevel = latestAnalysis?.hazardLevel || 'clear';
  const HazardIcon =
    hazardLevel === 'danger'
      ? OctagonAlert
      : hazardLevel === 'caution'
      ? AlertTriangle
      : ShieldCheck;

  const hazardContainerClass =
    hazardLevel === 'danger'
      ? 'bg-rose-950/60 border-rose-500/40 text-rose-100'
      : hazardLevel === 'caution'
      ? 'bg-amber-950/50 border-amber-500/35 text-amber-100'
      : 'bg-emerald-950/40 border-emerald-500/30 text-emerald-100';

  return (
    <div className="flex flex-col gap-5" dir={langConfig.rtl ? 'rtl' : 'ltr'}>
      {/* Primary Latest Description Panel */}
      <section
        aria-live="assertive"
        aria-atomic="true"
        className="rounded-2xl bg-[#0b151e] border border-cyan-500/20 p-5 sm:p-6 shadow-md"
      >
        <div className="flex items-center justify-between gap-3 mb-3.5">
          <div className="flex items-center gap-2 text-cyan-400">
            <Sparkles className="w-5 h-5 shrink-0" aria-hidden="true" />
            <h2 className="text-base sm:text-lg font-semibold tracking-tight">
              {ui.latestDescription}
            </h2>
          </div>

          <div className="flex items-center gap-2">
            {isAnalyzing && (
              <span className="text-xs font-medium text-cyan-300">
                {ui.analyzing}
              </span>
            )}
            {latestAnalysis?.speechText && (
              <button
                type="button"
                onClick={() =>
                  onReplayAudio(latestAnalysis.speechText, latestAudioBase64)
                }
                className="min-h-10 px-3 rounded-lg bg-cyan-500/10 hover:bg-cyan-500/20 border border-cyan-400/25 text-cyan-200 text-xs font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Volume2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>{ui.repeatAudio}</span>
              </button>
            )}
          </div>
        </div>

        <p className="text-lg sm:text-xl leading-relaxed text-slate-50 font-medium">
          {latestAnalysis?.speechText || ui.idlePrompt}
        </p>

        {/* Structured Details Breakdown */}
        {latestAnalysis && (
          <div className="mt-5 pt-5 border-t border-slate-800/90 space-y-4">
            {/* Place & Surroundings */}
            {latestAnalysis.placeContext && (
              <div className="flex items-start gap-3 text-sm leading-relaxed">
                <MapPin className="w-5 h-5 text-cyan-400 shrink-0 mt-0.5" aria-hidden="true" />
                <div>
                  <p className="text-xs font-semibold text-slate-400 mb-0.5">
                    {ui.placeLocation}
                  </p>
                  <p className="text-slate-100 font-medium">
                    {latestAnalysis.placeContext}
                  </p>
                </div>
              </div>
            )}

            {/* Safety & Direction */}
            <div
              className={`rounded-xl border px-4 py-3 flex items-start gap-3 ${hazardContainerClass}`}
            >
              <HazardIcon className="w-5 h-5 shrink-0 mt-0.5" aria-hidden="true" />
              <div className="space-y-1 text-sm leading-relaxed">
                <p className="font-semibold flex items-center gap-1.5">
                  <Compass className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>{ui.safetyAndDirection}</span>
                </p>
                <p>
                  {latestAnalysis.safetyAlert}
                  {latestAnalysis.directionGuidance &&
                  latestAnalysis.directionGuidance !== latestAnalysis.safetyAlert
                    ? ` — ${latestAnalysis.directionGuidance}`
                    : ''}
                </p>
              </div>
            </div>

            {/* People & Facial Expressions */}
            <div className="flex items-start gap-3 text-sm leading-relaxed">
              <Smile className="w-5 h-5 text-cyan-400 shrink-0 mt-0.5" aria-hidden="true" />
              <div>
                <p className="text-xs font-semibold text-slate-400 mb-0.5">
                  {ui.facialReaction}
                </p>
                <p className="text-slate-200">
                  {latestAnalysis.facialReactions || ui.noPeopleFound}
                </p>
              </div>
            </div>

            {/* Detected Text (OCR) */}
            <div className="flex items-start justify-between gap-3 text-sm leading-relaxed pt-3 border-t border-slate-800/60">
              <div className="flex items-start gap-3">
                <FileText className="w-5 h-5 text-cyan-400 shrink-0 mt-0.5" aria-hidden="true" />
                <div>
                  <p className="text-xs font-semibold text-slate-400 mb-0.5">
                    {ui.detectedText}
                  </p>
                  <p className="text-slate-100 break-words">
                    {latestAnalysis.detectedText || ui.noTextFound}
                  </p>
                </div>
              </div>
              {latestAnalysis.detectedText && (
                <button
                  type="button"
                  onClick={handleCopyDetectedText}
                  aria-label="Copy text"
                  className="min-h-10 min-w-10 rounded-lg bg-slate-800/80 hover:bg-slate-700 text-slate-300 flex items-center justify-center shrink-0 transition-colors cursor-pointer"
                >
                  {copiedText ? (
                    <Check className="w-4 h-4 text-emerald-400" />
                  ) : (
                    <Copy className="w-4 h-4" />
                  )}
                </button>
              )}
            </div>

            {/* Colors & Objects */}
            <div className="flex items-start gap-3 text-sm leading-relaxed pt-3 border-t border-slate-800/60">
              <Palette className="w-5 h-5 text-cyan-400 shrink-0 mt-0.5" aria-hidden="true" />
              <div>
                <p className="text-xs font-semibold text-slate-400 mb-0.5">
                  {ui.colorsAndObjects}
                </p>
                <p className="text-slate-200">{latestAnalysis.colorsAndObjects}</p>
              </div>
            </div>
          </div>
        )}
      </section>

      {/* Typed Question Fallback + Recent Voice Q&A / Narration History */}
      <section className="rounded-2xl bg-[#0b151e] border border-slate-800 p-5 sm:p-6">
        <h3 className="text-sm font-semibold text-slate-300 mb-3">
          {ui.voiceHistory}
        </h3>

        <form onSubmit={handleAskSubmit} className="flex items-center gap-2 mb-4">
          <input
            type="text"
            value={questionInput}
            onChange={(e) => setQuestionInput(e.target.value)}
            placeholder={ui.askPlaceholder}
            disabled={!canAskQuestion || isAnswering}
            className="flex-1 min-h-11 px-3.5 rounded-xl bg-[#060d14] border border-slate-700/80 text-sm text-slate-100 placeholder:text-slate-500 disabled:opacity-50"
          />
          <button
            type="submit"
            disabled={!canAskQuestion || !questionInput.trim() || isAnswering}
            className="min-h-11 px-4 rounded-xl bg-cyan-500 hover:bg-cyan-400 disabled:opacity-40 text-slate-950 font-semibold text-sm inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:cursor-not-allowed"
          >
            <Send className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>{ui.send}</span>
          </button>
        </form>

        {history.length === 0 ? (
          <p className="text-sm text-slate-500 py-2">{ui.idlePrompt}</p>
        ) : (
          <ul className="divide-y divide-slate-800/80 max-h-75 overflow-y-auto pr-1">
            {history.map((item) => (
              <li key={item.id} className="py-3 first:pt-1 last:pb-1 space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-mono-tabular text-slate-400">
                    {item.timestamp}
                    {item.kind === 'qa' ? ` · ${ui.youAsked}` : ''}
                  </span>
                  <button
                    type="button"
                    onClick={() => onReplayAudio(item.text, item.audioBase64)}
                    className="min-h-9 px-2.5 rounded-lg text-xs font-medium text-cyan-300 hover:bg-cyan-500/10 inline-flex items-center gap-1 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Volume2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    <span>{ui.repeatAudio}</span>
                  </button>
                </div>
                {item.question && (
                  <p className="text-xs font-medium text-cyan-300">
                    “{item.question}”
                  </p>
                )}
                <p className="text-sm text-slate-200 leading-relaxed">{item.text}</p>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
};
