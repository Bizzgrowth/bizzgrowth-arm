"""Configuración del servicio de IA (variables de entorno)."""

import os
from functools import lru_cache
from pathlib import Path
from typing import Any, Literal

from pydantic import Field, model_validator
from pydantic.fields import FieldInfo
from pydantic_settings import BaseSettings, PydanticBaseSettingsSource, SettingsConfigDict

# proveedores del agente y de la memoria, y su modelo por defecto (si MODEL_AGENT es de
# otro proveedor o un eslabón de AI_FALLBACK no dice modelo). Verificar nombres vigentes en la
# documentación de cada proveedor.
LLM_PROVIDERS = ("gemini", "deepseek", "openai", "anthropic")
DEFAULT_MODELS = {
    "gemini": "gemini-3.1-flash-lite",
    "deepseek": "deepseek-flash",
    "openai": "gpt-5-mini",
    "anthropic": "claude-haiku-5-5",
}
MAX_CHAIN_LINKS = 4

# SEC-33: mismas cotas que la API (apps/api/src/config/strict-secrets.ts).
STRICT_MIN_LENGTH = 32
STRICT_MIN_DISTINCT = 12


# (docs/seguridad/SECRETOS.md): estos campos se pueden dar como `NOMBRE_FILE=/run/secrets/x`.
SECRET_FIELDS = (
    "ai_internal_token",
    "api_service_key",
    "google_api_key",
    "openai_api_key",
    "deepseek_api_key",
    "anthropic_api_key",
)


class SecretFilesSource(PydanticBaseSettingsSource):
    """Lee `X_FILE` (archivo, sin el salto de línea final) y gana sobre `X`; sin él, todo igual."""

    def get_field_value(self, field: FieldInfo, field_name: str) -> tuple[Any, str, bool]:
        return None, field_name, False  # no se usa: __call__ resuelve todo

    def __call__(self) -> dict[str, Any]:
        out: dict[str, Any] = {}
        errors: list[str] = []
        for name in SECRET_FIELDS:
            var = f"{name.upper()}_FILE"
            path = os.environ.get(var)
            if not path:
                continue
            try:
                text = Path(path).read_text(encoding="utf-8")
            except OSError as exc:
                errors.append(f"{var}: no se pudo leer el archivo {path} ({type(exc).__name__})")
                continue
            out[name] = text.removesuffix("\n").removesuffix("\r")
        if errors:
            raise ValueError("Secretos en archivo inválidos: " + "; ".join(errors))
        return out


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    # Obligatoria: token compartido con la API (cabecera X-Internal-Token). SEC-42: mínimo 16
    # caracteres, la misma regla que `AI_INTERNAL_TOKEN` en apps/api (config/env.ts).
    ai_internal_token: str = Field(min_length=16)
    # SEC-33: reglas de producción para los secretos (apagado por defecto; se enciende tras
    # rotarlos, docs/seguridad/ROTACION.md §8). Con true: AI_INTERNAL_TOKEN de 32+ caracteres y
    # 12+ distintos, y distinto de API_SERVICE_KEY.
    strict_secrets: bool = False

    # Opcionales: sin ellas el servicio arranca y reporta "no configurado".
    api_internal_url: str | None = None
    api_service_key: str | None = None
    google_api_key: str | None = None
    openai_api_key: str | None = None
    # DeepSeek (API compatible con OpenAI) para el agente y la memoria.
    deepseek_api_key: str | None = None
    # Anthropic (Messages API nativa) para el agente y la memoria.
    anthropic_api_key: str | None = None

    # Modelos (por defecto los vigentes del bot legado; verificar disponibilidad en AI Studio).
    model_agent: str = "gemini-3.1-flash-lite"
    model_utility: str = "gemini-3.1-flash-lite"
    # Embeddings: `auto` (OpenAI si hay OPENAI_API_KEY, si no Gemini) | gemini | openai. El modelo
    # de Gemini y la dimensión (1536) son constantes (app/constants.py).
    embedding_provider: Literal["auto", "gemini", "openai"] = "auto"
    embedding_model_openai: str = "text-embedding-3-small"

    # transcripción propia (servicio `stt`, faster-whisper en el servidor). Es el PRIMER
    # proveedor de las notas de voz (gratis); si falla, está ocupado o apagado, sigue la cadena.
    # Vacío = sin transcripción propia. Usa el mismo AI_INTERNAL_TOKEN (cabecera X-Internal-Token).
    stt_url: str | None = None
    # Plazo de una transcripción propia (tiempos medidos en docs/arquitectura/MULTIMEDIA.md).
    stt_timeout_seconds: float = Field(default=160.0, ge=5, le=600)

    # Límites del agente, historial, pasarela y puente: constantes (app/constants.py).

    # Modo simulado: respuestas deterministas sin llamar a Gemini (E2E/desarrollo sin claves).
    ai_fake_mode: bool = False
    log_level: str = "info"

    # Entorno de ejecución. El proveedor puente SOLO se permite con ENV=development|test: sin ENV
    # (como en el compose de producción) o con ENV=production el servicio no arranca en modo puente.
    env: str = "production"
    # Proveedor del modelo: `gemini` (real) o `bridge` (SOLO desarrollo: cada petición se escribe
    # como JSON en AI_BRIDGE_DIR y la respuesta la escribe otro agente; ver docs/api/ai-service.md).
    # `deepseek`: agente y memoria con DeepSeek; fotos/audios/tablero siguen con Gemini si
    # hay GOOGLE_API_KEY.
    # también `openai` (OPENAI_API_KEY) y `anthropic` (ANTHROPIC_API_KEY).
    ai_provider: Literal["gemini", "deepseek", "openai", "anthropic", "bridge"] = "gemini"
    ai_bridge_dir: str | None = None
    # respaldo por entorno cuando la API no manda cadena propia: lista separada por comas
    # de `proveedor` o `proveedor:modelo` (p. ej. `gemini,anthropic:claude-haiku-5-5`). Se prueban
    # después de AI_PROVIDER, en orden; los que no tienen clave se omiten. Vacío = sin respaldo.
    ai_fallback: str = ""

    @classmethod
    def settings_customise_sources(
        cls,
        settings_cls: type[BaseSettings],
        init_settings: PydanticBaseSettingsSource,
        env_settings: PydanticBaseSettingsSource,
        dotenv_settings: PydanticBaseSettingsSource,
        file_secret_settings: PydanticBaseSettingsSource,
    ) -> tuple[PydanticBaseSettingsSource, ...]:
        # `X_FILE` va justo después de los argumentos y antes de `X` (el archivo gana).
        return (
            init_settings,
            SecretFilesSource(settings_cls),
            env_settings,
            dotenv_settings,
            file_secret_settings,
        )

    @model_validator(mode="before")
    @classmethod
    def _empty_means_default(cls, values: dict) -> dict:
        """`VAR=` vacío (p. ej. desde compose) equivale a no definida: usa el valor por defecto."""
        return {k: v for k, v in values.items() if v != ""}

    @model_validator(mode="after")
    def _bridge_only_in_dev(self) -> "Settings":
        """El puente nunca puede quedar activo en producción: el servicio no arranca."""
        if self.ai_provider == "bridge":
            if not self.is_dev_env:
                raise ValueError(
                    "AI_PROVIDER=bridge solo se permite con ENV=development o ENV=test "
                    f"(ENV actual: {self.env!r}); nunca en producción"
                )
            if not self.ai_bridge_dir:
                raise ValueError("AI_PROVIDER=bridge requiere AI_BRIDGE_DIR")
        return self

    @model_validator(mode="after")
    def _provider_models(self) -> "Settings":
        """Con otro proveedor, un modelo de Gemini por defecto no existe allí: se usa el suyo."""
        other = self.ai_provider in DEFAULT_MODELS and self.ai_provider != "gemini"
        if other and self.model_agent.startswith("gemini"):
            self.model_agent = DEFAULT_MODELS[self.ai_provider]
        return self

    @model_validator(mode="after")
    def _valid_fallback(self) -> "Settings":
        for provider, _ in self.fallback_entries():
            if provider not in LLM_PROVIDERS:
                raise ValueError(
                    f"AI_FALLBACK: proveedor desconocido {provider!r} "
                    f"(válidos: {', '.join(LLM_PROVIDERS)})"
                )
        return self

    @model_validator(mode="after")
    def _strict_secrets(self) -> "Settings":
        """SEC-33: con STRICT_SECRETS=true no arranca con secretos triviales o repetidos."""
        if not self.strict_secrets:
            return self
        token = self.ai_internal_token
        if len(token) < STRICT_MIN_LENGTH or len(set(token)) < STRICT_MIN_DISTINCT:
            raise ValueError(
                f"AI_INTERNAL_TOKEN: secreto débil (mínimo {STRICT_MIN_LENGTH} caracteres y "
                f"{STRICT_MIN_DISTINCT} distintos; genera uno con openssl rand -hex 32)"
            )
        if self.api_service_key and self.api_service_key == token:
            raise ValueError("AI_INTERNAL_TOKEN y API_SERVICE_KEY: no pueden tener el mismo valor")
        return self

    @property
    def is_dev_env(self) -> bool:
        return self.env.strip().lower() in {"development", "dev", "test"}

    @property
    def bridge_enabled(self) -> bool:
        return self.ai_provider == "bridge" and not self.ai_fake_mode

    @property
    def deepseek_enabled(self) -> bool:
        return self.ai_provider == "deepseek" and bool(self.deepseek_api_key)

    def provider_key(self, provider: str) -> str | None:
        """Clave de entorno de un proveedor (None si no hay)."""
        return {
            "gemini": self.google_api_key,
            "deepseek": self.deepseek_api_key,
            "openai": self.openai_api_key,
            "anthropic": self.anthropic_api_key,
        }.get(provider) or None

    def fallback_entries(self) -> list[tuple[str, str]]:
        """AI_FALLBACK → [(proveedor, modelo)] (modelo por defecto del proveedor si no lo dice)."""
        out: list[tuple[str, str]] = []
        for item in self.ai_fallback.split(","):
            item = item.strip()
            if not item:
                continue
            provider, _, model = item.partition(":")
            provider = provider.strip().lower()
            out.append((provider, model.strip() or DEFAULT_MODELS.get(provider, "")))
        return out

    def env_chain(self, *, memory: bool = False) -> list[tuple[str, str, str]]:
        """Cadena por entorno [(proveedor, modelo, clave)]: AI_PROVIDER y luego AI_FALLBACK.

        Solo los que tienen clave, sin repetir y como mucho 4. La memoria usa MODEL_UTILITY con
        Gemini."""
        chain: list[tuple[str, str, str]] = []
        if self.ai_provider in LLM_PROVIDERS:
            model = self.model_agent
            if memory:
                model = self.memory_model
            chain.append((self.ai_provider, model, self.provider_key(self.ai_provider) or ""))
        chain.extend((p, m, self.provider_key(p) or "") for p, m in self.fallback_entries())
        seen: set[tuple[str, str]] = set()
        out: list[tuple[str, str, str]] = []
        for provider, model, key in chain:
            if key and model and (provider, model) not in seen:
                seen.add((provider, model))
                out.append((provider, model, key))
        return out[:MAX_CHAIN_LINKS]

    @property
    def memory_model(self) -> str:
        """Modelo del resumen de memoria: el del agente si no es Gemini (mismo cliente)."""
        return self.model_utility if self.ai_provider == "gemini" else self.model_agent

    @property
    def ai_configured(self) -> bool:
        return self.ai_fake_mode or self.bridge_enabled or bool(self.env_chain())

    @property
    def providers_available(self) -> dict[str, bool]:
        """Proveedores con clave en el entorno (para /health; nunca la clave)."""
        return {p: bool(self.provider_key(p)) for p in LLM_PROVIDERS}

    @property
    def gateway_configured(self) -> bool:
        return bool(self.api_internal_url and self.api_service_key)

    @property
    def embedding_provider_resolved(self) -> str | None:
        """Proveedor efectivo de embeddings, o None si no hay ninguno configurado."""
        if self.ai_fake_mode:
            return "fake"
        if self.embedding_provider == "openai":
            return "openai" if self.openai_api_key else None
        if self.embedding_provider == "gemini":
            return "gemini" if self.google_api_key else None
        if self.openai_api_key:
            return "openai"
        return "gemini" if self.google_api_key else None


@lru_cache
def get_settings() -> Settings:
    return Settings()  # type: ignore[call-arg]
