"""Refund decision helper for Chai Corner Café.

Rules from ``Cafe refund SOP.pdf``:

1. A refund is allowed only within 7 days of purchase.
2. The customer must show the bill.
3. Opened food or drink gets no refund.
4. Refunds above ₹500 need manager approval.

Refunds are paid back the same way the customer paid (cash or UPI).
"""

from __future__ import annotations

import argparse
import math
import sys
from dataclasses import dataclass
from enum import Enum
from typing import Callable, TypeVar

# --- SOP constants ---------------------------------------------------------

REFUND_WINDOW_DAYS = 7
MANAGER_APPROVAL_LIMIT = 500  # INR
PAYMENT_METHODS = ("cash", "upi")


# --- Models ----------------------------------------------------------------


class Decision(str, Enum):
    """Possible outcomes of a refund check."""

    APPROVE = "APPROVE"
    REJECT = "REJECT"
    ASK_MANAGER = "ASK_MANAGER"


@dataclass
class RefundRequest:
    """What the counter staff knows about a refund request."""

    days_since_purchase: int
    has_bill: bool
    is_opened: bool
    amount: float  # INR
    paid_by: str = "cash"

    def __post_init__(self) -> None:
        self.paid_by = self.paid_by.strip().lower()
        if self.paid_by not in PAYMENT_METHODS:
            raise ValueError(f"paid_by must be one of {', '.join(PAYMENT_METHODS)}")
        if self.days_since_purchase < 0:
            raise ValueError("days_since_purchase cannot be negative")
        if not math.isfinite(self.amount) or self.amount <= 0:
            raise ValueError("amount must be a positive number")


@dataclass
class RefundResult:
    """The decision, why it was made, and how to pay the customer back."""

    decision: Decision
    reason: str
    payback_method: str


# --- Rules -----------------------------------------------------------------


def evaluate_refund(request: RefundRequest) -> RefundResult:
    """Apply the SOP rules in order; a rejection beats manager approval.

    Args:
        request: Validated refund request from the counter.

    Returns:
        A decision with a human-readable reason and the payback method.
    """

    def result(decision: Decision, reason: str) -> RefundResult:
        return RefundResult(decision, reason, request.paid_by)

    if request.days_since_purchase > REFUND_WINDOW_DAYS:
        return result(
            Decision.REJECT,
            f"Rejected: purchase was {request.days_since_purchase} days ago "
            f"(limit: {REFUND_WINDOW_DAYS} days).",
        )
    if not request.has_bill:
        return result(Decision.REJECT, "Rejected: no bill was shown.")
    if request.is_opened:
        return result(Decision.REJECT, "Rejected: the item has been opened.")
    if request.amount > MANAGER_APPROVAL_LIMIT:
        return result(
            Decision.ASK_MANAGER,
            f"Needs manager approval: amount {request.amount:g} exceeds "
            f"the {MANAGER_APPROVAL_LIMIT} limit (INR).",
        )
    return result(Decision.APPROVE, "Approved: all SOP rules passed.")


# --- Questionnaire ----------------------------------------------------------

T = TypeVar("T")


def ask_until_valid(prompt: str, convert: Callable[[str], T], hint: str) -> T:
    """Ask one question until the answer can be converted successfully."""
    while True:
        try:
            return convert(input(prompt).strip())
        except ValueError:
            print(f"  {hint}")
        except EOFError as exc:
            raise SystemExit("No more input; refund check cancelled.") from exc


def parse_days(value: str) -> int:
    """Convert a whole, non-negative number of days."""
    days = int(value)
    if days < 0:
        raise ValueError("days cannot be negative")
    return days


def parse_yes_no(value: str) -> bool:
    """Convert yes/no (also y/n) into a boolean."""
    answer = value.lower()
    if answer in ("yes", "y"):
        return True
    if answer in ("no", "n"):
        return False
    raise ValueError("expected yes or no")


def parse_amount_and_method(value: str) -> tuple[float, str]:
    """Convert an answer like '750 upi' into an amount and payment method."""
    parts = value.split()
    if len(parts) != 2:
        raise ValueError("expected two values, e.g. 750 upi")
    try:
        amount = float(parts[0])
    except ValueError as exc:
        raise ValueError("amount must be a number") from exc
    if not math.isfinite(amount) or amount <= 0:
        raise ValueError("amount must be a positive number")
    method = parts[1].lower()
    if method not in PAYMENT_METHODS:
        raise ValueError(f"method must be {', '.join(PAYMENT_METHODS)}")
    return amount, method


def ask_questionnaire() -> RefundRequest:
    """Collect the four SOP answers interactively."""
    print("Refund check - 4 questions")
    days = ask_until_valid(
        "1. Days since purchase? ",
        parse_days,
        "Enter a whole number, e.g. 3.",
    )
    has_bill = ask_until_valid(
        "2. Did the customer show the bill? (yes/no) ",
        parse_yes_no,
        "Answer yes or no.",
    )
    is_opened = ask_until_valid(
        "3. Has the item been opened? (yes/no) ",
        parse_yes_no,
        "Answer yes or no.",
    )
    amount, paid_by = ask_until_valid(
        "4. Refund amount and payment method (e.g. 750 upi)? ",
        parse_amount_and_method,
        "Enter the amount followed by cash or upi, e.g. 750 upi.",
    )
    return RefundRequest(days, has_bill, is_opened, amount, paid_by)


# --- CLI -------------------------------------------------------------------


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    """Parse counter-staff input from command-line flags."""
    parser = argparse.ArgumentParser(
        description="Check a refund request against the Chai Corner Cafe SOP."
    )
    parser.add_argument("--days", type=int, required=True, help="Days since purchase")
    parser.add_argument("--amount", type=float, required=True, help="Refund amount (INR)")
    parser.add_argument("--has-bill", action="store_true", help="Customer showed the bill")
    parser.add_argument("--opened", action="store_true", help="Item has been opened")
    parser.add_argument("--paid-by", choices=PAYMENT_METHODS, default="cash")
    return parser.parse_args(argv)


def request_from_args(args: argparse.Namespace) -> RefundRequest:
    """Build a request from parsed flags."""
    return RefundRequest(
        days_since_purchase=args.days,
        has_bill=args.has_bill,
        is_opened=args.opened,
        amount=args.amount,
        paid_by=args.paid_by,
    )


def print_result(result: RefundResult) -> None:
    """Print the decision and payback details."""
    print(f"Decision: {result.decision.value}")
    print(f"Reason: {result.reason}")
    print(f"Pay back via: {result.payback_method}")


def main(argv: list[str] | None = None) -> None:
    """Run the questionnaire or flag mode, then print the decision."""
    args = sys.argv[1:] if argv is None else argv
    if args:
        request = request_from_args(parse_args(args))
    else:
        request = ask_questionnaire()
    print_result(evaluate_refund(request))


if __name__ == "__main__":
    main()
