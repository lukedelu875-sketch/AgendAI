"""Scrittura rapida: da una frase come «dentista giovedì alle 15:30» a un impegno.

Funziona tutto in locale, senza AI e senza spendere nulla. Capisce:
  date    12/03, 12 marzo, 1° febbraio, oggi, domani, dopodomani, giovedì, prossimo martedì,
          settimana prossima venerdì, tra 3 giorni, fra 2 settimane, il 15
  orari   alle 15, ore 9:30, 15.30, h 18, mezzogiorno, «alle 8 di sera», «dalle 15 alle 17», «per 2 ore»
  luogo   presso X, in via Roma 3, in aula 4, c/o X, @ X
  serie   ogni lunedì, ogni giorno, ogni settimana, ogni mese, ogni anno, tutti i martedì
"""
import re
from datetime import date, datetime, timedelta

from . import fallback
from .holidays import GIORNI  # noqa: F401  (comodo per i test)

_WEEKDAYS = {
    "lunedì": 0, "lunedi": 0, "martedì": 1, "martedi": 1, "mercoledì": 2, "mercoledi": 2,
    "giovedì": 3, "giovedi": 3, "venerdì": 4, "venerdi": 4, "sabato": 5, "domenica": 6,
}
_WD = r"(?:luned[iì]|marted[iì]|mercoled[iì]|gioved[iì]|venerd[iì]|sabato|domenica)"
_NUMWORDS = {"un": 1, "uno": 1, "una": 1, "due": 2, "tre": 3, "quattro": 4, "cinque": 5, "sei": 6,
             "sette": 7, "otto": 8, "nove": 9, "dieci": 10, "undici": 11, "dodici": 12}
_NUM = r"(?:\d{1,3}|" + "|".join(_NUMWORDS) + r")"

_AFTER_TOMORROW = re.compile(r"\bdopo\s*domani\b", re.I)
_TOMORROW = re.compile(r"\bdomani\b", re.I)
_TODAY = re.compile(r"\b(?:oggi|stasera|stamattina|stanotte|questa\s+(?:sera|mattina|notte)|"
                    r"questo\s+pomeriggio|nel\s+pomeriggio\s+di\s+oggi)\b", re.I)
_IN_N = re.compile(rf"\b(?:fra|tra)\s+({_NUM})\s+(giorn[oi]|settiman[ae]|mes[ei]|ann[oi])\b", re.I)
_EVERY = re.compile(
    rf"\b(?:ogni|tutti\s+i|tutte\s+le)\s+(giorno|giorni|settimana|settimane|mese|mesi|anno|anni|{_WD})\b", re.I)
_NEXT_WEEK = re.compile(r"\b(?:settimana\s+prossima|prossima\s+settimana|settimana\s+che\s+viene)\b", re.I)
_WEEKDAY = re.compile(rf"\b(?:(prossim[oa]|questo|questa|scors[oa])\s+)?({_WD})(?:\s+(prossim[oa]|scors[oa]))?\b", re.I)
_MONTH_RE = fallback._MONTH_RE
_DAY_OF_MONTH = re.compile(rf"\b(?:il|del)\s+(\d{{1,2}})\b(?!\s*(?:[:/.\-]\d|°|º|(?:{_MONTH_RE})\b))", re.I)
_NOON = re.compile(r"\bmezzogiorno\b", re.I)
_PM_WORD = re.compile(r"\b(?:del\s+pomeriggio|di\s+pomeriggio|di\s+sera|della\s+sera|stasera|di\s+notte|del\s+pomeriggio)\b", re.I)
_DURATION = re.compile(r"\bper\s+(\d{1,2}(?:[.,]5)?|mezz[’']?ora|un[’']?ora|un'ora)\s*(?:ore|ora|h)?\b", re.I)
_LOC = re.compile(
    r"(?:\b(?:presso|c/o|luogo\s*:|dove\s*:)\s*|@\s*|\bin\s+(?=(?:via|viale|piazza|piazzale|corso|largo|aula|sala|palestra|laboratorio)\b))"
    r"([^,;\n]{2,60})", re.I)
_DEADLINE = re.compile(r"\b(scadenza|entro(?:\s+il)?|termine\s+ultimo)\b", re.I)
_EDGE_WORDS = re.compile(
    r"^(?:(?:il|lo|la|le|dal|dalle|del|di|a|ad|al|alle|per|e|ore|entro|fra|tra|ogni|in|con|presso)\b[\s,;:.\-–]*)+|"
    r"(?:[\s,;:.\-–]*\b(?:il|lo|la|le|dal|dalle|del|di|a|ad|al|alle|per|e|ore|entro|fra|tra|ogni|in|alle\s+ore))+$", re.I)


def _merge(spans):
    out = []
    for s, e in sorted(spans):
        if out and s <= out[-1][1]:
            out[-1][1] = max(out[-1][1], e)
        else:
            out.append([s, e])
    return out


def _remove(text: str, spans) -> str:
    out, last = [], 0
    for s, e in _merge(spans):
        out.append(text[last:s])
        out.append(" ")
        last = e
    out.append(text[last:])
    return "".join(out)


def _next_weekday(today: date, wd: int, *, include_today: bool = False) -> date:
    delta = (wd - today.weekday()) % 7
    if delta == 0 and not include_today:
        delta = 7
    return today + timedelta(days=delta)


def _add_months(d: date, n: int) -> date:
    total = d.year * 12 + d.month - 1 + n
    y, m = divmod(total, 12)
    m += 1
    import calendar
    return date(y, m, min(d.day, calendar.monthrange(y, m)[1]))


def _day_of_month(today: date, day: int):
    """Prima occorrenza (oggi compreso) del giorno N del mese."""
    if not 1 <= day <= 31:
        return None
    y, m = today.year, today.month
    for _ in range(14):
        try:
            d = date(y, m, day)
            if d >= today:
                return d
        except ValueError:
            pass
        m += 1
        if m == 13:
            y, m = y + 1, 1
    return None


def _num(word: str) -> int:
    return int(word) if word.isdigit() else _NUMWORDS.get(word.lower(), 1)


def _find_time(text: str, skip):
    """Primo orario e orario di fine: (inizio, fine, spans). Usa le stesse regole della lettura dei PDF."""
    for m in fallback._TIME.finditer(text):
        if any(s <= m.start() < e for s, e in skip):
            continue
        h = int(m.group(1) or m.group(3))
        mi = int(m.group(2) or m.group(4) or 0)
        if not (0 <= h <= 23 and 0 <= mi <= 59):
            continue
        span = [m.start(), m.end()]
        end = ""
        tail = fallback._TIME_END.match(text, m.end())
        if not tail:
            ws = len(text[m.end():]) - len(text[m.end():].lstrip())
            tail = fallback._TIME_END.match(text, m.end() + ws)
        if tail:
            eh, em = int(tail.group(1)), int(tail.group(2) or 0)
            if 0 <= eh <= 23 and 0 <= em <= 59:
                span[1] = tail.end()
                end = (eh, em)
        # «alle 8 di sera» → 20:00 (solo se l'ora è scritta senza il formato 24 ore)
        pm = _PM_WORD.match(text, span[1]) or _PM_WORD.match(text, span[1] + 1)
        if pm and h < 12:
            h += 12
            if end and end[0] < 12:
                end = (end[0] + 12, end[1])
            span[1] = pm.end()
        start = f"{h:02d}:{mi:02d}"
        end_s = f"{end[0]:02d}:{end[1]:02d}" if end and end > (h, mi) else ""
        return start, end_s, [tuple(span)]
    return "", "", []


def parse_quick(text: str, today: date | None = None) -> dict:
    """Interpreta la frase. start_at resta vuoto se non trovo nessuna data."""
    today = today or datetime.now().date()
    raw = re.sub(r"\s+", " ", text or "").strip()
    work = raw
    spans: list[tuple[int, int]] = []
    day: date | None = None
    end_day: date | None = None
    repeat = ""
    notes: list[str] = []

    def take(rx, text_=None):
        m = rx.search(text_ if text_ is not None else work)
        if m:
            spans.append((m.start(), m.end()))
        return m

    # --- serie: «ogni lunedì», «ogni mese»... (va per prima: la parola del giorno fa parte della frase)
    m = take(_EVERY)
    if m:
        w = m.group(1).lower()
        if w in ("giorno", "giorni"):
            repeat = "daily"
            day = today
        elif w in ("settimana", "settimane"):
            repeat = "weekly"
        elif w in ("mese", "mesi"):
            repeat = "monthly"
        elif w in ("anno", "anni"):
            repeat = "yearly"
        else:
            repeat = "weekly"
            day = _next_weekday(today, _WEEKDAYS[w], include_today=True)

    # --- date esplicite (12/03, 12 marzo...)
    found = [d for d in fallback._find_dates(work, today) if not any(s <= d[2] < e for s, e in spans)]
    if found:
        day = found[0][0]
        spans.append((found[0][2], found[0][3]))
        if len(found) > 1 and found[1][0] > day:
            end_day = found[1][0]
            spans.append((found[1][2], found[1][3]))
    elif day is None:
        # --- espressioni relative
        if take(_AFTER_TOMORROW):
            day = today + timedelta(days=2)
        elif take(_TOMORROW):
            day = today + timedelta(days=1)
        elif take(_TODAY):
            day = today
        else:
            m = take(_IN_N)
            if m:
                n, unit = _num(m.group(1)), m.group(2).lower()
                if unit.startswith("giorn"):
                    day = today + timedelta(days=n)
                elif unit.startswith("settiman"):
                    day = today + timedelta(weeks=n)
                elif unit.startswith("mes"):
                    day = _add_months(today, n)
                else:
                    day = _add_months(today, 12 * n)
            else:
                nw = take(_NEXT_WEEK)
                m = next((x for x in _WEEKDAY.finditer(work)
                          if not any(s <= x.start(2) < e for s, e in spans)), None)
                if m:
                    spans.append((m.start(2), m.end(2)) if nw else (m.start(), m.end()))
                    wd = _WEEKDAYS[m.group(2).lower()]
                    if nw:
                        monday = today - timedelta(days=today.weekday()) + timedelta(days=7)
                        day = monday + timedelta(days=wd)
                    else:
                        word = (m.group(1) or m.group(3) or "").lower()
                        day = _next_weekday(today, wd, include_today=word.startswith("quest"))
                else:
                    m = _DAY_OF_MONTH.search(work)
                    if m:
                        d = _day_of_month(today, int(m.group(1)))
                        if d:
                            day = d
                            spans.append((m.start(), m.end()))
    # un giorno della settimana scritto insieme a una data («sabato 21 marzo») va tolto dal titolo
    for m in _WEEKDAY.finditer(work):
        if not any(s <= m.start(2) < e for s, e in spans) and found:
            spans.append((m.start(), m.end()))

    # --- «ogni settimana/mese/anno» senza data: parte da oggi
    if repeat and day is None:
        day = today

    # --- orario
    start_t, end_t, tspans = _find_time(work, spans)
    spans += tspans
    if not start_t and take(_NOON):
        start_t = "12:00"
    if start_t and not end_t:
        dm = _DURATION.search(work)
        if dm:
            spans.append((dm.start(), dm.end()))
            raw_d = dm.group(1).lower().replace(",", ".")
            hours = 0.5 if raw_d.startswith("mezz") else 1.0 if raw_d.startswith("un") else float(raw_d)
            h, mi = map(int, start_t.split(":"))
            total = h * 60 + mi + int(hours * 60)
            if total < 24 * 60:
                end_t = f"{total // 60:02d}:{total % 60:02d}"

    # --- luogo (dopo aver tolto date e orari, così non si porta dietro «alle 15»)
    rest = _remove(work, spans)
    place = ""
    lm = _LOC.search(rest)
    if lm:
        place = lm.group(1).strip(" ,;.")
        keyword = rest[lm.start():lm.start(1)].strip().lower()
        if keyword.startswith("in "):
            place = place   # «in via Roma 3» → «via Roma 3» (la parola «in» resta fuori)
        rest = rest[:lm.start()] + " " + rest[lm.end():]

    # --- titolo
    deadline = bool(_DEADLINE.search(rest))
    rest = _DEADLINE.sub(" ", rest)
    title = re.sub(r"\s+", " ", rest).strip(" ,;:.-–—")
    for _ in range(3):
        title = _EDGE_WORDS.sub("", title).strip(" ,;:.-–—")
    if deadline:
        title = f"Scadenza: {title}" if title else "Scadenza"
    title = (title[:1].upper() + title[1:]) if title else "Impegno"

    all_day = not start_t
    start_at = ""
    end_at = ""
    if day:
        start_at = f"{day:%Y-%m-%d}" if all_day else f"{day:%Y-%m-%d}T{start_t}"
        if end_day:
            end_at = f"{end_day:%Y-%m-%d}" if all_day else f"{end_day:%Y-%m-%d}T{end_t or start_t}"
        elif end_t:
            end_at = f"{day:%Y-%m-%d}T{end_t}"
    else:
        notes.append("Non ho trovato la data.")
    return {
        "title": title[:120], "start_at": start_at, "end_at": end_at, "all_day": all_day,
        "location": place[:200], "summary": "", "repeat": repeat,
        "found": {"date": bool(day), "time": bool(start_t)}, "notes": notes,
    }
