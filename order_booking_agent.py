"""A small, dependency-free command-line agent for booking product orders."""

from dataclasses import dataclass
from uuid import uuid4


@dataclass(frozen=True)
class Product:
    name: str
    price: float
    stock: int


class OrderBookingAgent:
    def __init__(self) -> None:
        self.products = {
            "coffee": Product("Coffee", 8.50, 10),
            "tea": Product("Tea", 5.00, 12),
            "sandwich": Product("Sandwich", 7.25, 8),
        }
        self.cart: dict[str, int] = {}
        self.pending_checkout = False
        self.last_order: dict[str, object] | None = None

    def process(self, message: str) -> str:
        command = message.strip()
        lowered = command.lower()

        if self.pending_checkout:
            if lowered in {"yes", "y", "confirm"}:
                return self._place_order()
            if lowered in {"no", "n", "cancel"}:
                self.pending_checkout = False
                return "Checkout cancelled. Your cart is unchanged."
            return "Please answer yes to place the order or no to cancel checkout."

        if lowered in {"help", "?"}:
            return (
                "Commands: catalog, add <quantity> <product>, cart, "
                "checkout, clear, quit."
            )
        if lowered == "catalog":
            return self._show_catalog()
        if lowered == "cart":
            return self._show_cart()
        if lowered == "checkout":
            return self._checkout()
        if lowered == "clear":
            self.cart.clear()
            return "Cart cleared."
        if lowered == "quit":
            return "Goodbye!"
        if lowered.startswith("add "):
            return self._add_to_cart(command[4:])
        return "I didn't understand that. Type 'help' to see available commands."

    def _show_catalog(self) -> str:
        lines = ["Available products:"]
        for key, product in self.products.items():
            lines.append(
                f"- {key}: ${product.price:.2f} ({product.stock} in stock)"
            )
        return "\n".join(lines)

    def _add_to_cart(self, details: str) -> str:
        parts = details.split(maxsplit=1)
        if len(parts) != 2:
            return "Use: add <quantity> <product> (for example: add 2 coffee)."

        try:
            quantity = int(parts[0])
        except ValueError:
            return "Quantity must be a whole number greater than zero."
        if quantity <= 0:
            return "Quantity must be a whole number greater than zero."

        product_key = parts[1].strip().lower()
        product = self.products.get(product_key)
        if product is None:
            return f"Sorry, '{product_key}' isn't in the catalog. Type 'catalog'."

        already_in_cart = self.cart.get(product_key, 0)
        if already_in_cart + quantity > product.stock:
            available = product.stock - already_in_cart
            return f"Only {available} more {product_key} can be added."

        self.cart[product_key] = already_in_cart + quantity
        return f"Added {quantity} {product_key} to your cart."

    def _show_cart(self) -> str:
        if not self.cart:
            return "Your cart is empty."

        lines = ["Your cart:"]
        total = 0.0
        for key, quantity in self.cart.items():
            product = self.products[key]
            subtotal = product.price * quantity
            total += subtotal
            lines.append(f"- {quantity} x {product.name}: ${subtotal:.2f}")
        lines.append(f"Total: ${total:.2f}")
        return "\n".join(lines)

    def _checkout(self) -> str:
        if not self.cart:
            return "Your cart is empty. Add a product before checkout."

        self.pending_checkout = True
        return f"{self._show_cart()}\nReply yes to place this order or no to cancel."

    def _place_order(self) -> str:
        order_id = uuid4().hex[:8].upper()
        items = dict(self.cart)
        total = sum(self.products[key].price * qty for key, qty in items.items())
        self.last_order = {"id": order_id, "items": items, "total": total}
        for key, quantity in items.items():
            product = self.products[key]
            self.products[key] = Product(
                product.name, product.price, product.stock - quantity
            )
        self.cart.clear()
        self.pending_checkout = False
        return f"Order {order_id} placed successfully. Total: ${total:.2f}."


def main() -> None:
    agent = OrderBookingAgent()
    print("Order Booking Agent. Type 'help' for commands.")
    while True:
        try:
            message = input("> ")
        except (EOFError, KeyboardInterrupt):
            print("\nGoodbye!")
            break
        response = agent.process(message)
        print(response)
        if message.strip().lower() == "quit":
            break


if __name__ == "__main__":
    main()
