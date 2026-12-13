"""Montagem de payloads multimodais (imagem/áudio) por provedor de IA.

Só stdlib: funções puras, testadas isoladamente. As chamadas HTTP ficam em ai.py.
"""
import base64

# Áudio: Claude não transcreve áudio; Gemini e OpenAI sim
AUDIO_PROVIDERS = ("gemini", "openai")
OPENAI_TRANSCRIBE_MODEL = "gpt-4o-mini-transcribe"

TRANSCRIBE_PROMPT = (
    "Transcreva este áudio em português do Brasil, exatamente como foi falado. "
    "Responda só com a transcrição, sem comentários."
)

# Extensão do arquivo enviado à OpenAI (ela identifica o formato pelo nome)
_AUDIO_EXT = {
    "audio/ogg": "ogg", "audio/opus": "ogg", "audio/mpeg": "mp3", "audio/mp3": "mp3",
    "audio/mp4": "m4a", "audio/m4a": "m4a", "audio/x-m4a": "m4a", "audio/aac": "m4a",
    "audio/wav": "wav", "audio/x-wav": "wav", "audio/webm": "webm", "audio/flac": "flac",
}


def audio_filename(mime: str | None) -> str:
    return f"audio.{_AUDIO_EXT.get((mime or '').lower(), 'ogg')}"


def b64(data: bytes) -> str:
    return base64.b64encode(data).decode("ascii")


def image_user_message(provider: str, mime: str, data: bytes, text: str) -> dict:
    """Mensagem de usuário com imagem + texto no formato de cada provedor.

    anthropic/openai: {"role": "user", "content": [blocos]}
    gemini:           {"role": "user", "parts": [partes]}
    """
    encoded = b64(data)
    if provider == "anthropic":
        return {"role": "user", "content": [
            {"type": "image", "source": {"type": "base64", "media_type": mime,
                                         "data": encoded}},
            {"type": "text", "text": text},
        ]}
    if provider == "gemini":
        return {"role": "user", "parts": [
            {"inline_data": {"mime_type": mime, "data": encoded}},
            {"text": text},
        ]}
    if provider == "openai":
        return {"role": "user", "content": [
            {"type": "image_url", "image_url": {"url": f"data:{mime};base64,{encoded}"}},
            {"type": "text", "text": text},
        ]}
    raise ValueError(f"Provedor não suportado: {provider}")


def gemini_audio_parts(mime: str, data: bytes) -> list[dict]:
    """Partes do generateContent do Gemini para transcrever um áudio."""
    return [
        {"inline_data": {"mime_type": mime, "data": b64(data)}},
        {"text": TRANSCRIBE_PROMPT},
    ]
