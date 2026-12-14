"""Tests for the checks. They need no API key.   Run with:  python -m unittest discover tests"""
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path[:0] = [str(ROOT), str(ROOT / "servers")]

import freight_server  # noqa: E402
import medical_server  # noqa: E402
from agent import ExtractionAgent  # noqa: E402
from extraction import find_all, run, to_saved  # noqa: E402
from guardrails import InputRejected, check_input  # noqa: E402

TODAY = "2026-12-14"


def one(server, text, field, value, quote, **extra):
    """Submit one field; return its row in the result."""
    result = run(server.FIELDS, [{"field": field, "value": value, "quote": quote, "item": 1, **extra}],
                 {"text": text}, TODAY, server.cross_check)
    path = field.replace("[]", "[0]")
    rows = {r["field"]: r for r in result["fields"]}
    row = rows.get(path) or rows[field.split("[]")[0] + "[]"]  # an empty list has one row, "medications[]"
    if row["start"] is not None:
        assert text[row["start"]:row["end"]] == row["quote"], "position does not match the quote"
    return row


def medical(*args, **extra):
    return one(medical_server, *args, **extra)


def freight(*args, **extra):
    return one(freight_server, *args, **extra)


class Positions(unittest.TestCase):
    def test_points_at_the_value_not_the_whole_quote(self):
        row = freight("12 pallets of auto parts", "commodity", "auto parts", "12 pallets of auto parts")
        self.assertEqual((row["status"], row["start"], row["end"]), ("extracted", 14, 24))

    def test_ignores_case_spacing_and_punctuation(self):
        self.assertEqual(find_all("Dose: 500mg", "the dose  500 MG."), [(4, 16)])

    def test_whole_words_only(self):
        self.assertEqual(find_all("art", "auto parts"), [])

    def test_hindi(self):
        row = medical("मरीज़ का नाम सुनीता देवी है", "patient_name", "सुनीता देवी", "नाम सुनीता देवी")
        self.assertEqual((row["status"], row["quote"]), ("extracted", "सुनीता देवी"))

    def test_same_dose_twice_points_at_the_right_medicine(self):
        text = "Azithromycin 500 mg once a day, Paracetamol 500 mg twice a day"
        fields = [{"field": f"medications[].{part}", "item": i, "value": v, "quote": v}
                  for i, name in ((1, "Azithromycin"), (2, "Paracetamol")) for part, v in (("name", name), ("dose", "500 mg"))]
        rows = {r["field"]: r for r in run(medical_server.FIELDS, fields, {"text": text}, TODAY)["fields"]}
        self.assertEqual(rows["medications[0].dose"]["start"], text.index("500"))
        self.assertEqual(rows["medications[1].dose"]["start"], text.rindex("500"))

    def test_audio_time(self):
        source = {"text": "Hello there. I am 45 years old.", "segments": [
            {"start": 0, "end": 12, "from_sec": 0, "to_sec": 2}, {"start": 13, "end": 31, "from_sec": 3, "to_sec": 6}]}
        rows = run(medical_server.FIELDS, [{"field": "age", "value": 45, "quote": "45 years old"}], source, TODAY)["fields"]
        age = next(r for r in rows if r["field"] == "age")
        self.assertEqual((age["audio_from"], age["audio_to"]), (3, 6))


class Status(unittest.TestCase):
    def test_not_mentioned_is_null(self):
        result = run(freight_server.FIELDS, [], {"text": "hello"}, TODAY)
        self.assertTrue(all(r["value"] is None and r["status"] == "missing" for r in result["fields"]))
        self.assertIn("contact_phone", result["missing_required"])

    def test_invented_quote_is_rejected(self):
        row = medical("I have a cough", "chief_complaint", "fever", "I have a fever")
        self.assertEqual((row["value"], row["status"]), (None, "missing"))

    def test_value_without_quote_is_rejected(self):
        self.assertIsNone(medical("I have a cough", "chief_complaint", "cough", None)["value"])

    def test_llm_cannot_claim_extracted(self):
        row = medical("He has a cough", "sex", "male", "He has", status="extracted")
        self.assertEqual((row["value"], row["status"]), ("male", "inferred"))

    def test_llm_may_be_less_sure(self):
        row = freight("Karan S.: send me a rate", "customer_name", "Karan S.", "Karan S.", status="inferred")
        self.assertEqual(row["status"], "inferred")

    def test_inferred_values_are_listed(self):
        text = "Send 12 pallets, total 8 tons"
        result = run(freight_server.FIELDS, [{"field": "package_count", "value": 12, "quote": "12 pallets"},
                                             {"field": "weight_kg", "value": 8000, "quote": "8 tons"}], {"text": text}, TODAY)
        self.assertEqual([(i["field"], i["value"], i["quote"]) for i in result["inferred"]], [("weight_kg", 8000, "8 tons")])
        self.assertIn("converted", result["inferred"][0]["reason"])
        self.assertEqual(to_saved(result, {"text": text}, TODAY)["inferred"], result["inferred"])


class MedicalRules(unittest.TestCase):
    def test_diagnosis_is_never_inferred(self):
        self.assertIsNone(medical("fever and body ache", "diagnosis", "dengue", "fever and body ache")["value"])

    def test_dose_is_never_changed(self):
        self.assertIsNone(medical("Paracetamol 500 mg", "medications[].dose", "650 mg", "Paracetamol 500 mg")["value"])

    def test_age(self):
        self.assertIsNone(medical("I am 45", "age", 54, "I am 45")["value"])
        self.assertIsNone(medical("I am 450", "age", 450, "I am 450")["value"])
        self.assertIsNone(medical("6 months old baby", "age", 6, "6 months old")["value"])
        self.assertEqual(medical("6 months old baby", "age", 0.5, "6 months old")["value"], 0.5)

    def test_bp_upside_down(self):
        fields = [{"field": "vitals.bp_systolic", "value": 80, "quote": "80 over 120"},
                  {"field": "vitals.bp_diastolic", "value": 120, "quote": "80 over 120"}]
        record = run(medical_server.FIELDS, fields, {"text": "BP 80 over 120"}, TODAY, medical_server.cross_check)["record"]
        self.assertEqual(record["vitals"], {"bp_systolic": None, "bp_diastolic": None})

    def test_sex_not_from_name(self):
        fields = [{"field": "patient_name", "value": "Sunita Devi", "quote": "Sunita Devi"},
                  {"field": "sex", "value": "female", "quote": "Sunita Devi"}]
        record = run(medical_server.FIELDS, fields, {"text": "I am Sunita Devi"}, TODAY, medical_server.cross_check)["record"]
        self.assertEqual((record["patient_name"], record["sex"]), ("Sunita Devi", None))

    def test_follow_up(self):
        self.assertEqual(medical("come after 5 days", "follow_up_date", "2026-12-19", "after 5 days")["value"], "2026-12-19")
        self.assertIsNone(medical("come after 5 days", "follow_up_date", "2026-12-20", "after 5 days")["value"])
        self.assertIsNone(medical("come on 1 January 2020", "follow_up_date", "2020-01-01", "1 January 2020")["value"])


class FreightRules(unittest.TestCase):
    def test_tons(self):
        row = freight("Approximately 8 tons.", "weight_kg", 8000, "8 tons")
        self.assertEqual((row["value"], row["status"]), (8000, "inferred"))
        self.assertIsNone(freight("Approximately 8 tons.", "weight_kg", 8, "8 tons")["value"])

    def test_total_weight_not_weight_per_package(self):
        self.assertIsNone(freight("12 pallets, 500 kg each", "weight_kg", 500, "500 kg")["value"])
        self.assertIsNone(freight("12 pallets, 500 kg per pallet", "weight_kg", 500, "500 kg per pallet")["value"])
        row = freight("Total 1,200 kg, each carton is 2 ft", "weight_kg", 1200, "1,200 kg")
        self.assertEqual((row["value"], row["quote"]), (1200, "1,200"))

    def test_weight_per_package_times_count(self):
        text = "80 drums of thinner, around 200 kg each drum"
        row = freight(text, "weight_kg", 16000, "200 kg each drum")
        self.assertEqual((row["value"], row["status"]), (16000, "inferred"))
        self.assertEqual(freight(text, "weight_kg", 16000, "200 kg")["value"], 16000)
        self.assertIsNone(freight(text, "weight_kg", 18000, "200 kg each drum")["value"])  # no 90 in the text

    def test_phone(self):
        self.assertEqual(freight("call 98765 43210", "contact_phone", "9876543210", "98765 43210")["value"], "9876543210")
        self.assertEqual(freight("call +919876543210", "contact_phone", "+919876543210", "+919876543210")["value"], "9876543210")
        self.assertIsNone(freight("call 98765", "contact_phone", "98765", "98765")["value"])

    def test_pincode(self):
        self.assertIsNone(freight("pin 4000001", "origin_pincode", "400001", "pin 4000001")["value"])
        self.assertIsNone(freight("from Mumbai", "origin_pincode", "400001", "Mumbai")["value"])

    def test_spoken_email(self):
        row = freight("mail raj at gmail dot com", "contact_email", "raj@gmail.com", "raj at gmail dot com")
        self.assertEqual((row["value"], row["status"]), ("raj@gmail.com", "extracted"))
        row = freight("mail raj at gmail dot com", "contact_email", "raj at gmail dot com", "raj at gmail dot com")
        self.assertEqual(row["value"], "raj@gmail.com")

    def test_hazardous(self):
        self.assertIs(freight("Material is, nonhazardous", "hazardous", "no", "nonhazardous")["value"], False)
        self.assertIsNone(freight("it is not hazardous", "hazardous", "yes", "not hazardous")["value"])

    def test_placeholder_city(self):
        self.assertIsNone(freight("from XYZD2 source", "origin_city", "XYZD2", "XYZD2")["value"])

    def test_dates(self):
        self.assertEqual(freight("pickup 5 January 2027", "pickup_date", "2027-01-05", "5 January 2027")["status"], "extracted")
        self.assertIsNone(freight("pickup 5 January 2027", "pickup_date", "2027-01-06", "5 January 2027")["value"])
        self.assertIsNone(freight("early next month", "pickup_date", "2027-01-01", "early next month")["value"])
        row = freight("early next month", "pickup_date", "2027-01-01/2027-01-10", "early next month")
        self.assertEqual(row["status"], "inferred")
        self.assertIsNone(freight("next week", "pickup_date", "2026-12-15/2026-12-21", "next week")["value"])
        self.assertIsNotNone(freight("next week", "pickup_date", "2026-12-21/2026-12-27", "next week")["value"])


class Agent(unittest.TestCase):
    def test_list_entries_do_not_overwrite_each_other(self):
        keys = ExtractionAgent._by_key([{"field": "history[]", "value": "a"}, {"field": "history[]", "value": "b"}], ["history[]"])
        self.assertEqual(list(keys), [("history[]", 1), ("history[]", 2)])

    def test_medicines_without_numbers_are_refused(self):
        with self.assertRaises(ValueError):
            ExtractionAgent._by_key([{"field": "medications[].dose", "value": "1"}, {"field": "medications[].dose", "value": "2"}],
                                    ["medications[].dose"])

    def test_sloppy_field_names(self):
        names = ["age", "history[]", "medications[].name"]
        fields = [{"field": "history"}, {"field": "medications.name", "item": 1}, {"field": "medications[1].name"}, {"field": "x"}]
        self.assertEqual(list(ExtractionAgent._by_key(fields, names)),
                         [("history[]", 1), ("medications[].name", 1), ("medications[].name", 2)])

    def test_rejected_value_is_remembered(self):
        key, problem = ("contact_phone", None), {"field": "contact_phone", "item": None, "problem": "too short"}
        second, third = {key: {"value": None, "reason": "bad"}}, {key: {"value": None, "reason": "bad"}}
        ExtractionAgent._remember_rejected(second, {key: {"value": "98765"}}, [problem])
        ExtractionAgent._remember_rejected(third, second, [])
        self.assertEqual(third[key]["reason"], "rejected '98765': too short")

    def test_input_limits(self):
        for bad in ("", "hi", "word " * 20000):
            with self.assertRaises(InputRejected):
                check_input(bad)


if __name__ == "__main__":
    unittest.main()
