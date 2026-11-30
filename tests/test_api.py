import json

import pytest
from fastapi.testclient import TestClient

from app import config, db
from app.main import app


@pytest.fixture()
def client(tmp_path, monkeypatch):
    monkeypatch.setattr(config, "DB_PATH", str(tmp_path / "api.db"))
    with TestClient(app, follow_redirects=False) as c:
        r = c.post("/login", data={"password": config.APP_PASSWORD})
        assert r.status_code in (200, 303)
        yield c


def make(c, **kw):
    body = {"title": "Prova", "start_at": "2026-12-03T15:00", **kw}
    r = c.post("/api/events", json=body)
    assert r.status_code == 201, r.text
    return r.json()


def test_serie_e_eliminazione(client):
    r = make(client, title="Palestra", repeat="weekly", repeat_count=4)
    assert r["created"] == 4
    evs = client.get("/api/events").json()
    assert [e["start_at"][:10] for e in evs] == ["2026-12-03", "2026-12-10", "2026-12-17", "2026-12-24"]
    assert len({e["series"] for e in evs}) == 1
    second = evs[1]["id"]
    out = client.delete(f"/api/events/{second}?scope=future").json()
    assert len(out["removed"]) == 3 and len(client.get("/api/events").json()) == 1
    # annulla: si rimettono gli eliminati
    back = client.post("/api/import", json={"events": out["removed"]}).json()
    assert back["added"] == 3 and len(client.get("/api/events").json()) == 4
    assert client.delete("/api/events/9999").status_code == 404


def test_fatto_e_modifica(client):
    eid = make(client)["id"]
    assert client.patch(f"/api/events/{eid}", json={"done": True}).status_code == 200
    assert client.get("/api/events").json()[0]["done"] == 1
    client.patch(f"/api/events/{eid}", json={"title": "Nuovo"})
    ev = client.get("/api/events").json()[0]
    assert ev["title"] == "Nuovo" and ev["done"] == 1   # modificare il titolo non toglie il «fatto»


def test_azioni_di_gruppo(client):
    for i, conf in enumerate((0.9, 0.4, 0.8)):
        ev = db.clean_event({"title": f"M{i}", "start_at": f"2026-12-0{i + 1}T10:00"})
        db.add_event(ev, source="mail", confidence=conf, status="pending")
    sure = client.post("/api/events/bulk", json={"action": "confirm", "only_sure": True}).json()
    assert sure["count"] == 2
    assert len(client.get("/api/events?status=pending").json()) == 1
    assert client.post("/api/events/bulk", json={"action": "discard"}).json()["count"] == 1


def test_reset_e_backup(client):
    make(client, title="Vecchio", start_at="2020-01-01T09:00")
    make(client, title="Futuro", start_at="2030-01-01T09:00")
    r = client.post("/api/reset", json={"scope": "past"}).json()
    assert r["removed"] == 1 and r["backup"]
    assert [e["title"] for e in client.get("/api/events").json()] == ["Futuro"]
    r = client.post("/api/reset", json={"scope": "all", "forget_mail": True}).json()
    assert r["removed"] == 1 and client.get("/api/events").json() == []
    names = [b["name"] for b in client.get("/api/backups").json()]
    assert len(names) == 2
    # ripristino dalla copia più vecchia (quella con 2 impegni)
    biggest = max(client.get("/api/backups").json(), key=lambda b: b["events"])
    assert client.post("/api/backups/restore", json={"name": biggest["name"]}).json()["added"] == 2
    assert client.post("/api/backups/restore", json={"name": "../../etc/passwd"}).status_code == 404
    assert client.post("/api/reset", json={"scope": "boh"}).status_code == 422


def test_backup_json_e_import(client):
    make(client, title="Uno")
    data = client.get("/api/backup.json").json()
    assert data["events"][0]["title"] == "Uno"
    client.post("/api/reset", json={"scope": "all"})
    assert client.post("/api/import", json={"events": data["events"] + [{"title": ""}]}).json() == \
        {"added": 1, "duplicates": 0, "invalid": 1}


def test_festivita_e_preferenze(client):
    items = client.get("/api/holidays?year=2026").json()["items"]
    assert any(i["name"] == "Immacolata Concezione" for i in items)
    assert not any("Petronio" in i["name"] for i in items)
    client.put("/api/prefs", json={"patron": "bologna", "observances": False})
    items = client.get("/api/holidays?year=2026").json()["items"]
    assert any("Petronio" in i["name"] for i in items) and not any(i["kind"] == "obs" for i in items)
    assert client.put("/api/prefs", json={"patron": "atlantide"}).status_code == 422
    assert client.get("/api/holidays?year=1800").status_code == 422


def test_scrittura_rapida_api(client):
    r = client.post("/api/quick", json={"text": "dentista domani alle 15"}).json()
    assert r["title"] == "Dentista" and r["start_at"].endswith("T15:00")


def test_calendario_ics(client):
    make(client, title="Dentista")
    eid = client.get("/api/events").json()[0]["id"]
    assert "SUMMARY:Dentista" in client.get("/api/export.ics").text
    assert "SUMMARY:Dentista" in client.get(f"/api/events/{eid}/ics").text
    assert client.get("/api/ics").json()["enabled"] is False
    path = client.post("/api/ics/token").json()["path"]
    anon = TestClient(app)                      # senza accesso: solo il link segreto funziona
    assert "SUMMARY:Dentista" in anon.get(path).text
    assert anon.get("/cal/sbagliato.ics").status_code == 404
    assert anon.get("/api/export.ics").status_code == 401
    client.delete("/api/ics")
    assert anon.get(path).status_code == 404


def test_regole_mail(client):
    r = client.put("/api/settings/mail-rules", json={"ignore": [" Spam@X.it ", ""], "trust": ["@scuola.it"]}).json()
    assert r == {"ignore": ["spam@x.it"], "trust": ["@scuola.it"]}
    assert client.get("/api/settings/mail-rules").json() == r


def test_migrazione_database_vecchio(tmp_path, monkeypatch):
    """Un database della versione precedente (senza done/series) si aggiorna senza perdere nulla."""
    import sqlite3
    path = tmp_path / "vecchio.db"
    con = sqlite3.connect(path)
    con.executescript("""CREATE TABLE events (id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL,
        summary TEXT NOT NULL DEFAULT '', start_at TEXT NOT NULL, end_at TEXT NOT NULL DEFAULT '',
        all_day INTEGER NOT NULL DEFAULT 0, location TEXT NOT NULL DEFAULT '', source TEXT NOT NULL DEFAULT 'manual',
        source_ref TEXT NOT NULL DEFAULT '', confidence REAL NOT NULL DEFAULT 1, status TEXT NOT NULL DEFAULT 'confirmed',
        created_at TEXT NOT NULL);
        INSERT INTO events (title,start_at,created_at) VALUES ('Antico','2026-01-01T10:00','2026-01-01T00:00:00');""")
    con.commit(); con.close()
    monkeypatch.setattr(config, "DB_PATH", str(path))
    db.init(); db.init()   # due volte: deve essere ripetibile
    ev = db.list_events("confirmed")[0]
    assert ev["title"] == "Antico" and ev["done"] == 0 and ev["series"] == ""
