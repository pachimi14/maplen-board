from __future__ import annotations

import threading
import time
from typing import Any

import pytest
import requests

import fetch_latest


class FakeResponse:
    def __init__(self, status_code: int, payload: dict[str, Any] | None):
        self.status_code = status_code
        self._payload = payload

    def json(self) -> dict[str, Any]:
        if self._payload is None:
            raise ValueError("no json body")
        return self._payload


class FakeSession:
    def __init__(self, responder) -> None:
        self._responder = responder
        self.calls: list[dict[str, Any]] = []
        self.lock_calls = 0

    def get(self, url: str, params: dict[str, Any] | None = None, timeout: float = 0, headers: dict[str, str] | None = None) -> FakeResponse:
        self.calls.append({"url": url, "params": params, "timeout": timeout, "headers": headers})
        return self._responder(params)


def _star_force_payload(prices_by_upgrade: dict[int, float], latest_updated_at: str | None = "2026-08-05T12:00:00Z") -> dict[str, Any]:
    return {
        "latestUpdatedAt": latest_updated_at,
        "starForce": [
            {"itemUpgrade": upgrade, "closePrice": int(price * fetch_latest.PRICE_DIVISOR)}
            for upgrade, price in prices_by_upgrade.items()
        ],
    }


def _openapi_payload(
    prices_by_upgrade: dict[int, float], start_dates: dict[int, str] | None = None
) -> dict[str, Any]:
    """IMPL_PLAN_SH23 §0/§3-1: shape of `openapi.msu.io/.../dynamicprice`'s
    body -- `data.currentPrices.starforce` is a string-keyed object, and each
    entry's price is itself a *string* (large integer, NESO * 1e18)."""
    start_dates = start_dates or {}
    starforce = {
        str(upgrade): {
            "currentPrice": {
                "startDate": start_dates.get(upgrade, "2026-08-05T11:53:00Z"),
                "endDate": "2026-08-05T11:54:00Z",
                "createDate": "2026-08-05T11:53:49Z",
                "price": str(int(price * fetch_latest.PRICE_DIVISOR)),
                "step": "STEP_TYPE_CHANGE",
            }
        }
        for upgrade, price in prices_by_upgrade.items()
    }
    return {"data": {"currentPrices": {"starforce": starforce}}}


def test_parse_latest_payload_converts_close_price_and_fills_nulls() -> None:
    payload = _star_force_payload({0: 100.0, 5: 250.5})
    result = fetch_latest.parse_latest_payload(1382265, payload)
    assert result["itemId"] == 1382265
    assert result["latestUpdatedAt"] == "2026-08-05T12:00:00Z"
    assert result["prices"][0] == pytest.approx(100.0)
    assert result["prices"][5] == pytest.approx(250.5)
    assert result["prices"][1] is None
    assert len(result["prices"]) == 25


def test_parse_latest_payload_reads_upgrade_22_to_24_and_ignores_25_and_above() -> None:
    payload = {
        "latestUpdatedAt": None,
        "starForce": [
            {"itemUpgrade": 22, "closePrice": 1e18},
            {"itemUpgrade": 24, "closePrice": 3e18},
            {"itemUpgrade": 25, "closePrice": 4e18},
        ],
    }
    result = fetch_latest.parse_latest_payload(1, payload)
    assert result["prices"] == [None] * 22 + [1.0, None, 3.0]


# --- IMPL_PLAN_SH23 §3-1: `parse_openapi_payload` -- the official Open API's
# `data.currentPrices.starforce` shape (string keys, string prices). ---


def test_parse_openapi_payload_converts_price_and_takes_lowest_star_start_date() -> None:
    payload = _openapi_payload(
        {5: 250.5, 0: 100.0},
        start_dates={0: "2026-08-05T11:53:00Z", 5: "2026-08-05T11:59:00Z"},
    )
    result = fetch_latest.parse_openapi_payload(1382265, payload)
    assert result["itemId"] == 1382265
    assert result["prices"][0] == pytest.approx(100.0)
    assert result["prices"][5] == pytest.approx(250.5)
    assert result["prices"][1] is None
    assert len(result["prices"]) == 25
    # (b) "その価格がいつ時点のものか" -- taken from the lowest-star entry, not
    # an arbitrary/dict-order-dependent one.
    assert result["latestUpdatedAt"] == "2026-08-05T11:53:00Z"


def test_parse_openapi_payload_next_update_at_is_the_lowest_star_end_date() -> None:
    # IMPL_PLAN_SH69
    payload = _openapi_payload({0: 1.0, 1: 2.0})
    payload["data"]["currentPrices"]["starforce"]["0"]["currentPrice"]["endDate"] = "2026-12-24T00:00:00Z"
    assert fetch_latest.parse_openapi_payload(1, payload)["nextUpdateAt"] == "2026-12-24T00:00:00Z"


def test_parse_openapi_payload_next_update_at_falls_back_to_next_star() -> None:
    payload = _openapi_payload({0: 1.0, 1: 2.0})
    star = payload["data"]["currentPrices"]["starforce"]
    del star["0"]["currentPrice"]["endDate"]
    star["1"]["currentPrice"]["endDate"] = "2026-12-24T00:00:00Z"
    assert fetch_latest.parse_openapi_payload(1, payload)["nextUpdateAt"] == "2026-12-24T00:00:00Z"


def test_parse_openapi_payload_next_update_at_is_none_without_any_end_date() -> None:
    payload = _openapi_payload({0: 1.0, 1: 2.0})
    for entry in payload["data"]["currentPrices"]["starforce"].values():
        del entry["currentPrice"]["endDate"]
    assert fetch_latest.parse_openapi_payload(1, payload)["nextUpdateAt"] is None


def test_parse_latest_payload_next_update_at_is_none() -> None:
    result = fetch_latest.parse_latest_payload(1, _star_force_payload({0: 100.0}))
    assert result["nextUpdateAt"] is None


def test_parse_openapi_payload_ignores_out_of_range_and_non_numeric_star_keys() -> None:
    """(6) "星キーは文字列で来ます。25件前提のハードコードをしない" -- keys
    25/26 (>= UPGRADE_COUNT) and a non-numeric key are all ignored, never
    extending `prices` past its fixed length of 25."""
    payload = _openapi_payload({0: 10.0, 22: 5.0, 24: 7.0, 25: 999.0, 26: 999.0})
    payload["data"]["currentPrices"]["starforce"]["not-a-number"] = {
        "currentPrice": {"price": "1", "startDate": "2026-08-05T11:53:00Z"}
    }
    result = fetch_latest.parse_openapi_payload(1, payload)
    assert result["prices"][0] == pytest.approx(10.0)
    assert result["prices"][22] == pytest.approx(5.0)
    assert result["prices"][24] == pytest.approx(7.0)
    assert len(result["prices"]) == 25


def test_parse_openapi_payload_raises_when_starforce_is_missing_or_empty() -> None:
    with pytest.raises(fetch_latest.UpstreamLatestError):
        fetch_latest.parse_openapi_payload(1, {"data": {"currentPrices": {}}})
    with pytest.raises(fetch_latest.UpstreamLatestError):
        fetch_latest.parse_openapi_payload(1, {})
    with pytest.raises(fetch_latest.UpstreamLatestError):
        fetch_latest.parse_openapi_payload(1, {"data": {"currentPrices": {"starforce": {}}}})


# --- IMPL_PLAN_SH23 §3-1/§3-3: upstream dispatch -- `api_key` configured ->
# Open API; not configured -> legacy endpoint (the fallback). ---


def test_fetch_upstream_uses_openapi_when_api_key_is_configured() -> None:
    session = FakeSession(lambda params: FakeResponse(200, _openapi_payload({0: 42.0})))
    cache = fetch_latest.LatestPriceCache(session=session, api_key="test-key-not-a-real-secret")

    result = cache.get(1001)

    assert result["prices"][0] == pytest.approx(42.0)
    assert cache.uses_open_api is True
    assert len(session.calls) == 1
    call = session.calls[0]
    assert call["url"] == fetch_latest.OPEN_API_URL_TEMPLATE.format(item_id=1001)
    assert call["headers"]["x-nxopen-api-key"] == "test-key-not-a-real-secret"
    assert call["headers"]["Content-Type"] == "application/json"
    assert call["params"] is None  # itemId is in the URL path, not a query param


def test_fetch_upstream_uses_legacy_endpoint_when_no_api_key_is_configured() -> None:
    session = FakeSession(lambda params: FakeResponse(200, _star_force_payload({0: 7.0})))
    cache = fetch_latest.LatestPriceCache(session=session)  # api_key defaults to ""

    result = cache.get(1001)

    assert result["prices"][0] == pytest.approx(7.0)
    assert cache.uses_open_api is False
    call = session.calls[0]
    assert call["url"] == fetch_latest.LATEST_URL
    assert "x-nxopen-api-key" not in call["headers"]


def test_uses_open_api_is_false_for_an_empty_string_api_key() -> None:
    """An empty string (e.g. `os.getenv("MSU_OPEN_API_KEY", "")` when unset)
    must behave exactly like not passing `api_key` at all."""
    cache = fetch_latest.LatestPriceCache(
        session=FakeSession(lambda params: FakeResponse(200, _star_force_payload({0: 1.0}))),
        api_key="",
    )
    assert cache.uses_open_api is False


# --- IMPL_PLAN_SH23 §3-2: a fixed TTL, clamped to `[MIN_TTL_SECONDS,
# MAX_TTL_SECONDS]` -- supersedes IMPL_PLAN_SH15 §4's per-stamp derivation
# (see fetch_latest.py's "Why a fixed TTL again"). Every case below asserts
# directly on `cache._ttl_seconds` -- the value is fixed at construction
# time, so there is no formula left to exercise per-call. ---


def test_default_ttl_is_300_seconds() -> None:
    cache = fetch_latest.LatestPriceCache(session=FakeSession(lambda params: FakeResponse(200, {})))
    assert cache._ttl_seconds == fetch_latest.DEFAULT_TTL_SECONDS == 300.0


def test_ttl_seconds_is_clamped_to_the_60_second_floor() -> None:
    """plan §3-2 "上限・下限のガードは維持": a misconfigured (too-small) TTL
    must never reach a near-0s value (the "毎リクエスト上流を叩く事故"
    failure mode)."""
    cache = fetch_latest.LatestPriceCache(
        session=FakeSession(lambda params: FakeResponse(200, {})), ttl_seconds=5.0
    )
    assert cache._ttl_seconds == fetch_latest.MIN_TTL_SECONDS == 60.0


def test_ttl_seconds_is_clamped_to_the_1200_second_ceiling() -> None:
    cache = fetch_latest.LatestPriceCache(
        session=FakeSession(lambda params: FakeResponse(200, {})), ttl_seconds=999999.0
    )
    assert cache._ttl_seconds == fetch_latest.MAX_TTL_SECONDS == 1200.0


def test_ttl_bounds_are_60_to_1200_seconds() -> None:
    assert fetch_latest.MIN_TTL_SECONDS == 60.0
    assert fetch_latest.MAX_TTL_SECONDS == 1200.0
    assert fetch_latest.DEFAULT_TTL_SECONDS == 300.0


# --- `LatestPriceCache.get()` behavior (single-flight, per-itemId isolation,
# error handling) -- unaffected by the TTL formula change (§5(e): single-
# flight must still pass unmodified in spirit, even though the constructor
# signature changed). ---


def test_cache_returns_fresh_result_without_a_second_upstream_call() -> None:
    clock = {"t": 0.0}
    session = FakeSession(lambda params: FakeResponse(200, _star_force_payload({0: 10.0})))
    cache = fetch_latest.LatestPriceCache(session=session, clock=lambda: clock["t"])

    first = cache.get(1001)
    clock["t"] = 10.0  # well within the default 300s TTL
    second = cache.get(1001)

    assert first == second
    assert cache.upstream_call_count == 1  # (i): "2回目が公式を叩かないことをログで確認"
    assert len(session.calls) == 1


def test_cache_refetches_after_ttl_expires() -> None:
    clock = {"t": 0.0}
    session = FakeSession(lambda params: FakeResponse(200, _star_force_payload({0: 10.0})))
    cache = fetch_latest.LatestPriceCache(session=session, clock=lambda: clock["t"], ttl_seconds=60.0)

    cache.get(1001)
    clock["t"] = 61.0  # past the (explicitly configured) 60s TTL
    cache.get(1001)

    assert cache.upstream_call_count == 2


def test_upstream_is_hit_once_per_ttl_window_over_multiple_cycles() -> None:
    """Fixed-TTL analogue of the old per-stamp "at most N calls in a window"
    guarantee (IMPL_PLAN_SH15 §5(d)) -- with a fixed TTL there is nothing
    upstream-stamp-dependent left to bound, but repeated polling still must
    only re-hit upstream once per TTL window, never more."""
    clock = {"t": 0.0}
    session = FakeSession(lambda params: FakeResponse(200, _star_force_payload({0: 10.0})))
    cache = fetch_latest.LatestPriceCache(session=session, clock=lambda: clock["t"], ttl_seconds=300.0)

    for _ in range(40):  # 40 x 30s = 1200s = 4 full 300s TTL windows
        cache.get(1001)
        clock["t"] += 30.0

    assert cache.upstream_call_count == 4


def test_upstream_non_200_raises_and_is_not_cached() -> None:
    session = FakeSession(lambda params: FakeResponse(500, None))
    cache = fetch_latest.LatestPriceCache(session=session)

    with pytest.raises(fetch_latest.UpstreamLatestError):
        cache.get(1001)
    # A second call retries the upstream rather than returning a cached failure.
    with pytest.raises(fetch_latest.UpstreamLatestError):
        cache.get(1001)
    assert len(session.calls) == 2


def test_upstream_request_exception_raises_upstream_latest_error() -> None:
    def raise_connection_error(params: dict[str, Any]) -> FakeResponse:
        raise requests.ConnectionError("boom")

    session = FakeSession(raise_connection_error)
    cache = fetch_latest.LatestPriceCache(session=session)

    with pytest.raises(fetch_latest.UpstreamLatestError):
        cache.get(1001)


def test_missing_star_force_key_raises_upstream_latest_error() -> None:
    session = FakeSession(lambda params: FakeResponse(200, {"latestUpdatedAt": None}))
    cache = fetch_latest.LatestPriceCache(session=session)

    with pytest.raises(fetch_latest.UpstreamLatestError):
        cache.get(1001)


def test_concurrent_requests_for_the_same_item_are_coalesced_to_one_upstream_call() -> None:
    """plan §5: "同一 itemId への同時アクセスを1リクエストに畳む" -- (e) single-
    flight is unaffected by the TTL-formula change."""
    call_started = threading.Event()
    release_call = threading.Event()
    call_count = {"n": 0}

    def slow_responder(params: dict[str, Any]) -> FakeResponse:
        call_count["n"] += 1
        call_started.set()
        release_call.wait(timeout=5)
        return FakeResponse(200, _star_force_payload({0: 42.0}))

    session = FakeSession(slow_responder)
    cache = fetch_latest.LatestPriceCache(session=session)

    results: list[dict[str, Any]] = []

    def worker() -> None:
        results.append(cache.get(1001))

    threads = [threading.Thread(target=worker) for _ in range(5)]
    for t in threads:
        t.start()

    assert call_started.wait(timeout=5)
    time.sleep(0.05)  # let the other threads pile up on the per-item lock
    release_call.set()
    for t in threads:
        t.join(timeout=5)

    assert call_count["n"] == 1
    assert len(results) == 5
    assert all(r == results[0] for r in results)


def test_different_item_ids_do_not_block_each_other() -> None:
    session = FakeSession(lambda params: FakeResponse(200, _star_force_payload({0: 1.0})))
    cache = fetch_latest.LatestPriceCache(session=session)

    cache.get(1001)
    cache.get(1002)

    assert cache.upstream_call_count == 2


# --- IMPL_PLAN_SH70 §2-1: `cubeGrades` from `data.currentPrices.potentialGrades`. ---


def _grade_entry(price: float) -> dict[str, Any]:
    return {"currentPrice": {"price": str(int(price * fetch_latest.PRICE_DIVISOR)), "startDate": "2026-12-10T00:00:00Z"}}


def _grades_payload() -> dict[str, Any]:
    payload = _openapi_payload({0: 1.0})
    payload["data"]["currentPrices"]["potentialGrades"] = {
        "5062009": {"byGrade": {"1": _grade_entry(46400), "2": _grade_entry(53400), "3": _grade_entry(85800), "4": _grade_entry(133170)}},
        "5062010": {"byGrade": {"1": _grade_entry(85200), "2": _grade_entry(97900), "3": _grade_entry(157500), "4": _grade_entry(244490)}},
        "5062500": {"byGrade": {"1": _grade_entry(90300), "2": _grade_entry(103800), "3": _grade_entry(166900), "4": _grade_entry(247830)}},
        "5062503": {"byGrade": {"1": _grade_entry(112800), "2": _grade_entry(129800), "3": _grade_entry(208600), "4": _grade_entry(323840)}},
    }
    return payload


def test_parse_openapi_payload_cube_grades_is_grade_by_cube() -> None:
    result = fetch_latest.parse_openapi_payload(1012757, _grades_payload())
    grades = result["cubeGrades"]
    assert len(grades) == 4 and all(len(row) == 4 for row in grades)
    assert grades[0] == [pytest.approx(46400), pytest.approx(85200), pytest.approx(90300), pytest.approx(112800)]
    assert grades[3] == [pytest.approx(133170), pytest.approx(244490), pytest.approx(247830), pytest.approx(323840)]
    assert result["cubeOrder"] == ["RED", "BLACK", "ADDITIONAL", "WHITE_ADDITIONAL"]


def test_parse_openapi_payload_cube_grades_missing_slots_are_none() -> None:
    payload = _grades_payload()
    del payload["data"]["currentPrices"]["potentialGrades"]["5062010"]  # a whole cube absent
    del payload["data"]["currentPrices"]["potentialGrades"]["5062009"]["byGrade"]["3"]  # one grade absent
    payload["data"]["currentPrices"]["potentialGrades"]["5062500"]["byGrade"]["2"] = {"currentPrice": {}}  # no price
    grades = fetch_latest.parse_openapi_payload(1, payload)["cubeGrades"]
    assert grades[2][0] is None and grades[0][0] == pytest.approx(46400)
    assert [row[1] for row in grades] == [None, None, None, None]
    assert grades[1][2] is None and grades[1][3] == pytest.approx(129800)


def test_parse_openapi_payload_without_potential_grades_is_all_none_and_keeps_the_rest() -> None:
    result = fetch_latest.parse_openapi_payload(1, _openapi_payload({0: 100.0}))
    assert result["cubeGrades"] == [[None] * 4] * 4
    assert result["prices"][0] == pytest.approx(100.0)


def test_parse_latest_payload_cube_grades_are_all_none() -> None:
    result = fetch_latest.parse_latest_payload(1, _star_force_payload({0: 1.0}))
    assert result["cubeGrades"] == [[None] * 4] * 4
    # independent rows: mutating one must not leak into another.
    result["cubeGrades"][0][0] = 1.0
    assert result["cubeGrades"][1][0] is None
