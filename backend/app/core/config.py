from pydantic import Field
from pydantic_settings import BaseSettings
from sqlalchemy import URL


class Settings(BaseSettings):
    jwt_secret: str = ""
    app_secret: str = ""
    ci_token_rate_per_min: int = 60
    guest_runs_hourly_limit: int = 10
    guest_run_case_limit: int = 30
    ip_guest_daily_limit: int = 5
    ip_ai_daily_limit: int = 60
    online_guest_limit: int = 200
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
    public_base_url: str = ""
    public_readonly_project_id: int | None = None
    ui_concurrency: int = 2
    worker_max_jobs: int = Field(default=4, ge=1, le=4)
    worker_health_key: str = "arq:aitp:health"

    @property
    def database_url(self) -> URL:
        return URL.create(
            "postgresql+asyncpg", username=self.postgres_user,
            password=self.postgres_password, host=self.postgres_host,
            database=self.postgres_db,
        )


settings = Settings()
