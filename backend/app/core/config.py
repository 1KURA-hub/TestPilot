from pydantic_settings import BaseSettings
from sqlalchemy import URL


class Settings(BaseSettings):
    jwt_secret: str = ""
    guest_ai_daily_limit: int = 20
    llm_api_key: str = ""
    postgres_user: str = "aitp"
    postgres_password: str = "aitp_dev"
    postgres_db: str = "aitp"
    postgres_host: str = "postgres"
    redis_url: str = "redis://redis:6379/0"
    internal_target_base: str = "http://target:8001"
    public_target_base: str = "/target"
    ui_concurrency: int = 2
    worker_health_key: str = "arq:aitp:health"

    @property
    def database_url(self) -> URL:
        return URL.create(
            "postgresql+asyncpg", username=self.postgres_user,
            password=self.postgres_password, host=self.postgres_host,
            database=self.postgres_db,
        )


settings = Settings()
