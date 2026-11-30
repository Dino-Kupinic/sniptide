"""Error types and Retry-After parsing for the Sniptide SDK."""

from __future__ import annotations

import math
from datetime import datetime, timezone
from email.utils import parsedate_to_datetime
from typing import Optional


def parse_retry_after(value: Optional[str]) -> Optional[int]:
    """Parse an HTTP Retry-After header (seconds or HTTP-date) into whole seconds."""
    if not value:
        return None
    trimmed = value.strip()
    if not trimmed:
        return None
    if trimmed.isdigit():
        return int(trimmed)
    try:
        target = parsedate_to_datetime(trimmed)
    except (TypeError, ValueError, IndexError):
        return None
    if target is None:
        return None
    if target.tzinfo is None:
        target = target.replace(tzinfo=timezone.utc)
    delta = (target - datetime.now(timezone.utc)).total_seconds()
    return max(0, math.ceil(delta))


class SniptideError(Exception):
    """Raised when a Sniptide API request fails or returns an invalid response."""

    def __init__(
        self,
        message: str,
        status: Optional[int] = None,
        code: Optional[str] = None,
        retry_after: Optional[str] = None,
        resolution: Optional[str] = None,
    ) -> None:
        super().__init__(message)
        self.status = status
        self.code = code
        self.retry_after = retry_after
        self.retry_after_seconds = parse_retry_after(retry_after)
        self.resolution = resolution

    def __repr__(self) -> str:
        parts = [repr(str(self))]
        if self.status is not None:
            parts.append(f"status={self.status!r}")
        if self.code is not None:
            parts.append(f"code={self.code!r}")
        return f"SniptideError({', '.join(parts)})"
