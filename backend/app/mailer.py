"""Envio de e-mail por SMTP.

SMTP genérico de propósito: funciona com Gmail (senha de app), Brevo, Resend,
Mailgun ou o servidor que for, só trocando variáveis de ambiente. Para um app
de 5 pessoas, onde "esqueci a senha" acontece meia dúzia de vezes por ano,
qualquer camada gratuita sobra — e não prende o projeto a um fornecedor.

Sem SMTP configurado o envio não quebra: o link vai para o log do servidor,
o que também serve para desenvolvimento local.
"""
import logging
import smtplib
from email.message import EmailMessage

from starlette.concurrency import run_in_threadpool

from .config import settings

logger = logging.getLogger(__name__)


def smtp_configured() -> bool:
    return bool(settings.smtp_host and settings.smtp_from)


def _send_sync(message: EmailMessage) -> None:
    """smtplib é bloqueante — quem chama roda isto fora do event loop."""
    if settings.smtp_port == 465:
        with smtplib.SMTP_SSL(settings.smtp_host, settings.smtp_port, timeout=20) as server:
            if settings.smtp_user:
                server.login(settings.smtp_user, settings.smtp_password or "")
            server.send_message(message)
        return

    with smtplib.SMTP(settings.smtp_host, settings.smtp_port, timeout=20) as server:
        if settings.smtp_starttls:
            server.starttls()
        if settings.smtp_user:
            server.login(settings.smtp_user, settings.smtp_password or "")
        server.send_message(message)


async def send_email(to: str, subject: str, text: str, html: str | None = None) -> bool:
    """Envia o e-mail. Devolve False quando não há SMTP ou o envio falhou.

    Nunca levanta exceção: a rota que chama não pode revelar ao visitante se o
    envio deu certo — isso denunciaria quais e-mails existem no sistema.
    """
    if not smtp_configured():
        logger.warning("SMTP não configurado — e-mail para %s NÃO enviado.\n"
                       "Assunto: %s\n%s", to, subject, text)
        return False

    message = EmailMessage()
    message["Subject"] = subject
    message["From"] = settings.smtp_from
    message["To"] = to
    message.set_content(text)
    if html:
        message.add_alternative(html, subtype="html")

    try:
        await run_in_threadpool(_send_sync, message)
        return True
    except Exception:
        logger.exception("Falha ao enviar e-mail para %s", to)
        return False


def build_reset_email(name: str, link: str, minutes: int) -> tuple[str, str, str]:
    """(assunto, texto, html) do e-mail de redefinição de senha."""
    subject = f"Redefinir sua senha — {settings.app_name}"
    text = (
        f"Olá, {name}!\n\n"
        f"Recebemos um pedido para redefinir a senha da sua conta no "
        f"{settings.app_name}. Abra o link abaixo para escolher uma nova senha:\n\n"
        f"{link}\n\n"
        f"O link vale por {minutes} minutos e só pode ser usado uma vez.\n\n"
        f"Se não foi você que pediu, ignore este e-mail — sua senha continua a "
        f"mesma e ninguém consegue entrar sem esse link.\n"
    )
    html = f"""\
<div style="font-family:system-ui,-apple-system,Segoe UI,sans-serif;font-size:15px;
            line-height:1.55;color:#16150f;max-width:520px">
  <p>Olá, <strong>{name}</strong>!</p>
  <p>Recebemos um pedido para redefinir a senha da sua conta no
     <strong>{settings.app_name}</strong>.</p>
  <p style="margin:26px 0">
    <a href="{link}"
       style="background:#2f6f4e;color:#fff;text-decoration:none;
              padding:12px 22px;border-radius:10px;font-weight:600;
              display:inline-block">Escolher nova senha</a>
  </p>
  <p style="font-size:13px;color:#6b6a63">
    O link vale por {minutes} minutos e só pode ser usado uma vez.<br>
    Se o botão não funcionar, copie e cole no navegador:<br>
    <span style="word-break:break-all">{link}</span>
  </p>
  <p style="font-size:13px;color:#6b6a63">
    Se não foi você que pediu, ignore este e-mail — sua senha continua a mesma.
  </p>
</div>"""
    return subject, text, html
