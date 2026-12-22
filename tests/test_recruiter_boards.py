"""Yearly and all-time recruiter boards: counting, the yearly reset and tie-breaks."""

import re
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))
sys.path.insert(0, str(ROOT / "tests"))

import site_contract  # noqa: E402
from recruiter_boards import YEAR_BOARD_SIZE, board_signature, compute_boards  # noqa: E402
from test_deployment import PublicationBuildFixture  # noqa: E402


def member(num, sponsor=None, date="2026-03-01"):
    return {"call": f"K{num}", "name": f"Member {num}", "num": num,
            "sponsor": f"K{sponsor}" if sponsor else None, "date": date}


def rows(board):
    return [(row["call"], row["count"]) for row in board["rows"]]


class RecruiterBoardTests(unittest.TestCase):
    def test_recruits_count_in_the_year_of_the_qso_date_and_all_time(self):
        boards = compute_boards([
            member(1, date="2025-08-02"),
            member(2, 1, "2025-12-31"), member(3, 1, "2026-01-01"), member(4, 1, "2026-06-01"),
            member(5, 2, "2026-02-02"),
        ], 2026)
        self.assertEqual([year["year"] for year in boards["years"]], [2026, 2025])
        self.assertEqual(rows(boards["years"][0]), [("K1", 2), ("K2", 1)])
        self.assertEqual(rows(boards["years"][1]), [("K1", 1)])
        self.assertEqual(rows(boards["all_time"]), [("K1", 3), ("K2", 1)])
        self.assertEqual(boards["years"][0]["recruits"], 3)

    def test_a_new_year_starts_everyone_at_zero_and_keeps_the_old_board(self):
        entries = [member(1, date="2025-08-02"), member(2, 1, "2026-12-31")]
        before, after = compute_boards(entries, 2026), compute_boards(entries, 2027)
        self.assertEqual([year["year"] for year in after["years"]], [2027, 2026])
        self.assertEqual(after["years"][0]["rows"], [])
        self.assertEqual(after["years"][1], before["years"][0])
        self.assertEqual(after["all_time"], before["all_time"])

    def test_tie_goes_to_the_bigger_downline_then_the_lower_number(self):
        entries = [member(1, date="2025-08-02"), member(2, 1), member(3, 1), member(4, 1)]
        entries += [member(20, 2), member(30, 3), member(40, 4)]  # K2, K3, K4: one recruit each
        entries += [member(300, 30)]                               # K3's downline is 2
        boards = compute_boards(entries, 2026)
        self.assertEqual(rows(boards["years"][0]), [("K1", 3), ("K3", 1), ("K2", 1), ("K4", 1), ("K30", 1)])
        self.assertEqual([row["downline"] for row in boards["years"][0]["rows"]], [7, 2, 1, 1, 1])

    def test_a_finished_year_ignores_downline_growth_after_it(self):
        entries = [member(1, date="2025-01-01"), member(2, 1, "2025-02-01"), member(3, 1, "2025-02-01"),
                   member(20, 2, "2025-03-01"), member(30, 3, "2025-03-01")]
        first = compute_boards(entries, 2026)["years"][1]
        later = entries + [member(31, 30, "2026-05-01"), member(32, 30, "2026-05-02")]
        self.assertEqual(compute_boards(later, 2026)["years"][1], first)

    def test_boards_are_capped_and_undated_recruits_only_count_all_time(self):
        entries = [member(1, date="2025-08-02")]
        for sponsor in range(2, 14):
            entries.append(member(sponsor, 1))
            entries.append(member(sponsor * 100, sponsor))
        entries.append(member(9000, 2, None))
        boards = compute_boards(entries, 2026)
        self.assertEqual(len(boards["years"][0]["rows"]), YEAR_BOARD_SIZE)
        self.assertEqual(boards["years"][0]["recruits"], 24)
        self.assertEqual(boards["all_time"]["recruits"], 25)
        self.assertEqual(dict(rows(boards["all_time"]))["K2"], 2)


class RecruiterPageTests(PublicationBuildFixture):
    def page(self):
        return (self.dist / "recruiters.html").read_text(encoding="utf-8")

    def test_page_lists_this_year_and_all_time_from_the_roster(self):
        with patch.object(self.builder, "current_season", return_value=2026):
            self.assertEqual(self.build(), 0)
        page = self.page()
        self.assertIn('class="rb-grid" data-season="2026"', page)
        self.assertIn('id="board-2026"', page)
        self.assertIn('id="board-all"', page)
        self.assertEqual(re.findall(r'data-board="2026" data-call="([^"]+)" data-count="(\d+)"', page),
                         [("N0SYN1", "1"), ("N0SYN7", "1"), ("VE3SYN", "1")])
        site_contract.validate_dist(self.dist)

    def test_new_year_shows_an_empty_board_above_last_years_top_list(self):
        with patch.object(self.builder, "current_season", return_value=2027):
            self.assertEqual(self.build(), 0)
        page = self.page()
        self.assertLess(page.index('id="board-2027"'), page.index('id="board-2026"'))
        self.assertIn("Everybody's at ZERO!!", page)
        self.assertNotIn('data-board="2027"', page)
        self.assertIn("RECRUITERS OF 2026", page)
        site_contract.validate_dist(self.dist)

    def test_validator_rejects_a_board_that_differs_from_the_roster(self):
        with patch.object(self.builder, "current_season", return_value=2026):
            self.assertEqual(self.build(), 0)
        target = self.dist / "recruiters.html"
        target.write_text(self.page().replace('data-call="N0SYN1" data-count="1"',
                                              'data-call="N0SYN1" data-count="9"'), encoding="utf-8")
        with self.assertRaisesRegex(ValueError, "Recruiter boards differ"):
            site_contract.validate_dist(self.dist)

    def test_every_page_links_the_board_in_its_nav(self):
        for relative in site_contract.PUBLIC_FILES:
            if relative.endswith(".html") and not relative.startswith("docs/"):
                self.assertIn('href="recruiters.html"', (ROOT / relative).read_text(encoding="utf-8"), relative)


if __name__ == "__main__":
    unittest.main()
