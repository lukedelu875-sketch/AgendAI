from datetime import date

from app import holidays, ics, quick, recur

TODAY = date(2026, 11, 25)   # mercoledì


# ---------- festività ----------
def test_pasqua():
    assert holidays.easter(2026) == date(2026, 4, 5)
    assert holidays.easter(2027) == date(2027, 3, 28)
    assert holidays.easter(2025) == date(2025, 4, 20)


def test_festivi_nazionali_e_4_ottobre():
    n26 = {i["date"]: i["name"] for i in holidays.national(2026)}
    assert "2026-10-04" in n26 and "2026-12-08" in n26 and "2026-04-06" in n26
    assert len(n26) == 13
    assert "2025-10-04" not in {i["date"] for i in holidays.national(2025)}


def test_ponte_e_weekend():
    items = {i["date"]: i for i in holidays.year_items(2026)}
    assert "lunedì 7 dicembre" in items["2026-12-08"]["note"]       # l'8 dicembre 2026 è martedì
    assert "Weekend lungo" in items["2026-12-25"]["note"]            # venerdì
    assert items["2026-04-05"]["note"] == ""                         # Pasqua


def test_patrono_si_unisce_a_san_francesco():
    items = {i["date"]: i for i in holidays.year_items(2026, patron="bologna")}
    assert "San Petronio" in items["2026-10-04"]["name"] and "San Francesco" in items["2026-10-04"]["name"]
    rimini = {i["date"]: i for i in holidays.year_items(2026, patron="rimini")}
    assert "San Gaudenzo" in rimini["2026-10-14"]["name"]


def test_ricorrenze():
    obs = {i["name"]: i["date"] for i in holidays.observances(2026)}
    assert obs["Festa della mamma"] == "2026-05-10"
    assert obs["Black Friday"] == "2026-11-27"
    assert obs["Ora legale: lancette avanti di un’ora"] == "2026-03-29"
    assert obs["Ora solare: lancette indietro di un’ora"] == "2026-10-25"
    assert obs["Martedì grasso (Carnevale)"] == "2026-02-17"


def test_vacanze_scolastiche_a_cavallo_d_anno():
    for year in (2026, 2027):
        school = [i for i in holidays.year_items(year, school="er") if i["kind"] == "school"]
        assert any(i["name"] == "Vacanze di Natale" and i["end"] == "2027-01-06" for i in school)
    assert not [i for i in holidays.year_items(2026) if i["kind"] == "school"]


# ---------- ripetizioni ----------
def test_ripetizioni():
    assert recur.occurrences(date(2026, 12, 7), "weekly", count=3) == [date(2026, 12, 7), date(2026, 12, 14), date(2026, 12, 21)]
    m = recur.occurrences(date(2026, 1, 31), "monthly", count=3)
    assert m == [date(2026, 1, 31), date(2026, 2, 28), date(2026, 3, 31)]
    y = recur.occurrences(date(2028, 2, 29), "yearly", count=3)
    assert y == [date(2028, 2, 29), date(2029, 2, 28), date(2030, 2, 28)]
    u = recur.occurrences(date(2026, 12, 1), "daily", until=date(2026, 12, 3))
    assert len(u) == 3
    wk = recur.occurrences(date(2026, 12, 4), "weekdays", count=3)   # venerdì
    assert wk == [date(2026, 12, 4), date(2026, 12, 7), date(2026, 12, 8)]
    assert len(recur.occurrences(date(2026, 1, 1), "daily", count=9999)) == recur.MAX_OCCURRENCES
    assert recur.occurrences(date(2026, 1, 1), "boh") == [date(2026, 1, 1)]


# ---------- scrittura rapida ----------
CASES = [
    ("dentista giovedì alle 15:30", "Dentista", "2026-11-26T15:30", "", "", ""),
    ("Pranzo con Marco domani ore 13", "Pranzo con Marco", "2026-11-26T13:00", "", "", ""),
    ("verifica di inglese 12 gennaio", "Verifica di inglese", "2027-01-12", "", "", ""),
    ("riunione dalle 15 alle 17 il 3 dicembre in aula 4", "Riunione", "2026-12-03T15:00", "2026-12-03T17:00", "aula 4", ""),
    ("cena stasera alle 8 di sera", "Cena", "2026-11-25T20:00", "", "", ""),
    ("chiamare nonna tra 2 settimane", "Chiamare nonna", "2026-12-09", "", "", ""),
    ("ogni lunedì palestra alle 18", "Palestra", "2026-11-30T18:00", "", "", "weekly"),
    ("compleanno di Luca 14 marzo", "Compleanno di Luca", "2027-03-14", "", "", ""),
    ("entro il 10 dicembre pagare bollo", "Scadenza: pagare bollo", "2026-12-10", "", "", ""),
    ("ripetizioni sabato 28 novembre 16:00 per 2 ore presso casa Rossi", "Ripetizioni", "2026-11-28T16:00", "2026-11-28T18:00", "casa Rossi", ""),
    ("settimana prossima venerdì colloquio", "Colloquio", "2026-12-04", "", "", ""),
    ("il 15 bolletta", "Bolletta", "2026-12-15", "", "", ""),
    ("dopodomani esame alle 9", "Esame", "2026-11-27T09:00", "", "", ""),
    ("gita dal 12/01 al 14/01", "Gita", "2027-01-12", "2027-01-14", "", ""),
    ("pranzo a mezzogiorno oggi", "Pranzo", "2026-11-25T12:00", "", "", ""),
    ("ogni giorno vitamine alle 8", "Vitamine", "2026-11-25T08:00", "", "", "daily"),
]


def test_scrittura_rapida():
    for text, title, start, end, place, repeat in CASES:
        r = quick.parse_quick(text, TODAY)
        got = (r["title"], r["start_at"], r["end_at"], r["location"], r["repeat"])
        assert got == (title, start, end, place, repeat), text


def test_senza_data():
    r = quick.parse_quick("comprare latte", TODAY)
    assert r["start_at"] == "" and r["title"] == "Comprare latte" and not r["found"]["date"]
    assert quick.parse_quick("   ", TODAY)["title"] == "Impegno"


# ---------- .ics ----------
def test_ics():
    evs = [
        {"id": 1, "title": "Dentista, studio; Rossi", "summary": "Porta la tessera\nsanitaria", "location": "Via Roma 1",
         "start_at": "2026-12-03T15:00", "end_at": "", "all_day": 0, "created_at": "2026-11-25T10:00:00"},
        {"id": 2, "title": "Vacanze di Natale " * 6, "summary": "", "location": "", "start_at": "2026-12-24",
         "end_at": "2027-01-06", "all_day": 1, "created_at": "2026-11-25T10:00:00"},
    ]
    raw = ics.build_ics(evs, "Europe/Rome", "Test", 30)
    text = raw.decode("utf-8")
    assert text.startswith("BEGIN:VCALENDAR\r\n") and text.endswith("END:VCALENDAR\r\n")
    assert "DTSTART:20261203T140000Z" in text and "DTEND:20261203T150000Z" in text   # CET = UTC+1
    assert "SUMMARY:Dentista\\, studio\\; Rossi" in text and "sanitaria" in text and "\\n" in text
    assert "DTSTART;VALUE=DATE:20261224" in text and "DTEND;VALUE=DATE:20270107" in text   # fine esclusiva
    assert "TRIGGER:-PT30M" in text
    assert all(len(l.encode()) <= 75 for l in text.split("\r\n"))
    assert "BEGIN:VALARM" not in ics.build_ics(evs, alarm_minutes=0).decode()
