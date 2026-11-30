"""Ripetizione degli impegni: da una data iniziale calcola tutte le date della serie."""
import calendar
from datetime import date, timedelta

MAX_OCCURRENCES = 120
MAX_YEARS_AHEAD = 5
REPEATS = ("daily", "weekdays", "weekly", "biweekly", "monthly", "yearly")

# quante volte, se non si sceglie né una data di fine né un numero
DEFAULT_COUNT = {"daily": 14, "weekdays": 10, "weekly": 12, "biweekly": 8, "monthly": 12, "yearly": 5}


def _add_months(d: date, months: int, day: int) -> date:
    """Sposta di N mesi tenendo il giorno originale (il 31 diventa l'ultimo giorno dei mesi corti)."""
    total = d.year * 12 + (d.month - 1) + months
    year, month = divmod(total, 12)
    month += 1
    return date(year, month, min(day, calendar.monthrange(year, month)[1]))


def occurrences(start: date, repeat: str, *, count: int = 0, until: date | None = None) -> list[date]:
    """Date della serie, la prima è `start`. Ci si ferma al numero scelto, alla data di fine o al tetto."""
    if repeat not in REPEATS:
        return [start]
    limit = min(MAX_OCCURRENCES, count) if count and count > 0 else MAX_OCCURRENCES
    horizon = date(start.year + MAX_YEARS_AHEAD, start.month, min(start.day, 28))
    if until:
        horizon = min(horizon, until)
    elif not count:
        limit = DEFAULT_COUNT[repeat]

    out: list[date] = []
    i = 0
    while len(out) < limit:
        if repeat == "daily":
            d = start + timedelta(days=i)
        elif repeat == "weekdays":
            d = start + timedelta(days=i)
            if d.weekday() >= 5:
                i += 1
                continue
        elif repeat == "weekly":
            d = start + timedelta(weeks=i)
        elif repeat == "biweekly":
            d = start + timedelta(weeks=2 * i)
        elif repeat == "monthly":
            d = _add_months(start, i, start.day)
        else:  # yearly
            year = start.year + i
            d = date(year, start.month, min(start.day, calendar.monthrange(year, start.month)[1]))
        i += 1
        if d > horizon:
            break
        out.append(d)
    return out or [start]
