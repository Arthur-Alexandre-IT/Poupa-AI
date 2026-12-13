"""Integração do bot com o FastAPI.

O bot roda em modo *polling* dentro do próprio processo do FastAPI
(iniciado/encerrado pelo lifespan em main.py). Para produção com domínio
público, troque por webhook: application.bot.set_webhook(...) e exponha
uma rota POST que repasse o Update para application.process_update().
"""
from datetime import time
from zoneinfo import ZoneInfo

from telegram.ext import (
    Application, CallbackQueryHandler, CommandHandler, MessageHandler, filters,
)

from ..config import settings
from .handlers import (
    cb_desfazer, cmd_conta, cmd_contas, cmd_desfazer, cmd_editar, cmd_gasto, cmd_pagar, cmd_renda,
    cmd_saldo, cmd_start, cmd_teto, handle_photo, handle_text, handle_voice,
)
from .insights import send_monthly_insights
from .reminders import send_due_bill_reminders


def build_application() -> Application:
    application = Application.builder().token(settings.telegram_bot_token).build()
    application.add_handler(CommandHandler("start", cmd_start))
    application.add_handler(CommandHandler("gasto", cmd_gasto))
    application.add_handler(CommandHandler("renda", cmd_renda))
    application.add_handler(CommandHandler("saldo", cmd_saldo))
    application.add_handler(CommandHandler("teto", cmd_teto))
    application.add_handler(CommandHandler("conta", cmd_conta))
    application.add_handler(CommandHandler("contas", cmd_contas))
    application.add_handler(CommandHandler("editar", cmd_editar))
    application.add_handler(CommandHandler("pagar", cmd_pagar))
    application.add_handler(CommandHandler("desfazer", cmd_desfazer))
    application.add_handler(CallbackQueryHandler(cb_desfazer, pattern=r"^undo:"))
    # Texto livre (sem comando): a IA do usuário interpreta e lança sozinha
    application.add_handler(MessageHandler(filters.TEXT & ~filters.COMMAND, handle_text))
    # Áudio: transcreve pela IA do usuário (Gemini/OpenAI) e lança como texto
    application.add_handler(MessageHandler(filters.VOICE | filters.AUDIO, handle_voice))
    # Foto do cupom/comprovante: a IA lê o total e lança
    application.add_handler(MessageHandler(filters.PHOTO | filters.Document.IMAGE, handle_photo))

    # Lembrete diário: contas que vencem hoje e amanhã
    application.job_queue.run_daily(
        send_due_bill_reminders,
        time=time(hour=settings.reminder_hour, tzinfo=ZoneInfo(settings.reminder_tz)),
        name="lembrete-vencimentos",
    )
    # Insight mensal: todo dia 1º, fechamento do mês anterior (via IA do usuário)
    application.job_queue.run_monthly(
        send_monthly_insights,
        when=time(hour=settings.reminder_hour, tzinfo=ZoneInfo(settings.reminder_tz)),
        day=1,
        name="insight-mensal",
    )
    return application


async def start_bot(application: Application) -> None:
    await application.initialize()
    await application.start()
    await application.updater.start_polling(drop_pending_updates=True)


async def stop_bot(application: Application) -> None:
    await application.updater.stop()
    await application.stop()
    await application.shutdown()
