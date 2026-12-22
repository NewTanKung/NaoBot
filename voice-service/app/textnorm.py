import re

# Try importing pythainlp num_to_thaiword
try:
    from pythainlp.util import num_to_thaiword
except ImportError:
    num_to_thaiword = None

def clean_markdown_and_emojis(text: str) -> str:
    """Strip markdown formatting, URLs, and common emoji characters."""
    # Remove code blocks
    text = re.sub(r"```[\s\S]*?```", "", text)
    # Remove inline code
    text = re.sub(r"`[^`]*`", "", text)
    # Remove URLs
    text = re.sub(r"https?://\S+|www\.\S+", "", text)
    # Remove markdown headers, bold, italics, strikethrough
    text = re.sub(r"[\*\_~#>]", " ", text)
    # Remove markdown links [text](url) -> text
    text = re.sub(r"\[([^\]]+)\]\([^\)]+\)", r"\1", text)
    # Remove common emojis / symbols
    emoji_pattern = re.compile(
        "["
        "\U0001F600-\U0001F64F"  # emoticons
        "\U0001F300-\U0001F5FF"  # symbols & pictographs
        "\U0001F680-\U0001F6FF"  # transport & map symbols
        "\U0001F1E0-\U0001F1FF"  # flags (iOS)
        "\U00002702-\U000027B0"
        "\U000024C2-\U0001F251"
        "\U0001F900-\U0001F9FF"  # supplemental symbols
        "\U0001FA70-\U0001FAFF"
        "]+",
        flags=re.UNICODE,
    )
    text = emoji_pattern.sub(" ", text)
    return text

def convert_numbers_to_thai(text: str) -> str:
    """Convert digit sequences to Thai spoken words if pythainlp is available."""
    if num_to_thaiword is None:
        return text

    def replace_num(match):
        num_str = match.group(0)
        try:
            val = int(num_str)
            return " " + num_to_thaiword(val) + " "
        except Exception:
            return num_str

    return re.sub(r"\d+", replace_num, text)

try:
    from pythainlp.tokenize import word_tokenize
except ImportError:
    word_tokenize = None

def expand_maiyamok(text: str) -> str:
    """Expand Thai maiyamok 'ๆ' to repeat the preceding word."""
    if not text or "ๆ" not in text:
        return text

    if word_tokenize:
        tokens = word_tokenize(text, engine="newmm")
        result = []
        for i, token in enumerate(tokens):
            if token == "ๆ" and result:
                result.append(" " + result[-1])
            else:
                result.append(token)
        return "".join(result)

    pattern = r"([ก-๙]+)\s*ๆ"
    return re.sub(pattern, r"\1 \1", text)

def normalize_text_for_tts(text: str, engine: str = "piper") -> str:
    """Full normalization pipeline for Thai TTS synthesis.

    When engine is 'voxcpm2', natural sentence punctuation (.,!?…-'" ) is preserved
    for better prosody while stripping unsupported control/markup symbols.
    """
    if not text:
        return ""

    text = clean_markdown_and_emojis(text)
    text = expand_maiyamok(text)
    text = convert_numbers_to_thai(text)

    if engine.lower() in ("voxcpm2", "f5"):
        # Strip bracket/markup chars (avoid accidentally triggering Voice Design "(...)" prefix)
        text = re.sub(r"[()\[\]{}#$%*_~\\|<>/`^+=@\n]", " ", text)
    else:
        # Clean punctuation and characters unsupported by Piper Thai model
        # Strip !, ?, quotes, colons, remaining orphan maiyamok
        text = re.sub(r"[!\"#$%&'()*+,\-/:;<=>?@\[\\\]^_`{|}~…\n]", " ", text)
    text = text.replace("ๆ", "")

    # Collapse multiple whitespaces
    text = re.sub(r"\s+", " ", text).strip()
    return text
