"""Festività, ricorrenze e vacanze scolastiche italiane, calcolate qui: nessun servizio esterno.

Ogni voce è un dizionario:
    {"date": "YYYY-MM-DD", "end": "YYYY-MM-DD" (solo per i periodi), "name": str,
     "kind": "holiday" | "obs" | "school", "note": str}

- holiday: giorno festivo (si sta a casa da scuola e dal lavoro)
- obs:     ricorrenza che non è festiva (Festa della mamma, Halloween, cambio dell'ora...)
- school:  vacanze o date del calendario scolastico regionale
"""
from datetime import date, timedelta

GIORNI = ["lunedì", "martedì", "mercoledì", "giovedì", "venerdì", "sabato", "domenica"]
MESI = ["gennaio", "febbraio", "marzo", "aprile", "maggio", "giugno", "luglio", "agosto",
        "settembre", "ottobre", "novembre", "dicembre"]

# Santo patrono: chiave -> (città, mese, giorno, santo). Il giorno del patrono è festa solo in quel comune.
PATRONS = {
    "bologna": ("Bologna", 10, 4, "San Petronio"),
    "rimini": ("Rimini", 10, 14, "San Gaudenzo"),
    "ravenna": ("Ravenna", 7, 23, "Sant'Apollinare"),
    "forli": ("Forlì", 2, 4, "Madonna del Fuoco"),
    "cesena": ("Cesena", 6, 24, "San Giovanni Battista"),
    "modena": ("Modena", 1, 31, "San Geminiano"),
    "parma": ("Parma", 1, 13, "Sant'Ilario"),
    "reggio": ("Reggio Emilia", 11, 24, "San Prospero"),
    "ferrara": ("Ferrara", 4, 23, "San Giorgio"),
    "piacenza": ("Piacenza", 7, 4, "Sant'Antonino"),
    "roma": ("Roma", 6, 29, "Santi Pietro e Paolo"),
    "milano": ("Milano", 12, 7, "Sant'Ambrogio"),
    "torino": ("Torino", 6, 24, "San Giovanni Battista"),
    "firenze": ("Firenze", 6, 24, "San Giovanni Battista"),
    "genova": ("Genova", 6, 24, "San Giovanni Battista"),
    "venezia": ("Venezia", 4, 25, "San Marco"),
    "verona": ("Verona", 5, 21, "San Zeno"),
    "trieste": ("Trieste", 11, 3, "San Giusto"),
    "napoli": ("Napoli", 9, 19, "San Gennaro"),
    "bari": ("Bari", 12, 6, "San Nicola"),
    "palermo": ("Palermo", 7, 15, "Santa Rosalia"),
    "catania": ("Catania", 2, 5, "Sant'Agata"),
    "cagliari": ("Cagliari", 10, 30, "San Saturnino"),
}

# Calendario scolastico dell'Emilia-Romagna, anno 2026/27 (delibera regionale: la tua scuola può
# aggiungere altri giorni di chiusura). (inizio, fine, nome)
SCHOOL_ER = [
    (date(2026, 9, 15), date(2026, 9, 15), "Inizio delle lezioni"),
    (date(2026, 11, 2), date(2026, 11, 2), "Ponte di Ognissanti: scuole chiuse"),
    (date(2026, 12, 24), date(2027, 1, 6), "Vacanze di Natale"),
    (date(2027, 3, 25), date(2027, 3, 30), "Vacanze di Pasqua"),
    (date(2027, 6, 5), date(2027, 6, 5), "Ultimo giorno di scuola"),
]


def easter(year: int) -> date:
    """Domenica di Pasqua (algoritmo di Meeus/Jones/Butcher, calendario gregoriano)."""
    a = year % 19
    b, c = divmod(year, 100)
    d, e = divmod(b, 4)
    f = (b + 8) // 25
    g = (b - f + 1) // 3
    h = (19 * a + b - d - g + 15) % 30
    i, k = divmod(c, 4)
    l = (32 + 2 * e + 2 * i - h - k) % 7
    m = (a + 11 * h + 22 * l) // 451
    month = (h + l - 7 * m + 114) // 31
    day = (h + l - 7 * m + 114) % 31 + 1
    return date(year, month, day)


def _nth_weekday(year: int, month: int, weekday: int, n: int) -> date:
    """L'n-esimo giorno della settimana del mese (weekday: 0 = lunedì)."""
    first = date(year, month, 1)
    return first + timedelta(days=(weekday - first.weekday()) % 7 + 7 * (n - 1))


def _last_weekday(year: int, month: int, weekday: int) -> date:
    nxt = date(year + (month == 12), month % 12 + 1, 1)
    last = nxt - timedelta(days=1)
    return last - timedelta(days=(last.weekday() - weekday) % 7)


def _item(d: date, name: str, kind: str, note: str = "", end: date | None = None) -> dict:
    out = {"date": d.isoformat(), "name": name, "kind": kind, "note": note}
    if end and end != d:
        out["end"] = end.isoformat()
    return out


def national(year: int) -> list[dict]:
    """Giorni festivi in tutta Italia."""
    pasqua = easter(year)
    days = [
        (date(year, 1, 1), "Capodanno"),
        (date(year, 1, 6), "Epifania"),
        (pasqua, "Pasqua"),
        (pasqua + timedelta(days=1), "Lunedì dell’Angelo (Pasquetta)"),
        (date(year, 4, 25), "Festa della Liberazione"),
        (date(year, 5, 1), "Festa dei lavoratori"),
        (date(year, 6, 2), "Festa della Repubblica"),
        (date(year, 8, 15), "Assunzione di Maria (Ferragosto)"),
        (date(year, 11, 1), "Ognissanti"),
        (date(year, 12, 8), "Immacolata Concezione"),
        (date(year, 12, 25), "Natale"),
        (date(year, 12, 26), "Santo Stefano"),
    ]
    if year >= 2026:   # legge 151/2025: il 4 ottobre torna festa nazionale
        days.append((date(year, 10, 4), "San Francesco d’Assisi, patrono d’Italia"))
    return [_item(d, n, "holiday") for d, n in days]


def observances(year: int) -> list[dict]:
    """Ricorrenze che non sono festive."""
    pasqua = easter(year)
    out = [
        (date(year, 1, 27), "Giorno della Memoria"),
        (date(year, 2, 10), "Giorno del Ricordo"),
        (date(year, 2, 14), "San Valentino"),
        (pasqua - timedelta(days=52), "Giovedì grasso"),
        (pasqua - timedelta(days=47), "Martedì grasso (Carnevale)"),
        (pasqua - timedelta(days=46), "Mercoledì delle Ceneri"),
        (date(year, 3, 8), "Festa della donna"),
        (date(year, 3, 19), "Festa del papà"),
        (_last_weekday(year, 3, 6), "Ora legale: lancette avanti di un’ora"),
        (pasqua - timedelta(days=7), "Domenica delle Palme"),
        (pasqua - timedelta(days=3), "Giovedì Santo"),
        (pasqua - timedelta(days=2), "Venerdì Santo"),
        (_nth_weekday(year, 5, 6, 2), "Festa della mamma"),
        (date(year, 10, 2), "Festa dei nonni"),
        (_last_weekday(year, 10, 6), "Ora solare: lancette indietro di un’ora"),
        (date(year, 10, 31), "Halloween"),
        (date(year, 11, 4), "Giornata dell’Unità Nazionale"),
        (_nth_weekday(year, 11, 3, 4) + timedelta(days=1), "Black Friday"),
        (date(year, 12, 24), "Vigilia di Natale"),
        (date(year, 12, 31), "San Silvestro"),
    ]
    if year < 2026:
        out.append((date(year, 10, 4), "San Francesco d’Assisi, patrono d’Italia"))
    return [_item(d, n, "obs") for d, n in out]


def _bridge_note(d: date, name: str) -> str:
    """Un suggerimento breve se la festa cade in un giorno che crea un ponte o un weekend lungo."""
    if name == "Pasqua":
        return ""
    wd = d.weekday()
    if wd == 1:
        p = d - timedelta(days=1)
        return f"Ponte: {GIORNI[p.weekday()]} {p.day} {MESI[p.month - 1]}. Un giorno di ferie e stai a casa 4 giorni."
    if wd == 3:
        p = d + timedelta(days=1)
        return f"Ponte: {GIORNI[p.weekday()]} {p.day} {MESI[p.month - 1]}. Un giorno di ferie e stai a casa 4 giorni."
    if wd in (0, 4):
        return "Weekend lungo di 3 giorni."
    if wd in (5, 6):
        return "Cade nel weekend."
    return ""


def year_items(year: int, *, holidays: bool = True, obs: bool = True,
               patron: str = "", school: str = "") -> list[dict]:
    """Tutte le voci di un anno, in ordine di data."""
    items: list[dict] = []
    if holidays:
        national_items = national(year)
        for it in national_items:
            it["note"] = _bridge_note(date.fromisoformat(it["date"]), it["name"])
        items += national_items
        if patron in PATRONS:
            city, month, day, saint = PATRONS[patron]
            d = date(year, month, day)
            label = f"{saint}, patrono di {city}"
            same = next((it for it in items if it["date"] == d.isoformat()), None)
            if same:   # es. Bologna: il 4 ottobre c'è già San Francesco
                same["name"] += f" e {label}"
            else:
                items.append(_item(d, label, "holiday", _bridge_note(d, label)))
    if obs:
        taken = {(i["date"], i["name"]) for i in items}
        items += [o for o in observances(year) if (o["date"], o["name"]) not in taken]
    if school == "er":
        y0, y1 = date(year, 1, 1), date(year, 12, 31)
        for start, end, name in SCHOOL_ER:
            if end >= y0 and start <= y1:
                items.append(_item(start, name, "school", end=end))
    return sorted(items, key=lambda i: (i["date"], i["kind"] != "holiday", i["name"]))
