from email.message import EmailMessage

import pytest

from app import ai, db, mailer


def make_msg(subject, body="", sender="Marco <marco@example.com>", **headers):
    m = EmailMessage()
    m["Subject"] = subject
    m["From"] = sender
    m["To"] = "me@gmail.com"
    for k, v in headers.items():
        m[k.replace("_", "-")] = v
    if body:
        m.set_content(body)
    return m


@pytest.fixture()
def fake_ai(monkeypatch, fresh_db):
    calls = []

    def fake(text, attachments=()):
        calls.append(text)
        return fake.answer
    fake.answer = [{"title": "Dentista", "start_at": "2026-12-03T15:30", "confidence": 0.9}]
    monkeypatch.setattr(ai, "extract_events", fake)
    fake.calls = calls
    return fake


def test_classify():
    own = {"me@gmail.com"}
    assert mailer.classify("+ dentista giovedì", "x@y.it", own)["command"]
    assert mailer.classify("+ dentista giovedì", "x@y.it", own)["subject"] == "dentista giovedì"
    assert mailer.classify("Agenda: cena", "x@y.it")["subject"] == "cena"
    assert mailer.classify("[agenda] cena", "x@y.it")["command"]
    assert mailer.classify("Dentista", "Io <ME@gmail.com>", own)["self_note"]
    rules = {"ignore": ["@spam.it"], "trust": ["@scuola.it"]}
    assert mailer.classify("Ciao", "a@spam.it", own, rules)["ignored"]
    assert not mailer.classify("+ ciao", "a@spam.it", own, rules)["ignored"]      # il comando vince
    assert mailer.classify("Circolare", "segreteria@scuola.it", own, rules)["auto_confirm"]
    assert not mailer.classify("Ciao", "x@y.it", own)["trusted"]


def test_tutto_nell_oggetto_con_corpo_vuoto(fake_ai):
    msg = make_msg("Dentista giovedì alle 15:30")          # nessun testo nel corpo
    assert mailer.process_message(msg, "id1", frozenset(), {}) == 1
    assert "Oggetto: Dentista giovedì alle 15:30" in fake_ai.calls[0]
    ev = db.list_events("confirmed")[0]
    assert ev["title"] == "Dentista" and ev["source"] == "mail"


def test_oggetto_con_parole_codificate(fake_ai):
    msg = make_msg("Verifica di matematica è il 15/12 ore 10")
    assert mailer.process_message(msg, "id2", frozenset(), {}) == 1


def test_oggetto_senza_data_resta_escluso(fake_ai):
    assert mailer.process_message(make_msg("Ciao come stai"), "id3", frozenset(), {}) == 0
    assert not fake_ai.calls


def test_comando_va_sempre_all_ai(fake_ai):
    msg = make_msg("+ ritiro pacco", sender="Chi <chi@x.it>", List_Unsubscribe="<mailto:x>")
    mailer.process_message(msg, "id4", frozenset(), {})
    assert fake_ai.calls and "Nota:" in fake_ai.calls[0] and "Oggetto: ritiro pacco" in fake_ai.calls[0]


def test_newsletter_ignorata(fake_ai):
    msg = make_msg("Concerto sabato 20 dicembre", "sconti", List_Unsubscribe="<mailto:x>")
    assert mailer.process_message(msg, "id5", frozenset(), {}) == 0 and not fake_ai.calls


def test_mittente_ignorato_e_fidato(fake_ai):
    msg = make_msg("Riunione 12/01 ore 18", sender="a@spam.it")
    assert mailer.process_message(msg, "id6", frozenset(), {"ignore": ["@spam.it"]}) == 0
    fake_ai.answer = [{"title": "Consiglio", "start_at": "2026-12-10T18:00", "confidence": 0.55}]
    msg = make_msg("Consiglio 10/12 ore 18", sender="segreteria@scuola.it")
    mailer.process_message(msg, "id7", frozenset(), {"trust": ["@scuola.it"]})
    assert db.list_events("confirmed")[0]["title"] == "Consiglio"        # 0.55 basta per un mittente fidato
    fake_ai.answer = [{"title": "Altro", "start_at": "2026-12-11T18:00", "confidence": 0.55}]
    mailer.process_message(make_msg("Altro 11/12 ore 18", sender="x@y.it"), "id8", frozenset(), {})
    assert [e["title"] for e in db.list_events("pending")] == ["Altro"]  # sconosciuto: da confermare


def test_promemoria_a_se_stessi_senza_risposta_ai(fake_ai):
    fake_ai.answer = []                                                  # l'AI non trova nulla
    msg = make_msg("Dentista domani alle 15", sender="me@gmail.com")
    assert mailer.process_message(msg, "id9", frozenset({"me@gmail.com"}), {}) == 1
    ev = db.list_events("pending")[0]
    assert ev["title"] == "Dentista" and ev["start_at"].endswith("T15:00") and "senza l'AI" in ev["summary"]


def test_oggetto_vuoto_e_corpo_vuoto(fake_ai):
    assert mailer.process_message(make_msg(""), "id10", frozenset(), {}) == 0


def test_skippable_con_regole():
    from email import message_from_string
    head = message_from_string("From: a@spam.it\nSubject: Ciao\n\n")
    assert mailer._skippable(head, frozenset(), {"ignore": ["@spam.it"]})
    news = message_from_string("From: shop@x.it\nSubject: Offerte\nList-Unsubscribe: <x>\n\n")
    assert mailer._skippable(news)
    cmd = message_from_string("From: shop@x.it\nSubject: =?utf-8?q?+_cena_sabato?=\nList-Unsubscribe: <x>\n\n")
    assert not mailer._skippable(cmd)
