"""Top-recruiter boards: one per calendar year plus all time. No network needed.

A recruit counts for the year of the new member's QSO date (the roster's
``qso_date``), so every year starts with everyone at zero. The all-time board
never resets. Ties are broken by total downline size (everyone under the
recruiter in the tree), then by the lower BKG number. A year's board only
looks at members who had joined by the end of that year, so a finished year
does not reshuffle when somebody's downline grows later.

Both the builder and the validator call ``compute_boards`` so the published
page can be checked against the roster.
"""

YEAR_BOARD_SIZE = 10
ALL_TIME_BOARD_SIZE = 25


def _year(entry):
    date = entry.get("date")
    return int(date[:4]) if date else None


def compute_boards(entries, season):
    """Rank recruiters from ``[{"call", "name", "num", "sponsor", "date"}, ...]``.

    ``sponsor`` is the recruiting member's callsign or None and ``date`` an ISO
    date or None. ``season`` is the current year: it always gets a board, even
    an empty one. Returns ``{"season", "years": [{"year", "recruits", "rows"}],
    "all_time": {"recruits", "rows"}}`` with years newest first and each row
    ``{"call", "name", "num", "count", "downline"}``.
    """
    by_call = {entry["call"]: entry for entry in entries}
    children = {}
    for entry in entries:
        if entry["sponsor"] in by_call:
            children.setdefault(entry["sponsor"], []).append(entry)

    def downline(call, through):
        total, stack = 0, list(children.get(call, ()))
        while stack:
            entry = stack.pop()
            year = _year(entry)
            if through is None or (year is not None and year <= through):
                total += 1
            stack.extend(children.get(entry["call"], ()))
        return total

    def board(recruits, through, size):
        counts = {}
        for entry in recruits:
            counts[entry["sponsor"]] = counts.get(entry["sponsor"], 0) + 1
        rows = [{"call": call, "name": by_call[call]["name"], "num": by_call[call]["num"],
                 "count": count, "downline": downline(call, through)} for call, count in counts.items()]
        rows.sort(key=lambda row: (-row["count"], -row["downline"], row["num"]))
        return {"recruits": len(recruits), "rows": rows[:size]}

    recruited = [entry for entry in entries if entry["sponsor"] in by_call]
    past = {_year(entry) for entry in recruited} - {None}
    years = sorted({year for year in past if year < season} | {season}, reverse=True)
    return {
        "season": season,
        "years": [dict(year=year, **board([e for e in recruited if _year(e) == year], year, YEAR_BOARD_SIZE))
                  for year in years],
        "all_time": board(recruited, None, ALL_TIME_BOARD_SIZE),
    }


def board_signature(boards):
    """Flat ``[(board, call, count), ...]`` in display order, for comparing page and roster."""
    rows = [(str(year["year"]), row["call"], row["count"]) for year in boards["years"] for row in year["rows"]]
    return rows + [("all", row["call"], row["count"]) for row in boards["all_time"]["rows"]]
