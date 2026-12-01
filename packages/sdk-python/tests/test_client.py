import json
import math
import socket
import unittest
from datetime import datetime, timedelta, timezone
from email.utils import format_datetime
from http.client import IncompleteRead
from unittest.mock import MagicMock
from urllib.error import URLError

from sniptide import SDK_VERSION, SniptideClient, SniptideError, parse_retry_after


def _mock_response(payload, status=200, headers=None):
    response = MagicMock()
    response.__enter__.return_value = response
    response.status = status
    response.headers = headers or {}
    if isinstance(payload, bytes):
        response.read.return_value = payload
    else:
        response.read.return_value = json.dumps(payload).encode("utf-8")
    return response


class ContractTest(unittest.TestCase):
    def test_all_resource_and_flat_methods(self):
        client = SniptideClient("token")
        client._opener = MagicMock()
        capture = {"title": "a", "files": [{"name": "a", "content": "b"}]}
        variables = [{"name": "SECRET", "value": "value"}]
        batch_ops = [
            {"operation": "create_collection", "key": "k1", "body": {"name": "Imported"}},
            {"operation": "create_paste", "key": "k2", "body": capture},
        ]
        cases = [
            (lambda: client.me(), "GET", "me", None, {"user": {"id": "1"}, "scopes": []}, None, 200),
            (lambda: client.usage(), "GET", "usage", None, {"storageBytes": 0, "apiRequests": []}, None, 200),
            (
                lambda: client.batch(batch_ops),
                "POST",
                "batch",
                {"operations": batch_ops},
                {"results": [{"index": 0, "key": "k1", "status": 201, "body": {"collection": {"slug": "imported"}}}]},
                None,
                207,
            ),
            (lambda: client.pastes.list(limit=1), "GET", "pastes?limit=1", None, {"pastes": [], "nextCursor": None}, None, 200),
            (lambda: client.list_pastes(limit=1), "GET", "pastes?limit=1", None, {"pastes": [], "nextCursor": None}, None, 200),
            (lambda: client.pastes.get("a/b"), "GET", "pastes/a%2Fb", None, {"paste": {"id": "1"}}, None, 200),
            (lambda: client.read_paste("a/b"), "GET", "pastes/a%2Fb", None, {"paste": {"id": "1"}}, None, 200),
            (lambda: client.pastes.create(capture, idempotency_key="key"), "POST", "pastes", capture, {"paste": {"id": "1"}}, "key", 201),
            (lambda: client.create_paste(capture, "key"), "POST", "pastes", capture, {"paste": {"id": "1"}}, "key", 201),
            (lambda: client.pastes.update("a", capture), "PUT", "pastes/a", capture, {"paste": {"id": "1"}}, None, 200),
            (lambda: client.update_paste("a", capture), "PUT", "pastes/a", capture, {"paste": {"id": "1"}}, None, 200),
            (lambda: client.pastes.update_settings("a", {"visibility": "private"}), "PATCH", "pastes/a", {"visibility": "private"}, {"paste": {}, "settings": {}}, None, 200),
            (lambda: client.update_settings("a", {"visibility": "private"}), "PATCH", "pastes/a", {"visibility": "private"}, {"paste": {}, "settings": {}}, None, 200),
            (lambda: client.pastes.trash("a"), "DELETE", "pastes/a", None, {"trashed": {"id": "1", "slug": "a"}}, None, 200),
            (lambda: client.trash_paste("a"), "DELETE", "pastes/a", None, {"trashed": {"id": "1", "slug": "a"}}, None, 200),
            (lambda: client.collections.list(), "GET", "collections", None, {"collections": []}, None, 200),
            (lambda: client.list_collections(), "GET", "collections", None, {"collections": []}, None, 200),
            (lambda: client.collections.create("a", idempotency_key="key"), "POST", "collections", {"name": "a"}, {"collection": {"slug": "a", "name": "a", "pasteCount": 0}}, "key", 201),
            (lambda: client.create_collection("a", "key"), "POST", "collections", {"name": "a"}, {"collection": {"slug": "a", "name": "a", "pasteCount": 0}}, "key", 201),
            (lambda: client.collections.pastes("a", cursor="next +"), "GET", "collections/a/pastes?cursor=next+%2B", None, {"pastes": [], "nextCursor": None}, None, 200),
            (lambda: client.collection_pastes("a", "next +"), "GET", "collections/a/pastes?cursor=next+%2B", None, {"pastes": [], "nextCursor": None}, None, 200),
            (lambda: client.env.list(), "GET", "env", None, {"groups": [{"slug": "a", "variables": 1, "createdAt": "now", "updatedAt": "now"}]}, None, 200),
            (lambda: client.list_env_groups(), "GET", "env", None, {"groups": [{"slug": "a", "variables": 1, "createdAt": "now", "updatedAt": "now"}]}, None, 200),
            (lambda: client.env.get("a"), "GET", "env/a", None, {"group": {"slug": "a", "updatedAt": "now", "revision": 1, "variables": variables}}, None, 200),
            (lambda: client.read_env_group("a"), "GET", "env/a", None, {"group": {"slug": "a", "updatedAt": "now", "revision": 1, "variables": variables}}, None, 200),
            (lambda: client.env.write("a", variables, revision=1), "PUT", "env/a", {"variables": variables, "revision": 1}, {"group": {"slug": "a", "updatedAt": "now", "revision": 2, "variables": variables}}, None, 200),
            (lambda: client.write_env_group("a", variables), "PUT", "env/a", {"variables": variables}, {"group": {"slug": "a", "updatedAt": "now", "revision": 2, "variables": variables}}, None, 200),
            (lambda: client.env.delete("a"), "DELETE", "env/a", None, {"ok": True}, None, 200),
            (lambda: client.delete_env_group("a"), "DELETE", "env/a", None, {"ok": True}, None, 200),
        ]
        for call, method, path, body, envelope, key, status in cases:
            with self.subTest(path=path, method=method):
                client._opener.open.return_value = _mock_response(envelope, status=status)
                self.assertEqual(call(), envelope)
                req = client._opener.open.call_args.args[0]
                self.assertEqual(req.get_header("Authorization"), "Bearer token")
                self.assertEqual(req.get_header("User-agent"), f"sniptide-python/{SDK_VERSION}")
                self.assertEqual(
                    (
                        req.full_url,
                        req.method,
                        json.loads(req.data) if req.data else None,
                        req.get_header("Idempotency-key"),
                    ),
                    ("https://app.sniptide.com/api/v1/" + path, method, body, key),
                )

    def test_iterators_walk_pages_and_guard_stuck_cursor(self):
        client = SniptideClient("token", base_url="https://example.com/prefix")
        client._opener = MagicMock()
        client._opener.open.side_effect = [
            _mock_response({"pastes": [{"id": "1"}, {"id": "2"}], "nextCursor": "c2"}),
            _mock_response({"pastes": [{"id": "3"}], "nextCursor": None}),
            _mock_response({"pastes": [{"id": "p1"}], "nextCursor": "loop"}),
            _mock_response({"pastes": [{"id": "p2"}], "nextCursor": "loop"}),
        ]

        paste_ids = [p["id"] for p in client.pastes.iter(q="retry", tag=["http"], limit=2)]
        self.assertEqual(paste_ids, ["1", "2", "3"])

        col_ids = [p["id"] for p in client.collections.iter_pastes("ui")]
        self.assertEqual(col_ids, ["p1", "p2"])

        urls = [call.args[0].full_url for call in client._opener.open.call_args_list]
        self.assertEqual(
            urls,
            [
                "https://example.com/prefix/api/v1/pastes?q=retry&tag=http&limit=2",
                "https://example.com/prefix/api/v1/pastes?q=retry&tag=http&limit=2&cursor=c2",
                "https://example.com/prefix/api/v1/collections/ui/pastes",
                "https://example.com/prefix/api/v1/collections/ui/pastes?cursor=loop",
            ],
        )

    def test_errors_redirects_timeouts_and_limits(self):
        client = SniptideClient("token", max_response_bytes=5)
        client._opener = MagicMock()

        # Timeout on open (both socket.timeout and URLError wrapping socket.timeout)
        for err in (socket.timeout(), TimeoutError(), URLError(socket.timeout())):
            client._opener.open.side_effect = err
            with self.assertRaises(SniptideError) as caught:
                client.me()
            self.assertEqual(caught.exception.code, "timeout")

        # Network error on open
        client._opener.open.side_effect = URLError("connection refused")
        with self.assertRaises(SniptideError) as caught:
            client.me()
        self.assertEqual(caught.exception.code, "network_error")

        # Read errors
        client._opener.open.side_effect = None
        response = _mock_response({})
        client._opener.open.return_value = response
        for error, expected_code in (
            (TimeoutError(), "timeout"),
            (socket.timeout(), "timeout"),
            (OSError(), "network_error"),
            (IncompleteRead(b"a"), "network_error"),
        ):
            response.read.side_effect = error
            with self.assertRaises(SniptideError) as caught:
                client.me()
            self.assertEqual(caught.exception.code, expected_code)

        # Oversized response
        response.read.side_effect = None
        response.read.return_value = b'{"a":1}'
        with self.assertRaises(SniptideError) as caught:
            client.me()
        self.assertEqual(caught.exception.code, "invalid_response")

        # Redirect
        client_ok = SniptideClient("token")
        client_ok._opener = MagicMock()
        client_ok._opener.open.return_value = _mock_response({}, status=302)
        with self.assertRaises(SniptideError) as caught:
            client_ok.me()
        self.assertEqual((caught.exception.status, caught.exception.code), (302, "redirect"))

        # API error with resolution and Retry-After
        client_ok._opener.open.return_value = _mock_response(
            {
                "message": "Slow down",
                "code": "too_many_requests",
                "resolution": "Wait for the Retry-After interval.",
            },
            status=429,
            headers={"Retry-After": "12"},
        )
        with self.assertRaises(SniptideError) as caught:
            client_ok.me()
        self.assertEqual(caught.exception.status, 429)
        self.assertEqual(caught.exception.code, "too_many_requests")
        self.assertEqual(caught.exception.retry_after, "12")
        self.assertEqual(caught.exception.retry_after_seconds, 12)
        self.assertEqual(caught.exception.resolution, "Wait for the Retry-After interval.")
        self.assertIn("status=429", repr(caught.exception))
        self.assertIn("code='too_many_requests'", repr(caught.exception))

    def test_validation_context_manager_and_repr(self):
        for value in (0, -1, True, 1.5):
            with self.assertRaises(ValueError):
                SniptideClient("token", max_response_bytes=value)
        for bad_timeout in (0, -5, True, math.nan, math.inf):
            with self.assertRaises(ValueError):
                SniptideClient("token", timeout=bad_timeout)
        with self.assertRaises(ValueError):
            SniptideClient("token", base_url="http://example.com")
        with self.assertRaises(ValueError):
            SniptideClient("bad\ntoken")
        with self.assertRaises(ValueError):
            SniptideClient("token", user_agent="bad\ragent")

        with SniptideClient("secret-token", base_url="http://localhost:3000/") as client:
            self.assertNotIn("secret-token", repr(client))
            self.assertEqual(repr(client), "SniptideClient(base_url='http://localhost:3000')")
            with self.assertRaises(ValueError):
                client.pastes.get("..")
            with self.assertRaises(ValueError):
                client.pastes.create({"title": "a", "files": []}, idempotency_key="bad\nkey")

    def test_parse_retry_after(self):
        self.assertEqual(parse_retry_after("42"), 42)
        self.assertEqual(parse_retry_after("0"), 0)
        self.assertIsNone(parse_retry_after(None))
        self.assertIsNone(parse_retry_after("invalid"))
        future = format_datetime(datetime.now(timezone.utc) + timedelta(seconds=5), usegmt=True)
        parsed = parse_retry_after(future)
        self.assertIsNotNone(parsed)
        self.assertGreaterEqual(parsed, 3)
        self.assertLessEqual(parsed, 6)
