from app.textnorm import normalize_text_for_tts, clean_markdown_and_emojis, expand_maiyamok

def test_clean_markdown():
    raw = "**สวัสดีครับ** นี่คือ *ข้อความทดสอบ* `code` และ [ลิงก์](https://example.com) 😄"
    cleaned = clean_markdown_and_emojis(raw)
    assert "**" not in cleaned
    assert "*" not in cleaned
    assert "`" not in cleaned
    assert "https://" not in cleaned
    assert "😄" not in cleaned
    assert "สวัสดีครับ" in cleaned
    assert "ข้อความทดสอบ" in cleaned

def test_expand_maiyamok():
    raw = "วิ่งเร็วๆ มากๆ"
    expanded = expand_maiyamok(raw)
    assert "วิ่งเร็ว เร็ว" in expanded
    assert "มาก มาก" in expanded

def test_full_normalization():
    raw = "วันนี้มีประชุม 3 ครั้งนะ 😄"
    normalized = normalize_text_for_tts(raw)
    assert "😄" not in normalized
    # Should convert 3 to สาม
    assert "สาม" in normalized
