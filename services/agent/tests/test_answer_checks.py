import unittest
from datetime import datetime
from zoneinfo import ZoneInfo

from newscraft_agent import answer_checks as checks
from newscraft_agent.research_plan import planner_prompt, writer_context

TORONTO = ZoneInfo("America/Toronto")
SUNDAY_NIGHT = datetime(2026, 10, 18, 23, 20, tzinfo=TORONTO)


class TimeWordTests(unittest.TestCase):
    def notes(self, request, now=SUNDAY_NIGHT):
        return checks.time_notes(request, now)

    def test_since_the_six_is_the_last_six_oclock_that_passed(self):
        self.assertEqual(self.notes("anything new since the 6?"), ['"since the 6" = since 18:00 today (Sun Oct 18)'])
        morning = datetime(2026, 10, 19, 7, 5, tzinfo=TORONTO)
        self.assertEqual(self.notes("whats new since the 6", morning), ['"since the 6" = since 06:00 today (Mon Oct 19)'])
        self.assertEqual(self.notes("since 6pm anything"), ['"since 6pm" = since 18:00 today (Sun Oct 18)'])
        self.assertEqual(self.notes("since the eleven"), ['"since the eleven" = since 23:00 today (Sun Oct 18)'])

    def test_last_hour_is_an_exact_window(self):
        self.assertEqual(self.notes("what came in the last hour"), ['"last hour" = 22:20 today (Sun Oct 18) to now (23:20)'])
        self.assertEqual(self.notes("past 3 hours police"), ['"past 3 hours" = 20:20 today (Sun Oct 18) to now (23:20)'])

    def test_day_names_and_abbreviations(self):
        self.assertEqual(self.notes("the 401 crash sat night"),
                         ['"sat night" = Saturday, October 17 if it already happened; the coming one is Saturday, October 24'])
        self.assertEqual(self.notes("since saturday"), ['"since saturday" = Saturday, October 17'])
        self.assertEqual(self.notes("what's on sunday"), ['"on sunday" = today, Sunday, October 18'])

    def test_ordinary_words_are_not_days(self):
        self.assertEqual(self.notes("the bill sat in committee for a year"), [])
        self.assertEqual(self.notes("sun is out, wed the couple"), [])
        self.assertEqual(self.notes("write an OCVO on the bridge"), [])

    def test_time_block_reaches_the_planner_and_the_writer(self):
        newsroom = {"timezone": "America/Toronto"}
        self.assertIn("since 18:00 today", writer_context(newsroom, SUNDAY_NIGHT, request="anything since the 6"))
        prompt = planner_prompt(request="anything since the 6", newsroom=newsroom, now=SUNDAY_NIGHT, dialogue="", sources={}, required=None)
        self.assertIn('"since the 6" = since 18:00 today', prompt)
        self.assertEqual(writer_context(newsroom, SUNDAY_NIGHT, request="brief me on the bridge"), "")


class LimitTests(unittest.TestCase):
    def test_requested_limits(self):
        self.assertEqual(checks.requested_limits("push alert under 120 characters"), {"characters": 120})
        self.assertEqual(checks.requested_limits("headline, 60 chars max"), {"characters": 60})
        self.assertEqual(checks.requested_limits("keep it to 40 words"), {"words": 40})
        self.assertEqual(checks.requested_limits("brief me on the fire"), {})
        # Two different character limits: code cannot tell which copy each belongs to.
        self.assertEqual(checks.requested_limits("alert under 120 characters and headline under 60 characters, max 20 words"), {"words": 20})

    def test_wrong_count_labels_are_corrected(self):
        answer = ('1. Police say a man, 34, is in hospital after a Brampton shooting [2] (113 characters)\n'
                  '2. "Peel police hunt suspect after Brampton shooting" (47 chars)')
        fixed, problems = checks.fix_counts(answer, {"characters": 120})
        self.assertIn(f"({len('Police say a man, 34, is in hospital after a Brampton shooting')} characters)", fixed)
        self.assertIn("(48 chars)", fixed)
        self.assertEqual(problems, [])

    def test_copy_over_the_limit_is_a_problem(self):
        alert = "Toronto police say a 34-year-old man is in hospital after a shooting near Queen and Kennedy, and a suspect fled in a dark sedan"
        fixed, problems = checks.fix_counts(f"Push alert: {alert} (113 characters)", {"characters": 120})
        self.assertIn(f"({len(alert)} characters)", fixed)
        self.assertEqual(len(problems), 1)
        self.assertIn(f"is {len(alert)} characters; the limit is 120", problems[0])

    def test_markers_move_out_of_counted_copy(self):
        fixed, _ = checks.fix_counts("Line 1 delays at Yorkdale after an alarm [5] (40 characters)", {"characters": 120})
        self.assertEqual(fixed, "Line 1 delays at Yorkdale after an alarm (40 characters)\nSources: [5]")
        fixed, _ = checks.fix_counts("Bridge shut Monday [2] (9 chars)\nSources: [1]", {})
        self.assertEqual(fixed, "Bridge shut Monday (18 chars)\nSources: [1] [2]")

    def test_latest_rule_names_the_newest_page(self):
        pages = [{"number": 1, "date": "2026-12-26T08:35:00Z"}, {"number": 2, "date": "2026-12-26T21:37:00Z"}, {"number": 3, "date": ""}]
        self.assertIn("[2] (2026-12-26T21:37:00Z)", checks.latest_rule("push alert on the latest TTC delay", pages))
        self.assertEqual(checks.latest_rule("brief me on the TTC", pages), "")

    def test_a_count_on_its_own_line_counts_the_line_above(self):
        fixed, _ = checks.fix_counts("Headline: Bridge closes Monday for repairs\nCharacter count: 12", {})
        self.assertEqual(fixed.splitlines()[1], "Character count: 32")

    def test_limit_rule_only_when_asked(self):
        self.assertEqual(checks.limit_rule({}), "")
        self.assertIn("120 characters", checks.limit_rule({"characters": 120}))
        newsroom = {"timezone": "America/Toronto"}
        self.assertIn("Hard limit", writer_context(newsroom, SUNDAY_NIGHT, request="push alert under 120 characters"))
        self.assertNotIn("Hard limit", writer_context(newsroom, SUNDAY_NIGHT, request="ocvo under 60 words", script=True))


class ConfirmedOnlyTests(unittest.TestCase):
    def test_detects_confirmed_only_asks(self):
        for ask in ("confirmed only reader on the fire", "give me only what's confirmed", "just the confirmed facts", "nothing unconfirmed pls"):
            self.assertTrue(checks.asks_confirmed_only(ask), ask)
        self.assertFalse(checks.asks_confirmed_only("has the city confirmed the closure?"))
        self.assertIn("confirmed facts only", writer_context({}, SUNDAY_NIGHT, request="confirmed only reader"))

    def test_unconfirmed_ledger_claims(self):
        block = ('```newscraft-ledger\n{"claims":[{"claim":"Fire at 12 Main St","status":"confirmed"},'
                 '{"claim":"Police on scene","status":"reported"},{"claim":"No injuries","status":"unverified"}]}\n```')
        self.assertEqual(checks.unconfirmed_claims(block), ["Police on scene", "No injuries"])
        self.assertEqual(checks.unconfirmed_claims(""), [])


class DashTests(unittest.TestCase):
    def test_dashes_become_commas_outside_quotes_tables_and_code(self):
        self.assertEqual(checks.drop_dashes("Two appeals late Monday \u2014 a wanted man and a missing person \u2014 both new."),
                         "Two appeals late Monday, a wanted man and a missing person, both new.")
        self.assertEqual(checks.drop_dashes("Published 5:27 p.m. [2] \u2014 new since the last show."), "Published 5:27 p.m. [2], new since the last show.")
        self.assertEqual(checks.drop_dashes('Chow said "it depends \u2014 on the school."'), 'Chow said "it depends \u2014 on the school."')
        self.assertEqual(checks.drop_dashes("Sources dated Oct. 5\u20137."), "Sources dated Oct. 5\u20137.")
        self.assertEqual(checks.drop_dashes("| a \u2014 b |"), "| a \u2014 b |")
        self.assertEqual(checks.drop_dashes("```\nx \u2014 y\n```"), "```\nx \u2014 y\n```")
        self.assertEqual(checks.drop_dashes("[IN 0:03 -- OUT 0:09 | MAYOR]"), "[IN 0:03 -- OUT 0:09 | MAYOR]")


if __name__ == "__main__":
    unittest.main()
