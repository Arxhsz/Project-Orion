"""Shared bounded JSON reads and provider cooldown tracking."""
from email.utils import parsedate_to_datetime
import json
import threading
import time
from urllib.error import HTTPError
from urllib.parse import urlsplit

_COOLDOWNS = {}
_LOCK = threading.Lock()


def read_provider_json(request, *, timeout, max_bytes, open_url):
    host = urlsplit(request.full_url).hostname
    with _LOCK:
        if _COOLDOWNS.get(host, 0) > time.monotonic():
            raise OSError("Provider rate-limit cooldown")
    try:
        with open_url(request, timeout=timeout) as response:
            raw = response.read(max_bytes + 1)
    except HTTPError as error:
        if error.code == 429:
            retry_after = error.headers.get("Retry-After") if error.headers else None
            delay = 60
            if retry_after:
                try:
                    delay = int(retry_after)
                except ValueError:
                    try:
                        delay = parsedate_to_datetime(retry_after).timestamp() - time.time()
                    except (ValueError, TypeError, OverflowError):
                        pass
            with _LOCK:
                _COOLDOWNS[host] = max(_COOLDOWNS.get(host, 0), time.monotonic() + max(5, min(300, delay)))
        error.close()
        raise
    if len(raw) > max_bytes:
        raise ValueError("Provider JSON exceeds size limit")
    return json.loads(raw)
