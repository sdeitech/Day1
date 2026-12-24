"""Run: python3 -m unittest -v"""
import unittest
from decimal import Decimal as D
import engine

class Acceptance(unittest.TestCase):
    def setUp(self):
        self.ev = engine.load()
        self.values, self.policy = engine.compute(self.ev)

    def ok(self, claim):
        return engine.check(claim, self.ev, self.values)["accepted"]

    def test_1_evidence_resolves(self):
        for f in engine.report()["figures"]:
            for e in f["evidence"]:
                self.assertEqual(self.ev[e]["status"], "verified")

    def test_2_numbers_reproduced(self):
        # Written out by hand from the source files, independent of compute()
        cedar = (D(5460000)*D("0.14") + D(7800000)*D("0.80") + D(9750000)*D("0.815")
                 + D(97500)*D("2.00") - D(12000)*235 - D(1500)*1600)
        self.assertEqual(self.values["Cedar Health"]["net_cost"], cedar)
        self.assertEqual(self.values["Cedar Health"]["access"], D("96.7"))

    def test_3_unsupported_claims_rejected(self):
        for c in ["Cedar Health is great [EV-03]", "Atlas PBM has the lowest net cost",
                  "Atlas PBM has the lowest net cost [EV-99]", "Atlas PBM has the highest network access [EV-05]",
                  "Cedar Health net cost is $1 [EV-01] [EV-02]", "Atlas PBM has the lowest net cost [EV-03]",
                  "Atlas PBM has the lowest net cost and best service [EV-01] [EV-02]"]:
            self.assertFalse(self.ok(c), c)
        self.assertTrue(self.ok("Atlas PBM has the lowest net cost [EV-01] [EV-02]"))

    def test_4_policy_beats_cheapest(self):
        pick, failures = engine.select(self.values, self.policy)
        self.assertEqual(pick, "Cedar Health")
        self.assertTrue(failures["Atlas PBM"])

    def test_5_tampering_withholds_recommendation(self):
        r = engine.report("EV-02")
        self.assertIn("tampered", r["error"])
        self.assertNotIn("recommendation", r)

if __name__ == "__main__":
    unittest.main()
