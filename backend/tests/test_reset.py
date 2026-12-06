"""Recuperação de senha: e-mail montado e garantias de segurança do router.

A rota depende de banco; o que dá para verificar sem Postgres é o que é
sensível — token nunca em claro, resposta sempre igual, token de uso único.
Roda: python3 test_reset.py
"""
import hashlib
import re
import sys

from _stubs import BACKEND, Checker, install, install_config

install()
install_config()

from app.mailer import build_reset_email, smtp_configured  # noqa: E402
from app.config import settings  # noqa: E402

check = Checker("Recuperação de senha")

LINK = "https://financas.exemplo.app/redefinir-senha?token=abc123XYZ_-token"
subject, text, html = build_reset_email("Arthur", LINK, 60)

check("assunto nomeia o app", "Finanças" in subject, True)
check("texto trata pelo nome", "Arthur" in text, True)
check("link inteiro está na versão texto", LINK in text, True)
check("link inteiro está na versão HTML", LINK in html, True)
check("html tem href clicável", f'href="{LINK}"' in html, True)
check("validade aparece para o usuário", "60 minutos" in text, True)
check("orienta quem não pediu", "ignore este e-mail" in text, True)
# Um link cortado é o erro de suporte mais comum — o e-mail mostra a URL crua
check("html repete a URL em texto para copiar e colar",
      html.count(LINK), 2)

# Sem SMTP o app não finge que enviou
check("smtp_configured é falso sem host", smtp_configured(), False)
settings.smtp_host = "smtp.gmail.com"
check("host sem remetente ainda é incompleto", smtp_configured(), False)
settings.smtp_from = "eu@gmail.com"
check("host + remetente = configurado", smtp_configured(), True)


# Espelha o _hash_token do router — se mudar lá, este teste denuncia
def hash_token(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


router_source = (BACKEND / "app" / "routers" / "auth.py").read_text()

check("router guarda hash, não o token",
      "token_hash=_hash_token(token)" in router_source, True)
check("hash é sha256",
      "hashlib.sha256(token.encode()).hexdigest()" in router_source, True)
check("token vem de secrets, não de random",
      "secrets.token_urlsafe(32)" in router_source, True)
check("token não é gravado em claro em lugar nenhum",
      re.search(r"token_hash\s*=\s*token\b", router_source), None)
check("resposta do forgot é sempre a mesma constante",
      router_source.count("return FORGOT_RESPONSE"), 3)
check("pedido novo invalida os anteriores",
      "PasswordReset.used_at.is_(None)" in router_source, True)
check("token usado é recusado",
      "reset.used_at is not None" in router_source, True)
check("token expirado é recusado",
      "reset.expires_at <= now" in router_source, True)

check("hash é estável", hash_token("abc") == hash_token("abc"), True)
check("hash difere por token", hash_token("abc") == hash_token("abd"), False)
check("hash tem 64 hex", len(hash_token("abc")), 64)

sys.exit(check.report())
