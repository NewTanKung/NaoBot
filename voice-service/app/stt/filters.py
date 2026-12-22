import re

# Common Whisper hallucinations on silence / low volume
HALLUCINATION_PHRASES = {
    "ขอบคุณสำหรับการรับชม",
    "ขอบคุณที่รับชม",
    "อย่าลืมกดไลค์",
    "กดติดตาม",
    "สวัสดีครับ ยินดีต้อนรับ",
    "thank you for watching",
    "thank you",
    "thanks for watching",
    "subtitles by",
}

# Regex to catch foreign script hallucinations during Thai speech
FOREIGN_SCRIPT_REGEX = re.compile(r"[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uac00-\ud7af]")


def is_hallucination(
    text: str,
    duration_sec: float = 1.0,
    no_speech_prob: float = 0.0,
    avg_logprob: float = 0.0,
) -> bool:
    """Return True if a transcribed segment matches common Whisper hallucination patterns."""
    cleaned = text.strip()
    if not cleaned:
        return True

    if no_speech_prob > 0.65:
        return True

    if duration_sec < 1.0 and avg_logprob < -1.1:
        return True

    if FOREIGN_SCRIPT_REGEX.search(cleaned):
        return True

    lower_text = cleaned.lower()
    if any(phrase in lower_text for phrase in HALLUCINATION_PHRASES):
        return True

    return False
