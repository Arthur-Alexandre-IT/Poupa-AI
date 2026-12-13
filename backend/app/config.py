from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    database_url: str
    telegram_bot_token: str
    jwt_secret: str
    # Chave Fernet que criptografa as chaves de IA dos usuários no banco
    ai_key_encryption_key: str
    jwt_expire_minutes: int = 1440
    frontend_origin: str = "http://localhost:5173"
    # Horário do lembrete diário de vencimentos
    reminder_hour: int = 9
    reminder_tz: str = "America/Sao_Paulo"
    # Quantos meses para trás o lembrete procura conta vencida e não paga
    overdue_lookback_months: int = 3

    # Nome que aparece nos e-mails enviados pelo app
    app_name: str = "Finanças"
    # Recuperação de senha: validade do link e limite de pedidos por hora
    reset_token_ttl_minutes: int = 60
    reset_max_per_hour: int = 3
    # SMTP — sem isso o link de recuperação só vai para o log do servidor
    smtp_host: str | None = None
    smtp_port: int = 587
    smtp_user: str | None = None
    smtp_password: str | None = None
    smtp_from: str | None = None
    smtp_starttls: bool = True


settings = Settings()
