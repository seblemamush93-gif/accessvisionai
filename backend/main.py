from __future__ import annotations

import asyncio
import base64
import io
import json
import os
import re
import time
import wave
from collections import OrderedDict
from dataclasses import dataclass
from pathlib import Path
from typing import Any, AsyncIterator, Callable, Optional

from dotenv import load_dotenv
from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, StreamingResponse
from google import genai
from google.genai import types
from pydantic import BaseModel, Field

load_dotenv(dotenv_path=Path(__file__).resolve().parent / ".env")
load_dotenv()


@dataclass(frozen=True)
class LanguageProfile:
    english_name: str
    ai_instruction: str
    tts_style: str


@dataclass(frozen=True)
class LanguageVisionGuide:
    wall_word: str
    curtain_word: str
    cable_word: str
    step_unit: str
    imminent_example: str
    steps_collision_example: str
    clear_walk_forward_example: str
    open_safe_example: str
    fully_blocked_example: str
    gender_words: str
    purity_rule: str


LANGUAGE_PROFILES: dict[str, LanguageProfile] = {
    "am": LanguageProfile(
        english_name="Amharic",
        ai_instruction=(
            "Amharic (አማርኛ) written strictly in Ge’ez script (ፊደል). Think and compose "
            "directly as an educated native Amharic speaker in Ethiopia. Use natural Amharic "
            "grammar and everyday vocabulary with zero awkward machine-translation artifacts."
        ),
        tts_style="Brisk, urgent, crystal-clear native Amharic narrator speaking quickly and distinctly",
    ),
    "en": LanguageProfile(
        english_name="English",
        ai_instruction="Natural, clear, concise English spoken like an attentive human companion.",
        tts_style="Brisk, crisp, alert accessibility guide speaking quickly and distinctly",
    ),
    "om": LanguageProfile(
        english_name="Afan Oromo",
        ai_instruction=(
            "Afaan Oromoo written in standard Qubee Latin orthography. Write naturally and "
            "idiomatically as a fluent native Afan Oromo speaker with accurate grammar and zero "
            "translation artifacts."
        ),
        tts_style="Brisk, clear, energetic Afan Oromo speaker with fast articulate pronunciation",
    ),
    "ti": LanguageProfile(
        english_name="Tigrigna",
        ai_instruction=(
            "Tigrigna (ትግርኛ) written strictly in Ge’ez script (ፊደል). Compose naturally as a "
            "native Tigrigna speaker with authentic Tigrigna vocabulary and grammar, never mixing Amharic."
        ),
        tts_style="Brisk, clear, energetic Tigrigna narrator speaking quickly and distinctly",
    ),
    "gam": LanguageProfile(
        english_name="Gambelic (Dha Anywaa)",
        ai_instruction=(
            "Dha Anywaa (Gambelic language spoken in Gambella, Ethiopia). Write cleanly, "
            "naturally, and respectfully in Dha Anywaa so a native Gambella speaker understands "
            "every detail effortlessly."
        ),
        tts_style="Brisk, clear, articulate East African voice speaking quickly and distinctly",
    ),
    "ar": LanguageProfile(
        english_name="Arabic",
        ai_instruction=(
            "Clear, natural Modern Standard Arabic (العربية الفصحى المبسطة). Write directly "
            "as a native Arabic speaker with zero awkward translation phrasing."
        ),
        tts_style="Brisk, clear, articulate Arabic narrator speaking quickly and distinctly",
    ),
    "es": LanguageProfile(
        english_name="Spanish",
        ai_instruction=(
            "Natural, clear, fluent Spanish (Español). Write directly as a native Spanish "
            "speaker with zero translation artifacts."
        ),
        tts_style="Brisk, clear, energetic Spanish guide speaking quickly and distinctly",
    ),
}

LANGUAGE_VISION_GUIDES: dict[str, LanguageVisionGuide] = {
    "am": LanguageVisionGuide(
        wall_word="ግድግዳ",
        curtain_word="መጋረጃ",
        cable_word="ኬብል ወይም ገመድ",
        step_unit="እርምጃ",
        imminent_example="ልትጋጩ ነው! በ1 እርምጃ ቢራመዱ ከግድግዳው/ከወንዱ/ከሴቷ ጋር ይጋጫሉ!",
        steps_collision_example="በ2 እርምጃ ቢራመዱ ከግድግዳው/ከሰውየው ጋር ይጋጫሉ",
        clear_walk_forward_example="ፊት ለፊት ምንም የሚያጋጭ ነገር የለም፣ አሁን ወደፊት በሰላም መራመድ ይችላሉ።",
        open_safe_example="በ1 እርምጃ ወደ ቀኝ በኩል ተራምደው ወደፊት በሰላም መራመድ ይችላሉ።",
        fully_blocked_example=(
            "ፊት ለፊት ሙሉ በሙሉ ስለተዘጋ ክፍትና ደህና ቦታ ለማግኘት ወደ ግራ ወይም ወደ ቀኝ ይዙሩ "
            "አለበለዚያ ወደ ኋላ ይመለሱ።"
        ),
        gender_words='"ወንድ" (man), "ሴት" (woman), "ወንድ ልጅ" (boy), "ሴት ልጅ" (girl)',
        purity_rule=(
            "Write 100% in pure Amharic (Ge'ez script ፊደል). NEVER mix English, Tigrigna, "
            "Oromo, or other languages (except exact printed sign text inside detectedText)."
        ),
    ),
    "en": LanguageVisionGuide(
        wall_word="wall",
        curtain_word="curtain",
        cable_word="cable or cord",
        step_unit="steps",
        imminent_example="You are about to collide! If you walk 1 step you will hit the wall!",
        steps_collision_example="If you walk 2 steps you will collide with the person ahead",
        clear_walk_forward_example="There are no obstacles ahead; you can walk forward safely now.",
        open_safe_example="Step 1 step to your right into the open space, then you can walk forward safely.",
        fully_blocked_example=(
            "Ahead is completely blocked; turn left or right, or step back to find an open safe path."
        ),
        gender_words='"man", "woman", "boy", "girl"',
        purity_rule="Write 100% in pure natural English. NEVER mix any other language.",
    ),
    "om": LanguageVisionGuide(
        wall_word="girgiddaa",
        curtain_word="golgaa",
        cable_word="shiboo yookiin keebilii",
        step_unit="tarkaanfii",
        imminent_example="Walitti bu'uuf jirtu! Tarkaanfii 1 yoo deemtan girgiddaa wajjin walitti buutu!",
        steps_collision_example="Tarkaanfii 2 yoo deemtan nama fuuldura jiru wajjin walitti buutu",
        clear_walk_forward_example=(
            "Fuulduratti wanti walitti bu'amu hin jiru, amma gara fuulduraatti nagaan deemuu dandeessu."
        ),
        open_safe_example=(
            "Tarkaanfii 1 gara mirgaatti bakka banaa sanaatti tarkaanfadhaa booda gara fuulduraatti "
            "nagaan deemuu dandeessu."
        ),
        fully_blocked_example=(
            "Fuuldurri guutummaatti waan cufameef bakka banaa fi nageenya qabu argachuuf gara bitaatti "
            "yookiin mirgaatti goraa yookiin duubatti deebi'aa."
        ),
        gender_words='"dhiira" (man), "dubartii" (woman), "mucaa dhiiraa" (boy), "durba" (girl)',
        purity_rule=(
            "Write 100% in pure Afaan Oromoo (Qubee Latin script). NEVER mix Amharic, Ge'ez "
            "characters, or English sentences."
        ),
    ),
    "ti": LanguageVisionGuide(
        wall_word="መንደቕ",
        curtain_word="መጋረጃ",
        cable_word="ገመድ ወይ ኬብል",
        step_unit="ስጉምቲ",
        imminent_example="ክትጋጨዉ ኢኹም! ብ1 ስጉምቲ እንተተጓዒዝኩም ምስቲ መንደቕ ክትጋጨዉ ኢኹም!",
        steps_collision_example="ብ2 ስጉምቲ እንተተጓዒዝኩም ምስቲ ኣብ ቅድሜኹም ዘሎ ሰብ ክትጋጨዉ ኢኹም",
        clear_walk_forward_example="ኣብ ቅድሜኹም ዘጋጭው ነገር የለን፣ ሕጂ ንቕድሚት ብሰላም ክትስጉሙ ትኽእሉ ኢኹም።",
        open_safe_example="ብ1 ስጉምቲ ናብቲ ክፉት ቦታ ናብ የማን ተሰጋጊርኩም ንቕድሚት ብሰላም ክትስጉሙ ትኽእሉ ኢኹም።",
        fully_blocked_example=(
            "ቅድሜኹም ብምሉኡ ስለዝተዓጽወ ክፉትን ውሑስን ቦታ ንምርካብ ናብ ጸጋም ወይ የማን ተጠወዩ "
            "ወይ ንድሕሪት ተመለሱ።"
        ),
        gender_words='"ሰብኣይ" (man), "ሰበይቲ" (woman), "ወዲ" (boy), "ጓል" (girl)',
        purity_rule=(
            "Write 100% in pure Tigrigna (ትግርኛ Ge'ez script). NEVER mix Amharic words like "
            "ነው/አለ/ግድግዳ/እርምጃ/ልትጋጩ/ቢራመዱ/ወንድ/ሴት, and NEVER mix English."
        ),
    ),
    "gam": LanguageVisionGuide(
        wall_word="kor ot",
        curtain_word="baath ot",
        cable_word="wär",
        step_unit="tëël",
        imminent_example="Wïï göör! Ka cäthï tëël 1 bïï göör ki kor ot!",
        steps_collision_example="Ka cäthï tëël 2 bïï göör ki ngat tïï nyïm",
        clear_walk_forward_example="Gïïr ma gïï göör ba nyïm, konye cäthï nyïm ki kweer.",
        open_safe_example="Cäthï tëël 1 ka yo ma cëëdh ka cwïïc, bïï cäthï nyïm ki kweer.",
        fully_blocked_example="Nyïm cëëth bɛ̈t, lök rïï ka cwïïc kɛɛn ka cäm kɛɛn dwog cen.",
        gender_words='"cwöw" (man), "dhako" (woman), "nyïläl" (boy), "nyïkïïr" (girl)',
        purity_rule=(
            "Write 100% in pure Dha Anywaa (Gambelic). NEVER mix Amharic, Oromo, Tigrigna, or English."
        ),
    ),
    "ar": LanguageVisionGuide(
        wall_word="جدار",
        curtain_word="ستارة",
        cable_word="سلك أو كابل",
        step_unit="خطوات",
        imminent_example="ستصطدم! إذا مشيت خطوة واحدة ستصطدم بالجدار!",
        steps_collision_example="إذا مشيت خطوتين ستصطدم بالشخص أمامك",
        clear_walk_forward_example="لا يوجد شيء أمامك للاصطدام به، يمكنك الآن المشي للأمام بأمان.",
        open_safe_example="تحرك خطوة واحدة إلى اليمين نحو المساحة المفتوحة، ثم يمكنك المشي للأمام بأمان.",
        fully_blocked_example=(
            "الأمام مغلق بالكامل، التف يساراً أو يميناً أو تراجع للخلف للعثور على طريق مفتوح وآمن."
        ),
        gender_words='"رجل" (man), "امرأة" (woman), "ولد" (boy), "فتاة" (girl)',
        purity_rule="Write 100% in pure Modern Standard Arabic. NEVER mix English, Amharic, or any other language.",
    ),
    "es": LanguageVisionGuide(
        wall_word="pared",
        curtain_word="cortina",
        cable_word="cable",
        step_unit="pasos",
        imminent_example="¡Vas a chocar! ¡Si caminas 1 paso chocarás con la pared!",
        steps_collision_example="Si caminas 2 pasos chocarás con la persona delante",
        clear_walk_forward_example=(
            "No hay nada con qué chocar adelante; ahora puedes caminar hacia adelante con seguridad."
        ),
        open_safe_example=(
            "Da 1 paso hacia el espacio abierto a tu derecha y luego podrás caminar hacia adelante con seguridad."
        ),
        fully_blocked_example=(
            "El frente está completamente bloqueado; gira a la izquierda o derecha, o retrocede para "
            "encontrar un camino seguro."
        ),
        gender_words='"hombre" (man), "mujer" (woman), "niño" (boy), "niña" (girl)',
        purity_rule="Write 100% in pure natural Spanish. NEVER mix English, Amharic, or any other language.",
    ),
}

VISION_RESPONSE_SCHEMA = types.Schema(
    type=types.Type.OBJECT,
    properties={
        "nearestObject": types.Schema(
            type=types.Type.STRING,
            description="2–4 words: closest object, wall, or person ahead in the target language.",
        ),
        "nearestDistanceSteps": types.Schema(
            type=types.Type.NUMBER,
            description=(
                "Real-world walking distance in adult steps (1 step = 0.75m) to nearestObject ahead "
                "using floor-contact perspective and real object metric size (0.5, 1, 1.5, 2, 3, 4, 5, ...)."
            ),
        ),
        "speechText": types.Schema(
            type=types.Type.STRING,
            description=(
                "Fast, complete spoken description STRICTLY in the target language of ONLY what is "
                "in front of the camera RIGHT NOW (1–2 crisp sentences, ~10–22 words). Must clearly "
                "state WHERE each obstacle/object/person is relative to the user (straight ahead, on "
                "your left, or on your right), state the EXACT same step distance as nearestDistanceSteps, "
                "distinguish obstacles vs open walkable space and guide toward the open space. ONLY read "
                "text aloud if actual readable text is visible—NEVER say 'no text' in speechText."
            ),
        ),
        "placeContext": types.Schema(
            type=types.Type.STRING,
            description=(
                "2–5 words: current room or spot (e.g., living room, hallway, outdoors, indoor wall) "
                "strictly in the target language."
            ),
        ),
        "safetyAlert": types.Schema(
            type=types.Type.STRING,
            description=(
                "3–10 words: blocking obstacle + exact step distance from the user matching "
                "nearestDistanceSteps strictly in the target language."
            ),
        ),
        "directionGuidance": types.Schema(
            type=types.Type.STRING,
            description=(
                "4–12 words: identify open space (ahead, left, or right) and guide with exact "
                "steps toward that open space then walk forward safely, strictly in the target language."
            ),
        ),
        "hazardLevel": types.Schema(
            type=types.Type.STRING,
            description="Must be exactly one of: clear, caution, danger.",
        ),
        "isUrgentChange": types.Schema(
            type=types.Type.BOOLEAN,
            description=(
                "True when nearestDistanceSteps <= 1.5 OR a new sudden obstacle/change appears."
            ),
        ),
        "facialReactions": types.Schema(
            type=types.Type.STRING,
            description=(
                "2–6 words: if a person is visible, clear gender (man/woman/boy/girl), steps, "
                "and expression; otherwise 'none' in the target language."
            ),
        ),
        "detectedText": types.Schema(
            type=types.Type.STRING,
            description="Visible text verbatim, or 2–4 words saying no text visible in the target language.",
        ),
        "colorsAndObjects": types.Schema(
            type=types.Type.STRING,
            description=(
                "4–10 words: visible walls, curtains, cables, furniture, people, objects, and "
                "colors strictly in the target language."
            ),
        ),
    },
    required=[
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
)

WATCH_RESPONSE_SCHEMA = types.Schema(
    type=types.Type.OBJECT,
    properties={
        "nearestObject": VISION_RESPONSE_SCHEMA.properties["nearestObject"],
        "nearestDistanceSteps": VISION_RESPONSE_SCHEMA.properties["nearestDistanceSteps"],
        "speechText": VISION_RESPONSE_SCHEMA.properties["speechText"],
        "placeContext": VISION_RESPONSE_SCHEMA.properties["placeContext"],
        "safetyAlert": VISION_RESPONSE_SCHEMA.properties["safetyAlert"],
        "directionGuidance": VISION_RESPONSE_SCHEMA.properties["directionGuidance"],
        "hazardLevel": VISION_RESPONSE_SCHEMA.properties["hazardLevel"],
        "isUrgentChange": VISION_RESPONSE_SCHEMA.properties["isUrgentChange"],
        "detectedText": VISION_RESPONSE_SCHEMA.properties["detectedText"],
        "colorsAndObjects": VISION_RESPONSE_SCHEMA.properties["colorsAndObjects"],
    },
    required=[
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
)

QA_RESPONSE_SCHEMA = types.Schema(
    type=types.Type.OBJECT,
    properties={
        "questionText": types.Schema(type=types.Type.STRING),
        "answerText": types.Schema(type=types.Type.STRING),
    },
    required=["questionText", "answerText"],
)

# Client cache (keyed by API key so changing env works seamlessly)
_cached_key: Optional[str] = None
_client_v1: Optional[genai.Client] = None
_client_beta: Optional[genai.Client] = None

# Cache static announcements & repeated phrases for instant playback (max 250)
MAX_TTS_CACHE = 250
tts_cache: OrderedDict[str, str] = OrderedDict()

# Model cooldown state (epoch seconds)
lite_tts_cooldown_until: float = 0.0
flash_tts_cooldown_until: float = 0.0
vision_lite_cooldown_until: float = 0.0
vision_hydrogen_cooldown_until: float = 0.0

_SUPPORTS_SPEECH_METADATA = "speech_metadata" in getattr(types.Part, "model_fields", {})


def _get_api_key() -> str:
    key = os.getenv("GEMINI_API_KEY", "").strip()
    if key == "MY_GEMINI_API_KEY":
        return ""
    return key


def _ensure_clients() -> tuple[genai.Client, genai.Client]:
    global _cached_key, _client_v1, _client_beta
    api_key = _get_api_key()
    if not api_key:
        raise RuntimeError(
            "GEMINI_API_KEY is missing or still set to MY_GEMINI_API_KEY in backend/.env."
        )
    if _client_v1 is None or _client_beta is None or _cached_key != api_key:
        _client_v1 = genai.Client(
            api_key=api_key,
            http_options=types.HttpOptions(headers={"User-Agent": "aistudio-build"}),
        )
        _client_beta = genai.Client(
            api_key=api_key,
            http_options=types.HttpOptions(
                api_version="v1beta",
                headers={"User-Agent": "aistudio-build"},
            ),
        )
        _cached_key = api_key
    return _client_v1, _client_beta


def strip_data_url_prefix(base64_or_data_url: str) -> tuple[str, Optional[str]]:
    match = re.match(r"^data:([^;]+);base64,(.+)$", base64_or_data_url, re.DOTALL)
    if match:
        return match.group(2), match.group(1)
    return base64_or_data_url, None


def decode_base64_bytes(b64_data: str) -> bytes:
    cleaned = re.sub(r"\s+", "", b64_data)
    padding = (-len(cleaned)) % 4
    if padding:
        cleaned += "=" * padding
    return base64.b64decode(cleaned)


def to_base64_str(raw: Any) -> str:
    if not raw:
        return ""
    if isinstance(raw, (bytes, bytearray)):
        return base64.b64encode(bytes(raw)).decode("ascii")
    return str(raw)


def to_raw_bytes(raw: Any) -> bytes:
    if not raw:
        return b""
    if isinstance(raw, (bytes, bytearray)):
        return bytes(raw)
    return decode_base64_bytes(str(raw))


def pcm_chunks_to_wav_base64(pcm_chunks: list[bytes], sample_rate: int = 24000) -> str:
    pcm_data = b"".join(pcm_chunks)
    buf = io.BytesIO()
    with wave.open(buf, "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(sample_rate)
        wf.writeframes(pcm_data)
    return base64.b64encode(buf.getvalue()).decode("ascii")


def put_tts_cache(key: str, val: str) -> None:
    if key in tts_cache:
        tts_cache.move_to_end(key)
    tts_cache[key] = val
    while len(tts_cache) > MAX_TTS_CACHE:
        tts_cache.popitem(last=False)


def _extract_error_status(err: Exception) -> Optional[int]:
    for attr in ("code", "status_code", "status"):
        val = getattr(err, attr, None)
        if isinstance(val, int):
            return val
    return None


def get_api_error_payload(err: Exception) -> tuple[int, str]:
    raw_message = str(err)
    status = _extract_error_status(err)

    if not _get_api_key():
        return 500, "GEMINI_API_KEY is not configured in server secrets."

    if "API_KEY_INVALID" in raw_message or "PERMISSION_DENIED" in raw_message or status == 403:
        return 403, "Gemini API key was rejected. Please check GEMINI_API_KEY in backend/.env."

    if "RESOURCE_EXHAUSTED" in raw_message or status == 429:
        retry_match = re.search(r"retry in ([0-9.hms]+)", raw_message, re.IGNORECASE)
        quota_match = re.search(r'quotaId":\s*"([^"]+)"', raw_message) or re.search(
            r"metric:\s*([^,\s\\]+)", raw_message
        )
        parts = []
        if quota_match:
            parts.append(quota_match.group(1))
        if retry_match:
            parts.append(f"retry in {retry_match.group(1)}")
        detail = " · ".join(parts)
        return (
            429,
            f"Gemini API rate limit reached ({detail})."
            if detail
            else "Gemini API rate limit reached. Retrying shortly.",
        )

    if (
        "503" in raw_message
        or "UNAVAILABLE" in raw_message
        or "high demand" in raw_message
        or "VISION_TIMEOUT" in raw_message
        or status == 503
    ):
        return 503, "AI service is temporarily busy. Retrying shortly."

    safe_status = status if status and 400 <= status < 600 else 500
    return safe_status, raw_message or "Vision analysis request failed."


def is_rate_limit_error(err: Exception) -> bool:
    status = _extract_error_status(err)
    msg = str(err)
    return status == 429 or "RESOURCE_EXHAUSTED" in msg or "429" in msg


def is_transient_model_error(err: Exception) -> bool:
    status = _extract_error_status(err)
    msg = str(err)
    return (
        status in (503, 429)
        or isinstance(err, asyncio.TimeoutError)
        or "503" in msg
        or "UNAVAILABLE" in msg
        or "high demand" in msg
        or "VISION_TIMEOUT" in msg
        or "429" in msg
        or "RESOURCE_EXHAUSTED" in msg
    )


def get_ordered_tts_models() -> list[str]:
    now = time.time()
    candidates: list[str] = []
    if now >= lite_tts_cooldown_until:
        candidates.append("gemini-3.8-flash-lite-tts")
    if now >= flash_tts_cooldown_until:
        candidates.append("gemini-3.8-flash-tts")
    return candidates


def _set_tts_model_cooldown(model: str, cooldown_sec: float) -> None:
    global lite_tts_cooldown_until, flash_tts_cooldown_until
    until = time.time() + cooldown_sec
    if model == "gemini-3.8-flash-lite-tts":
        lite_tts_cooldown_until = max(lite_tts_cooldown_until, until)
    elif model == "gemini-3.8-flash-tts":
        flash_tts_cooldown_until = max(flash_tts_cooldown_until, until)


def _parse_retry_delay_seconds(msg: str) -> Optional[float]:
    m = re.search(r"retry in (?:(\d+)h)?(?:(\d+)m)?([0-9.]+)s", msg, re.IGNORECASE)
    if not m:
        return None
    hours = int(m.group(1) or 0)
    minutes = int(m.group(2) or 0)
    seconds = float(m.group(3) or 0.0)
    total = hours * 3600.0 + minutes * 60.0 + seconds
    return total if total > 0 else None


def mark_tts_cooldown_if_rate_limited(model: str, err: Exception) -> None:
    status = _extract_error_status(err)
    msg = str(err)

    if is_rate_limit_error(err):
        parsed_sec = _parse_retry_delay_seconds(msg)
        is_daily_limit = (
            "PerDay" in msg
            or "per day" in msg.lower()
            or (parsed_sec is not None and parsed_sec >= 180.0)
        )
        if is_daily_limit:
            _set_tts_model_cooldown(model, min(12 * 3600.0, parsed_sec or 12 * 3600.0))
        else:
            _set_tts_model_cooldown(model, max(65.0, min(180.0, parsed_sec or 65.0)))
        return

    if status in (400, 404) or "NOT_FOUND" in msg or "UNSUPPORTED" in msg or "is not found" in msg.lower():
        _set_tts_model_cooldown(model, 12 * 3600.0)
        return

    if (
        isinstance(err, asyncio.TimeoutError)
        or status in (500, 502, 503, 504)
        or "503" in msg
        or "UNAVAILABLE" in msg
        or "timeout" in msg.lower()
    ):
        _set_tts_model_cooldown(model, 45.0)


def are_vision_models_rate_limited() -> bool:
    now = time.time()
    return now < (vision_lite_cooldown_until - 1.0) and now < (
        vision_hydrogen_cooldown_until - 1.0
    )


def get_ordered_vision_attempts() -> list[tuple[str, types.ThinkingLevel]]:
    now = time.time()
    lite_ready = now >= vision_lite_cooldown_until
    hydrogen_ready = now >= vision_hydrogen_cooldown_until

    if lite_ready or not hydrogen_ready:
        return [
            ("gemini-3.1-flash-lite", types.ThinkingLevel.MINIMAL),
            ("gemini-4-hydrogen", types.ThinkingLevel.LOW),
        ]
    return [
        ("gemini-4-hydrogen", types.ThinkingLevel.LOW),
        ("gemini-3.1-flash-lite", types.ThinkingLevel.MINIMAL),
    ]


def mark_vision_cooldown_if_rate_limited(model: str, err: Exception) -> None:
    global vision_lite_cooldown_until, vision_hydrogen_cooldown_until
    status = _extract_error_status(err)
    msg = str(err)

    if (
        status == 503
        or isinstance(err, asyncio.TimeoutError)
        or "503" in msg
        or "UNAVAILABLE" in msg
        or "high demand" in msg
        or "VISION_TIMEOUT" in msg
    ):
        now = time.time()
        if model == "gemini-3.1-flash-lite":
            vision_lite_cooldown_until = now + 4.0
        elif model == "gemini-4-hydrogen":
            vision_hydrogen_cooldown_until = now + 20.0
        return

    if not is_rate_limit_error(err):
        return

    parsed_sec = _parse_retry_delay_seconds(msg)
    is_long_limit = (
        "PerDay" in msg
        or "per day" in msg.lower()
        or "free_tier_requests" in msg
        or bool(re.search(r"\d+[hm]", msg))
        or (parsed_sec is not None and parsed_sec >= 90.0)
    )
    if is_long_limit:
        retry_sec = min(12 * 3600.0, max(120.0, parsed_sec or 12 * 3600.0))
    elif parsed_sec is not None:
        retry_sec = min(60.0, max(5.0, parsed_sec))
    else:
        retry_sec = 20.0

    until = time.time() + retry_sec
    if model == "gemini-3.1-flash-lite":
        vision_lite_cooldown_until = until
    elif model == "gemini-4-hydrogen":
        vision_hydrogen_cooldown_until = until


def build_vision_prompts(
    language: str,
    previous_summary: Optional[str] = None,
    previous_place: Optional[str] = None,
    compact: bool = False,
    scene_stationary: bool = False,
    previous_hazard: Optional[str] = None,
    initial_burst: bool = False,
) -> tuple[str, str]:
    profile = LANGUAGE_PROFILES.get(language, LANGUAGE_PROFILES["en"])
    guide = LANGUAGE_VISION_GUIDES.get(language, LANGUAGE_VISION_GUIDES["en"])

    compact_note = (
        " Focus strictly on immediate path, place, hazards, and open direction."
        if compact
        else ""
    )
    burst_note = (
        " INITIAL CAMERA-ON FAST TURN: Write 1 ultra-crisp sentence (8–14 words max) for speechText so audio starts immediately."
        if initial_burst
        else ""
    )

    stationary_rule = ""
    if scene_stationary and previous_summary:
        stationary_rule = (
            "\n8. STATIONARY SCENE CONSISTENCY LOCK (CRITICAL):\n"
            "   - Frame-to-frame camera motion is near zero right now. Inspect carefully whether anything ACTUALLY moved or changed.\n"
            "   - If the same objects/people remain in the same places, YOU MUST KEEP THE EXACT SAME step distance(s), hazardLevel, and facts as the previous anchor—NEVER flip 2 steps to 3 steps or give contradictory descriptions for an unmoved object!\n"
            "   - Only change step counts or objects if you clearly see real movement or a new item/person."
        )
    elif previous_summary:
        stationary_rule = (
            "\n8. MOTION & CHANGE PRIORITY:\n"
            "   - Camera or scene moved since the last turn. Compare with the live frame RIGHT NOW and immediately update any new distance, obstacle, direction, or scene change."
        )

    system_instruction = f"""You are AccessVision AI — the real-time eyes and fast walking companion for a blind or visually impaired person.

TARGET LANGUAGE (STRICT — ZERO LANGUAGE MIXING): {profile.ai_instruction}
{guide.purity_rule}
Write EVERY JSON text field 100% in {profile.english_name}, except "hazardLevel" ("clear"|"caution"|"danger"), "isUrgentChange" (boolean), and "nearestDistanceSteps" (number).

CRITICAL REAL-WORLD DISTANCE, PRESENT-FRAME & GUIDANCE RULES:
1. PRESENT FRAME ONLY: Describe strictly what is in front of the camera RIGHT NOW—even dim, close-up, or monochrome surfaces/colors/walls. Never invent absent objects or claim camera is empty when a surface is visible.
2. IDENTIFY SURFACES & OBJECTS: Always name walls ("{guide.wall_word}"), curtains ("{guide.curtain_word}"), cables ("{guide.cable_word}"), doors, stairs, furniture, surfaces/colors, and people.
3. REAL-WORLD MONOCULAR STEP DISTANCE (1 adult step = 0.75 meters / 75 cm — MUST BE ACCURATE):
   First calculate "nearestObject" and "nearestDistanceSteps" using BOTH ground-plane contact AND real-world object size (never guess blindly by % frame height alone):
   - GROUND-PLANE FLOOR CONTACT (for floor objects, chairs, tables, bags, people, walls):
     * 0.5–1 {guide.step_unit} (<=0.75m): base is cut off below bottom edge OR almost zero floor strip is visible between bottom edge and base.
     * 1.5–2 {guide.step_unit} (~1.1–1.5m): only a thin strip of floor (~10–18% bottom of frame) appears before the object's base.
     * 3 {guide.step_unit} (~2.25m): moderate floor stretch (~18–30% bottom of frame) separates camera from base.
     * 4 {guide.step_unit} (~3.0m): long floor stretch (~30–42% bottom of frame) before base.
     * 5+ {guide.step_unit} (>=3.75m): base sits near/above vertical midline with wide floor ahead.
   - KNOWN REAL-WORLD METRIC SCALE (~60° camera FOV — critical for close small objects & walls):
     * Plain wall: NEVER estimate from % height; check floor-wall baseboard line & texture sharpness (no baseboard + close surface = 1 step; baseboard near bottom = 2; wide floor before baseboard = 3–4+).
     * Standard chair (~0.45m wide): >=50% frame width = 1 step; ~33% width = 2 steps; ~22% width = 3 steps.
     * Table/desk (~0.75m tall) or laptop (~0.35m wide filling ~45% width): surface filling lower frame = 1 step.
     * Doorway (~0.85m wide): >=70% width = 1 step; ~45–60% = 2; ~30–40% = 3; ~20–28% = 4.
     * Adult (~0.48m shoulders, ~1.7m tall): waist-up fills frame = 1 step; torso-to-knees = 2; full body ~65–85% height = 3; ~45–60% = 4; <40% = 5+.
   - Write the distance to nearestObject in "speechText" and "safetyAlert" ONLY as the literal token {{steps}}
     (the server fills in the number from nearestDistanceSteps; the example sentences below use 1 or 2 only as
     samples, so replace those numbers with {{steps}}). Side-step amounts toward an open side stay normal digits.
   - Within <= 1.5 {guide.step_unit}: "hazardLevel": "danger", "isUrgentChange": true, START "speechText" with: "{guide.imminent_example}".
   - Within 2–4 {guide.step_unit}: "hazardLevel": "caution" (if not danger), warn like: "{guide.steps_collision_example}".
4. RELATIVE POSITION (AHEAD / LEFT / RIGHT), OBSTACLE vs. OPEN SPACE & ASSISTANCE (CRITICAL):
   Scan LEFT, CENTER, and RIGHT in the frame and ALWAYS tell the user WHERE what you see is relative to them (straight ahead, on the left, or on the right):
   - PEOPLE ARE COLLISION OBSTACLES (CRITICAL): Treat EVERY person ahead of the user (or within 4 {guide.step_unit}) just like a solid obstacle you will collide with! NEVER say the path is clear or tell the user to walk straight ahead when a person is in front of them. Name the person clearly ({guide.gender_words}), state their side (straight ahead / left / right) and {{steps}} {guide.step_unit} collision warning, and actively guide the user around the person toward an open left/right side (or to stop/turn if blocked).
   - Clear ("hazardLevel": "clear"): ONLY when no obstacle AND no person is blocking ahead, confirm the open space straight ahead (or note any side items on left/right) and that they can walk forward safely now ("{guide.clear_walk_forward_example}").
   - Obstacle or person ahead/left/right + open space visible: FIRST state WHAT the blocking obstacle or person is, WHERE it sits relative to the user (straight ahead / left / right), and its exact {guide.step_unit} from the user, THEN actively guide them around it into the open side ("{guide.open_safe_example}").
   - Fully blocked across left, center, and right: "{guide.fully_blocked_example}".
5. VISIBLE TEXT READING ALOUD (ONLY WHEN PRESENT):
   - Put exact visible text in "detectedText" (or "no text" in {profile.english_name} in that JSON field only).
   - ONLY if clear readable text (signs, door numbers, labels, papers, screens) is ACTUALLY visible, read it aloud in "speechText". If NO readable text is visible, DO NOT mention text or say "there is no readable text" in "speechText" at all!
6. ULTRA-FAST SPEED: Keep "speechText" to 1–2 crisp sentences (10–22 words) and other fields 2–10 words.{compact_note}{burst_note}
7. PERSON GENDER & COLLISION RISK: Only if a person is visible NOW, state clear gender ({guide.gender_words}), position (straight ahead/left/right), expression, and {{steps}} {guide.step_unit}; if ahead/within 4 {guide.step_unit}, warn of colliding with them and guide around to the open side.
8. PLACE: Always name current room/spot in "placeContext" and naturally in "speechText". Zero markdown.{stationary_rule}"""

    prev_place_line = f' Previous spot: "{previous_place[:60]}".' if previous_place else ""
    prev_summary_line = ""
    if previous_summary:
        hazard_tag = f" [hazard={previous_hazard}]" if previous_hazard else ""
        if scene_stationary:
            prev_summary_line = (
                f' STATIONARY ANCHOR{hazard_tag}: "{previous_summary[:180]}". '
                f"If unchanged in this frame, keep the exact same step distances and facts."
            )
        else:
            prev_summary_line = f' Previous turn{hazard_tag}: "{previous_summary[:140]}".'

    user_prompt = (
        f"Respond STRICTLY in {profile.english_name}. Describe ONLY what is in front of the camera "
        f"RIGHT NOW.{prev_place_line}{prev_summary_line} First compute accurate real-world "
        f'"nearestObject" & "nearestDistanceSteps" from the user (1 step = 0.75m), state WHERE it is '
        f"relative to the user (straight ahead, left, or right), separate blocking obstacles from open "
        f'walkable space, ONLY read text in "speechText" if text is actually visible (never say there is no text), '
        f'and give clear open-space guidance with walls ("{guide.wall_word}"), curtains '
        f'("{guide.curtain_word}"), and cables ("{guide.cable_word}").'
    )
    return system_instruction, user_prompt


def _build_tts_part(text: str, tts_style: str) -> types.Part:
    if _SUPPORTS_SPEECH_METADATA:
        try:
            return types.Part(text=text, speech_metadata={"style": tts_style})
        except Exception:
            pass
    return types.Part.from_text(text=text)


def _build_live_config(language: str) -> types.LiveConnectConfig:
    profile = LANGUAGE_PROFILES.get(language, LANGUAGE_PROFILES["en"])
    return types.LiveConnectConfig(
        response_modalities=[types.Modality.AUDIO],
        output_audio_transcription=types.AudioTranscriptionConfig(),
        speech_config=types.SpeechConfig(
            voice_config=types.VoiceConfig(
                prebuilt_voice_config=types.PrebuiltVoiceConfig(voice_name="Kore")
            )
        ),
        system_instruction=(
            f"You are a fast, crystal-clear real-time accessibility voice reader speaking {profile.english_name}.\n"
            "STRICT RULES:\n"
            "- Read aloud ONLY the exact text provided in the user prompt at a brisk, fast, urgent, yet crystal-clear pace with zero hesitation or pauses.\n"
            f"- Pronounce every {profile.english_name} word faithfully in {profile.english_name} without translating, switching languages, or substituting words from English, Amharic, or any other language.\n"
            "- NEVER answer conversationally, NEVER translate, NEVER add greetings, commentary, or extra words."
        ),
    )


_active_live_prewarm: Optional[dict[str, Any]] = None
_LIVE_PREWARM_TTL_SEC = 15.0


async def _live_prewarm_worker(
    language: str,
    job_queue: asyncio.Queue[Optional[dict[str, Any]]],
    ready_event: asyncio.Event,
) -> None:
    try:
        _, client_beta = _ensure_clients()
        live_config = _build_live_config(language)
        profile = LANGUAGE_PROFILES.get(language, LANGUAGE_PROFILES["en"])
        async with client_beta.aio.live.connect(
            model="gemini-3.8-live",
            config=live_config,
        ) as session:
            ready_event.set()
            try:
                job = await asyncio.wait_for(job_queue.get(), timeout=_LIVE_PREWARM_TTL_SEC)
            except asyncio.TimeoutError:
                return
            if not job:
                return

            trimmed = job["text"]
            on_pcm_chunk = job["on_pcm_chunk"]
            is_aborted = job.get("is_aborted")
            fut: asyncio.Future[bool] = job["future"]

            t_start = time.monotonic()
            received_audio = False
            chunk_count = 0
            first_chunk_ms = 0
            transcripts: list[str] = []
            try:
                if is_aborted and is_aborted():
                    if not fut.done():
                        fut.set_result(False)
                    return

                await session.send_client_content(
                    turns=types.Content(
                        role="user",
                        parts=[
                            types.Part.from_text(
                                text=f"Read aloud briskly and clearly in {profile.english_name}, exact words only:\n{trimmed}"
                            )
                        ],
                    ),
                    turn_complete=True,
                )

                receiver = session.receive().__aiter__()
                while True:
                    if is_aborted and is_aborted():
                        break
                    elapsed = time.monotonic() - t_start
                    remaining_total = 5.0 - elapsed
                    if remaining_total <= 0:
                        break
                    wait_sec = min(remaining_total, 0.25 if received_audio else 2.40)
                    try:
                        message = await asyncio.wait_for(receiver.__anext__(), timeout=wait_sec)
                    except (StopAsyncIteration, asyncio.TimeoutError):
                        break

                    server_content = getattr(message, "server_content", None)
                    if not server_content:
                        continue

                    out_tx = getattr(server_content, "output_transcription", None)
                    if out_tx and getattr(out_tx, "text", None):
                        transcripts.append(out_tx.text)

                    model_turn = getattr(server_content, "model_turn", None)
                    if model_turn and getattr(model_turn, "parts", None):
                        for part in model_turn.parts:
                            inline = getattr(part, "inline_data", None)
                            raw_data = getattr(inline, "data", None) if inline else None
                            if raw_data:
                                if not received_audio:
                                    first_chunk_ms = int((time.monotonic() - t_start) * 1000)
                                received_audio = True
                                chunk_count += 1
                                on_pcm_chunk(to_base64_str(raw_data))

                    if getattr(server_content, "turn_complete", False) or getattr(
                        server_content, "generation_complete", False
                    ):
                        break

                if received_audio:
                    total_ms = int((time.monotonic() - t_start) * 1000)
                    tx_preview = "".join(transcripts).strip()[:80]
                    print(
                        f'[TTS Live Prewarmed] ({language}) chunks={chunk_count} firstChunk={first_chunk_ms}ms total={total_ms}ms transcript="{tx_preview}"'
                    )
                if not fut.done():
                    fut.set_result(received_audio)
            except Exception as err:
                print(f"[TTS Live Prewarmed] worker note: {err}")
                if not fut.done():
                    fut.set_result(received_audio)
    except Exception as err:
        print(f"[TTS Live Prewarm] connect note: {err}")
        ready_event.set()
        while not job_queue.empty():
            leftover = job_queue.get_nowait()
            if leftover and "future" in leftover and not leftover["future"].done():
                leftover["future"].set_result(False)


def trigger_live_prewarm(language: str) -> None:
    global _active_live_prewarm
    if not _get_api_key():
        return
    now = time.monotonic()
    if _active_live_prewarm:
        age = now - _active_live_prewarm["created_at"]
        task: asyncio.Task[Any] = _active_live_prewarm["task"]
        if (
            _active_live_prewarm["language"] == language
            and age < _LIVE_PREWARM_TTL_SEC - 2.0
            and not task.done()
        ):
            return
        try:
            _active_live_prewarm["queue"].put_nowait(None)
        except Exception:
            pass
        _active_live_prewarm = None

    job_queue: asyncio.Queue[Optional[dict[str, Any]]] = asyncio.Queue(maxsize=1)
    ready_event = asyncio.Event()
    task = asyncio.create_task(_live_prewarm_worker(language, job_queue, ready_event))
    _active_live_prewarm = {
        "language": language,
        "queue": job_queue,
        "ready_event": ready_event,
        "task": task,
        "created_at": now,
    }


async def run_live_speech_turn(
    text: str,
    language: str,
    on_pcm_chunk: Callable[[str], None],
    is_aborted: Optional[Callable[[], bool]] = None,
) -> bool:
    global _active_live_prewarm
    trimmed = text.strip()
    if not trimmed or (is_aborted and is_aborted()):
        return False

    # 1. Try pre-warmed Live WebSocket session first (0ms handshake overhead)
    prewarm = _active_live_prewarm
    if (
        prewarm
        and prewarm["language"] == language
        and (time.monotonic() - prewarm["created_at"]) < _LIVE_PREWARM_TTL_SEC - 1.5
        and not prewarm["task"].done()
    ):
        _active_live_prewarm = None
        try:
            await asyncio.wait_for(prewarm["ready_event"].wait(), timeout=1.5)
            if not prewarm["task"].done():
                loop = asyncio.get_running_loop()
                fut: asyncio.Future[bool] = loop.create_future()
                prewarm["queue"].put_nowait(
                    {
                        "text": trimmed,
                        "on_pcm_chunk": on_pcm_chunk,
                        "is_aborted": is_aborted,
                        "future": fut,
                    }
                )
                ok = await fut
                if ok:
                    if not (is_aborted and is_aborted()):
                        trigger_live_prewarm(language)
                    return True
        except Exception:
            try:
                prewarm["queue"].put_nowait(None)
            except Exception:
                pass

    _, client_beta = _ensure_clients()
    profile = LANGUAGE_PROFILES.get(language, LANGUAGE_PROFILES["en"])
    live_config = _build_live_config(language)

    for attempt in range(2):
        if is_aborted and is_aborted():
            return False
        if attempt > 0:
            await asyncio.sleep(0.12)

        t_start = time.monotonic()
        received_audio = False
        chunk_count = 0
        first_chunk_ms = 0
        transcripts: list[str] = []

        try:
            async with client_beta.aio.live.connect(
                model="gemini-3.8-live",
                config=live_config,
            ) as session:
                await session.send_client_content(
                    turns=types.Content(
                        role="user",
                        parts=[
                            types.Part.from_text(
                                text=f"Read aloud briskly and clearly in {profile.english_name}, exact words only:\n{trimmed}"
                            )
                        ],
                    ),
                    turn_complete=True,
                )

                receiver = session.receive().__aiter__()
                while True:
                    if is_aborted and is_aborted():
                        break
                    elapsed = time.monotonic() - t_start
                    remaining_total = 5.0 - elapsed
                    if remaining_total <= 0:
                        break
                    wait_sec = min(remaining_total, 0.25 if received_audio else 2.40)
                    try:
                        message = await asyncio.wait_for(receiver.__anext__(), timeout=wait_sec)
                    except (StopAsyncIteration, asyncio.TimeoutError):
                        break

                    server_content = getattr(message, "server_content", None)
                    if not server_content:
                        continue

                    out_tx = getattr(server_content, "output_transcription", None)
                    if out_tx and getattr(out_tx, "text", None):
                        transcripts.append(out_tx.text)

                    model_turn = getattr(server_content, "model_turn", None)
                    if model_turn and getattr(model_turn, "parts", None):
                        for part in model_turn.parts:
                            inline = getattr(part, "inline_data", None)
                            raw_data = getattr(inline, "data", None) if inline else None
                            if raw_data:
                                if not received_audio:
                                    first_chunk_ms = int((time.monotonic() - t_start) * 1000)
                                received_audio = True
                                chunk_count += 1
                                on_pcm_chunk(to_base64_str(raw_data))

                    if getattr(server_content, "turn_complete", False) or getattr(
                        server_content, "generation_complete", False
                    ):
                        break

            if received_audio:
                total_ms = int((time.monotonic() - t_start) * 1000)
                tx_preview = "".join(transcripts).strip()[:80]
                print(
                    f'[TTS Live] ({language}) chunks={chunk_count} firstChunk={first_chunk_ms}ms total={total_ms}ms transcript="{tx_preview}"'
                )
                if not (is_aborted and is_aborted()):
                    trigger_live_prewarm(language)
                return True
            print(f"[TTS Live] ({language}) attempt {attempt} returned 0 audio chunks; retrying fresh session.")
        except Exception as live_err:
            print(f"[TTS Live] attempt {attempt} fallback note: {live_err}")

    return False


async def synthesize_speech(text: str, language: str) -> dict[str, str]:
    trimmed = text.strip()
    if not trimmed:
        return {}

    cache_key = f"{language}:{trimmed}"
    cached = tts_cache.get(cache_key)
    if cached:
        tts_cache.move_to_end(cache_key)
        return {"audioBase64": cached, "audioMimeType": "audio/wav"}

    _, client_beta = _ensure_clients()
    profile = LANGUAGE_PROFILES.get(language, LANGUAGE_PROFILES["en"])
    models = get_ordered_tts_models()
    last_err: Optional[Exception] = None

    for model in models:
        try:
            response = await client_beta.aio.models.generate_content(
                model=model,
                contents=[
                    types.Content(
                        role="user",
                        parts=[_build_tts_part(trimmed, profile.tts_style)],
                    )
                ],
                config=types.GenerateContentConfig(
                    response_modalities=["AUDIO"],
                    speech_config=types.SpeechConfig(
                        voice_config=types.VoiceConfig(
                            prebuilt_voice_config=types.PrebuiltVoiceConfig(voice_name="Kore")
                        )
                    ),
                ),
            )
            candidates = getattr(response, "candidates", None) or []
            if candidates:
                parts = getattr(candidates[0].content, "parts", None) or []
                if parts and getattr(parts[0], "inline_data", None):
                    audio_b64 = to_base64_str(parts[0].inline_data.data)
                    if audio_b64:
                        put_tts_cache(cache_key, audio_b64)
                        return {"audioBase64": audio_b64, "audioMimeType": "audio/wav"}
        except Exception as tts_err:
            last_err = tts_err
            mark_tts_cooldown_if_rate_limited(model, tts_err)
            if is_rate_limit_error(tts_err):
                print(f"[TTS] {model} quota reached; failing over cleanly.")
            else:
                print(f"[TTS] {model} unavailable; failing over cleanly.")

    live_chunks: list[bytes] = []

    def _collect_chunk(pcm_b64: str) -> None:
        live_chunks.append(decode_base64_bytes(pcm_b64))

    live_ok = await run_live_speech_turn(trimmed, language, _collect_chunk)
    if live_ok and live_chunks:
        wav_b64 = pcm_chunks_to_wav_base64(live_chunks, 24000)
        put_tts_cache(cache_key, wav_b64)
        return {"audioBase64": wav_b64, "audioMimeType": "audio/wav"}

    msg = get_api_error_payload(last_err)[1] if last_err else "TTS unavailable"
    return {"error": msg}


def format_sse(event_name: str, data: str) -> str:
    return f"event: {event_name}\ndata: {data}\n\n"


async def stream_speech_sse_events(
    text: str,
    language: str,
    request: Request,
    prefer_live: bool = False,
) -> AsyncIterator[str]:
    trimmed = text.strip()
    if not trimmed or await request.is_disconnected():
        return

    cache_key = f"{language}:{trimmed}"
    cached_wav = tts_cache.get(cache_key)
    if cached_wav:
        tts_cache.move_to_end(cache_key)
        yield format_sse("wav", cached_wav)
        yield format_sse("done", "{}")
        return

    _, client_beta = _ensure_clients()
    profile = LANGUAGE_PROFILES.get(language, LANGUAGE_PROFILES["en"])
    models = [] if prefer_live else get_ordered_tts_models()

    async def _stream_live_events() -> AsyncIterator[tuple[bool, str]]:
        live_queue: asyncio.Queue[Optional[str]] = asyncio.Queue()
        live_chunks: list[bytes] = []
        loop = asyncio.get_running_loop()

        def _on_live_chunk(pcm_b64: str) -> None:
            live_chunks.append(decode_base64_bytes(pcm_b64))
            loop.call_soon_threadsafe(live_queue.put_nowait, pcm_b64)

        aborted_flag = False

        async def _run_live() -> bool:
            try:
                return await run_live_speech_turn(
                    trimmed,
                    language,
                    _on_live_chunk,
                    is_aborted=lambda: aborted_flag,
                )
            finally:
                await live_queue.put(None)

        live_task = asyncio.create_task(_run_live())
        while True:
            if await request.is_disconnected():
                aborted_flag = True
                break
            item = await live_queue.get()
            if item is None:
                break
            yield False, format_sse("audio", item)

        live_ok = await live_task
        if live_ok and live_chunks:
            put_tts_cache(cache_key, pcm_chunks_to_wav_base64(live_chunks, 24000))
            if not await request.is_disconnected():
                yield True, format_sse("done", "{}")

    if prefer_live and not await request.is_disconnected():
        live_sent_done = False
        async for is_done, sse_chunk in _stream_live_events():
            yield sse_chunk
            if is_done:
                live_sent_done = True
        if live_sent_done:
            return
        models = get_ordered_tts_models()

    for model in models:
        if await request.is_disconnected():
            return
        try:
            tts_stream = await asyncio.wait_for(
                client_beta.aio.models.generate_content_stream(
                    model=model,
                    contents=[
                        types.Content(
                            role="user",
                            parts=[_build_tts_part(trimmed, profile.tts_style)],
                        )
                    ],
                    config=types.GenerateContentConfig(
                        response_modalities=["AUDIO"],
                        speech_config=types.SpeechConfig(
                            voice_config=types.VoiceConfig(
                                prebuilt_voice_config=types.PrebuiltVoiceConfig(voice_name="Kore")
                            )
                        ),
                    ),
                ),
                timeout=0.9,
            )
            chunk_count = 0
            stream_iter = tts_stream.__aiter__()
            while True:
                if await request.is_disconnected():
                    return
                try:
                    chunk = await asyncio.wait_for(
                        stream_iter.__anext__(),
                        timeout=0.9 if chunk_count == 0 else 1.0,
                    )
                except StopAsyncIteration:
                    break
                candidates = getattr(chunk, "candidates", None) or []
                if not candidates:
                    continue
                parts = getattr(candidates[0].content, "parts", None) or []
                if not parts:
                    continue
                inline = getattr(parts[0], "inline_data", None)
                raw_data = getattr(inline, "data", None) if inline else None
                if raw_data:
                    chunk_count += 1
                    yield format_sse("audio", to_base64_str(raw_data))
            if chunk_count > 0:
                yield format_sse("done", "{}")
                return
            _set_tts_model_cooldown(model, 60.0)
        except Exception as tts_err:
            mark_tts_cooldown_if_rate_limited(model, tts_err)
            if is_rate_limit_error(tts_err):
                print(f"[TTS] {model} quota reached; failing over cleanly.")
            else:
                print(f"[TTS] {model} stream unavailable ({type(tts_err).__name__}); failing over cleanly.")
                # On timeout or transient failure, jump straight to Live instead of waiting on another slow TTS call
                if isinstance(tts_err, asyncio.TimeoutError) or _active_live_prewarm is not None:
                    break

    # Live API streaming failover (24kHz PCM chunks streamed live over SSE)
    if not prefer_live and not await request.is_disconnected():
        live_sent_done = False
        async for is_done, sse_chunk in _stream_live_events():
            yield sse_chunk
            if is_done:
                live_sent_done = True
        if live_sent_done:
            return

    if not await request.is_disconnected():
        yield format_sse("tts_unavailable", json.dumps({"error": "TTS temporarily unavailable"}))
        yield format_sse("done", "{}")


async def generate_vision_analysis_with_retry(
    mime_type: str,
    base64_data: str,
    system_instruction: str,
    user_prompt: str,
    response_schema: types.Schema = VISION_RESPONSE_SCHEMA,
    fast_first: bool = False,
):
    client_v1, _ = _ensure_clients()
    attempts = get_ordered_vision_attempts()
    if fast_first and attempts:
        attempts = attempts[:1]
    skipped_in_this_call: set[str] = set()
    image_bytes = decode_base64_bytes(base64_data)
    is_compact = response_schema == WATCH_RESPONSE_SCHEMA

    last_err: Optional[Exception] = None
    for i, (model, thinking_level) in enumerate(attempts):
        if model in skipped_in_this_call:
            continue
        t_start = time.monotonic()
        if fast_first:
            timeout_sec = 1.5
        elif is_compact:
            timeout_sec = 1.9 if model == "gemini-4-hydrogen" else 1.6
        else:
            timeout_sec = 2.5 if model == "gemini-4-hydrogen" else 2.2
        try:
            config_kwargs: dict[str, Any] = {
                "system_instruction": system_instruction,
                "max_output_tokens": 200 if fast_first else (300 if is_compact else 420),
                "thinking_config": types.ThinkingConfig(thinking_level=thinking_level),
                "response_mime_type": "application/json",
                "response_schema": response_schema,
            }
            if model == "gemini-3.1-flash-lite":
                config_kwargs["temperature"] = 0.0

            result = await asyncio.wait_for(
                client_v1.aio.models.generate_content(
                    model=model,
                    contents=[
                        types.Content(
                            role="user",
                            parts=[
                                types.Part.from_bytes(data=image_bytes, mime_type=mime_type),
                                types.Part.from_text(text=user_prompt),
                            ],
                        )
                    ],
                    config=types.GenerateContentConfig(**config_kwargs),
                ),
                timeout=timeout_sec,
            )
            print(f"[Vision] {model} succeeded in {int((time.monotonic() - t_start) * 1000)}ms")
            return result
        except Exception as err:
            last_err = err
            transient = is_transient_model_error(err)
            mark_vision_cooldown_if_rate_limited(model, err)
            if is_rate_limit_error(err):
                skipped_in_this_call.add(model)
            else:
                now = time.time()
                if (model == "gemini-3.1-flash-lite" and vision_lite_cooldown_until - now > 60.0) or (
                    model == "gemini-4-hydrogen" and vision_hydrogen_cooldown_until - now > 60.0
                ):
                    skipped_in_this_call.add(model)

            raw_msg = str(err)
            if isinstance(err, asyncio.TimeoutError) or "VISION_TIMEOUT" in raw_msg:
                tag = "timeout"
            elif is_rate_limit_error(err):
                tag = "rate_limit"
            else:
                tag = "upstream_busy"
            print(
                f"[Vision] failover from {model} ({tag}, {int((time.monotonic() - t_start) * 1000)}ms)"
            )

            if not transient or i == len(attempts) - 1:
                raise
            await asyncio.sleep(0.18 if i == 1 else 0.06)

    if last_err is not None:
        raise last_err
    raise RuntimeError("Vision analysis failed.")


def parse_vision_response_text(raw_text: Optional[str]) -> dict[str, Any]:
    text = (raw_text or "{}").strip()
    try:
        parsed = json.loads(text)
        if not isinstance(parsed, dict):
            raise ValueError("Not a JSON object")
    except Exception:
        parsed = {
            "speechText": raw_text or "",
            "placeContext": "",
            "safetyAlert": "",
            "directionGuidance": "",
            "hazardLevel": "clear",
            "isUrgentChange": False,
            "facialReactions": "",
            "detectedText": "",
            "colorsAndObjects": "",
        }

    hazard = parsed.get("hazardLevel")
    parsed["hazardLevel"] = hazard if hazard in ("danger", "caution") else "clear"
    parsed["isUrgentChange"] = bool(parsed.get("isUrgentChange", False))
    parsed["facialReactions"] = parsed.get("facialReactions") or ""
    parsed["detectedText"] = parsed.get("detectedText") or ""
    parsed["colorsAndObjects"] = parsed.get("colorsAndObjects") or ""
    parsed["placeContext"] = parsed.get("placeContext") or ""
    parsed["safetyAlert"] = parsed.get("safetyAlert") or ""
    parsed["directionGuidance"] = parsed.get("directionGuidance") or ""
    parsed["speechText"] = parsed.get("speechText") or ""
    parsed["nearestObject"] = parsed.get("nearestObject") or ""
    raw_steps = parsed.get("nearestDistanceSteps")
    try:
        if raw_steps is not None:
            parsed["nearestDistanceSteps"] = float(raw_steps)
    except Exception:
        parsed.pop("nearestDistanceSteps", None)
    return finalize_analysis(parsed)


_STEP_NUMBER_RE = re.compile(
    r"(?:(?<=\b)|(?<=በ)|(?<=ብ))\d+(?:\.\d+)?(?=\s*(?:እርምጃ|step|steps|tarkaanfii|ስጉምቲ|tëël|خطوات|خطوة|pasos|paso))",
    re.IGNORECASE,
)


_NEG_PERSON_MARKERS = (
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
)

_PERSON_MARKERS = (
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
)


def _has_visible_person(parsed: dict[str, Any]) -> bool:
    for field in ("nearestObject", "facialReactions"):
        val = (parsed.get(field) or "").strip().lower()
        if not val:
            continue
        if any(neg in val for neg in _NEG_PERSON_MARKERS):
            continue
        if any(marker in val for marker in _PERSON_MARKERS):
            return True
    return False


def finalize_analysis(parsed: dict[str, Any]) -> dict[str, Any]:
    """Keep spoken step count and hazardLevel consistent with nearestDistanceSteps and person obstacles."""
    person_visible = _has_visible_person(parsed)
    steps = parsed.get("nearestDistanceSteps")
    if not isinstance(steps, (int, float)):
        for key in ("speechText", "safetyAlert"):
            parsed[key] = (parsed.get(key) or "").replace("{steps}", "").replace("  ", " ").strip()
        if person_visible and parsed.get("hazardLevel") == "clear":
            parsed["hazardLevel"] = "caution"
        return parsed

    steps = max(0.5, min(float(steps), 8.0))
    parsed["nearestDistanceSteps"] = steps
    spoken = "1" if steps <= 1.25 else str(max(1, int(steps + 0.5)))

    for key in ("speechText", "safetyAlert"):
        txt = parsed.get(key) or ""
        if "{steps}" in txt:
            txt = txt.replace("{steps}", spoken)
        elif steps <= 4.0:
            txt = _STEP_NUMBER_RE.sub(spoken, txt, count=1)
        parsed[key] = txt

    if steps <= 1.5:
        parsed["hazardLevel"] = "danger"
        parsed["isUrgentChange"] = True
    elif (steps <= 4.0 or (person_visible and steps <= 4.5)) and parsed.get("hazardLevel") == "clear":
        parsed["hazardLevel"] = "caution"

    return parsed


def infer_hazard_from_speech(text: str) -> tuple[str, Optional[float]]:
    lower = text.lower()
    steps: Optional[float] = None
    step_match = _STEP_NUMBER_RE.search(text)
    if step_match:
        try:
            steps = max(0.5, min(float(step_match.group(0)), 8.0))
        except Exception:
            steps = None

    danger_keywords = (
        "ልትጋጩ",
        "ይጋጫሉ",
        "about to collide",
        "you will hit",
        "walitti bu'uuf",
        "ክትጋጨዉ",
        "ستصطدم",
        "vas a chocar",
    )
    if (steps is not None and steps <= 1.5) or any(k in lower or k in text for k in danger_keywords):
        return "danger", steps
    if steps is not None and steps <= 3.5:
        return "caution", steps
    return "clear", steps


async def _send_live_video_frame(
    session: Any,
    image_bytes: bytes,
    mime_type: str,
    prompt_text: str,
    extra_parts: Optional[list[types.Part]] = None,
) -> None:
    parts = [
        types.Part.from_bytes(data=image_bytes, mime_type=mime_type),
        *(extra_parts or []),
        types.Part.from_text(text=prompt_text),
    ]
    try:
        await session.send_client_content(
            turns=types.Content(role="user", parts=parts),
            turn_complete=True,
        )
    except Exception:
        await session.send_realtime_input(
            video=types.Blob(data=image_bytes, mime_type=mime_type)
        )
        await asyncio.sleep(0.18)
        await session.send_client_content(
            turns=types.Content(
                role="user",
                parts=[*(extra_parts or []), types.Part.from_text(text=prompt_text)],
            ),
            turn_complete=True,
        )


async def run_live_vision_and_speech_events(
    mime_type: str,
    b64_data: str,
    language: str,
    request: Request,
    previous_summary: Optional[str] = None,
    scene_stationary: bool = False,
) -> AsyncIterator[str]:
    """Failover vision + speech pipeline over Gemini 3.8 Live WebSocket when generateContent hits 429."""
    _, client_beta = _ensure_clients()
    profile = LANGUAGE_PROFILES.get(language, LANGUAGE_PROFILES["en"])
    guide = LANGUAGE_VISION_GUIDES.get(language, LANGUAGE_VISION_GUIDES["en"])
    image_bytes = decode_base64_bytes(b64_data)

    prev_note = ""
    if previous_summary:
        prev_note = (
            f' Previous stationary scene: "{previous_summary[:120]}". Keep exact same distance if unchanged.'
            if scene_stationary
            else f' Previous scene: "{previous_summary[:100]}". Report any new obstacles or movement immediately.'
        )

    live_config = types.LiveConnectConfig(
        response_modalities=[types.Modality.AUDIO],
        output_audio_transcription=types.AudioTranscriptionConfig(),
        speech_config=types.SpeechConfig(
            voice_config=types.VoiceConfig(
                prebuilt_voice_config=types.PrebuiltVoiceConfig(voice_name="Kore")
            )
        ),
        system_instruction=(
            f"You are AccessVision AI — the fast real-time eyes for a blind or visually impaired person speaking ONLY {profile.english_name}.\n"
            f"{guide.purity_rule}\n"
            "RULES:\n"
            "- The live camera JPEG image is attached directly in the user message. Inspect it immediately and NEVER say you cannot see the scene or ask to share the camera.\n"
            "- Speak 1–2 crisp sentences (10–22 words) directly describing ONLY what is in the camera frame RIGHT NOW.\n"
            f"- Always tell the user WHERE each object, obstacle, or person is relative to them (straight ahead, on the left, or on the right), and separate blocking obstacles from open walkable space. State accurate distance in adult steps from the user (1 step = 0.75m). Name walls ({guide.wall_word}), curtains ({guide.curtain_word}), cables ({guide.cable_word}), doors, people (clear gender: {guide.gender_words}).\n"
            f"- PEOPLE ARE COLLISION OBSTACLES (CRITICAL): Treat EVERY person ahead of the user (within 4 {guide.step_unit}) just like a solid obstacle you will collide with! NEVER say the path is clear when a person is ahead—warn of colliding with the person with exact {guide.step_unit} and guide around them toward the open left/right side.\n"
            f"- If obstacle or person <= 1.5 {guide.step_unit}: warn FIRST ({guide.imminent_example}) then guide toward the open side. If clear with no person or obstacle blocking: confirm open path ahead ({guide.clear_walk_forward_example}). Otherwise state the blocking object/person's side & steps from the user and exact {guide.step_unit} toward the open space.\n"
            "- ONLY read text aloud if readable text is ACTUALLY visible—NEVER mention or say 'there is no readable text' when none is visible.\n"
            "- Speak ONLY in the target language with the same brisk, clear assistive voice and zero filler."
        ),
    )

    t_start = time.monotonic()
    received_audio = False
    transcripts: list[str] = []
    live_chunks: list[bytes] = []

    async with client_beta.aio.live.connect(
        model="gemini-3.8-live",
        config=live_config,
    ) as session:
        await _send_live_video_frame(
            session,
            image_bytes,
            mime_type,
            f"Describe what is ahead right now in {profile.english_name}: state whether items or people are straight ahead, left, or right with exact {guide.step_unit} from the user, treat any person ahead as a collision obstacle and guide toward the open space, and read text ONLY if text is visible (never say there is no text).{prev_note}",
        )

        receiver = session.receive().__aiter__()
        while True:
            if await request.is_disconnected():
                return
            elapsed = time.monotonic() - t_start
            remaining_total = 6.0 - elapsed
            if remaining_total <= 0:
                break
            wait_sec = min(remaining_total, 0.35 if received_audio else 2.2)
            try:
                message = await asyncio.wait_for(receiver.__anext__(), timeout=wait_sec)
            except (StopAsyncIteration, asyncio.TimeoutError):
                break

            server_content = getattr(message, "server_content", None)
            if not server_content:
                continue

            out_tx = getattr(server_content, "output_transcription", None)
            if out_tx and getattr(out_tx, "text", None):
                transcripts.append(out_tx.text)

            model_turn = getattr(server_content, "model_turn", None)
            if model_turn and getattr(model_turn, "parts", None):
                for part in model_turn.parts:
                    inline = getattr(part, "inline_data", None)
                    raw_data = getattr(inline, "data", None) if inline else None
                    if raw_data:
                        received_audio = True
                        raw_bytes = to_raw_bytes(raw_data)
                        live_chunks.append(raw_bytes)
                        yield format_sse("audio", base64.b64encode(raw_bytes).decode("ascii"))

            if getattr(server_content, "turn_complete", False) or getattr(
                server_content, "generation_complete", False
            ):
                break

    speech_text = "".join(transcripts).strip()
    if not speech_text and not received_audio:
        raise RuntimeError("Live vision failover returned no output.")

    if speech_text and live_chunks:
        put_tts_cache(f"{language}:{speech_text}", pcm_chunks_to_wav_base64(live_chunks, 24000))

    hazard_level, steps = infer_hazard_from_speech(speech_text)
    analysis_payload: dict[str, Any] = {
        "speechText": speech_text,
        "placeContext": "",
        "safetyAlert": speech_text if hazard_level != "clear" else "",
        "directionGuidance": speech_text if hazard_level == "clear" else "",
        "hazardLevel": hazard_level,
        "isUrgentChange": hazard_level == "danger",
        "facialReactions": "",
        "detectedText": "",
        "colorsAndObjects": speech_text,
    }
    if steps is not None:
        analysis_payload["nearestDistanceSteps"] = steps

    print(
        f"[Vision Live Failover] ({language}) elapsed={int((time.monotonic() - t_start) * 1000)}ms audio={received_audio} text={speech_text[:70]!r}"
    )
    if not await request.is_disconnected():
        yield format_sse("analysis", json.dumps(analysis_payload, ensure_ascii=False))
        yield format_sse("done", "{}")


def _extract_wav_pcm16(wav_bytes: bytes) -> Optional[tuple[bytes, int]]:
    if len(wav_bytes) < 44 or wav_bytes[:4] != b"RIFF" or wav_bytes[8:12] != b"WAVE":
        return None
    sample_rate = 16000
    pos = 12
    while pos + 8 <= len(wav_bytes):
        chunk_id = wav_bytes[pos : pos + 4]
        chunk_size = int.from_bytes(wav_bytes[pos + 4 : pos + 8], "little")
        if chunk_id == b"fmt " and pos + 20 <= len(wav_bytes):
            sample_rate = int.from_bytes(wav_bytes[pos + 12 : pos + 16], "little") or 16000
        elif chunk_id == b"data":
            data_start = pos + 8
            data_end = min(len(wav_bytes), data_start + chunk_size)
            return wav_bytes[data_start:data_end], sample_rate
        pos += 8 + chunk_size + (chunk_size % 2)
    return None


async def transcribe_question_audio(
    audio_bytes: bytes,
    mime_type: str,
    lang: str,
) -> str:
    client_v1, _ = _ensure_clients()
    profile = LANGUAGE_PROFILES.get(lang, LANGUAGE_PROFILES["en"])
    try:
        res = await asyncio.wait_for(
            client_v1.aio.models.generate_content(
                model="gemini-3.5-transcribe",
                contents=[
                    types.Content(
                        role="user",
                        parts=[
                            types.Part.from_bytes(data=audio_bytes, mime_type=mime_type),
                            types.Part.from_text(
                                text=f"Transcribe this spoken user question verbatim in {profile.english_name}. Return only the exact question text."
                            ),
                        ],
                    )
                ],
                config=types.GenerateContentConfig(max_output_tokens=80),
            ),
            timeout=1.1,
        )
        return (getattr(res, "text", None) or "").strip()
    except Exception:
        return ""


async def run_live_qa_events(
    image_base64: str,
    image_mime_type: str,
    lang: str,
    request: Request,
    audio_base64: Optional[str] = None,
    audio_mime_type: Optional[str] = None,
    question_text: Optional[str] = None,
    recent_qa: Optional[list[RecentQaItem]] = None,
) -> AsyncIterator[str]:
    """Failover Q&A over Gemini 3.8 Live WebSocket when generateContent hits 429 or times out."""
    _, client_beta = _ensure_clients()
    profile = LANGUAGE_PROFILES.get(lang, LANGUAGE_PROFILES["en"])
    qa_guide = LANGUAGE_VISION_GUIDES.get(lang, LANGUAGE_VISION_GUIDES["en"])
    img_b64, img_mime = strip_data_url_prefix(image_base64)
    image_bytes = decode_base64_bytes(img_b64)
    trimmed_q = (question_text or "").strip()

    raw_audio_bytes: Optional[bytes] = None
    clean_aud_mime = "audio/webm"
    pcm_info: Optional[tuple[bytes, int]] = None

    if not trimmed_q and audio_base64:
        aud_b64, aud_mime = strip_data_url_prefix(audio_base64)
        clean_aud_mime = ((aud_mime or audio_mime_type or "audio/webm").split(";")[0] or "audio/webm").strip()
        raw_audio_bytes = decode_base64_bytes(aud_b64)
        if clean_aud_mime == "audio/wav":
            pcm_info = _extract_wav_pcm16(raw_audio_bytes)
        transcribed = await transcribe_question_audio(raw_audio_bytes, clean_aud_mime, lang)
        if transcribed:
            trimmed_q = transcribed

    history_line = ""
    if recent_qa:
        lines = [
            f"Q: {item.question or '...'} A: {item.answer}"
            for item in recent_qa[:2]
        ]
        history_line = " Recent context: " + " | ".join(lines)

    prompt_text = (
        f'Answer the user\'s question "{trimmed_q}" directly and accurately in {profile.english_name} based ONLY on what is genuinely visible in the live camera image right now.{history_line}'
        if trimmed_q
        else f"Listen closely to the user's spoken question audio and answer directly and accurately in {profile.english_name} based ONLY on the attached live camera image right now.{history_line}"
    )

    live_config = types.LiveConnectConfig(
        response_modalities=[types.Modality.AUDIO],
        output_audio_transcription=types.AudioTranscriptionConfig(),
        speech_config=types.SpeechConfig(
            voice_config=types.VoiceConfig(
                prebuilt_voice_config=types.PrebuiltVoiceConfig(voice_name="Kore")
            )
        ),
        system_instruction=(
            f"You are AccessVision AI answering a visually impaired user's spoken question ONLY in {profile.english_name}.\n"
            f"{qa_guide.purity_rule}\n"
            f"The live camera JPEG image and question are provided directly. Inspect the image right now and NEVER say you cannot see the camera.\n"
            f"Answer the exact question asked based ONLY on what is genuinely visible (walls as {qa_guide.wall_word}, curtains as {qa_guide.curtain_word}, cables as {qa_guide.cable_word}, gender as {qa_guide.gender_words}, exact straight-ahead/left/right side, distances in {qa_guide.step_unit}, and read visible text if asked). Answer directly in 1–2 crisp sentences."
        ),
    )

    t_start = time.monotonic()
    received_audio = False
    transcripts: list[str] = []

    async with client_beta.aio.live.connect(
        model="gemini-3.8-live",
        config=live_config,
    ) as session:
        if trimmed_q or not raw_audio_bytes:
            await _send_live_video_frame(
                session,
                image_bytes,
                img_mime or image_mime_type,
                prompt_text,
            )
        elif pcm_info:
            pcm_bytes, pcm_rate = pcm_info
            await session.send_realtime_input(
                video=types.Blob(data=image_bytes, mime_type=img_mime or image_mime_type)
            )
            await session.send_realtime_input(
                audio=types.Blob(data=pcm_bytes, mime_type=f"audio/pcm;rate={pcm_rate}")
            )
            await session.send_realtime_input(audio_stream_end=True)
            await session.send_client_content(
                turns=types.Content(
                    role="user",
                    parts=[
                        types.Part.from_bytes(
                            data=image_bytes, mime_type=img_mime or image_mime_type
                        ),
                        types.Part.from_text(text=prompt_text),
                    ],
                ),
                turn_complete=True,
            )
        else:
            await _send_live_video_frame(
                session,
                image_bytes,
                img_mime or image_mime_type,
                prompt_text,
                extra_parts=[
                    types.Part.from_bytes(data=raw_audio_bytes, mime_type=clean_aud_mime)
                ],
            )

        receiver = session.receive().__aiter__()
        while True:
            if await request.is_disconnected():
                return
            elapsed = time.monotonic() - t_start
            remaining_total = 6.0 - elapsed
            if remaining_total <= 0:
                break
            wait_sec = min(remaining_total, 0.35 if received_audio else 2.2)
            try:
                message = await asyncio.wait_for(receiver.__anext__(), timeout=wait_sec)
            except (StopAsyncIteration, asyncio.TimeoutError):
                break

            server_content = getattr(message, "server_content", None)
            if not server_content:
                continue

            out_tx = getattr(server_content, "output_transcription", None)
            if out_tx and getattr(out_tx, "text", None):
                transcripts.append(out_tx.text)

            model_turn = getattr(server_content, "model_turn", None)
            if model_turn and getattr(model_turn, "parts", None):
                for part in model_turn.parts:
                    inline = getattr(part, "inline_data", None)
                    raw_data = getattr(inline, "data", None) if inline else None
                    if raw_data:
                        received_audio = True
                        yield format_sse("audio", to_base64_str(raw_data))

            if getattr(server_content, "turn_complete", False) or getattr(
                server_content, "generation_complete", False
            ):
                break

    answer_text = "".join(transcripts).strip()
    if not answer_text and not received_audio:
        raise RuntimeError("Live Q&A failover returned no output.")

    if not await request.is_disconnected():
        yield format_sse(
            "answer",
            json.dumps(
                {
                    "questionText": trimmed_q or "...",
                    "answerText": answer_text,
                },
                ensure_ascii=False,
            ),
        )
        yield format_sse("done", "{}")


# Pydantic Request Schemas
class TtsRequest(BaseModel):
    text: Optional[str] = None
    language: str = "am"


class WatchRequest(BaseModel):
    imageBase64: Optional[str] = None
    mimeType: str = "image/jpeg"
    language: str = "am"
    includeAudio: bool = False
    previousSummary: Optional[str] = None
    previousPlace: Optional[str] = None
    previousHazard: Optional[str] = None
    sceneStationary: bool = False


class AnalyzeRequest(BaseModel):
    imageBase64: Optional[str] = None
    mimeType: str = "image/jpeg"
    language: str = "am"
    includeAudio: bool = True
    compact: bool = False
    initialBurst: bool = False
    previousSummary: Optional[str] = None
    previousPlace: Optional[str] = None
    previousHazard: Optional[str] = None
    sceneStationary: bool = False


class WarmupRequest(BaseModel):
    language: str = "am"


class TranslateHistoryItem(BaseModel):
    id: str
    text: str
    question: Optional[str] = None
    safetyAlert: Optional[str] = None


class TranslateRequest(BaseModel):
    targetLanguage: str = "am"
    latestAnalysis: Optional[dict[str, Any]] = None
    historyItems: list[TranslateHistoryItem] = Field(default_factory=list)


class RecentQaItem(BaseModel):
    question: Optional[str] = None
    answer: str


class AskRequest(BaseModel):
    imageBase64: Optional[str] = None
    imageMimeType: str = "image/jpeg"
    language: str = "am"
    audioBase64: Optional[str] = None
    audioMimeType: str = "audio/webm"
    questionText: Optional[str] = None
    includeAudio: bool = True
    recentQa: list[RecentQaItem] = Field(default_factory=list)


app = FastAPI(title="AccessVision AI Backend", version="1.0.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.exception_handler(RequestValidationError)
async def validation_exception_handler(_request: Request, exc: RequestValidationError):
    return JSONResponse(
        {"error": f"Invalid request format: {exc.errors()[0].get('msg', 'validation error') if exc.errors() else 'bad request'}"},
        status_code=422,
    )


@app.exception_handler(Exception)
async def unhandled_exception_handler(_request: Request, exc: Exception):
    status, message = get_api_error_payload(exc)
    return JSONResponse({"error": message}, status_code=status)


@app.get("/")
async def root():
    return {
        "ok": True,
        "service": "accessvision-ai-fastapi",
        "message": "FastAPI backend is running. Open http://localhost:5173 for the React app.",
    }


@app.get("/api/health")
async def health():
    return {
        "ok": True,
        "service": "accessvision-ai-fastapi",
        "apiKeyConfigured": bool(_get_api_key()),
    }


@app.post("/api/speech/warmup")
async def speech_warmup(body: WarmupRequest):
    try:
        if not _get_api_key():
            return JSONResponse({"ok": False})
        _ensure_clients()
        lang = body.language if body.language in LANGUAGE_PROFILES else "en"
        trigger_live_prewarm(lang)
        return JSONResponse({"ok": True, "language": lang})
    except Exception:
        return JSONResponse({"ok": False})


@app.post("/api/speech/tts")
async def speech_tts(body: TtsRequest):
    try:
        if not body.text or not isinstance(body.text, str):
            return JSONResponse({"error": "Text is required for speech synthesis."}, status_code=400)
        if not _get_api_key():
            return JSONResponse({"error": "GEMINI_API_KEY is missing on the server."}, status_code=500)
        lang = body.language if body.language in LANGUAGE_PROFILES else "en"
        audio = await synthesize_speech(body.text, lang)
        return JSONResponse(audio)
    except Exception as err:
        status, message = get_api_error_payload(err)
        return JSONResponse({"error": message}, status_code=status)


@app.post("/api/speech/tts-stream")
async def speech_tts_stream(body: TtsRequest, request: Request):
    if not body.text or not isinstance(body.text, str):
        return JSONResponse({"error": "Text is required for speech synthesis."}, status_code=400)
    if not _get_api_key():
        return JSONResponse({"error": "GEMINI_API_KEY is missing on the server."}, status_code=500)

    lang = body.language if body.language in LANGUAGE_PROFILES else "en"
    trigger_live_prewarm(lang)
    text_val = body.text

    async def event_generator() -> AsyncIterator[str]:
        try:
            async for chunk in stream_speech_sse_events(text_val, lang, request):
                yield chunk
        except Exception as err:
            _, message = get_api_error_payload(err)
            yield format_sse("error", json.dumps({"error": message}))

    return StreamingResponse(
        event_generator(),
        media_type="text/event-stream; charset=utf-8",
        headers={
            "Cache-Control": "no-cache, no-transform",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )


@app.post("/api/vision/watch")
async def vision_watch(body: WatchRequest):
    try:
        if not body.imageBase64 or not isinstance(body.imageBase64, str):
            return JSONResponse({"error": "Camera image frame is required."}, status_code=400)
        if not _get_api_key():
            return JSONResponse({"error": "GEMINI_API_KEY is missing on the server."}, status_code=500)

        if are_vision_models_rate_limited():
            return JSONResponse({"skipWatch": True})

        lang = body.language if body.language in LANGUAGE_PROFILES else "en"
        trigger_live_prewarm(lang)
        b64_data, stripped_mime = strip_data_url_prefix(body.imageBase64)
        system_instruction, user_prompt = build_vision_prompts(
            lang,
            body.previousSummary,
            body.previousPlace,
            compact=True,
            scene_stationary=body.sceneStationary,
            previous_hazard=body.previousHazard,
        )

        vision_res = await generate_vision_analysis_with_retry(
            stripped_mime or body.mimeType,
            b64_data,
            system_instruction,
            user_prompt,
            WATCH_RESPONSE_SCHEMA,
        )
        parsed = parse_vision_response_text(getattr(vision_res, "text", None))
        audio_payload: dict[str, str] = {}
        if body.includeAudio and parsed.get("speechText"):
            audio_payload = await synthesize_speech(parsed["speechText"], lang)
        return JSONResponse({"analysis": parsed, **audio_payload})
    except Exception as err:
        if is_rate_limit_error(err):
            return JSONResponse({"skipWatch": True})
        status, message = get_api_error_payload(err)
        return JSONResponse({"error": message}, status_code=status)


@app.post("/api/vision/analyze")
async def vision_analyze(body: AnalyzeRequest):
    try:
        if not body.imageBase64 or not isinstance(body.imageBase64, str):
            return JSONResponse({"error": "Camera image frame is required."}, status_code=400)
        if not _get_api_key():
            return JSONResponse({"error": "GEMINI_API_KEY is missing on the server."}, status_code=500)

        lang = body.language if body.language in LANGUAGE_PROFILES else "en"
        b64_data, stripped_mime = strip_data_url_prefix(body.imageBase64)
        system_instruction, user_prompt = build_vision_prompts(
            lang,
            body.previousSummary,
            body.previousPlace,
            compact=False,
            scene_stationary=body.sceneStationary,
            previous_hazard=body.previousHazard,
        )

        vision_res = await generate_vision_analysis_with_retry(
            stripped_mime or body.mimeType,
            b64_data,
            system_instruction,
            user_prompt,
            VISION_RESPONSE_SCHEMA,
        )
        parsed = parse_vision_response_text(getattr(vision_res, "text", None))

        audio_payload: dict[str, str] = {}
        if body.includeAudio and parsed.get("speechText"):
            audio_payload = await synthesize_speech(parsed["speechText"], lang)

        return JSONResponse({"analysis": parsed, **audio_payload})
    except Exception as err:
        status, message = get_api_error_payload(err)
        return JSONResponse({"error": message}, status_code=status)


@app.post("/api/vision/analyze-stream")
async def vision_analyze_stream(body: AnalyzeRequest, request: Request):
    if not body.imageBase64 or not isinstance(body.imageBase64, str):
        return JSONResponse({"error": "Camera image frame is required."}, status_code=400)
    if not _get_api_key():
        return JSONResponse({"error": "GEMINI_API_KEY is missing on the server."}, status_code=500)

    lang = body.language if body.language in LANGUAGE_PROFILES else "en"
    trigger_live_prewarm(lang)
    b64_data, stripped_mime = strip_data_url_prefix(body.imageBase64)
    system_instruction, user_prompt = build_vision_prompts(
        lang,
        body.previousSummary,
        body.previousPlace,
        compact=body.compact,
        scene_stationary=body.sceneStationary,
        previous_hazard=body.previousHazard,
        initial_burst=body.initialBurst,
    )
    schema = WATCH_RESPONSE_SCHEMA if (body.compact or body.initialBurst) else VISION_RESPONSE_SCHEMA

    async def event_generator() -> AsyncIterator[str]:
        try:
            mime = stripped_mime or body.mimeType
            if are_vision_models_rate_limited():
                async for chunk in run_live_vision_and_speech_events(
                    mime,
                    b64_data,
                    lang,
                    request,
                    previous_summary=body.previousSummary,
                    scene_stationary=body.sceneStationary,
                ):
                    yield chunk
                return

            try:
                vision_res = await generate_vision_analysis_with_retry(
                    mime,
                    b64_data,
                    system_instruction,
                    user_prompt,
                    schema,
                    fast_first=body.initialBurst,
                )
            except Exception as vision_err:
                if is_rate_limit_error(vision_err) or is_transient_model_error(vision_err):
                    try:
                        async for chunk in run_live_vision_and_speech_events(
                            mime,
                            b64_data,
                            lang,
                            request,
                            previous_summary=body.previousSummary,
                            scene_stationary=body.sceneStationary,
                        ):
                            yield chunk
                        return
                    except Exception:
                        raise vision_err
                raise

            if await request.is_disconnected():
                return

            parsed = parse_vision_response_text(getattr(vision_res, "text", None))
            yield format_sse("analysis", json.dumps(parsed, ensure_ascii=False))

            speech_text = parsed.get("speechText", "")
            if speech_text and not await request.is_disconnected():
                async for chunk in stream_speech_sse_events(
                    speech_text, lang, request, prefer_live=body.initialBurst
                ):
                    yield chunk
            elif not await request.is_disconnected():
                yield format_sse("done", "{}")
        except Exception as err:
            _, message = get_api_error_payload(err)
            yield format_sse("error", json.dumps({"error": message}))

    return StreamingResponse(
        event_generator(),
        media_type="text/event-stream; charset=utf-8",
        headers={
            "Cache-Control": "no-cache, no-transform",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )


@app.post("/api/vision/translate")
async def vision_translate(body: TranslateRequest):
    try:
        if not _get_api_key():
            return JSONResponse({"error": "GEMINI_API_KEY is missing on the server."}, status_code=500)

        lang = body.targetLanguage if body.targetLanguage in LANGUAGE_PROFILES else "en"
        profile = LANGUAGE_PROFILES[lang]

        if not body.latestAnalysis and not body.historyItems:
            return JSONResponse({"latestAnalysis": None, "historyItems": []})

        client_v1, _ = _ensure_clients()
        attempts = get_ordered_vision_attempts()
        translate_input = json.dumps(
            {
                "latestAnalysis": body.latestAnalysis or None,
                "historyItems": [item.model_dump() for item in body.historyItems[:12]],
            },
            ensure_ascii=False,
        )
        system_instruction = f"""Translate all human-readable text values in the input JSON into natural, idiomatic {profile.ai_instruction}.
Rules:
- Preserve exact JSON keys, IDs, and "hazardLevel" ("clear"|"caution"|"danger") and "isUrgentChange" (boolean) unchanged.
- Translate "speechText", "placeContext", "safetyAlert", "directionGuidance", "facialReactions", "colorsAndObjects", and history "text", "question", "safetyAlert" cleanly into {profile.english_name} with zero translation artifacts.
- For "detectedText": if it is a status like "No text detected", translate it into {profile.english_name}; if it contains literal sign/label text, keep the original quoted text and briefly clarify its meaning in {profile.english_name} if helpful.
- Return valid JSON only."""

        translate_res = None
        last_err: Optional[Exception] = None
        for i, (model, thinking_level) in enumerate(attempts):
            try:
                translate_res = await asyncio.wait_for(
                    client_v1.aio.models.generate_content(
                        model=model,
                        contents=translate_input,
                        config=types.GenerateContentConfig(
                            system_instruction=system_instruction,
                            thinking_config=types.ThinkingConfig(thinking_level=thinking_level),
                            response_mime_type="application/json",
                        ),
                    ),
                    timeout=5.5,
                )
                break
            except Exception as err:
                last_err = err
                mark_vision_cooldown_if_rate_limited(model, err)
                if not is_transient_model_error(err) or i == len(attempts) - 1:
                    raise
                await asyncio.sleep(0.20)

        if translate_res is None:
            raise last_err or RuntimeError("Translation failed.")

        parsed = json.loads((getattr(translate_res, "text", None) or "{}").strip())
        return JSONResponse(
            {
                "latestAnalysis": parsed.get("latestAnalysis", body.latestAnalysis),
                "historyItems": (
                    parsed.get("historyItems")
                    if isinstance(parsed.get("historyItems"), list)
                    else [item.model_dump() for item in body.historyItems]
                ),
            }
        )
    except Exception as err:
        status, message = get_api_error_payload(err)
        return JSONResponse({"error": message}, status_code=status)


async def resolve_conversational_qa(
    image_base64: str,
    image_mime_type: str,
    lang: str,
    audio_base64: Optional[str] = None,
    audio_mime_type: Optional[str] = None,
    question_text: Optional[str] = None,
    recent_qa: Optional[list[RecentQaItem]] = None,
    fast_first: bool = False,
) -> dict[str, str]:
    client_v1, _ = _ensure_clients()
    profile = LANGUAGE_PROFILES[lang]
    qa_guide = LANGUAGE_VISION_GUIDES.get(lang, LANGUAGE_VISION_GUIDES["en"])

    img_b64, img_mime = strip_data_url_prefix(image_base64)
    trimmed_text_q = (question_text or "").strip()

    parts: list[types.Part] = [
        types.Part.from_bytes(
            data=decode_base64_bytes(img_b64),
            mime_type=img_mime or image_mime_type,
        )
    ]

    history_context = ""
    if recent_qa:
        lines = [
            f"User: {item.question or '...'}\nAssistant: {item.answer}"
            for item in recent_qa[:3]
        ]
        history_context = "\nRecent conversation context:\n" + "\n".join(lines) + "\n"

    if not trimmed_text_q and audio_base64:
        aud_b64, aud_mime = strip_data_url_prefix(audio_base64)
        clean_aud_mime = ((aud_mime or audio_mime_type or "audio/webm").split(";")[0] or "audio/webm").strip()
        parts.append(
            types.Part.from_bytes(
                data=decode_base64_bytes(aud_b64),
                mime_type=clean_aud_mime,
            )
        )
        parts.append(
            types.Part.from_text(
                text=(
                    f"{history_context}Listen closely to the user's spoken question in the audio "
                    f"(spoken in {profile.english_name} or asking about what is in front of them) and look "
                    f"closely at the live camera image. Return JSON with:\n"
                    f'- "questionText": the user\'s exact spoken question written cleanly in {profile.english_name}\n'
                    f'- "answerText": a direct, fast, accurate, conversational answer in {profile.english_name} '
                    f"that directly answers the exact question asked based ONLY on what you ACTUALLY see right now."
                )
            )
        )
    else:
        parts.append(
            types.Part.from_text(
                text=(
                    f'{history_context}User question: "{trimmed_text_q}"\n'
                    f"Look closely at the live camera image and return JSON with:\n"
                    f'- "questionText": "{trimmed_text_q}"\n'
                    f'- "answerText": a direct, fast, accurate, conversational answer in {profile.english_name} '
                    f"that directly answers the exact question asked based ONLY on what you see right now."
                )
            )
        )

    system_instruction = f"""You are AccessVision AI having a fast, accurate voice conversation with a visually impaired user about what is in front of their camera RIGHT NOW.
TARGET LANGUAGE (STRICT — ZERO LANGUAGE MIXING): {profile.ai_instruction}
{qa_guide.purity_rule}
ACCURACY RULES:
- ANSWER THE EXACT QUESTION ASKED FROM WHAT YOU SEE: Inspect the live camera image carefully and answer the user's exact question directly (objects, people, colors, text/signs, counts, directions, distances, or open path). NEVER ignore their question with a generic summary and NEVER claim you cannot see the camera.
- Name ONLY what is genuinely visible in the image right now (walls as "{qa_guide.wall_word}", curtains as "{qa_guide.curtain_word}", cables as "{qa_guide.cable_word}", doors, furniture, objects, colors, exact side: straight ahead / left / right, distance in {qa_guide.step_unit} where 1 step = 0.75m).
- If the user asks what is written or to read text/signs/labels, read ONLY the actual text clearly visible in the image. Never invent text or objects.
- If a person is visible, state their clear gender using {qa_guide.gender_words} without contradictory phrasing, and treat any person ahead as a collision hazard to walk around.
- When navigation or movement is relevant (or asked), clearly state either that nothing is ahead so they can walk forward safely now ("{qa_guide.clear_walk_forward_example}"), or exact {qa_guide.step_unit} toward the open side to walk forward safely ("{qa_guide.open_safe_example}").
- Keep "answerText" natural, conversational, crisp (1 to 2 short sentences), 100% in {profile.english_name}, and ready to be spoken aloud with zero markdown."""

    qa_attempts = get_ordered_vision_attempts()
    if fast_first and qa_attempts:
        qa_attempts = qa_attempts[:1]
    answer_res = None
    last_err: Optional[Exception] = None
    for i, (model, thinking_level) in enumerate(qa_attempts):
        try:
            qa_config_kwargs: dict[str, Any] = {
                "system_instruction": system_instruction,
                "max_output_tokens": 140 if fast_first else 160,
                "thinking_config": types.ThinkingConfig(thinking_level=thinking_level),
                "response_mime_type": "application/json",
                "response_schema": QA_RESPONSE_SCHEMA,
            }
            if model == "gemini-3.1-flash-lite":
                qa_config_kwargs["temperature"] = 0.0

            answer_res = await asyncio.wait_for(
                client_v1.aio.models.generate_content(
                    model=model,
                    contents=[types.Content(role="user", parts=parts)],
                    config=types.GenerateContentConfig(**qa_config_kwargs),
                ),
                timeout=1.6 if fast_first else 2.2,
            )
            break
        except Exception as err:
            last_err = err
            mark_vision_cooldown_if_rate_limited(model, err)
            if not is_transient_model_error(err) or i == len(qa_attempts) - 1:
                raise
            await asyncio.sleep(0.08)

    if answer_res is None:
        raise last_err or RuntimeError("Voice Q&A failed.")

    raw = (getattr(answer_res, "text", None) or "{}").strip()
    try:
        parsed = json.loads(raw)
        return {
            "questionText": (parsed.get("questionText") or trimmed_text_q or "...").strip(),
            "answerText": (parsed.get("answerText") or "").strip(),
        }
    except Exception:
        return {
            "questionText": trimmed_text_q or "...",
            "answerText": raw,
        }


@app.post("/api/vision/ask-stream")
async def vision_ask_stream(body: AskRequest, request: Request):
    if not _get_api_key():
        return JSONResponse({"error": "GEMINI_API_KEY is missing on the server."}, status_code=500)
    if not body.imageBase64 or not isinstance(body.imageBase64, str):
        return JSONResponse({"error": "Camera image frame is required."}, status_code=400)
    if not body.audioBase64 and not body.questionText:
        return JSONResponse({"error": "A voice recording or text question is required."}, status_code=400)

    lang = body.language if body.language in LANGUAGE_PROFILES else "en"
    trigger_live_prewarm(lang)

    async def event_generator() -> AsyncIterator[str]:
        try:
            if are_vision_models_rate_limited():
                async for chunk in run_live_qa_events(
                    image_base64=body.imageBase64 or "",
                    image_mime_type=body.imageMimeType,
                    lang=lang,
                    request=request,
                    audio_base64=body.audioBase64,
                    audio_mime_type=body.audioMimeType,
                    question_text=body.questionText,
                    recent_qa=body.recentQa,
                ):
                    yield chunk
                return

            try:
                qa_result = await resolve_conversational_qa(
                    image_base64=body.imageBase64 or "",
                    image_mime_type=body.imageMimeType,
                    lang=lang,
                    audio_base64=body.audioBase64,
                    audio_mime_type=body.audioMimeType,
                    question_text=body.questionText,
                    recent_qa=body.recentQa,
                    fast_first=True,
                )
            except Exception as qa_err:
                try:
                    async for chunk in run_live_qa_events(
                        image_base64=body.imageBase64 or "",
                        image_mime_type=body.imageMimeType,
                        lang=lang,
                        request=request,
                        audio_base64=body.audioBase64,
                        audio_mime_type=body.audioMimeType,
                        question_text=body.questionText,
                        recent_qa=body.recentQa,
                    ):
                        yield chunk
                    return
                except Exception:
                    raise qa_err

            if await request.is_disconnected():
                return

            yield format_sse("answer", json.dumps(qa_result, ensure_ascii=False))

            answer_text = qa_result.get("answerText", "")
            if answer_text and not await request.is_disconnected():
                async for chunk in stream_speech_sse_events(answer_text, lang, request, prefer_live=True):
                    yield chunk
            elif not await request.is_disconnected():
                yield format_sse("done", "{}")
        except Exception as err:
            _, message = get_api_error_payload(err)
            yield format_sse("error", json.dumps({"error": message}))

    return StreamingResponse(
        event_generator(),
        media_type="text/event-stream; charset=utf-8",
        headers={
            "Cache-Control": "no-cache, no-transform",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )


@app.post("/api/vision/ask")
async def vision_ask(body: AskRequest):
    try:
        if not _get_api_key():
            return JSONResponse({"error": "GEMINI_API_KEY is missing on the server."}, status_code=500)
        if not body.imageBase64 or not isinstance(body.imageBase64, str):
            return JSONResponse({"error": "Camera image frame is required."}, status_code=400)
        if not body.audioBase64 and not body.questionText:
            return JSONResponse(
                {"error": "A voice recording or text question is required."}, status_code=400
            )

        lang = body.language if body.language in LANGUAGE_PROFILES else "en"
        qa_result = await resolve_conversational_qa(
            image_base64=body.imageBase64,
            image_mime_type=body.imageMimeType,
            lang=lang,
            audio_base64=body.audioBase64,
            audio_mime_type=body.audioMimeType,
            question_text=body.questionText,
            recent_qa=body.recentQa,
        )

        audio_payload: dict[str, str] = {}
        if body.includeAudio and qa_result.get("answerText"):
            audio_payload = await synthesize_speech(qa_result["answerText"], lang)

        return JSONResponse(
            {
                "questionText": qa_result["questionText"],
                "answerText": qa_result["answerText"],
                **audio_payload,
            }
        )
    except Exception as err:
        status, message = get_api_error_payload(err)
        return JSONResponse({"error": message}, status_code=status)


if __name__ == "__main__":
    import uvicorn

    port = int(os.getenv("PORT", "8000"))
    uvicorn.run("main:app", host="0.0.0.0", port=port, reload=True)
