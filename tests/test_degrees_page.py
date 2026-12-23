"""Six Degrees page: the build fills in the member chain data and the validator checks it."""

import json
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))
sys.path.insert(0, str(ROOT / "tests"))

import site_contract  # noqa: E402
from test_deployment import PublicationBuildFixture  # noqa: E402

START, END = "<!-- DEGREES_DATA:START -->", "<!-- DEGREES_DATA:END -->"


class DegreesPageTests(PublicationBuildFixture):
    def test_page_gets_the_same_member_data_as_outbreak(self):
        self.assertEqual(self.build(), 0)
        page = (self.dist / "degrees.html").read_text(encoding="utf-8")
        outbreak = (self.dist / "outbreak.html").read_text(encoding="utf-8")
        data = json.loads(site_contract.block(page, START, END))
        self.assertEqual(data, json.loads(site_contract.block(
            outbreak, "<!-- OUTBREAK_DATA:START -->", "<!-- OUTBREAK_DATA:END -->")))
        self.assertEqual(len(data), len(self.envelope["members"]))
        self.assertTrue(any(entry["sponsor"] for entry in data))
        site_contract.validate_dist(self.dist)

    def test_validator_rejects_chain_data_that_differs_from_the_roster(self):
        self.assertEqual(self.build(), 0)
        target = self.dist / "degrees.html"
        page = target.read_text(encoding="utf-8")
        data = json.loads(site_contract.block(page, START, END))
        data[-1]["sponsor"] = None if data[-1]["sponsor"] else data[0]["call"]
        before, rest = page.split(START)
        target.write_text(before + START + json.dumps(data) + END + rest.split(END)[1], encoding="utf-8")
        with self.assertRaisesRegex(ValueError, "Six Degrees roster differs"):
            site_contract.validate_dist(self.dist)


if __name__ == "__main__":
    unittest.main()
