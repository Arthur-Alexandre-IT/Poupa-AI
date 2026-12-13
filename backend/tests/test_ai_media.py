"""Payload multimodal por provedor (imagem do cupom e áudio).

Roda: python3 test_ai_media.py
"""
import base64
import importlib.util
import sys
from pathlib import Path

from _stubs import Checker

_path = Path(__file__).resolve().parent.parent / "app" / "ai_media.py"
_spec = importlib.util.spec_from_file_location("ai_media_under_test", _path)
media = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(media)

check = Checker("mídia para IA")
img = b"\xff\xd8\xff-fake-jpeg"
enc = base64.b64encode(img).decode()

msg = media.image_user_message("anthropic", "image/jpeg", img, "leia")
check("anthropic: bloco de imagem base64", msg["content"][0],
      {"type": "image", "source": {"type": "base64", "media_type": "image/jpeg", "data": enc}})
check("anthropic: texto depois da imagem", msg["content"][1], {"type": "text", "text": "leia"})

msg = media.image_user_message("gemini", "image/png", img, "leia")
check("gemini: usa parts com inline_data", msg,
      {"role": "user", "parts": [{"inline_data": {"mime_type": "image/png", "data": enc}},
                                 {"text": "leia"}]})

msg = media.image_user_message("openai", "image/jpeg", img, "leia")
check("openai: image_url com data URI", msg["content"][0]["image_url"]["url"],
      f"data:image/jpeg;base64,{enc}")

try:
    media.image_user_message("outro", "image/jpeg", img, "x")
    check("provedor desconhecido levanta erro", False, True)
except ValueError:
    check("provedor desconhecido levanta erro", True, True)

check("claude fora dos provedores de áudio", "anthropic" in media.AUDIO_PROVIDERS, False)
check("voz do Telegram vira .ogg", media.audio_filename("audio/ogg"), "audio.ogg")
check("mp3 vira .mp3", media.audio_filename("audio/mpeg"), "audio.mp3")
check("mime desconhecido cai em .ogg", media.audio_filename(None), "audio.ogg")
parts = media.gemini_audio_parts("audio/ogg", b"abc")
check("gemini áudio: inline_data + pedido de transcrição",
      (parts[0]["inline_data"]["mime_type"], "Transcreva" in parts[1]["text"]),
      ("audio/ogg", True))

sys.exit(check.report())
