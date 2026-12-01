"""Synchronous standard-library client for the Sniptide token API."""

from __future__ import annotations

import json
import math
import socket
from http.client import IncompleteRead
from typing import Any, Dict, Iterator, Optional, Sequence, cast
from urllib.error import HTTPError, URLError
from urllib.parse import quote, urlencode, urlsplit, urlunsplit
from urllib.request import HTTPRedirectHandler, OpenerDirector, Request, build_opener

from .errors import SniptideError
from .types import (
    Account,
    BatchOperation,
    BatchResponse,
    CaptureInput,
    CollectionEnvelope,
    CollectionsEnvelope,
    EnvGroupEnvelope,
    EnvGroupsEnvelope,
    EnvVariable,
    OkEnvelope,
    Paste,
    PasteEnvelope,
    PastePage,
    PasteSummary,
    PasteSummaryPage,
    SettingsEnvelope,
    SettingsInput,
    TrashedEnvelope,
    UpdatePasteInput,
    Usage,
)

DEFAULT_BASE_URL = "https://app.sniptide.com"
DEFAULT_TIMEOUT = 30.0
MAX_RESPONSE_BYTES = 64 * 1024 * 1024
SDK_VERSION = "0.1.1"
DEFAULT_USER_AGENT = f"sniptide-python/{SDK_VERSION}"


class _NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):  # type: ignore[override]
        return None


def _segment(value: str) -> str:
    if not value or value in (".", ".."):
        raise ValueError("Invalid identifier")
    return quote(value, safe="")


def _validate_timeout(value: float) -> float:
    if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value) or value <= 0:
        raise ValueError("timeout must be a positive finite number")
    return float(value)


def _validate_header_value(value: str, label: str) -> str:
    if "\r" in value or "\n" in value:
        raise ValueError(f"{label} must not contain CR or LF characters")
    return value


def _validate_base_url(base_url: str) -> str:
    url = urlsplit(base_url)
    if (
        (
            url.scheme != "https"
            and not (url.scheme == "http" and url.hostname in ("localhost", "127.0.0.1", "::1"))
        )
        or not url.hostname
        or url.username
        or url.password
        or url.query
        or url.fragment
    ):
        raise ValueError(
            "Base URL must use HTTPS (or HTTP on loopback) and have no credentials, query or fragment"
        )
    return urlunsplit((url.scheme, url.netloc, url.path.rstrip("/"), "", ""))


class PastesResource:
    def __init__(self, client: SniptideClient) -> None:
        self._client = client

    def list(
        self,
        *,
        q: Optional[str] = None,
        tag: Optional[Sequence[str]] = None,
        language: Optional[str] = None,
        collection: Optional[str] = None,
        limit: Optional[int] = None,
        cursor: Optional[str] = None,
        timeout: Optional[float] = None,
    ) -> PasteSummaryPage:
        params: Dict[str, Any] = {}
        if q is not None:
            params["q"] = q
        if tag is not None:
            params["tag"] = list(tag)
        if language is not None:
            params["language"] = language
        if collection is not None:
            params["collection"] = collection
        if limit is not None:
            params["limit"] = limit
        if cursor is not None:
            params["cursor"] = cursor
        query = urlencode(params, doseq=True)
        path = "pastes" + ("?" + query if query else "")
        return cast(PasteSummaryPage, self._client._request(path, timeout=timeout))

    def iter(
        self,
        *,
        q: Optional[str] = None,
        tag: Optional[Sequence[str]] = None,
        language: Optional[str] = None,
        collection: Optional[str] = None,
        limit: Optional[int] = None,
        cursor: Optional[str] = None,
        timeout: Optional[float] = None,
    ) -> Iterator[PasteSummary]:
        next_cursor = cursor
        seen_cursors = set()
        while True:
            page = self.list(
                q=q,
                tag=tag,
                language=language,
                collection=collection,
                limit=limit,
                cursor=next_cursor,
                timeout=timeout,
            )
            for paste in page["pastes"]:
                yield paste
            next_cursor = page.get("nextCursor")
            if not next_cursor or next_cursor in seen_cursors:
                break
            seen_cursors.add(next_cursor)

    def get(self, identifier: str, *, timeout: Optional[float] = None) -> PasteEnvelope:
        return cast(
            PasteEnvelope,
            self._client._request("pastes/" + _segment(identifier), timeout=timeout),
        )

    def create(
        self,
        capture: CaptureInput,
        *,
        idempotency_key: Optional[str] = None,
        timeout: Optional[float] = None,
    ) -> PasteEnvelope:
        return cast(
            PasteEnvelope,
            self._client._request(
                "pastes",
                "POST",
                capture,
                idempotency_key=idempotency_key,
                timeout=timeout,
            ),
        )

    def update(
        self,
        identifier: str,
        capture: UpdatePasteInput,
        *,
        timeout: Optional[float] = None,
    ) -> PasteEnvelope:
        return cast(
            PasteEnvelope,
            self._client._request(
                "pastes/" + _segment(identifier),
                "PUT",
                capture,
                timeout=timeout,
            ),
        )

    def update_settings(
        self,
        identifier: str,
        settings: SettingsInput,
        *,
        timeout: Optional[float] = None,
    ) -> SettingsEnvelope:
        return cast(
            SettingsEnvelope,
            self._client._request(
                "pastes/" + _segment(identifier),
                "PATCH",
                settings,
                timeout=timeout,
            ),
        )

    def trash(self, identifier: str, *, timeout: Optional[float] = None) -> TrashedEnvelope:
        return cast(
            TrashedEnvelope,
            self._client._request("pastes/" + _segment(identifier), "DELETE", timeout=timeout),
        )


class CollectionsResource:
    def __init__(self, client: SniptideClient) -> None:
        self._client = client

    def list(self, *, timeout: Optional[float] = None) -> CollectionsEnvelope:
        return cast(CollectionsEnvelope, self._client._request("collections", timeout=timeout))

    def create(
        self,
        name: str,
        *,
        idempotency_key: Optional[str] = None,
        timeout: Optional[float] = None,
    ) -> CollectionEnvelope:
        return cast(
            CollectionEnvelope,
            self._client._request(
                "collections",
                "POST",
                {"name": name},
                idempotency_key=idempotency_key,
                timeout=timeout,
            ),
        )

    def pastes(
        self,
        slug: str,
        *,
        cursor: Optional[str] = None,
        timeout: Optional[float] = None,
    ) -> PastePage:
        suffix = "?" + urlencode({"cursor": cursor}) if cursor is not None else ""
        return cast(
            PastePage,
            self._client._request(
                "collections/" + _segment(slug) + "/pastes" + suffix,
                timeout=timeout,
            ),
        )

    def iter_pastes(
        self,
        slug: str,
        *,
        cursor: Optional[str] = None,
        timeout: Optional[float] = None,
    ) -> Iterator[Paste]:
        next_cursor = cursor
        seen_cursors = set()
        while True:
            page = self.pastes(slug, cursor=next_cursor, timeout=timeout)
            for paste in page["pastes"]:
                yield paste
            next_cursor = page.get("nextCursor")
            if not next_cursor or next_cursor in seen_cursors:
                break
            seen_cursors.add(next_cursor)


class EnvResource:
    def __init__(self, client: SniptideClient) -> None:
        self._client = client

    def list(self, *, timeout: Optional[float] = None) -> EnvGroupsEnvelope:
        return cast(EnvGroupsEnvelope, self._client._request("env", timeout=timeout))

    def get(self, group: str, *, timeout: Optional[float] = None) -> EnvGroupEnvelope:
        return cast(
            EnvGroupEnvelope,
            self._client._request("env/" + _segment(group), timeout=timeout),
        )

    def write(
        self,
        group: str,
        variables: Sequence[EnvVariable],
        *,
        revision: Optional[int] = None,
        timeout: Optional[float] = None,
    ) -> EnvGroupEnvelope:
        body: Dict[str, Any] = {"variables": list(variables)}
        if revision is not None:
            body["revision"] = revision
        return cast(
            EnvGroupEnvelope,
            self._client._request("env/" + _segment(group), "PUT", body, timeout=timeout),
        )

    def delete(self, group: str, *, timeout: Optional[float] = None) -> OkEnvelope:
        return cast(
            OkEnvelope,
            self._client._request("env/" + _segment(group), "DELETE", timeout=timeout),
        )


class SniptideClient:
    """Synchronous client for the Sniptide /api/v1 token API."""

    def __init__(
        self,
        token: str,
        base_url: str = DEFAULT_BASE_URL,
        timeout: Optional[float] = DEFAULT_TIMEOUT,
        max_response_bytes: int = MAX_RESPONSE_BYTES,
        *,
        user_agent: Optional[str] = None,
    ) -> None:
        self._base_url = _validate_base_url(base_url)
        if not token or "\r" in token or "\n" in token:
            raise ValueError("A valid token is required")
        self._timeout: Optional[float] = None if timeout is None else _validate_timeout(timeout)
        if isinstance(max_response_bytes, bool) or not isinstance(max_response_bytes, int) or max_response_bytes <= 0:
            raise ValueError("max_response_bytes must be a positive integer")
        self._max_response_bytes = max_response_bytes
        self._user_agent = _validate_header_value(
            DEFAULT_USER_AGENT if user_agent is None else user_agent,
            "user_agent",
        )
        self._token = token
        self._opener: OpenerDirector = build_opener(_NoRedirect())

        self.pastes = PastesResource(self)
        self.collections = CollectionsResource(self)
        self.env = EnvResource(self)

    def __repr__(self) -> str:
        return f"SniptideClient(base_url={self._base_url!r})"

    def __enter__(self) -> SniptideClient:
        return self

    def __exit__(self, exc_type: Any, exc: Any, tb: Any) -> None:
        return None

    def _request(
        self,
        path: str,
        method: str = "GET",
        body: Any = None,
        idempotency_key: Optional[str] = None,
        timeout: Optional[float] = None,
    ) -> Dict[str, Any]:
        request_timeout: Optional[float] = (
            self._timeout if timeout is None else _validate_timeout(timeout)
        )
        headers: Dict[str, str] = {
            "Authorization": "Bearer " + self._token,
            "Accept": "application/json",
            "User-Agent": self._user_agent,
        }
        data: Optional[bytes] = None
        if body is not None:
            data = json.dumps(body).encode("utf-8")
            headers["Content-Type"] = "application/json"
        if idempotency_key is not None:
            headers["Idempotency-Key"] = _validate_header_value(idempotency_key, "idempotency_key")
        request = Request(
            self._base_url + "/api/v1/" + path,
            data=data,
            headers=headers,
            method=method,
        )
        try:
            if request_timeout is None:
                response = self._opener.open(request)
            else:
                response = self._opener.open(request, timeout=request_timeout)
        except HTTPError as error:
            response = error
        except (socket.timeout, TimeoutError) as error:
            raise SniptideError("Request timed out", code="timeout") from error
        except URLError as error:
            if isinstance(error.reason, (socket.timeout, TimeoutError)):
                raise SniptideError("Request timed out", code="timeout") from error
            raise SniptideError("Cannot reach Sniptide", code="network_error") from error
        except OSError as error:
            raise SniptideError("Cannot reach Sniptide", code="network_error") from error

        with response:
            status = response.status
            retry_after = response.headers.get("Retry-After")
            if 300 <= status < 400:
                raise SniptideError(
                    "Sniptide redirected the request",
                    status,
                    "redirect",
                    retry_after,
                )
            try:
                raw = response.read(self._max_response_bytes + 1)
                if len(raw) > self._max_response_bytes:
                    raise ValueError("Response too large")
                value = json.loads(raw)
                if not isinstance(value, dict):
                    raise ValueError("Expected an object")
            except (socket.timeout, TimeoutError) as error:
                raise SniptideError("Request timed out", code="timeout") from error
            except (OSError, IncompleteRead) as error:
                raise SniptideError("Cannot reach Sniptide", code="network_error") from error
            except (ValueError, UnicodeError) as error:
                raise SniptideError(
                    "Sniptide returned an invalid or oversized response",
                    status,
                    "invalid_response",
                    retry_after,
                ) from error
            if status >= 400:
                resolution = value.get("resolution")
                raise SniptideError(
                    value.get("message", f"HTTP {status}"),
                    status,
                    value.get("code"),
                    retry_after,
                    resolution if isinstance(resolution, str) else None,
                )
            return value

    def me(self, *, timeout: Optional[float] = None) -> Account:
        return cast(Account, self._request("me", timeout=timeout))

    def usage(self, *, timeout: Optional[float] = None) -> Usage:
        return cast(Usage, self._request("usage", timeout=timeout))

    def batch(
        self,
        operations: Sequence[BatchOperation],
        *,
        timeout: Optional[float] = None,
    ) -> BatchResponse:
        return cast(
            BatchResponse,
            self._request("batch", "POST", {"operations": list(operations)}, timeout=timeout),
        )

    # Backwards-compatible flat methods (prefer resource namespaces above).

    def list_pastes(self, **options: Any) -> PasteSummaryPage:
        """Alias for ``client.pastes.list(...)``."""
        timeout = options.pop("timeout", None)
        query = urlencode({k: v for k, v in options.items() if v is not None}, doseq=True)
        return cast(
            PasteSummaryPage,
            self._request("pastes" + ("?" + query if query else ""), timeout=timeout),
        )

    def read_paste(self, identifier: str) -> PasteEnvelope:
        """Alias for ``client.pastes.get(identifier)``."""
        return self.pastes.get(identifier)

    def create_paste(
        self,
        capture: CaptureInput,
        idempotency_key: Optional[str] = None,
    ) -> PasteEnvelope:
        """Alias for ``client.pastes.create(capture, idempotency_key=...)``."""
        return self.pastes.create(capture, idempotency_key=idempotency_key)

    def update_paste(self, identifier: str, capture: UpdatePasteInput) -> PasteEnvelope:
        """Alias for ``client.pastes.update(identifier, capture)``."""
        return self.pastes.update(identifier, capture)

    def update_settings(self, identifier: str, settings: SettingsInput) -> SettingsEnvelope:
        """Alias for ``client.pastes.update_settings(identifier, settings)``."""
        return self.pastes.update_settings(identifier, settings)

    def trash_paste(self, identifier: str) -> TrashedEnvelope:
        """Alias for ``client.pastes.trash(identifier)``."""
        return self.pastes.trash(identifier)

    def list_env_groups(self) -> EnvGroupsEnvelope:
        """Alias for ``client.env.list()``."""
        return self.env.list()

    def read_env_group(self, group: str) -> EnvGroupEnvelope:
        """Alias for ``client.env.get(group)``."""
        return self.env.get(group)

    def write_env_group(
        self,
        group: str,
        variables: Sequence[EnvVariable],
        revision: Optional[int] = None,
    ) -> EnvGroupEnvelope:
        """Alias for ``client.env.write(group, variables, revision=...)``."""
        return self.env.write(group, variables, revision=revision)

    def delete_env_group(self, group: str) -> OkEnvelope:
        """Alias for ``client.env.delete(group)``."""
        return self.env.delete(group)

    def list_collections(self) -> CollectionsEnvelope:
        """Alias for ``client.collections.list()``."""
        return self.collections.list()

    def create_collection(
        self,
        name: str,
        idempotency_key: Optional[str] = None,
    ) -> CollectionEnvelope:
        """Alias for ``client.collections.create(name, idempotency_key=...)``."""
        return self.collections.create(name, idempotency_key=idempotency_key)

    def collection_pastes(self, slug: str, cursor: Optional[str] = None) -> PastePage:
        """Alias for ``client.collections.pastes(slug, cursor=...)``."""
        return self.collections.pastes(slug, cursor=cursor)
