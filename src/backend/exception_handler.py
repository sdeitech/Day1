"""Consistent JSON error envelope for every API error."""
from __future__ import annotations

import logging

from rest_framework.response import Response
from rest_framework.views import exception_handler

from utils.errors import BusinessRuleError, NotFoundError, ProviderError, ProviderUnavailableError

logger = logging.getLogger(__name__)


def api_exception_handler(exc, context):
    response = exception_handler(exc, context)
    if response is not None:
        detail = response.data
        response.data = {"error": {"code": getattr(exc, "default_code", "error"), "detail": detail}}
        return response

    if isinstance(exc, NotFoundError):
        status = 404
    elif isinstance(exc, BusinessRuleError):
        status = 422
    elif isinstance(exc, ProviderUnavailableError):
        status = 503
    elif isinstance(exc, ProviderError):
        status = 400
    else:
        logger.exception("Unhandled API error")
        return Response({"error": {"code": "internal_error", "detail": "Internal server error"}},
                        status=500)
    return Response({"error": {"code": exc.code, "detail": exc.message}}, status=status)
