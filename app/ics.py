"""Esporta gli impegni in formato iCalendar (.ics), leggibile da Google Calendar, iPhone, Outlook..."""
from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo


def _esc(text: str) -> str:
    return (str(text or "").replace("\\", "\\\\").replace(";", "\\;").replace(",", "\\,")
            .replace("\r\n", "\\n").replace("\n", "\\n").replace("\r", "\\n"))


def _fold(line: str) -> str:
    """Spezza le righe oltre i 75 byte senza tagliare i caratteri accentati a metà."""
    raw = line.encode("utf-8")
    if len(raw) <= 75:
        return line
    parts, cur, size = [], "", 0
    for ch in line:
        n = len(ch.encode("utf-8"))
        if size + n > (75 if not parts else 74):
            parts.append(cur)
            cur, size = "", 0
        cur += ch
        size += n
    parts.append(cur)
    return "\r\n ".join(parts)


def _utc(local: str, tz: ZoneInfo) -> str:
    dt = datetime.fromisoformat(local[:16]).replace(tzinfo=tz)
    return dt.astimezone(timezone.utc).strftime("%Y%m%dT%H%M%SZ")


def build_ics(events: list[dict], tzname: str = "Europe/Rome", name: str = "AgendAI",
              alarm_minutes: int = 30) -> bytes:
    tz = ZoneInfo(tzname)
    stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//AgendAI//IT", "CALSCALE:GREGORIAN",
             "METHOD:PUBLISH", f"X-WR-CALNAME:{_esc(name)}", f"X-WR-TIMEZONE:{tzname}"]
    for ev in events:
        start = ev.get("start_at") or ""
        if len(start) < 10:
            continue
        lines += ["BEGIN:VEVENT", f"UID:agendai-{ev.get('id', 0)}-{(ev.get('created_at') or '')[:19]}@agendai",
                  f"DTSTAMP:{stamp}"]
        end = ev.get("end_at") or ""
        if ev.get("all_day"):
            d0 = datetime.fromisoformat(start[:10])
            d1 = datetime.fromisoformat(end[:10]) if len(end) >= 10 else d0
            lines += [f"DTSTART;VALUE=DATE:{d0:%Y%m%d}",
                      f"DTEND;VALUE=DATE:{(max(d1, d0) + timedelta(days=1)):%Y%m%d}"]
            trigger = "-PT15H"   # alle 9 del giorno prima
        else:
            lines.append(f"DTSTART:{_utc(start, tz)}")
            if len(end) >= 16 and end > start:
                lines.append(f"DTEND:{_utc(end, tz)}")
            else:
                lines.append(f"DTEND:{_utc((datetime.fromisoformat(start[:16]) + timedelta(hours=1)).isoformat(), tz)}")
            trigger = f"-PT{alarm_minutes}M"
        lines.append(f"SUMMARY:{_esc(ev.get('title') or 'Impegno')}")
        if ev.get("location"):
            lines.append(f"LOCATION:{_esc(ev['location'])}")
        if ev.get("summary"):
            lines.append(f"DESCRIPTION:{_esc(ev['summary'])}")
        if alarm_minutes > 0:
            lines += ["BEGIN:VALARM", "ACTION:DISPLAY", f"DESCRIPTION:{_esc(ev.get('title') or 'Impegno')}",
                      f"TRIGGER:{trigger}", "END:VALARM"]
        lines.append("END:VEVENT")
    lines.append("END:VCALENDAR")
    return ("\r\n".join(_fold(l) for l in lines) + "\r\n").encode("utf-8")
