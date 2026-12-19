import logging
import re
from uuid import uuid4

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from pydantic import BaseModel
from starlette.exceptions import HTTPException


class ErrorDetail(BaseModel):
    code: str
    message: str
    request_id: str


class ErrorResponse(BaseModel):
    error: ErrorDetail


def failure(request, status, code, message, headers=None):
    body = ErrorResponse(error=ErrorDetail(
        code=code, message=message, request_id=request.state.request_id
    ))
    return JSONResponse(body.model_dump(), status_code=status, headers=headers)


def install_errors(app: FastAPI):
    @app.middleware("http")
    async def request_id(request: Request, call_next):
        incoming = request.headers.get("X-Request-ID", "")
        request.state.request_id = (
            incoming if re.fullmatch(r"[a-zA-Z0-9._:-]{1,128}", incoming) else uuid4().hex
        )
        try:
            response = await call_next(request)
        except Exception:
            logging.exception("Unhandled error request_id=%s", request.state.request_id)
            response = failure(request, 500, "internal_error", "Internal server error")
        response.headers["X-Request-ID"] = request.state.request_id
        return response

    @app.exception_handler(HTTPException)
    async def http_error(request, exc):
        code = "not_implemented" if exc.status_code == 501 else f"http_{exc.status_code}"
        return failure(request, exc.status_code, code, str(exc.detail), exc.headers)

    @app.exception_handler(RequestValidationError)
    async def validation_error(request, exc):
        first = exc.errors()[0]
        location = ".".join(map(str, first["loc"]))
        return failure(request, 422, "validation_error", f"{location} {first['msg']}")
