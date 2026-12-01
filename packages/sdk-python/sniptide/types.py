"""Typed dictionary models for the Sniptide token API."""

from __future__ import annotations

from typing import Any, Dict, List, Literal, Optional, Sequence, TypedDict, Union

Visibility = Literal["public", "unlisted", "private"]
Expiry = Literal["1h", "1d", "1w", "1m", "1y", "never"]
SniptideErrorCode = Literal[
    "bad_request",
    "unauthorized",
    "forbidden",
    "not_found",
    "conflict",
    "precondition_failed",
    "payload_too_large",
    "unprocessable_entity",
    "too_many_requests",
    "service_unavailable",
    "internal_error",
    "network_error",
    "timeout",
    "redirect",
    "invalid_response",
]


class LineRange(TypedDict):
    start: int
    end: int


class Source(TypedDict):
    repository: Optional[str]
    commit: Optional[str]
    dirty: bool


class _CodeFileRequired(TypedDict):
    name: str
    content: str
    language: str


class CodeFile(_CodeFileRequired, total=False):
    lines: LineRange


class _CodeFileInputRequired(TypedDict):
    name: str
    content: str


class CodeFileInput(_CodeFileInputRequired, total=False):
    lines: LineRange


class _CaptureInputRequired(TypedDict):
    title: str
    files: Sequence[CodeFileInput]


class CaptureInput(_CaptureInputRequired, total=False):
    description: str
    visibility: Visibility
    collection: Optional[str]
    tags: Sequence[str]
    source: Optional[Source]


class UpdatePasteInput(TypedDict):
    title: str
    files: Sequence[CodeFileInput]


class Paste(TypedDict):
    id: str
    slug: str
    url: str
    title: str
    description: str
    visibility: Visibility
    collection: Optional[str]
    tags: List[str]
    source: Optional[Source]
    files: List[CodeFile]
    createdAt: str
    updatedAt: str
    expiresAt: Optional[str]


class PasteSummary(TypedDict):
    id: str
    slug: str
    url: str
    title: str
    description: str
    visibility: Visibility
    collection: Optional[str]
    tags: List[str]
    source: Optional[Source]
    createdAt: str
    updatedAt: str
    expiresAt: Optional[str]
    languages: List[str]
    bytes: int


class PasteWithoutFiles(TypedDict):
    id: str
    slug: str
    url: str
    title: str
    description: str
    visibility: Visibility
    collection: Optional[str]
    tags: List[str]
    source: Optional[Source]
    createdAt: str
    updatedAt: str
    expiresAt: Optional[str]


class PastePage(TypedDict):
    pastes: List[Paste]
    nextCursor: Optional[str]


class PasteSummaryPage(TypedDict):
    pastes: List[PasteSummary]
    nextCursor: Optional[str]


class PasteEnvelope(TypedDict):
    paste: Paste


class SettingsInput(TypedDict, total=False):
    visibility: Visibility
    expiry: Expiry
    password: Optional[str]
    burnAfterRead: bool


class Settings(TypedDict):
    visibility: Visibility
    expiresAt: Optional[str]
    passwordProtected: bool
    burnAfterRead: bool


class SettingsEnvelope(TypedDict):
    paste: PasteWithoutFiles
    settings: Settings


class TrashedPaste(TypedDict):
    id: str
    slug: str


class TrashedEnvelope(TypedDict):
    trashed: TrashedPaste


class Collection(TypedDict):
    slug: str
    name: str
    pasteCount: int


class CollectionEnvelope(TypedDict):
    collection: Collection


class CollectionsEnvelope(TypedDict):
    collections: List[Collection]


class User(TypedDict):
    id: str
    name: str
    username: Optional[str]


class Account(TypedDict):
    user: User
    scopes: List[str]


class ApiRequestUsage(TypedDict):
    tokenId: str
    day: int
    requests: int


class Usage(TypedDict):
    storageBytes: int
    pasteCount: int
    fileCount: int
    collectionCount: int
    reconciledAt: str
    apiRequests: List[ApiRequestUsage]


class EnvVariable(TypedDict):
    name: str
    value: str


class EnvGroup(TypedDict):
    slug: str
    updatedAt: str
    revision: int
    variables: List[EnvVariable]


class EnvGroupSummary(TypedDict):
    slug: str
    variables: int
    createdAt: str
    updatedAt: str


class EnvGroupEnvelope(TypedDict):
    group: EnvGroup


class EnvGroupsEnvelope(TypedDict):
    groups: List[EnvGroupSummary]


class OkEnvelope(TypedDict):
    ok: Literal[True]


class BatchCreatePasteOperation(TypedDict):
    operation: Literal["create_paste"]
    key: str
    body: CaptureInput


class BatchCreateCollectionOperation(TypedDict):
    operation: Literal["create_collection"]
    key: str
    body: Dict[str, str]


BatchOperation = Union[BatchCreatePasteOperation, BatchCreateCollectionOperation]


class _BatchResultItemRequired(TypedDict):
    index: int
    key: str
    status: int
    body: Dict[str, Any]


class BatchResultItem(_BatchResultItemRequired, total=False):
    retryAfterSeconds: int


class BatchResponse(TypedDict):
    results: List[BatchResultItem]
