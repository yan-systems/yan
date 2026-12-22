"""Shared GitHub GET retry policy for the two README jobs."""

import http.client
import json
import re
import sys
import time
import urllib.error
import urllib.request

RETRY_WAIT_CAP = 120
SECONDARY_WAIT = 60
REQUEST_TIMEOUT = 30


def describe(error):
    """A broken diagnostic body must not hide the real status and headers."""
    headers = error.headers or {}
    note = ""
    try:
        raw = error.read()
    except http.client.IncompleteRead as exc:
        raw = exc.partial
        note = " [error body truncated]"
    except (OSError, http.client.HTTPException):
        raw = b""
        note = " [error body unavailable]"
    body = raw.decode("utf-8", "replace")
    try:
        payload = json.loads(body)
    except ValueError:
        payload = None
    message = payload.get("message", "") if isinstance(payload, dict) else ""
    documentation = payload.get("documentation_url", "") if isinstance(payload, dict) else ""
    message = message if isinstance(message, str) else ""
    documentation = documentation if isinstance(documentation, str) else ""
    explanation = message or body
    # A permission denial also returns 403. Require an explicit rate-limit
    # indication (or a limiting header), never wait based on status alone.
    rate_limited = bool(
        re.search(r"\brate[ _-]*limit\b|\babuse detection\b", explanation, re.I)
        or (documentation.startswith("https://docs.github.com/")
            and ("/rate-limits-for-the-rest-api" in documentation
                 or documentation.endswith("#rate-limit-errors")))
    )
    detail = " ".join(explanation.split())[:200]
    fields = " ".join(f"{name}={headers.get(name)!r}"
                      for name in ("retry-after", "x-ratelimit-remaining", "x-ratelimit-reset"))
    return f"HTTP {error.code} {error.url}: {detail}{note} ({fields})", rate_limited


def retry_wait(error, attempt, rate_limited):
    """Seconds until all reported restrictions permit a retry, or None."""
    code = error.code
    if code not in (403, 429) and not 500 <= code < 600:
        return None
    headers = error.headers or {}

    def seconds(name):
        value = (headers.get(name) or "").strip()
        if not re.fullmatch(r"[0-9]+", value):
            return None
        try:
            return int(value)
        except ValueError:
            return None

    wait = seconds("retry-after")
    primary_exhausted = (headers.get("x-ratelimit-remaining") or "").strip() == "0"
    if code == 403 and wait is None and not (primary_exhausted or rate_limited):
        return None

    # https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api#exceeding-the-rate-limit
    # A Retry-After value cannot lift an exhausted primary budget.
    if primary_exhausted:
        reset = seconds("x-ratelimit-reset")
        if reset is not None:
            wait = max(wait or 0, max(0, reset - int(time.time())) + 1)
    if wait is None:
        wait = min((SECONDARY_WAIT if code in (403, 429) else 1) * 2 ** attempt,
                   RETRY_WAIT_CAP)
    return wait if wait <= RETRY_WAIT_CAP else None


def request_json(url, token, *, attempts, deadline=None, timeout=REQUEST_TIMEOUT):
    """One read-only JSON request with shared status/transport retry semantics.

    A job may use fewer attempts or an absolute deadline. A retry that cannot
    fit that deadline is abandoned, not made earlier than the server allows.
    """
    for attempt in range(attempts):
        left = None if deadline is None else deadline - time.time()
        if left is not None and left <= 0:
            print(f"fetch budget spent before asking for {url}", file=sys.stderr)
            raise TimeoutError(f"fetch budget spent before {url}")
        request = urllib.request.Request(url, headers={
            "Authorization": "Bearer " + token,
            "Accept": "application/vnd.github+json",
            "X-GitHub-Api-Version": "2022-11-28",
        })
        try:
            with urllib.request.urlopen(request, timeout=timeout if left is None else min(timeout, left)) as response:
                return json.load(response)
        except (urllib.error.URLError, TimeoutError, ConnectionError, http.client.HTTPException) as error:
            if isinstance(error, urllib.error.HTTPError):
                note, rate_limited = describe(error)
                wait = retry_wait(error, attempt, rate_limited)
            else:
                # Transport failures have no status or rate limit headers.
                note = f"request failed: {error}"
                wait = min(2 ** attempt, RETRY_WAIT_CAP)
            if attempt + 1 >= attempts:
                wait = None
            if wait is not None and deadline is not None and time.time() + wait >= deadline:
                print(f"{note}; retry in {wait}s would overrun the fetch budget", file=sys.stderr)
                raise
            if wait is None:
                print(note, file=sys.stderr)
                raise
            print(f"{note}; retrying in {wait}s", file=sys.stderr)
            time.sleep(wait)
