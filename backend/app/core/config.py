from pydantic_settings import BaseSettings
from sqlalchemy import URL


class Settings(BaseSettings):
    jwt_secret: str = ""
    guest_ai_daily_limit: int = 20
    llm_api_key: str = ""
    llm_base_url: str = 'https://api.deepseek.com'
    llm_model: str = 'deepseek-chat'
    llm_strict_tools: bool = True
    embed_base_url: str = 'https://api.siliconflow.cn/v1'
    embed_model: str = 'BAAI/bge-m3'
    embed_dim: int = 1024
    embed_api_key: str = ''
    llm_daily_token_budget: int = 2000000
    llm_strict_url: str = 'https://api.deepseek.com/beta'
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
