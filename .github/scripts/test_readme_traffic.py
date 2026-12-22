import email.message
import http.client
import io
import json
import os
import pathlib
import tempfile
import time
import unittest
import urllib.error
from unittest.mock import patch
import xml.etree.ElementTree as ET

import readme_traffic as traffic
import readme_github_api as github_api


def day(date, count):
    return {"timestamp": date + "T00:00:00Z", "count": count}


def http_error(code=403, body='{"message": "Forbidden"}', headers=None):
    message = email.message.Message()
    for name, value in (headers or {}).items():
        message[name] = str(value)
    return urllib.error.HTTPError(
        "https://api.github.com/repos/owner/repo/traffic/clones?per=day",
        code,
        "Forbidden",
        message,
        io.BytesIO(body.encode("utf-8")),
    )


class TrafficTests(unittest.TestCase):
    def test_seed_and_overlap(self):
        payload = {"clones": [day("2026-11-30", 5427), day("2026-12-01", 100)]}
        days = traffic.merge_days({}, payload)
        self.assertEqual(days, {"2026-12-01": 100})
        self.assertEqual(traffic.total_clones(days), 17039)
        self.assertEqual(traffic.merge_days(days, payload), days)

    def test_refresh_revises_daily_counts_and_retains_history(self):
        days = {"2026-12-01": 100, "2026-12-02": 200}
        result = traffic.merge_days(days, {"clones": [day("2026-12-02", 220),
                                                      day("2026-12-03", 150)]})
        self.assertEqual(result, {"2026-12-01": 100, "2026-12-02": 220,
                                  "2026-12-03": 150})
        self.assertEqual(traffic.merge_days(result, {"clones": []}), result)

    def test_invalid_count_and_badge(self):
        with self.assertRaises(ValueError):
            traffic.merge_days({}, {"clones": [day("2026-12-01", -1)]})
        badge = traffic.render_badge({}, 192)
        ET.fromstring(badge)
        self.assertIn("17,131", badge)
        self.assertIn("downloads + clones", badge)


    def test_release_downloads_paginate_and_exclude_drafts(self):
        release = {"draft": False, "assets": [{"download_count": 2}]}
        draft = {"draft": True, "assets": [{"download_count": 500}]}
        with patch.object(traffic, "fetch_json",
                          side_effect=[[release] * 100, [release, draft]]) as api:
            self.assertEqual(traffic.fetch_downloads("owner/repo", "token"), 202)
            self.assertEqual(api.call_count, 2)
            self.assertIn("page=2", api.call_args.args[1])


class FetchRetryTests(unittest.TestCase):
    def call_fetch(self, *responses, deadline=None):
        calls = []

        def urlopen(request, timeout):
            calls.append(request.full_url)
            item = responses[len(calls) - 1]
            if isinstance(item, Exception):
                raise item
            return io.BytesIO(item.encode("utf-8"))

        with patch.object(github_api.urllib.request, "urlopen", side_effect=urlopen), \
                patch.object(traffic.time, "sleep") as sleep, \
                patch.object(github_api.sys, "stderr", new=io.StringIO()) as log:
            try:
                outcome = traffic.fetch_json("owner/repo", "traffic/clones?per=day", "token", deadline)
            except Exception as error:
                outcome = error
        return outcome, calls, sleep, log.getvalue()

    def test_retries_a_rate_limited_fetch(self):
        outcome, calls, sleep, log = self.call_fetch(
            http_error(403, '{"message": "You have exceeded a secondary rate limit"}',
                       {"retry-after": "3", "x-ratelimit-remaining": "42"}),
            '{"clones": []}')
        self.assertEqual(outcome, {"clones": []})
        self.assertEqual(calls, ["https://api.github.com/repos/owner/repo/traffic/clones?per=day"] * 2)
        sleep.assert_called_once_with(3)
        self.assertIn("secondary rate limit", log)
        self.assertIn("retry-after='3'", log)

    def test_malformed_error_message_cannot_mask_rate_status(self):
        for body in ('{"message": 42}', '{"message": ["oops"]}', '[]', 'not json'):
            outcome, calls, sleep, _ = self.call_fetch(http_error(429, body, {"retry-after": "3"}), '{"clones": []}')
            self.assertEqual(outcome, {"clones": []})
            self.assertEqual(len(calls), 2)
            sleep.assert_called_once_with(3)

    def test_both_rate_headers_must_be_satisfied(self):
        for after, reset, expected in ((3, 30, 31), (50, 30, 50)):
            with patch.object(github_api.time, "time", return_value=1000):
                outcome, calls, sleep, _ = self.call_fetch(
                    http_error(403, headers={"retry-after": str(after), "x-ratelimit-remaining": "0",
                                             "x-ratelimit-reset": str(1000 + reset)}),
                    '{"clones": []}')
            self.assertEqual(outcome, {"clones": []})
            self.assertEqual(len(calls), 2)
            sleep.assert_called_once_with(expected)

    def test_truncated_error_body_keeps_retry_status_and_headers(self):
        error = http_error(429, headers={"retry-after": "3"})
        with patch.object(error, "read", side_effect=http.client.IncompleteRead(b"partial")):
            outcome, calls, sleep, log = self.call_fetch(error, '{"clones": []}')
        self.assertEqual(outcome, {"clones": []})
        self.assertEqual(len(calls), 2)
        sleep.assert_called_once_with(3)
        self.assertIn("HTTP 429", log)

    def test_unreadable_client_error_body_stays_terminal(self):
        error = http_error(404)
        with patch.object(error, "read", side_effect=TimeoutError("body read")):
            outcome, calls, sleep, log = self.call_fetch(error)
        self.assertIs(outcome, error)
        self.assertEqual(len(calls), 1)
        sleep.assert_not_called()
        self.assertIn("HTTP 404", log)

    def test_waits_for_a_short_primary_limit_reset(self):
        reset = int(time.time()) + 5
        outcome, calls, sleep, _ = self.call_fetch(
            http_error(403, '{"message": "API rate limit exceeded"}',
                       {"x-ratelimit-remaining": "0", "x-ratelimit-reset": reset}),
            '{"clones": []}')
        self.assertEqual(outcome, {"clones": []})
        wait = sleep.call_args.args[0]
        self.assertGreaterEqual(wait, 5)
        self.assertLessEqual(wait, 7)

    def test_permission_denial_is_terminal(self):
        outcome, calls, sleep, log = self.call_fetch(http_error(403))
        self.assertIsInstance(outcome, urllib.error.HTTPError)
        self.assertEqual(len(calls), 1)
        sleep.assert_not_called()
        self.assertIn("Forbidden", log)

    def test_bare_rate_limit_is_paced_or_abandoned_by_budget(self):
        response = '{"clones": []}'
        outcome, calls, sleep, log = self.call_fetch(http_error(429), response,
                                                     deadline=time.time() + 150)
        self.assertEqual(outcome, {"clones": []})
        self.assertEqual(len(calls), 2)
        sleep.assert_called_once_with(github_api.SECONDARY_WAIT)
        outcome, calls, sleep, log = self.call_fetch(http_error(429), response,
                                                     deadline=time.time() + 30)
        self.assertIsInstance(outcome, urllib.error.HTTPError)
        self.assertEqual(len(calls), 1)
        sleep.assert_not_called()
        self.assertIn("overrun the fetch budget", log)

    def test_reports_an_unretryable_client_error_immediately(self):
        outcome, calls, sleep, log = self.call_fetch(
            http_error(404, '{"message": "Not Found"}'))
        self.assertIsInstance(outcome, urllib.error.HTTPError)
        self.assertEqual(len(calls), 1)
        sleep.assert_not_called()
        self.assertIn("Not Found", log)

    def test_retries_network_layer_failures(self):
        outcome, calls, sleep, log = self.call_fetch(
            urllib.error.URLError("timed out"),
            TimeoutError("timed out"),
            '{"clones": []}')
        self.assertEqual(outcome, {"clones": []})
        self.assertEqual(len(calls), 3)
        self.assertEqual([call.args[0] for call in sleep.call_args_list], [1, 2])
        self.assertIn("timed out", log)

    def test_network_retry_respects_the_fetch_budget(self):
        outcome, calls, sleep, log = self.call_fetch(
            urllib.error.URLError("timed out"), '{"clones": []}',
            deadline=time.time() + 0.5)
        self.assertIsInstance(outcome, urllib.error.URLError)
        self.assertEqual(len(calls), 1)
        sleep.assert_not_called()
        self.assertIn("fetch budget", log)

    def test_retries_a_truncated_body(self):
        outcome, calls, sleep, log = self.call_fetch(
            http.client.IncompleteRead(b'{"clones": '),
            '{"clones": []}')
        self.assertEqual(outcome, {"clones": []})
        self.assertEqual(len(calls), 2)
        self.assertEqual([call.args[0] for call in sleep.call_args_list], [1])
        self.assertIn("IncompleteRead", log)

    def test_gives_up_when_the_retry_would_overrun_the_fetch_budget(self):
        # 主限流 90 秒后才复位：等下去会挤掉发布那一步（作业总共 5 分钟），不再试
        reset = int(time.time()) + 90
        outcome, calls, sleep, log = self.call_fetch(
            http_error(403, '{"message": "API rate limit exceeded"}',
                       {"x-ratelimit-remaining": "0", "x-ratelimit-reset": reset}),
            deadline=time.time() + 30)
        self.assertIsInstance(outcome, urllib.error.HTTPError)
        self.assertEqual(len(calls), 1)
        sleep.assert_not_called()
        self.assertIn("overrun the fetch budget", log)

    def test_a_short_wait_that_fits_the_budget_is_still_taken(self):
        reset = int(time.time()) + 3
        outcome, _, sleep, _ = self.call_fetch(
            http_error(403, '{"message": "API rate limit exceeded"}',
                       {"x-ratelimit-remaining": "0", "x-ratelimit-reset": reset}),
            '{"clones": []}', deadline=time.time() + 120)
        self.assertEqual(outcome, {"clones": []})
        sleep.assert_called_once()

    def test_a_spent_budget_stops_before_asking(self):
        # 预算是硬上限：过了那一刻连请求都不再发，别把作业的时限耗在取数上
        outcome, calls, sleep, log = self.call_fetch('{"clones": []}', deadline=time.time() - 1)
        self.assertEqual(calls, [])
        self.assertIsInstance(outcome, TimeoutError)
        sleep.assert_not_called()
        self.assertIn("fetch budget spent", log)

    def test_the_request_timeout_stays_within_the_budget(self):
        # 单次请求的等待也不许超过余下的时间：不然一挂就是 30 秒，攒几页就吃光
        timeouts = []

        def urlopen(request, timeout):
            timeouts.append(timeout)
            return io.BytesIO(b'{"clones": []}')

        with patch.object(github_api.urllib.request, "urlopen", side_effect=urlopen):
            traffic.fetch_json("owner/repo", "traffic/clones?per=day", "token", time.time() + 0.5)
        self.assertLessEqual(timeouts[0], 0.5)
        self.assertGreater(timeouts[0], 0)


class RefreshOrderTests(unittest.TestCase):
    def run_main(self, downloads, existing=None, fails=None):
        with tempfile.TemporaryDirectory() as tmp:
            out = pathlib.Path(tmp)
            if existing is not None:
                (out / "clone-counts.json").write_text(
                    json.dumps(existing, sort_keys=True, indent=2) + "\n", encoding="utf-8")
            env = {"GITHUB_REPOSITORY": "owner/repo", "TRAFFIC_TOKEN": "traffic",
                   "GITHUB_TOKEN": "repo"}
            with patch.dict(os.environ, env), \
                    patch.object(traffic, "fetch_clones",
                                 return_value={"clones": [day("2026-12-01", 100)]}), \
                    patch.object(traffic, "fetch_downloads", side_effect=downloads):
                if fails:
                    with self.assertRaises(fails):
                        traffic.main([str(out)])
                else:
                    traffic.main([str(out)])
            saved = json.loads((out / "clone-counts.json").read_text(encoding="utf-8"))
            return saved, (out / "downloads.svg").exists()

    def test_clone_days_are_saved_before_the_download_half_can_fail(self):
        # `/releases` can be summed again any time; a clone day cannot. The
        # archive has to be on disk even when the recomputable half throws.
        saved, badge = self.run_main(RuntimeError("releases unavailable"),
                                     existing={"2026-11-29": 300}, fails=RuntimeError)
        self.assertEqual(saved, {"2026-11-29": 300, "2026-12-01": 100})
        self.assertFalse(badge)

    def test_badge_renders_when_both_halves_succeed(self):
        saved, badge = self.run_main(lambda repo, token, deadline=None: 7,
                                     existing={"2026-11-29": 300})
        self.assertEqual(saved, {"2026-11-29": 300, "2026-12-01": 100})
        self.assertTrue(badge)


if __name__ == "__main__":
    unittest.main()
