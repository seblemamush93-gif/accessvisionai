export type LanguageCode = 'am' | 'en' | 'om' | 'ti' | 'gam' | 'ar' | 'es';

export type HazardLevel = 'clear' | 'caution' | 'danger';

export interface VisionAnalysis {
  /** Natural, complete spoken summary in the target language (obstacles/direction first, then people/expressions, text, colors, scene). */
  speechText: string;
  /** Concise collision warning or path-clear status in the target language. */
  safetyAlert: string;
  /** Immediate directional instruction (e.g., step right, stop, clear ahead) in the target language. */
  directionGuidance: string;
  /** Overall hazard severity for clear accessible alert framing. */
  hazardLevel: HazardLevel;
  /** True when a sudden new obstacle, person, movement, or close-range collision risk appears. */
  isUrgentChange?: boolean;
  /** People detected and their facial expressions/reactions in the target language. */
  facialReactions: string;
  /** Any visible text read from signs, screens, labels, or paper. */
  detectedText: string;
  /** Prominent colors and key objects/materials seen in the scene. */
  colorsAndObjects: string;
  /** Current room, area, or environment type and place-change status in the target language. */
  placeContext?: string;
  /** Nearest detected object/obstacle/person in target language for distance anchoring. */
  nearestObject?: string;
  /** Estimated walking steps (1 step ≈ 0.75m) to nearest object/obstacle. */
  nearestDistanceSteps?: number;
}

export interface AnalyzeResponse {
  analysis: VisionAnalysis;
  audioBase64?: string;
  audioMimeType?: string;
}

export interface AskResponse {
  questionText: string;
  answerText: string;
  audioBase64?: string;
  audioMimeType?: string;
}

export interface HistoryItem {
  id: string;
  kind: 'scene' | 'qa';
  timestamp: string;
  language: LanguageCode;
  question?: string;
  text: string;
  hazardLevel?: HazardLevel;
  safetyAlert?: string;
  audioBase64?: string;
}
