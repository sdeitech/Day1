import unittest

from order_booking_agent import OrderBookingAgent


class OrderBookingAgentTests(unittest.TestCase):
    def setUp(self) -> None:
        self.agent = OrderBookingAgent()

    def test_confirmed_checkout_places_order_and_reduces_stock(self) -> None:
        self.agent.process("add 2 coffee")
        checkout_message = self.agent.process("checkout")
        response = self.agent.process("yes")

        self.assertIn("Reply yes", checkout_message)
        self.assertIn("placed successfully", response)
        self.assertEqual(self.agent.products["coffee"].stock, 8)
        self.assertEqual(self.agent.cart, {})
        self.assertIsNotNone(self.agent.last_order)

    def test_cancelled_checkout_preserves_cart_and_stock(self) -> None:
        self.agent.process("add 2 coffee")
        self.agent.process("checkout")
        response = self.agent.process("no")

        self.assertIn("cancelled", response)
        self.assertEqual(self.agent.cart, {"coffee": 2})
        self.assertEqual(self.agent.products["coffee"].stock, 10)

    def test_rejects_quantity_above_available_stock(self) -> None:
        response = self.agent.process("add 11 coffee")

        self.assertIn("Only 10 more", response)
        self.assertEqual(self.agent.cart, {})

    def test_rejects_invalid_quantity(self) -> None:
        response = self.agent.process("add two tea")

        self.assertIn("whole number", response)
        self.assertEqual(self.agent.cart, {})


if __name__ == "__main__":
    unittest.main()
