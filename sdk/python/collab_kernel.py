"""Minimal Python client for collab-kernel HTTP API (stdlib only).

Security: only http/https, host must be in an explicit allowlist (default: local loopback
for the local kernel), no credentials in URL, no redirects (http.client does not follow).
"""
import http.client
import json
from urllib.parse import urlencode, urlparse


class CollabKernel:
    def __init__(self, base="http://127.0.0.1:4321", token=None, timeout=30, allowed_hosts=("127.0.0.1", "localhost")):
        self.allowed_hosts = tuple(allowed_hosts)
        self.base = self._validate_base(base)
        self.token = token
        self.timeout = timeout

    def _validate_base(self, base):
        u = urlparse(base)
        if u.scheme not in ("http", "https"):
            raise ValueError("only http/https allowed")
        if u.username or u.password:
            raise ValueError("credentials in URL are not allowed")
        if not u.hostname or u.hostname not in self.allowed_hosts:
            raise ValueError("host not in allowlist: %r" % (u.hostname,))
        if u.query or u.fragment:
            raise ValueError("base URL must not contain query/fragment")
        return u

    def _req(self, method, path, body=None, auth=True):
        data = None if body is None else json.dumps(body).encode("utf-8")
        headers = {}
        if data is not None:
            headers["Content-Type"] = "application/json"
        if auth and self.token:
            headers["Authorization"] = "Bearer " + self.token
        conn_cls = http.client.HTTPSConnection if self.base.scheme == "https" else http.client.HTTPConnection
        conn = conn_cls(self.base.hostname, self.base.port or (443 if self.base.scheme == "https" else 80), timeout=self.timeout)
        try:
            conn.request(method, self.base.path.rstrip('/') + path, body=data, headers=headers)
            resp = conn.getresponse()
            raw = resp.read().decode("utf-8")
            try:
                return json.loads(raw)
            except Exception:
                return {"ok": False, "error": "HTTP %s" % resp.status}
        finally:
            conn.close()

    def healthz(self):
        return self._req("GET", "/healthz", auth=False)

    def state(self, tenant="default"):
        return self._req("GET", "/state?" + urlencode({"tenant": tenant}))

    def tasks(self, tenant="default", status=None):
        params = {"tenant": tenant}
        if status:
            params["status"] = status
        return self._req("GET", "/tasks?" + urlencode(params))

    def query(self, tenant="default", limit=20, kind=None):
        params = {"tenant": tenant, "limit": limit}
        if kind:
            params["kind"] = kind
        return self._req("GET", "/events?" + urlencode(params))

    def append(self, kind, payload, tenant="default"):
        return self._req("POST", "/events", {"kind": kind, "payload": payload, "tenant": tenant})

    def gateway_chat(self, model, messages, max_tokens=256):
        return self._req("POST", "/gateway/chat", {"model": model, "messages": messages, "max_tokens": max_tokens})
