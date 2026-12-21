"""Minimal FIT file builder for tests (session + lap + records)."""

from __future__ import annotations

import struct
from collections.abc import Iterable
from datetime import UTC, datetime

from fitdecode.utils import compute_crc

# Garmin FIT epoch: 1989-12-31 00:00:00 UTC
FIT_EPOCH = datetime(1989, 12, 31, tzinfo=UTC)

# FIT base types
ENUM = 0x00
UINT8 = 0x02
SINT32 = 0x85
UINT32 = 0x86
UINT16 = 0x84
UINT32Z = 0x8C


def _fit_timestamp(dt: datetime) -> int:
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=UTC)
    return int((dt - FIT_EPOCH).total_seconds())


def _u8(n: int) -> bytes:
    return struct.pack("<B", n)


def _u16(n: int) -> bytes:
    return struct.pack("<H", n)


def _u32(n: int) -> bytes:
    return struct.pack("<I", n)


def _i32(n: int) -> bytes:
    return struct.pack("<i", n)


def _definition(
    local_num: int,
    global_msg: int,
    fields: list[tuple[int, int, int]],
) -> bytes:
    """fields: list of (field_def_num, size, base_type)."""
    body = b"".join(
        [
            _u8(0),  # reserved
            _u8(0),  # architecture little-endian
            _u16(global_msg),
            _u8(len(fields)),
        ]
        + [_u8(num) + _u8(size) + _u8(base) for num, size, base in fields]
    )
    header = _u8(0x40 | (local_num & 0x0F))
    return header + body


def _data(local_num: int, payload: bytes) -> bytes:
    return _u8(local_num & 0x0F) + payload


def build_fit(
    *,
    start: datetime,
    distance_m: float,
    duration_s: float,
    sport: int = 1,  # running
    avg_hr: int = 150,
    max_hr: int = 175,
    calories: int = 400,
    elevation_gain_m: int = 80,
    activity_id: int | None = None,
    records: Iterable[tuple[float, float, float, int]] | None = None,
) -> bytes:
    """
    Build a minimal FIT blob.

    records items: (lat_deg, lon_deg, distance_m, hr)
    """
    start_ts = _fit_timestamp(start)
    messages = bytearray()

    # file_id (global 0)
    messages += _definition(
        0,
        0,
        [
            (0, 1, ENUM),  # type
            (1, 2, UINT16),  # manufacturer
            (2, 2, UINT16),  # product
            (3, 4, UINT32Z),  # serial_number
            (4, 4, UINT32),  # time_created
        ],
    )
    serial = 123456789
    messages += _data(
        0,
        _u8(4) + _u16(1) + _u16(1) + _u32(serial) + _u32(start_ts),
    )

    # session (global 18) — scales match FIT profile (time ms, distance cm)
    session_fields: list[tuple[int, int, int]] = [
        (253, 4, UINT32),  # timestamp
        (2, 4, UINT32),  # start_time
        (5, 1, ENUM),  # sport
        (7, 4, UINT32),  # total_elapsed_time
        (8, 4, UINT32),  # total_timer_time
        (9, 4, UINT32),  # total_distance
        (11, 2, UINT16),  # total_calories
        (16, 1, UINT8),  # avg_heart_rate
        (17, 1, UINT8),  # max_heart_rate
        (22, 2, UINT16),  # total_ascent
    ]
    messages += _definition(1, 18, session_fields)
    messages += _data(
        1,
        _u32(start_ts + int(duration_s))
        + _u32(start_ts)
        + _u8(sport)
        + _u32(int(duration_s * 1000))
        + _u32(int(duration_s * 1000))
        + _u32(int(distance_m * 100))
        + _u16(calories)
        + _u8(avg_hr)
        + _u8(max_hr)
        + _u16(elevation_gain_m),
    )

    # activity_id is applied by the importer Form override in API tests
    _ = activity_id

    # lap (global 19)
    messages += _definition(
        2,
        19,
        [
            (2, 4, UINT32),  # start_time
            (7, 4, UINT32),  # total_elapsed_time
            (8, 4, UINT32),  # total_timer_time
            (9, 4, UINT32),  # total_distance
            (16, 1, UINT8),  # avg_heart_rate
        ],
    )
    messages += _data(
        2,
        _u32(start_ts)
        + _u32(int(duration_s * 1000))
        + _u32(int(duration_s * 1000))
        + _u32(int(distance_m * 100))
        + _u8(avg_hr),
    )

    # record (global 20)
    messages += _definition(
        3,
        20,
        [
            (253, 4, UINT32),  # timestamp
            (0, 4, SINT32),  # position_lat
            (1, 4, SINT32),  # position_long
            (5, 4, UINT32),  # distance
            (3, 1, UINT8),  # heart_rate
            (6, 2, UINT16),  # speed
        ],
    )

    record_list = list(records) if records is not None else [
        (48.8566, 2.3522, 0.0, avg_hr),
        (48.8570, 2.3530, distance_m / 2, avg_hr + 5),
        (48.8575, 2.3540, distance_m, max_hr),
    ]
    for i, (lat, lon, dist, hr) in enumerate(record_list):
        lat_sc = int(lat * (2**31 / 180.0))
        lon_sc = int(lon * (2**31 / 180.0))
        speed = int(3.0 * 1000) if i > 0 else 0
        messages += _data(
            3,
            _u32(start_ts + i * 30)
            + _i32(lat_sc)
            + _i32(lon_sc)
            + _u32(int(dist * 100))
            + _u8(hr)
            + _u16(speed),
        )

    data = bytes(messages)
    header_wo_crc = (
        _u8(14)
        + _u8(0x10)
        + _u16(0x081E)
        + _u32(len(data))
        + b".FIT"
    )
    header = header_wo_crc + _u16(compute_crc(header_wo_crc))
    body = header + data
    return body + _u16(compute_crc(body))
