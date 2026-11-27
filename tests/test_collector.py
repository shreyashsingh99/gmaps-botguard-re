import json
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src" / "collector"))
import collect  # noqa: E402


class TestCollectorPure(unittest.TestCase):
    def test_bound_request_extracts_inner_args(self):
        payload = b'f.req=%5B%5B%5B%22qv9Egd%22%2C%22%5B1%2C2%5D%22%2Cnull%2C%22generic%22%5D%5D%5D&at=tok&'
        self.assertEqual(collect.bound_request(payload), "[1,2]")

    def test_unwrap_parses_batchexecute_wrb_frame(self):
        inner = json.dumps([None, "cursor123:10", []])
        frame = json.dumps([["wrb.fr", "qv9Egd", inner]])
        raw = f")]}}'\n\n123\n{frame}\n25\n[[\"di\",1]]"
        self.assertEqual(collect.unwrap(raw), [None, "cursor123:10", []])

    def test_extract_reviews_and_cursor(self):
        rev = ["CabcdefghijklmnopQ", [None, None, 1700000000000000], [[5]]]
        doc = [None, "nextCur:10", [[rev], ["not-a-review"]]]
        revs, cur = collect.extract(doc)
        self.assertEqual(len(revs), 1)
        self.assertEqual(revs[0][0], "CabcdefghijklmnopQ")
        self.assertEqual(cur, "nextCur%3A10")

    def test_bump_increments_cursor_offset(self):
        self.assertEqual(collect.bump("abc%3A10"), "abc%3A20")
        self.assertEqual(collect.bump("abc"), "abc%3A10")

    def test_parse_review_handles_third_party_rating_fallback(self):
        # Google native rating at [2][0][0], third-party at [2][8][1]
        node = [
            "CabcdefghijklmnopQ",
            [None, None, 1700000000000000, None, [None, None, None, None, None, ["Alice"]], "1w ago"],
            [None, None, None, None, None, None, None, None, [None, 4]],
        ]
        parsed = collect.parse_review(node)
        self.assertEqual(parsed["review_id"], "CabcdefghijklmnopQ")
        self.assertEqual(parsed["author"], "Alice")
        self.assertEqual(parsed["rating"], 4)


if __name__ == "__main__":
    unittest.main()
