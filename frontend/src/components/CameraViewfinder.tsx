import React from 'react';
import {
  AlertTriangle,
  CameraOff,
  OctagonAlert,
  ShieldCheck,
  SwitchCamera,
} from 'lucide-react';
import type { LanguageConfig } from '../i18n/languages';
import type { HazardLevel } from '../types/vision';

interface CameraViewfinderProps {
  videoRef: React.RefObject<HTMLVideoElement | null>;
  canvasRef: React.RefObject<HTMLCanvasElement | null>;
  isCameraActive: boolean;
  isAnalyzing: boolean;
  testImageUrl: string | null;
  hazardLevel?: HazardLevel;
  safetyAlert?: string;
  langConfig: LanguageConfig;
  onFlipCamera: () => void;
}

export const CameraViewfinder: React.FC<CameraViewfinderProps> = ({
  videoRef,
  canvasRef,
  isCameraActive,
  isAnalyzing,
  testImageUrl,
  hazardLevel = 'clear',
  safetyAlert,
  langConfig,
  onFlipCamera,
}) => {
  const { ui } = langConfig;

  const hazardStyles: Record<HazardLevel, string> = {
    clear: 'bg-emerald-950/90 text-emerald-200 border-emerald-500/40',
    caution: 'bg-amber-950/90 text-amber-200 border-amber-500/50',
    danger: 'bg-rose-950/95 text-rose-100 border-rose-500/70',
  };

  const hazardLabel: Record<HazardLevel, string> = {
    clear: ui.hazardClear,
    caution: ui.hazardCaution,
    danger: ui.hazardDanger,
  };

  const HazardIcon =
    hazardLevel === 'danger'
      ? OctagonAlert
      : hazardLevel === 'caution'
      ? AlertTriangle
      : ShieldCheck;

  return (
    <div
      className="relative w-full aspect-[4/3] sm:aspect-[16/11] rounded-2xl bg-[#03070b] border border-cyan-500/20 overflow-hidden shadow-lg"
      dir={langConfig.rtl ? 'rtl' : 'ltr'}
    >
      {/* Live Video Stream */}
      <video
        ref={videoRef}
        autoPlay
        playsInline
        muted
        className={`w-full h-full object-cover transition-opacity duration-200 ${
          isCameraActive ? 'opacity-100' : 'opacity-0 pointer-events-none'
        }`}
      />

      {/* Uploaded Test Photo Fallback */}
      {!isCameraActive && testImageUrl && (
        <img
          src={testImageUrl}
          alt={ui.uploadPhoto}
          className="absolute inset-0 w-full h-full object-contain bg-[#03070b]"
        />
      )}

      {/* Off State */}
      {!isCameraActive && !testImageUrl && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 px-6 text-center">
          <CameraOff className="w-8 h-8 text-slate-500" aria-hidden="true" />
          <p className="text-lg sm:text-xl font-medium text-slate-300 tracking-wide">
            {ui.cameraOff}
          </p>
        </div>
      )}

      {/* Corner Reticle Brackets (matches reference aesthetic) */}
      <span
        aria-hidden="true"
        className="pointer-events-none absolute top-3.5 left-3.5 w-6 h-6 border-t-2 border-l-2 border-cyan-400/70"
      />
      <span
        aria-hidden="true"
        className="pointer-events-none absolute top-3.5 right-3.5 w-6 h-6 border-t-2 border-r-2 border-cyan-400/70"
      />
      <span
        aria-hidden="true"
        className="pointer-events-none absolute bottom-3.5 left-3.5 w-6 h-6 border-b-2 border-l-2 border-cyan-400/70"
      />
      <span
        aria-hidden="true"
        className="pointer-events-none absolute bottom-3.5 right-3.5 w-6 h-6 border-b-2 border-r-2 border-cyan-400/70"
      />

      {/* Top Scrim Controls & Safety Status when active or testing photo */}
      {(isCameraActive || testImageUrl) && (
        <div className="absolute inset-x-0 top-0 p-3 sm:p-4 bg-linear-to-b from-black/80 via-black/40 to-transparent flex items-start justify-between gap-3">
          <div
            className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-lg border text-xs sm:text-sm font-medium backdrop-blur-sm ${hazardStyles[hazardLevel]}`}
          >
            <HazardIcon className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span className="truncate max-w-65 sm:max-w-90">
              {safetyAlert ? safetyAlert : hazardLabel[hazardLevel]}
            </span>
          </div>

          {isCameraActive && (
            <button
              type="button"
              onClick={onFlipCamera}
              aria-label={ui.switchCamera}
              title={ui.switchCamera}
              className="min-h-11 min-w-11 px-3 rounded-xl bg-slate-900/85 hover:bg-slate-800 border border-cyan-500/30 text-cyan-200 flex items-center gap-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <SwitchCamera className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span className="hidden sm:inline">{ui.switchCamera}</span>
            </button>
          )}
        </div>
      )}

      {/* Bottom Scrim Analyzing Status */}
      {isAnalyzing && (
        <div className="absolute inset-x-0 bottom-0 px-4 py-3 bg-linear-to-t from-black/85 to-transparent flex items-center justify-center">
          <span className="text-xs sm:text-sm font-medium text-cyan-300 tracking-wide">
            {ui.analyzing}
          </span>
        </div>
      )}

      {/* Hidden Frame Capture Canvas */}
      <canvas ref={canvasRef} className="hidden" aria-hidden="true" />
    </div>
  );
};
