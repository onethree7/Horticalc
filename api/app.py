from __future__ import annotations

import json
import logging
import math
import os
import threading
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable, Dict, List, Literal, Optional
from uuid import uuid4

import yaml
from fastapi import FastAPI, Header, HTTPException, Request, Response
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse, RedirectResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field, FiniteFloat, ValidationError
from starlette.middleware.trustedhost import TrustedHostMiddleware
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from horticalc import __version__
from horticalc.activation import (
    ActivationUnavailable,
    InvalidActivationToken,
    activation_token_configured,
    configure_activation_token,
    request_activation,
    validate_activation_token,
)
from horticalc.chemistry import ALLOWED_TARGET_KEYS, ALLOWED_WATER_KEYS, COMP_COLS
from horticalc.core import (
    augment_water_profile_with_elements,
    compute_solution,
    normalize_water_profile,
)
from horticalc.data_io import (
    Fertilizer,
    fertilizer_name_key,
    load_fertilizers,
    load_molar_masses,
    load_nutrient_solution_data,
    load_recipe,
    load_user_preferences,
    load_water_profile_data,
    safe_load_yaml,
    save_fertilizers,
    save_nutrient_solution,
    save_recipe,
    save_user_preferences,
    save_water_profile,
)
from horticalc.nutrient_profiles import normalize_nutrient_solution_data, nutrient_solution_has_setup
from horticalc.paths import (
    PortableLayout,
    app_root,
    default_recipe_path,
    ensure_portable_layout,
    resolve_layered_yaml_path,
    shipped_nutrient_solutions_dir,
    shipped_recipes_dir,
    shipped_water_profiles_dir,
    user_solver_history_path,
)
from horticalc.solver import solve_recipe_data
from horticalc.solver_config import (
    SOLVER_CONFIG_DEFINITIONS,
    resolve_solver_config,
    validate_solver_config,
    with_solver_model,
)
from horticalc.solver_history import (
    DEFAULT_SOLVER_HISTORY_LIMIT,
    MAX_SOLVER_HISTORY_LIMIT,
    SOLVER_HISTORY_SCHEMA_VERSION,
    append_solver_history,
    clear_solver_history,
    set_solver_history_pinned,
    solver_history_entry,
    solver_history_fertilizer_usage,
    solver_history_summaries,
    trim_solver_history,
)
from horticalc.stock_solutions import StockSettings, StockWater, migrate_stock_settings, plan_stock_solutions
from horticalc.units import (
    CANONICAL_LIQUID_DOSE_UNIT,
    CANONICAL_SOLID_DOSE_UNIT,
    CANONICAL_VOLUME_UNIT,
    LIQUID_VOLUME_UNIT_KEYS,
    MASS_UNIT_KEYS,
    VOLUME_UNIT_KEYS,
    liquid_volume_units_schema,
    mass_units_schema,
    volume_units_schema,
)
from horticalc.validation import non_negative_float, percentage_float, unique_strings

logger = logging.getLogger(__name__)

MAX_REQUEST_BODY_BYTES = 1_048_576
MAX_COLLECTION_ITEMS = 1_000
MAX_MAPPING_ITEMS = 256
MAX_NAME_LENGTH = 200
MAX_TEXT_LENGTH = 4_000
SESSION_COOKIE_NAME = "horticalc_session"
SESSION_TOKEN_ENV = "HORTICALC_SESSION_TOKEN"
DESKTOP_ROUTE_PREFIXES = (
    "/preferences",
    "/solver-history",
    "/fertilizers",
    "/water-profiles",
    "/nutrient-solutions",
    "/molar-masses",
    "/recipes",
    "/stock-solutions",
)


class RequestBodyLimitMiddleware:
    def __init__(self, app: ASGIApp, max_bytes: int) -> None:
        self.app = app
        self.max_bytes = max_bytes

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        headers = dict(scope.get("headers", []))
        content_length = headers.get(b"content-length")
        if content_length is not None:
            try:
                if int(content_length) > self.max_bytes:
                    await self._reject(send)
                    return
            except ValueError:
                pass

        messages: list[Message] = []
        received = 0
        while True:
            message = await receive()
            messages.append(message)
            if message["type"] == "http.request":
                received += len(message.get("body", b""))
                if received > self.max_bytes:
                    await self._reject(send)
                    return
                if not message.get("more_body", False):
                    break
            elif message["type"] == "http.disconnect":
                break

        message_index = 0

        async def replay_receive() -> Message:
            nonlocal message_index
            if message_index >= len(messages):
                return await receive()
            message = messages[message_index]
            message_index += 1
            return message

        await self.app(scope, replay_receive, send)

    @staticmethod
    async def _reject(send: Send) -> None:
        body = json.dumps({"detail": "Request body is too large"}).encode("utf-8")
        await send(
            {
                "type": "http.response.start",
                "status": 413,
                "headers": [
                    (b"content-type", b"application/json"),
                    (b"content-length", str(len(body)).encode("ascii")),
                ],
            }
        )
        await send({"type": "http.response.body", "body": body})


@asynccontextmanager
async def lifespan(_app: FastAPI):
    test_session_token = os.environ.get(SESSION_TOKEN_ENV)
    if test_session_token and not activation_token_configured():
        configure_activation_token(test_session_token)
    load_app_data()
    yield


app = FastAPI(title="Horticalc API", version=__version__, lifespan=lifespan)
app.add_middleware(RequestBodyLimitMiddleware, max_bytes=MAX_REQUEST_BODY_BYTES)
app.add_middleware(TrustedHostMiddleware, allowed_hosts=["127.0.0.1", "localhost"])


def _is_desktop_route(path: str) -> bool:
    return any(path == prefix or path.startswith(f"{prefix}/") for prefix in DESKTOP_ROUTE_PREFIXES)


@app.middleware("http")
async def desktop_session(request: Request, call_next):
    if request.method == "GET" and request.url.path in {"/", "/next/"} and "session" in request.query_params:
        if not validate_activation_token(request.query_params["session"]):
            return JSONResponse(status_code=403, content={"detail": "Invalid desktop session"})
        response = RedirectResponse(url=request.url.path, status_code=303)
        response.set_cookie(
            SESSION_COOKIE_NAME,
            request.query_params["session"],
            httponly=True,
            samesite="strict",
            path="/",
        )
        return response

    if _is_desktop_route(request.url.path):
        if not validate_activation_token(request.cookies.get(SESSION_COOKIE_NAME, "")):
            return JSONResponse(status_code=403, content={"detail": "Desktop session required"})
        origin = request.headers.get("origin")
        expected_origin = f"{request.url.scheme}://{request.url.netloc}"
        if origin is not None and origin != expected_origin:
            return JSONResponse(status_code=403, content={"detail": "Cross-origin request rejected"})
    return await call_next(request)


@app.middleware("http")
async def security_headers(request: Request, call_next):
    response = await call_next(request)
    if request.method in {"GET", "HEAD"} and (
        request.url.path in {"/", "/index.html", "/request_gate.js"}
        or request.url.path.startswith(("/app/", "/i18n/", "/styles/", "/next/"))
    ):
        response.headers["Cache-Control"] = "no-cache"
    response.headers["Content-Security-Policy"] = (
        "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; "
        "connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'"
    )
    response.headers["Referrer-Policy"] = "no-referrer"
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["X-Frame-Options"] = "DENY"
    return response


def _validation_details(errors: list[dict]) -> list[dict]:
    def safe_value(value: Any) -> Any:
        if isinstance(value, ValueError) or isinstance(value, float) and not math.isfinite(value):
            return str(value)
        if isinstance(value, dict):
            return {key: safe_value(item) for key, item in value.items()}
        if isinstance(value, (list, tuple)):
            return [safe_value(item) for item in value]
        return value

    return [safe_value(error) for error in errors]


@app.exception_handler(RequestValidationError)
async def request_validation_error(_request: Request, exc: RequestValidationError) -> JSONResponse:
    return JSONResponse(status_code=422, content={"detail": _validation_details(exc.errors())})


FERTILIZERS: Dict[str, Fertilizer] = {}
MOLAR_MASSES: Dict[str, float] = {}
PORTABLE_LAYOUT: PortableLayout | None = None
_preferences_lock = threading.RLock()
FRONTEND_DIR = app_root() / "frontend"


class FertilizerEntry(BaseModel):
    name: str = Field(max_length=MAX_NAME_LENGTH)
    grams: FiniteFloat = Field(ge=0)


class FertilizerPayload(BaseModel):
    name: str = Field(max_length=MAX_NAME_LENGTH)
    liquid: bool
    weight_factor: float | None = None
    comp: Dict[str, float] | None = Field(default=None, max_length=MAX_MAPPING_ITEMS)
    solver_max_dose_per_l: FiniteFloat | None = Field(default=None, ge=0)


class PreferencesPayload(BaseModel):
    theme: Optional[str] = Field(default=None, max_length=MAX_NAME_LENGTH)
    welcomed: Optional[bool] = None
    appearance: Optional[Literal["system", "light", "dark", "contrast", "vt"]] = None
    locale: Optional[str] = Field(default=None, max_length=MAX_NAME_LENGTH)
    ui_scale: Optional[int] = None
    default_liters: Optional[FiniteFloat] = Field(default=None, gt=0)
    volume_unit: Optional[str] = Field(default=None, max_length=MAX_NAME_LENGTH)
    solid_dose_unit: Optional[str] = Field(default=None, max_length=MAX_NAME_LENGTH)
    liquid_dose_unit: Optional[str] = Field(default=None, max_length=MAX_NAME_LENGTH)
    solver_config: Optional[Dict[str, Any]] = Field(default=None, max_length=MAX_MAPPING_ITEMS)
    last_water_profile: Optional[str] = Field(default=None, max_length=MAX_NAME_LENGTH)
    solver_history_limit: Optional[int] = Field(default=None, ge=0, le=MAX_SOLVER_HISTORY_LIMIT)
    favorite_recipes: List[str] = Field(default_factory=list, max_length=MAX_COLLECTION_ITEMS)
    favorite_nutrient_solutions: List[str] = Field(default_factory=list, max_length=MAX_COLLECTION_ITEMS)


class SolverHistoryPinPayload(BaseModel):
    pinned: bool


class RecipeRequest(BaseModel):
    liters: FiniteFloat = Field(default=10.0, gt=0)
    fertilizers: List[FertilizerEntry] = Field(default_factory=list, max_length=MAX_COLLECTION_ITEMS)
    urea_as_nh4: bool = False
    water_profile_name: Optional[str] = Field(default=None, max_length=MAX_NAME_LENGTH)
    water_mg_l: Optional[Dict[str, float]] = Field(default=None, max_length=MAX_MAPPING_ITEMS)
    osmosis_percent: FiniteFloat | None = Field(default=0, ge=0, le=100)


class CalculationResponse(BaseModel):
    liters: float
    elements_mg_per_l: Dict[str, float]
    oxides_mg_per_l: Dict[str, float]
    ions_mmol_per_l: Dict[str, float]
    ions_meq_per_l: Dict[str, float]
    ion_balance: Dict[str, float | str]
    fertilizer_elements_mg_per_l: Dict[str, float]
    fertilizer_oxides_mg_per_l: Dict[str, float]
    fertilizer_ions_mmol_per_l: Dict[str, float]
    fertilizer_ions_meq_per_l: Dict[str, float]
    fertilizer_ion_balance: Dict[str, float | str]
    ec_fertilizer: Dict[str, Any]
    water_elements_mg_per_l: Dict[str, float]
    water_oxides_mg_per_l: Dict[str, float]
    water_ions_mmol_per_l: Dict[str, float]
    water_ions_meq_per_l: Dict[str, float]
    water_ion_balance: Dict[str, float | str]
    ec: Dict[str, Any]
    ec_water: Dict[str, Any]
    npk_metrics: Dict[str, Any]
    sluijsmann: Dict[str, Any]
    osmosis_percent: float


class SolveRequest(BaseModel):
    targets: Dict[str, float] = Field(default_factory=dict, max_length=MAX_MAPPING_ITEMS)
    liters: FiniteFloat = Field(default=10.0, gt=0)
    water_profile: Optional[Dict[str, Any]] = Field(default=None, max_length=MAX_MAPPING_ITEMS)
    fertilizers_allowed: List[str] = Field(default_factory=list, max_length=MAX_COLLECTION_ITEMS)
    fixed_grams: Dict[str, FiniteFloat] = Field(default_factory=dict, max_length=MAX_MAPPING_ITEMS)
    urea_as_nh4: bool = False
    solver_config: Dict[str, Any] = Field(default_factory=dict, max_length=MAX_MAPPING_ITEMS)
    record_history: bool = True


class SolveFertilizerEntry(BaseModel):
    name: str = Field(max_length=MAX_NAME_LENGTH)
    grams: float


class SolveResponse(BaseModel):
    liters: float
    solver_model: str
    fertilizers: List[SolveFertilizerEntry]
    objective_elements: List[str]
    ignored_elements: List[str]
    target_priorities: Dict[str, Dict[str, int]]
    targets_mg_per_l: Dict[str, float]
    achieved_elements_mg_per_l: Dict[str, float]
    errors_mg_per_l: Dict[str, float]
    errors_percent: Dict[str, float]
    diagnostics: Dict[str, Any] = Field(default_factory=dict)


class WaterProfilePayload(BaseModel):
    name: str = Field(max_length=MAX_NAME_LENGTH)
    source: Optional[str] = Field(default="", max_length=MAX_TEXT_LENGTH)
    mg_per_l: Dict[str, float] = Field(default_factory=dict, max_length=MAX_MAPPING_ITEMS)
    osmosis_percent: FiniteFloat | None = Field(default=0, ge=0, le=100)


class NutrientSolutionPayload(BaseModel):
    name: str = Field(max_length=MAX_NAME_LENGTH)
    source: Optional[str] = Field(default="", max_length=MAX_TEXT_LENGTH)
    targets_mg_per_l: Dict[str, float] = Field(default_factory=dict, max_length=MAX_MAPPING_ITEMS)
    liters: Optional[FiniteFloat] = Field(default=None, gt=0)
    water_profile: Optional[str] = Field(default=None, max_length=MAX_NAME_LENGTH)
    osmosis_percent: Optional[FiniteFloat] = Field(default=None, ge=0, le=100)
    fertilizers_allowed: Optional[List[str]] = Field(default=None, max_length=MAX_COLLECTION_ITEMS)
    fixed_grams: Optional[Dict[str, FiniteFloat]] = Field(default=None, max_length=MAX_MAPPING_ITEMS)
    urea_as_nh4: Optional[bool] = None
    solver_config: Optional[Dict[str, Any]] = Field(default=None, max_length=MAX_MAPPING_ITEMS)
    overwrite: bool = False


class RecipePayload(BaseModel):
    name: str = Field(max_length=MAX_NAME_LENGTH)
    liters: FiniteFloat = Field(default=10.0, gt=0)
    fertilizers: List[FertilizerEntry] = Field(default_factory=list, max_length=MAX_COLLECTION_ITEMS)
    fertilizers_allowed: List[str] = Field(default_factory=list, max_length=MAX_COLLECTION_ITEMS)
    urea_as_nh4: bool = False
    water_profile: Optional[str] = Field(default=None, max_length=MAX_NAME_LENGTH)
    osmosis_percent: FiniteFloat | None = Field(default=0, ge=0, le=100)
    solver_config: Dict[str, Any] = Field(default_factory=dict, max_length=MAX_MAPPING_ITEMS)
    stock_solution: StockSettings | None = None


class StockPlanRequest(BaseModel):
    recipe: RecipeRequest
    settings: StockSettings = Field(default_factory=StockSettings)
    suggest_assignments: bool = False


class StockSettingsMigrationRequest(BaseModel):
    settings: Dict[str, Any] = Field(max_length=MAX_MAPPING_ITEMS)


class StockPlanResponse(BaseModel):
    liters: FiniteFloat
    ingredients: List[Dict[str, Any]]
    tanks: List[Dict[str, Any]]
    complete: bool
    exportable: bool
    makeup_water_liters: FiniteFloat
    findings: List[Dict[str, Any]]
    settings: StockSettings
    final_solution: CalculationResponse | None


async def _parse_request_payload(request: Request) -> dict:
    content_type = (request.headers.get("content-type") or "").partition(";")[0].strip().lower()
    if content_type not in {"application/json", "application/yaml", "application/x-yaml", "text/yaml"}:
        raise HTTPException(status_code=415, detail="Content-Type must be JSON or YAML")
    try:
        if content_type != "application/json":
            raw_body = await request.body()
            payload = safe_load_yaml(raw_body.decode("utf-8"))
            if payload is None:
                payload = {}
        else:
            payload = await request.json()
    except (UnicodeDecodeError, ValueError, yaml.YAMLError) as exc:
        raise HTTPException(status_code=400, detail="Invalid request payload") from exc
    if not isinstance(payload, dict):
        raise HTTPException(status_code=400, detail="Request payload must be an object")
    return payload


def _validated_request_model(model_type: type[BaseModel], payload: dict) -> BaseModel:
    try:
        return model_type.model_validate(payload)
    except ValidationError as exc:
        raise HTTPException(status_code=422, detail=_validation_details(exc.errors(include_url=False))) from exc


def _safe_filename(name: str) -> str:
    return "".join(ch if ch.isalnum() or ch in ("-", "_") else "_" for ch in name).strip("_")


def _yaml_filename(name: str) -> str:
    stem = name[:-4] if name.endswith(".yml") else name
    return f"{_safe_filename(stem)}.yml"


def _required_name(value: str, detail: str) -> str:
    name = value.strip()
    if not name:
        raise HTTPException(status_code=400, detail=detail)
    return name


def _saved_yaml_path(directory: Path, name: str, empty_name_detail: str) -> Path:
    safe_name = _safe_filename(name)
    if not safe_name:
        raise HTTPException(status_code=400, detail=empty_name_detail)
    directory.mkdir(parents=True, exist_ok=True)
    return directory / f"{safe_name}.yml"


def _named_yaml_entries(
    directories: Path | tuple[Path, ...],
    loader: Callable[[Path], dict],
    skip: Callable[[Path], bool] | None = None,
    deletable_directory: Path | None = None,
) -> List[dict]:
    resource_dirs = (directories,) if isinstance(directories, Path) else directories
    deletable_root = deletable_directory.resolve() if deletable_directory is not None else None
    resources: dict[str, Path] = {}
    for directory in resource_dirs:
        if directory.exists():
            resources.update({path.name: path for path in directory.glob("*.yml")})
    entries = []
    for path in sorted(resources.values(), key=lambda resource: resource.name.casefold()):
        if skip and skip(path):
            continue
        try:
            data = loader(path)
        except (AttributeError, OSError, TypeError, ValueError, yaml.YAMLError) as exc:
            logger.warning("Skipping invalid YAML resource %s: %s", path, exc)
            continue
        entry: dict[str, Any] = {
            "name": data.get("name") or path.stem,
            "filename": path.name,
        }
        if deletable_root is not None:
            entry["deletable"] = path.parent.resolve() == deletable_root
        entries.append(entry)
    return entries


def _delete_user_yaml_resource(directory: Path, name: str, not_found_detail: str) -> dict[str, str]:
    resource_path = directory / _yaml_filename(name)
    try:
        resource_path.unlink()
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=not_found_detail) from exc
    except OSError as exc:
        logger.exception("Unable to delete user YAML resource %s", resource_path)
        raise HTTPException(status_code=500, detail="Unable to delete saved profile") from exc
    return {"status": "ok", "filename": resource_path.name}


def _validated_float_mapping(
    values: Dict[str, Any],
    allowed_keys: set[str],
    invalid_key_prefix: str,
) -> Dict[str, float]:
    result: Dict[str, float] = {}
    for key, value in values.items():
        if key not in allowed_keys:
            raise HTTPException(status_code=400, detail=f"{invalid_key_prefix}: {key}")
        try:
            numeric_value = non_negative_float(value, key)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=f"Invalid value for {key}") from exc
        result[key] = numeric_value
    return result


def _validated_water_mg_l(values: Dict[str, Any]) -> Dict[str, float]:
    return _validated_float_mapping(values, ALLOWED_WATER_KEYS, "Invalid water key")


def _validated_osmosis_percent(value: Any) -> float:
    try:
        return percentage_float(0 if value is None else value, "osmosis_percent")
    except ValueError as exc:
        raise HTTPException(status_code=400, detail="Invalid osmosis_percent value") from exc


def _with_current_solver_model(payload: dict[str, Any]) -> dict[str, Any]:
    solver_config = payload.get("solver_config")
    if not isinstance(solver_config, dict):
        return payload
    return {**payload, "solver_config": with_solver_model(solver_config)}


def _validated_solver_config(
    values: Dict[str, Any],
    *,
    allow_advanced: bool = True,
) -> Dict[str, Any]:
    try:
        return validate_solver_config(values, allow_advanced=allow_advanced)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


def _validated_unique_names(values: List[str], *, field_name: str) -> List[str]:
    try:
        return unique_strings(values, field_name)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


def _validated_yaml_filenames(values: List[str], *, field_name: str) -> List[str]:
    filenames = _validated_unique_names(values, field_name=field_name)
    for filename in filenames:
        if not filename or Path(filename).name != filename or _yaml_filename(filename) != filename:
            raise HTTPException(status_code=400, detail=f"Invalid {field_name} filename: {filename}")
    return filenames


def _portable_layout() -> PortableLayout:
    _ensure_initialized()
    if PORTABLE_LAYOUT is None:
        raise RuntimeError("Portable layout has not been initialized")
    return PORTABLE_LAYOUT


def _ensure_initialized() -> None:
    if not MOLAR_MASSES or PORTABLE_LAYOUT is None:
        load_app_data()


def load_app_data() -> None:
    layout = ensure_portable_layout()
    global FERTILIZERS, MOLAR_MASSES, PORTABLE_LAYOUT
    FERTILIZERS = load_fertilizers()
    MOLAR_MASSES = load_molar_masses()
    PORTABLE_LAYOUT = layout


@app.get("/health")
def health() -> dict:
    return {"status": "ok", "version": __version__}


@app.post("/_launcher/activate", status_code=204, include_in_schema=False)
def activate_launcher(
    request: Request,
    activation_token: str = Header(default="", alias="X-Horticalc-Activation"),
) -> Response:
    if request.client is None or request.client.host not in {"127.0.0.1", "::1", "testclient"}:
        raise HTTPException(status_code=403, detail="Local activation only")
    try:
        request_activation(activation_token)
    except InvalidActivationToken as exc:
        raise HTTPException(status_code=403, detail="Invalid activation token") from exc
    except ActivationUnavailable as exc:
        raise HTTPException(status_code=503, detail="Desktop window is not ready") from exc
    return Response(status_code=204)


@app.get("/schema/fertilizer-comp-keys")
def fertilizer_comp_keys() -> dict:
    return {"keys": COMP_COLS}


@app.get("/schema/solver-config")
def solver_config_schema() -> dict:
    return {"definitions": list(SOLVER_CONFIG_DEFINITIONS)}


@app.get("/schema/preferences")
def preference_schema() -> dict[str, Any]:
    return PREFERENCE_OPTIONS


@app.get("/schema/units")
def units_schema() -> dict:
    return {
        "canonical_volume_unit": CANONICAL_VOLUME_UNIT,
        "canonical_solid_dose_unit": CANONICAL_SOLID_DOSE_UNIT,
        "canonical_liquid_dose_unit": CANONICAL_LIQUID_DOSE_UNIT,
        "volume_units": volume_units_schema(),
        "mass_units": mass_units_schema(),
        "liquid_volume_units": liquid_volume_units_schema(),
    }


def _load_preference_options() -> dict[str, Any]:
    try:
        data = json.loads((FRONTEND_DIR / "preferences.json").read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as exc:
        raise RuntimeError("Unable to load frontend preference options") from exc
    if not isinstance(data, dict):
        raise RuntimeError("Frontend preference options must be an object")
    themes = data.get("themes")
    locales = data.get("locales")
    default_theme = data.get("default_theme")
    ui_scales = data.get("ui_scales")
    default_ui_scale = data.get("default_ui_scale")
    if (
        not isinstance(default_theme, str)
        or not isinstance(themes, list)
        or not themes
        or any(not isinstance(theme, str) for theme in themes)
        or default_theme not in themes
        or not isinstance(locales, list)
        or not locales
        or any(not isinstance(locale, str) for locale in locales)
        or not isinstance(ui_scales, list)
        or not ui_scales
        or any(isinstance(scale, bool) or not isinstance(scale, int) or scale <= 0 for scale in ui_scales)
        or not isinstance(default_ui_scale, int)
        or isinstance(default_ui_scale, bool)
        or default_ui_scale not in ui_scales
    ):
        raise RuntimeError("Frontend preference options are invalid")
    return {
        "default_theme": default_theme,
        "default_ui_scale": default_ui_scale,
        "themes": themes,
        "ui_scales": ui_scales,
        "locales": locales,
    }


PREFERENCE_OPTIONS = _load_preference_options()
THEME_OPTIONS = frozenset(PREFERENCE_OPTIONS["themes"])
LOCALE_OPTIONS = frozenset(PREFERENCE_OPTIONS["locales"])
UI_SCALE_OPTIONS = frozenset(PREFERENCE_OPTIONS["ui_scales"])


def _solver_history_path() -> Path:
    return user_solver_history_path(_portable_layout().root)


def _effective_solver_history_limit(preferences_data: dict[str, Any] | None = None) -> int:
    values = preferences_data if preferences_data is not None else load_user_preferences()
    value = values.get("solver_history_limit", DEFAULT_SOLVER_HISTORY_LIMIT)
    if isinstance(value, bool) or not isinstance(value, int):
        return DEFAULT_SOLVER_HISTORY_LIMIT
    if value < 0 or value > MAX_SOLVER_HISTORY_LIMIT:
        return DEFAULT_SOLVER_HISTORY_LIMIT
    return value


@app.get("/preferences")
def preferences() -> dict[str, Any]:
    return _with_current_solver_model(load_user_preferences())


@app.put("/preferences")
def put_preferences(payload: PreferencesPayload) -> dict[str, Any]:
    updates = payload.model_dump(exclude_unset=True)
    if "theme" in updates and payload.theme not in THEME_OPTIONS:
        raise HTTPException(status_code=400, detail="Unknown theme")
    if "locale" in updates and payload.locale not in LOCALE_OPTIONS:
        raise HTTPException(status_code=400, detail="Unknown locale")
    if "ui_scale" in updates and payload.ui_scale not in UI_SCALE_OPTIONS:
        raise HTTPException(status_code=400, detail="Unknown UI scale")
    if "volume_unit" in updates and payload.volume_unit not in VOLUME_UNIT_KEYS:
        raise HTTPException(status_code=400, detail="Unknown volume unit")
    if "solid_dose_unit" in updates and payload.solid_dose_unit not in MASS_UNIT_KEYS:
        raise HTTPException(status_code=400, detail="Unknown solid dose unit")
    if "liquid_dose_unit" in updates and payload.liquid_dose_unit not in LIQUID_VOLUME_UNIT_KEYS:
        raise HTTPException(status_code=400, detail="Unknown liquid dose unit")
    if payload.default_liters is not None and not math.isfinite(payload.default_liters):
        raise HTTPException(status_code=400, detail="Invalid default liters")
    if payload.last_water_profile is not None:
        profile_name = payload.last_water_profile.strip()
        if not profile_name or Path(profile_name).name != profile_name:
            raise HTTPException(status_code=400, detail="Invalid water profile")
        updates["last_water_profile"] = profile_name
    if payload.solver_config is not None:
        updates["solver_config"] = _validated_solver_config(
            payload.solver_config,
            allow_advanced=False,
        )
    if "solver_history_limit" in updates:
        updates["solver_history_limit"] = (
            DEFAULT_SOLVER_HISTORY_LIMIT if payload.solver_history_limit is None else int(payload.solver_history_limit)
        )
    for field_name in ("favorite_recipes", "favorite_nutrient_solutions"):
        if field_name in updates:
            updates[field_name] = _validated_yaml_filenames(
                updates[field_name],
                field_name=field_name,
            )
    with _preferences_lock:
        preferences = _with_current_solver_model(load_user_preferences())
        preferences.update(updates)
        save_user_preferences(preferences)
        if "solver_history_limit" in updates:
            trim_solver_history(_solver_history_path(), _effective_solver_history_limit(preferences))
    return preferences


@app.get("/solver-history")
def solver_history() -> dict[str, Any]:
    return {
        "entries": solver_history_summaries(_solver_history_path()),
        "limit": _effective_solver_history_limit(),
    }


@app.get("/solver-history/{entry_id}")
def solver_history_detail(entry_id: str) -> dict[str, Any]:
    entry = solver_history_entry(_solver_history_path(), entry_id)
    if entry is None:
        raise HTTPException(status_code=404, detail="Solver history entry not found")
    if isinstance(entry.get("setup"), dict):
        entry["setup"] = _with_current_solver_model(entry["setup"])
    return entry


@app.put("/solver-history/{entry_id}")
def put_solver_history_entry(entry_id: str, payload: SolverHistoryPinPayload) -> dict[str, Any]:
    updated = set_solver_history_pinned(
        _solver_history_path(),
        entry_id,
        payload.pinned,
        _effective_solver_history_limit(),
    )
    if not updated:
        raise HTTPException(status_code=404, detail="Solver history entry not found")
    return {"status": "ok", "pinned": payload.pinned}


@app.delete("/solver-history")
def delete_solver_history() -> dict[str, str]:
    clear_solver_history(_solver_history_path())
    return {"status": "ok"}


@app.get("/fertilizers")
def fertilizers() -> List[dict]:
    _ensure_initialized()
    return [
        {
            "name": fert.name,
            "liquid": fert.liquid,
            "weight_factor": fert.weight_factor,
            "comp": fert.comp,
            "solver_max_dose_per_l": fert.solver_max_dose_per_l,
        }
        for fert in FERTILIZERS.values()
    ]


@app.get("/fertilizers/usage")
def fertilizers_usage() -> dict[str, int]:
    return solver_history_fertilizer_usage(_solver_history_path())


def _validated_fertilizers(payload: List[FertilizerPayload]) -> Dict[str, Fertilizer]:
    new_ferts: Dict[str, Fertilizer] = {}
    seen_names: set[str] = set()
    for entry in payload:
        name = entry.name.strip()
        if not name:
            raise HTTPException(status_code=400, detail="Fertilizer name must not be empty")
        name_key = fertilizer_name_key(name)
        if name_key in seen_names:
            raise HTTPException(status_code=400, detail="Fertilizer names must be unique")
        seen_names.add(name_key)

        weight = entry.weight_factor if entry.weight_factor is not None else 1.0
        if not math.isfinite(weight) or weight <= 0:
            raise HTTPException(status_code=400, detail="Invalid weight value")

        comp: Dict[str, float] = {}
        if entry.comp:
            for key, value in entry.comp.items():
                if not math.isfinite(value):
                    raise HTTPException(status_code=400, detail="Invalid nutrient value")
                if value == 0:
                    continue
                comp[key] = value

        new_ferts[name] = Fertilizer(
            name=name,
            liquid=entry.liquid,
            weight_factor=weight,
            comp=comp,
            solver_max_dose_per_l=entry.solver_max_dose_per_l,
        )
    return new_ferts


@app.put("/fertilizers")
def put_fertilizers(payload: List[FertilizerPayload]) -> dict:
    _ensure_initialized()
    new_ferts = _validated_fertilizers(payload)

    global FERTILIZERS
    save_fertilizers(new_ferts)
    FERTILIZERS = new_ferts
    return {"count": len(new_ferts)}


@app.get("/water-profiles")
def water_profiles() -> List[dict]:
    layout = _portable_layout()
    return _named_yaml_entries(
        (shipped_water_profiles_dir(layout.root), layout.water_profiles),
        load_water_profile_data,
    )


@app.get("/water-profiles/{profile_name}")
def water_profile(profile_name: str) -> dict:
    layout = _portable_layout()
    profile_path = resolve_layered_yaml_path(
        _yaml_filename(profile_name),
        layout.water_profiles,
        shipped_water_profiles_dir(layout.root),
    )
    if not profile_path.exists():
        raise HTTPException(status_code=404, detail="Water profile not found")
    data = load_water_profile_data(profile_path)
    mg_per_l = _validated_water_mg_l(data["mg_per_l"])
    data["mg_per_l"] = mg_per_l
    normalized = normalize_water_profile(MOLAR_MASSES, mg_per_l)
    data["normalized_mg_per_l"] = augment_water_profile_with_elements(MOLAR_MASSES, normalized)
    return data


@app.get("/nutrient-solutions")
def nutrient_solutions() -> List[dict]:
    layout = _portable_layout()
    return _named_yaml_entries(
        (shipped_nutrient_solutions_dir(layout.root), layout.nutrient_solutions),
        load_nutrient_solution_data,
        deletable_directory=layout.nutrient_solutions,
    )


@app.get("/nutrient-solutions/{solution_name}")
def nutrient_solution(solution_name: str) -> dict:
    layout = _portable_layout()
    solution_path = resolve_layered_yaml_path(
        _yaml_filename(solution_name),
        layout.nutrient_solutions,
        shipped_nutrient_solutions_dir(layout.root),
    )
    if not solution_path.exists():
        raise HTTPException(status_code=404, detail="Nutrient Solution not found")
    return load_nutrient_solution_data(solution_path)


@app.delete("/nutrient-solutions/{solution_name}")
def delete_nutrient_solution_profile(solution_name: str) -> dict[str, str]:
    return _delete_user_yaml_resource(
        _portable_layout().nutrient_solutions,
        solution_name,
        "Saved nutrient solution not found",
    )


@app.post("/water-profiles")
@app.put("/water-profiles")
async def save_profile(request: Request) -> dict:
    payload = await _parse_request_payload(request)

    profile = _validated_request_model(WaterProfilePayload, payload)
    name = _required_name(profile.name, "Profile name is required")

    mg_per_l = _validated_water_mg_l(profile.mg_per_l)

    osmosis_percent = _validated_osmosis_percent(profile.osmosis_percent)
    water_profiles_dir = _portable_layout().water_profiles
    profile_path = _saved_yaml_path(water_profiles_dir, name, "Profile name results in empty filename")
    save_water_profile(
        profile_path,
        name=name,
        source=profile.source or "",
        mg_per_l=mg_per_l,
        osmosis_percent=osmosis_percent,
    )
    return {"status": "ok", "filename": profile_path.name}


@app.post("/nutrient-solutions")
@app.put("/nutrient-solutions")
async def save_nutrient_solution_profile(request: Request) -> dict:
    payload = await _parse_request_payload(request)

    solution = _validated_request_model(NutrientSolutionPayload, payload)
    name = _required_name(solution.name, "Nutrient Solution name is required")

    solution_data = solution.model_dump(exclude_unset=True)
    solution_data.pop("overwrite", None)
    solution_data["name"] = name
    try:
        normalized = normalize_nutrient_solution_data(solution_data)
    except ValueError as exc:
        detail = str(exc)
        target_value_prefix = "targets_mg_per_l."
        if detail.startswith(target_value_prefix):
            target_key = detail.removeprefix(target_value_prefix).split(" ", 1)[0]
            detail = f"Invalid value for {target_key}"
        raise HTTPException(status_code=400, detail=detail) from exc

    layout = _portable_layout()
    nutrient_solutions_dir = layout.nutrient_solutions
    solution_path = _saved_yaml_path(
        nutrient_solutions_dir,
        name,
        "Nutrient Solution name results in empty filename",
    )
    existing_path = resolve_layered_yaml_path(
        solution_path.name,
        layout.nutrient_solutions,
        shipped_nutrient_solutions_dir(layout.root),
    )
    if existing_path.exists() and not solution.overwrite:
        existing_name = existing_path.stem
        existing_has_setup = False
        try:
            existing = load_nutrient_solution_data(existing_path)
            existing_name = existing["name"]
            existing_has_setup = nutrient_solution_has_setup(existing)
        except (AttributeError, OSError, TypeError, ValueError, yaml.YAMLError) as exc:
            logger.warning("Unable to inspect existing nutrient solution %s: %s", existing_path, exc)
        raise HTTPException(
            status_code=409,
            detail={
                "code": "nutrient_solution_exists",
                "name": existing_name,
                "filename": solution_path.name,
                "has_solver_setup": existing_has_setup,
            },
        )

    save_nutrient_solution(solution_path, **normalized)
    return {"status": "ok", "filename": solution_path.name}


@app.get("/molar-masses")
def molar_masses() -> Dict[str, float]:
    _ensure_initialized()
    return MOLAR_MASSES


@app.get("/recipes/default")
def default_recipe() -> dict:
    recipe_path = default_recipe_path(_portable_layout().root)
    if not recipe_path.exists():
        raise HTTPException(status_code=404, detail="Default recipe not found")
    return load_recipe(recipe_path)


@app.get("/recipes")
def recipes() -> List[dict]:
    layout = _portable_layout()
    return _named_yaml_entries(
        (shipped_recipes_dir(layout.root), layout.recipes),
        load_recipe,
        skip=lambda path: path.name == "default.yml",
        deletable_directory=layout.recipes,
    )


@app.get("/recipes/{recipe_name}")
def recipe(recipe_name: str) -> dict:
    layout = _portable_layout()
    recipe_path = resolve_layered_yaml_path(
        _yaml_filename(recipe_name),
        layout.recipes,
        shipped_recipes_dir(layout.root),
    )
    if not recipe_path.exists():
        raise HTTPException(status_code=404, detail="Recipe not found")
    try:
        return load_recipe(recipe_path)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.delete("/recipes/{recipe_name}")
def delete_recipe_profile(recipe_name: str) -> dict[str, str]:
    return _delete_user_yaml_resource(
        _portable_layout().recipes,
        recipe_name,
        "Saved recipe not found",
    )


@app.post("/recipes")
@app.put("/recipes")
async def save_recipe_profile(request: Request) -> dict:
    payload = await _parse_request_payload(request)

    recipe = _validated_request_model(RecipePayload, payload)
    name = _required_name(recipe.name, "Recipe name is required")
    solver_config = _validated_solver_config(recipe.solver_config)
    fertilizers_allowed = _validated_unique_names(
        [str(entry) for entry in recipe.fertilizers_allowed if str(entry).strip()],
        field_name="fertilizers_allowed",
    )

    payload_out = {
        "name": name,
        "liters": recipe.liters,
        "fertilizers": [entry.model_dump() for entry in recipe.fertilizers],
        "fertilizers_allowed": fertilizers_allowed,
        "urea_as_nh4": recipe.urea_as_nh4,
    }
    if solver_config:
        payload_out["solver_config"] = solver_config
    if recipe.water_profile:
        payload_out["water_profile"] = recipe.water_profile
    if recipe.osmosis_percent is not None:
        payload_out["osmosis_percent"] = recipe.osmosis_percent
    if recipe.stock_solution is not None:
        payload_out["stock_solution"] = recipe.stock_solution.model_dump()

    recipes_dir = _portable_layout().recipes
    recipe_path = _saved_yaml_path(recipes_dir, name, "Recipe name results in empty filename")
    save_recipe(recipe_path, payload_out)
    return {"status": "ok", "filename": recipe_path.name}


def _calculation_inputs(payload: RecipeRequest) -> tuple[dict, dict[str, float], float]:
    water_mg_l: Dict[str, float] = {}
    osmosis_percent = 0.0
    if payload.water_profile_name:
        layout = _portable_layout()
        profile_path = resolve_layered_yaml_path(
            _yaml_filename(payload.water_profile_name),
            layout.water_profiles,
            shipped_water_profiles_dir(layout.root),
        )
        if not profile_path.exists():
            raise HTTPException(status_code=404, detail="Water profile not found")
        profile = load_water_profile_data(profile_path)
        mg_per_l = profile["mg_per_l"]
        water_mg_l = _validated_water_mg_l(mg_per_l)
        osmosis_percent = _validated_osmosis_percent(profile.get("osmosis_percent"))
    elif payload.water_mg_l:
        water_mg_l = _validated_water_mg_l(payload.water_mg_l)
        if payload.osmosis_percent is not None:
            osmosis_percent = _validated_osmosis_percent(payload.osmosis_percent)

    recipe = {
        "liters": payload.liters,
        "fertilizers": [entry.model_dump() for entry in payload.fertilizers],
        "urea_as_nh4": payload.urea_as_nh4,
    }
    return recipe, water_mg_l, osmosis_percent


@app.post("/stock-solutions/migrate-settings", response_model=StockSettings)
def stock_settings_migration(payload: StockSettingsMigrationRequest) -> StockSettings:
    try:
        return migrate_stock_settings(payload.settings)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/stock-solutions/plan", response_model=StockPlanResponse)
def stock_plan(payload: StockPlanRequest) -> StockPlanResponse:
    _ensure_initialized()
    recipe, water_mg_l, osmosis_percent = _calculation_inputs(payload.recipe)
    try:
        result = plan_stock_solutions(
            recipe,
            StockWater(mg_per_l=water_mg_l, osmosis_percent=osmosis_percent),
            payload.settings,
            FERTILIZERS,
            MOLAR_MASSES,
            suggest_assignments=payload.suggest_assignments,
        )
    except (ValueError, OverflowError) as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return StockPlanResponse(**result)


@app.post("/calculate", response_model=CalculationResponse)
def calculate(payload: RecipeRequest) -> CalculationResponse:
    _ensure_initialized()
    recipe, water_mg_l, osmosis_percent = _calculation_inputs(payload)

    try:
        result = compute_solution(
            recipe,
            FERTILIZERS,
            MOLAR_MASSES,
            water_mg_l=water_mg_l,
            osmosis_percent=osmosis_percent,
        )
    except KeyError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    return CalculationResponse(**result.to_dict())


def _solver_inputs(payload: SolveRequest) -> tuple[dict[str, Any], dict[str, Any] | None]:
    water_profile_data: Dict[str, Any] | None = None
    if payload.water_profile:
        water_profile_data = dict(payload.water_profile)
        raw_mg_per_l = water_profile_data.get("mg_per_l")
        if raw_mg_per_l is None:
            mg_per_l = {}
        elif isinstance(raw_mg_per_l, dict):
            mg_per_l = raw_mg_per_l
        else:
            raise HTTPException(
                status_code=400,
                detail="water_profile.mg_per_l must be an object",
            )
        water_profile_data["mg_per_l"] = _validated_water_mg_l(mg_per_l)
        water_profile_data["osmosis_percent"] = _validated_osmosis_percent(water_profile_data.get("osmosis_percent"))

    fertilizers_allowed = _validated_unique_names(
        payload.fertilizers_allowed,
        field_name="fertilizers_allowed",
    )
    recipe = {
        "liters": payload.liters,
        "targets": _validated_float_mapping(payload.targets, ALLOWED_TARGET_KEYS, "Invalid target key"),
        "fertilizers_allowed": fertilizers_allowed,
        "fixed_grams": payload.fixed_grams,
        "urea_as_nh4": payload.urea_as_nh4,
        "solver_config": _validated_solver_config(payload.solver_config),
    }
    return recipe, water_profile_data


@app.post("/solve", response_model=SolveResponse)
def solve(payload: SolveRequest) -> SolveResponse:
    _ensure_initialized()
    recipe, water_profile_data = _solver_inputs(payload)

    try:
        result = solve_recipe_data(
            recipe,
            ferts=FERTILIZERS,
            mm=MOLAR_MASSES,
            water_profile_data=water_profile_data,
        )
    except (KeyError, ValueError) as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    result_data = result.to_dict()
    if payload.record_history:
        try:
            _record_solver_history(recipe, result_data, water_profile_data)
        except Exception:
            logger.exception("Unable to record successful solver run")

    return SolveResponse(**result_data)


def _resolved_history_water_profile(water_profile_data: dict[str, Any] | None) -> dict[str, Any]:
    if water_profile_data is not None:
        return {
            "mg_per_l": dict(water_profile_data.get("mg_per_l") or {}),
            "osmosis_percent": float(water_profile_data.get("osmosis_percent", 0)),
        }
    layout = _portable_layout()
    default_path = resolve_layered_yaml_path(
        "default.yml",
        layout.water_profiles,
        shipped_water_profiles_dir(layout.root),
    )
    profile = load_water_profile_data(default_path)
    return {
        "mg_per_l": dict(profile.get("mg_per_l") or {}),
        "osmosis_percent": float(profile.get("osmosis_percent", 0)),
    }


def _history_calculation_snapshot(
    result_data: dict[str, Any],
    water_profile: dict[str, Any],
    *,
    urea_as_nh4: bool,
) -> dict[str, Any]:
    calculation = compute_solution(
        {
            "liters": result_data["liters"],
            "fertilizers": result_data.get("fertilizers") or [],
            "urea_as_nh4": urea_as_nh4,
        },
        FERTILIZERS,
        MOLAR_MASSES,
        water_mg_l=dict(water_profile.get("mg_per_l") or {}),
        osmosis_percent=float(water_profile.get("osmosis_percent", 0)),
    ).to_dict()
    return {
        "npk_metrics": calculation.get("npk_metrics") or {},
        "ec": calculation.get("ec") or {},
        "elements_mg_per_l": calculation.get("elements_mg_per_l") or {},
    }


def _record_solver_history(
    recipe: dict[str, Any],
    result_data: dict[str, Any],
    water_profile_data: dict[str, Any] | None,
) -> None:
    if os.environ.get("HORTICALC_TEST_DISABLE_SOLVER_HISTORY") == "1":
        return
    limit = _effective_solver_history_limit()
    if limit == 0:
        return
    water_profile = _resolved_history_water_profile(water_profile_data)
    try:
        calculation = _history_calculation_snapshot(
            result_data,
            water_profile,
            urea_as_nh4=bool(recipe.get("urea_as_nh4")),
        )
    except Exception:
        logger.exception("Unable to build printable calculation snapshot for solver history")
        calculation = {}

    fertilizer_kinds = {}
    for fertilizer in result_data.get("fertilizers") or []:
        name = str(fertilizer.get("name") or "")
        definition = FERTILIZERS.get(name)
        fertilizer_kinds[name] = "liquid" if definition is not None and definition.liquid else "solid"

    entry = {
        "schema_version": SOLVER_HISTORY_SCHEMA_VERSION,
        "id": str(uuid4()),
        "created_at": datetime.now(timezone.utc).isoformat(),
        "setup": {
            "liters": float(recipe.get("liters", result_data.get("liters", 10))),
            "targets": dict(recipe.get("targets") or {}),
            "water_profile": water_profile,
            "fertilizers_allowed": list(recipe.get("fertilizers_allowed") or []),
            "fixed_grams": dict(recipe.get("fixed_grams") or {}),
            "urea_as_nh4": bool(recipe.get("urea_as_nh4")),
            "solver_config": resolve_solver_config(recipe.get("solver_config")),
        },
        "result": result_data,
        "fertilizer_kinds": fertilizer_kinds,
        "calculation": calculation,
    }
    append_solver_history(_solver_history_path(), entry, limit)


app.mount("/", StaticFiles(directory=FRONTEND_DIR, html=True), name="frontend")


if __name__ == "__main__":
    import uvicorn

    uvicorn.run(app, host="127.0.0.1", port=8000)
