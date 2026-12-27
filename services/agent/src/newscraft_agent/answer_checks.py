"""Checks that run in code around a chat answer, so the model only has to write prose.

- Time words in the request ("since the 6", "sat", "last hour") are turned into exact local times.
- Character and word limits the producer asked for are counted after writing, and count labels are corrected.
- "Confirmed only" asks are checked against the answer's own story-ledger statuses.
- Dashes used as punctuation are replaced in chat text.

Everything here is pure (no I/O) and is tested directly.
"""
from __future__ import annotations

import json
import re
from datetime import datetime, timedelta
from typing import Any, Iterable

WEEKDAYS = ("monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday")
_WEEKDAY_ABBR = {"mon": 0, "tue": 1, "tues": 1, "wed": 2, "thu": 3, "thur": 3, "thurs": 3, "fri": 4, "sat": 5, "sun": 6}
_NUMBER_WORDS = {"one": 1, "two": 2, "three": 3, "four": 4, "five": 5, "six": 6, "seven": 7, "eight": 8,
                 "nine": 9, "ten": 10, "eleven": 11, "twelve": 12, "noon": 12}


def _clock(now: datetime, hour: int, minute: int = 0) -> datetime:
    return now.replace(hour=hour, minute=minute, second=0, microsecond=0)


def _fmt_day(value: datetime, now: datetime) -> str:
    if value.date() == now.date():
        return f"today ({value.strftime('%a %b')} {value.day})"
    if value.date() == (now - timedelta(days=1)).date():
        return f"yesterday ({value.strftime('%a %b')} {value.day})"
    return f"{value.strftime('%A, %B')} {value.day}"


def _fmt_time(value: datetime) -> str:
    return value.strftime("%H:%M")


def _last_occurrence(now: datetime, hour: int) -> datetime:
    """The most recent past o'clock that a bare "the 6" can mean: 6 am or 6 pm, whichever came last."""
    hours = {hour % 12, hour % 12 + 12} if hour <= 12 else {hour}
    candidates = []
    for h in hours:
        moment = _clock(now, h)
        if moment > now:
            moment -= timedelta(days=1)
        candidates.append(moment)
    return max(candidates)


_SINCE_SHOW = re.compile(r"\b(?:since|after|from)\s+(?:the\s+)?(\d{1,2}|" + "|".join(_NUMBER_WORDS) + r")(?:\s*(am|pm|a\.m\.|p\.m\.|o'?clock))?(?:\s+(?:show|newscast|cast|news))?\b", re.I)
_LAST_HOURS = re.compile(r"\b(?:last|past|previous)\s+(?:(\d{1,2}|" + "|".join(k for k in _NUMBER_WORDS if k != "noon") + r"|few|couple(?: of)?)\s+)?hours?\b", re.I)
_DAY_WORD = re.compile(r"\b(?:(on|since|from|last|this|by|before|after|until)\s+)?("
                       + "|".join(WEEKDAYS) + "|" + "|".join(_WEEKDAY_ABBR) + r")(?:'?s)?\b(?:\s+(night|morning|afternoon|evening))?", re.I)
def _day(value: datetime) -> str:
    return f"{value.strftime('%A, %B')} {value.day}"


def _relative(phrase: str, now: datetime) -> str:
    if phrase == "this morning":
        return f"\"this morning\" = {_day(now)}, 05:00 to 12:00"
    if phrase == "overnight":
        start = now - timedelta(days=1) if now.hour < 12 else now
        return f"\"overnight\" = 22:00 {_day(start)} to 06:00 {_day(start + timedelta(days=1))}"
    if phrase == "yesterday":
        return f"\"yesterday\" = {_day(now - timedelta(days=1))}"
    return f"\"{phrase}\" = the evening of {_day(now)}"


_RELATIVE = ("this morning", "overnight", "yesterday", "tonight")


def time_notes(request: str, now: datetime) -> list[str]:
    """Each time word in the request worked out against the newsroom's local ``now``, one short line each; [] when none."""
    text = request or ""
    notes: list[str] = []
    seen: set[str] = set()

    def add(key: str, line: str) -> None:
        if key not in seen:
            seen.add(key)
            notes.append(line)

    for match in _SINCE_SHOW.finditer(text):
        raw = match.group(1).lower()
        hour = int(raw) if raw.isdigit() else _NUMBER_WORDS[raw]
        if not 1 <= hour <= 23:
            continue
        suffix = (match.group(2) or "").lower().replace(".", "")
        if suffix in {"am", "pm"}:
            h = hour % 12 + (12 if suffix == "pm" else 0)
            moment = _clock(now, h)
            if moment > now:
                moment -= timedelta(days=1)
        else:
            moment = _last_occurrence(now, hour)
        add(match.group(0).lower(), f"\"{match.group(0).strip()}\" = since {_fmt_time(moment)} {_fmt_day(moment, now)}")

    for match in _LAST_HOURS.finditer(text):
        raw = (match.group(1) or "").lower()
        hours = 1 if not raw else int(raw) if raw.isdigit() else 3 if raw in {"few", "couple", "couple of"} else _NUMBER_WORDS.get(raw, 1)
        if raw.startswith("couple"):
            hours = 2
        start = now - timedelta(hours=hours)
        add(match.group(0).lower(), f"\"{match.group(0).strip()}\" = {_fmt_time(start)} {_fmt_day(start, now)} to now ({_fmt_time(now)})")

    for match in _DAY_WORD.finditer(text):
        lead, word, part = (match.group(1) or "").lower(), match.group(2).lower(), (match.group(3) or "").lower()
        if word in _WEEKDAY_ABBR:
            # "sat", "sun", "wed" are ordinary words too; only read them as days next to a day cue.
            if not (lead or part) or (word in {"sat", "sun", "wed"} and not (lead in {"on", "since", "last", "this", "from"} or part)):
                continue
            index = _WEEKDAY_ABBR[word]
        else:
            index = WEEKDAYS.index(word)
        back = (now.weekday() - index) % 7
        past = now - timedelta(days=back)
        ahead = now + timedelta(days=(index - now.weekday()) % 7 or 7)
        label = match.group(0).strip()
        if back == 0:
            line = f"\"{label}\" = today, {past.strftime('%A, %B')} {past.day}"
        elif lead in {"last", "since"}:
            line = f"\"{label}\" = {past.strftime('%A, %B')} {past.day}"
        else:
            line = (f"\"{label}\" = {past.strftime('%A, %B')} {past.day} if it already happened; "
                    f"the coming one is {ahead.strftime('%A, %B')} {ahead.day}")
        add(label.lower(), line)

    lowered = text.lower()
    for phrase in _RELATIVE:
        if re.search(r"\b" + phrase + r"\b", lowered):
            add(phrase, _relative(phrase, now))
    return notes[:6]


def time_block(request: str, now: datetime) -> str:
    """The time notes as one prompt block ('' when the request has no time words)."""
    notes = time_notes(request, now)
    if not notes:
        return ""
    return ("Time words in this request, worked out in code from the newsroom clock (it is now "
            f"{now.strftime('%A, %B')} {now.day}, {now.strftime('%Y %H:%M')} local). Use these exact times; do not re-derive them:\n"
            + "\n".join("- " + note for note in notes) + "\n\n")


# --- Chat answer style (never sent with a broadcast script, which has its own rules) -----------------------

CHAT_STYLE = (
    "How to write this answer:\n"
    "- Length follows the ask, unless the producer sets one: a quick question or follow-up about 40 to 150 words; a one-story answer about 150 to 300; "
    "a scan or rundown one bullet per item (what happened, the key number or name, the source time, [n]), at most about 10 items, no paragraphs. "
    "Say a date, source or attribution once per item, not on every line.\n"
    "- Dates the newsroom way: \"Mon Oct 12, 5:27 p.m.\", \"today\", \"yesterday\". No year when it is the current year.\n"
    "- No em dashes: use a comma, colon, parentheses or a new sentence.\n"
    "- Asked who to talk to and no named person turns up: give the roles and organisations that would speak to it (the agency's media relations office, "
    "the ward councillor, the residents' association, the union local, an expert field) and the public contact route a source shows. Never invent a name, number or email.\n"
    "- Web, push and social copy carries no read time.\n"
    "- Short copy (push alert, headline, banner, social post): no lead-in line, each piece once, on its own line, then its sources on one line.\n\n")

_LATEST = re.compile(r"\b(?:latest|most recent|newest|last|just in|breaking)\b", re.I)


def latest_rule(request: str, pages: list[dict[str, Any]]) -> str:
    """For a "latest" ask, name the newest dated page found, so the writer leads with it."""
    if not _LATEST.search(request or ""):
        return ""
    dated = [p for p in pages if p.get("date")]
    if not dated:
        return ""
    newest = max(dated, key=lambda p: p["date"])
    return (f"The producer asked for the latest. The newest dated source found is [{newest['number']}] ({newest['date']}). "
            "Lead with the newest development that answers the ask and state its time; older items are context.\n\n")


# --- Character and word limits ---------------------------------------------------------------------------

_LIMIT = re.compile(
    r"\b(?:under|max(?:imum)?|no more than|not more than|up to|within|at most|less than|fewer than|limit(?: of)?|"
    r"cap(?:ped)? at|keep it to|keep to|tops)\s+(\d{1,4})\s*[- ]?\s*(characters?|chars?|words?)\b"
    r"|\b(\d{1,4})\s*[- ]?\s*(characters?|chars?|words?)\s+(?:max(?:imum)?|or (?:less|fewer)|limit|tops|or under)\b"
    r"|(?:<|≤|<=)\s*(\d{1,4})\s*(characters?|chars?|words?)\b", re.I)


def requested_limits(request: str) -> dict[str, int]:
    """{"characters": n, "words": m} for the hard limits the request names.

    A unit with two different limits ("alert under 120 characters, headline under 60") is left out: code cannot tell
    which piece of copy each limit belongs to, so only the count labels get corrected."""
    found: dict[str, set[int]] = {}
    for match in _LIMIT.finditer(request or ""):
        groups = [g for g in match.groups() if g]
        number, unit = int(groups[0]), "words" if groups[1].lower().startswith("word") else "characters"
        if number > 0:
            found.setdefault(unit, set()).add(number)
    return {unit: next(iter(numbers)) for unit, numbers in found.items() if len(numbers) == 1}


_COUNT_LABEL = re.compile(r"\s*[(\[]\s*(\d{1,4})\s*(characters?|chars?|words?)(?:[^)\]]{0,30})[)\]]"
                          r"|\s*[-\u2013\u2014|:,]\s*(\d{1,4})\s*(characters?|chars?|words?)\s*$", re.I)
_COUNT_ONLY_LINE = re.compile(r"^\s*[(\[]?\s*(?:\*\*)?(?:(character|char|word)s?\s+count|count|length)?(?:\*\*)?\s*[:=]?\s*(\d{1,4})\s*(characters?|chars?|words?)?\s*[)\]]?\s*$", re.I)
_COPY_LEAD = re.compile(r"^\s*(?:[-*+>]\s+|\d+[.)]\s+)?(?:\*\*)?(?:(?:option|alt|alert|push|push alert|headline|hed|banner|tweet|post|social|dek|"
                        r"version|v)\s*\d*\s*[:.)-]\s*)?(?:\*\*)?\s*", re.I)
_MARKERS = re.compile(r"\s*\[\d+\]")


def copy_text(line: str) -> str:
    """The copy itself from an answer line: no list marker, option label, count label, citation markers, bold or quotes."""
    text = _COUNT_LABEL.sub("", line)
    text = _COPY_LEAD.sub("", text, count=1)
    text = _MARKERS.sub("", text).strip()
    text = text.strip("*_").strip()
    if len(text) >= 2 and text[0] in "\"\u201c'" and text[-1] in "\"\u201d'":
        text = text[1:-1].strip()
    return text


def count(text: str, unit: str) -> int:
    return len(text.split()) if unit == "words" else len(text)


def _unit(word: str) -> str:
    return "words" if word.lower().startswith("word") else "characters"


def fix_counts(answer: str, limits: dict[str, int]) -> tuple[str, list[str]]:
    """Correct every count label in the answer to the real count of the copy it labels, and list the copy over a limit.

    Returns (answer with corrected labels, problems). A label on its own line counts the line above it."""
    lines = answer.split("\n")
    problems: list[str] = []
    in_fence = False
    previous_copy = None  # index of the last non-empty line that was not a label
    moved: list[str] = []

    def check(copy: str, unit: str) -> None:
        limit = limits.get(unit)
        real = count(copy, unit)
        if limit and real > limit:
            problems.append(f"\"{copy[:160]}\" is {real} {unit}; the limit is {limit}.")

    for i, line in enumerate(lines):
        if line.strip().startswith(("```", "~~~")):
            in_fence = not in_fence
            continue
        if in_fence or not line.strip():
            continue
        only = _COUNT_ONLY_LINE.match(line)
        if only and (only.group(1) or only.group(3)) and previous_copy is not None:
            unit = _unit(only.group(3) or only.group(1))
            copy = copy_text(lines[previous_copy])
            real = count(copy, unit)
            lines[i] = line[:only.start(2)] + str(real) + line[only.end(2):]
            check(copy, unit)
            continue
        label = _COUNT_LABEL.search(line)
        if label:
            number_group = 1 if label.group(1) else 3
            unit = _unit(label.group(number_group + 1))
            copy = copy_text(line)
            if copy:
                real = count(copy, unit)
                lines[i] = line[:label.start(number_group)] + str(real) + line[label.end(number_group):]
                check(copy, unit)
                found = _MARKERS.findall(lines[i])
                if found:  # Paste-ready copy: citation markers move to a Sources line under the copy.
                    lines[i] = _MARKERS.sub("", lines[i])
                    moved.extend(m.strip() for m in found)
            continue
        previous_copy = i
    if moved:
        sources = next((j for j, line in enumerate(lines) if line.strip().lower().startswith("sources:")), None)
        if sources is None:
            lines.append("Sources: " + " ".join(dict.fromkeys(moved)))
        else:
            have = set(_MARKERS.findall(lines[sources]))
            extra = [m for m in dict.fromkeys(moved) if " " + m not in have and m not in {h.strip() for h in have}]
            if extra:
                lines[sources] = lines[sources].rstrip() + " " + " ".join(extra)
    return "\n".join(lines), problems


def limit_rule(limits: dict[str, int]) -> str:
    """Writer instruction for a request with hard limits."""
    if not limits:
        return ""
    parts = [f"{n} {unit}" for unit, n in limits.items()]
    return (f"Hard limit from the producer: {' and '.join(parts)} per piece of copy, counting spaces and punctuation. "
            "Put each piece of copy on its own line and end that line with its count in brackets, like (112 characters). "
            "Code recounts every piece after you write it.\n\n")


# --- Confirmed only ---------------------------------------------------------------------------------------

_CONFIRMED_ONLY = re.compile(
    r"\b(?:confirmed[- ]only|only (?:the )?confirmed|just (?:the )?confirmed|confirmed (?:facts?|info(?:rmation)?|details?|stuff) only|"
    r"only (?:what'?s|what is|whats) confirmed|nothing (?:unconfirmed|unverified)|no unconfirmed|stick to (?:the )?confirmed|"
    r"only (?:verified|confirmed) (?:facts?|info(?:rmation)?|details?))\b", re.I)

CONFIRMED_RULE = ("The producer asked for confirmed facts only. Use only facts that an official body, a record, or the person or organisation "
                  "itself states in a listed source, with that attribution (\"police say\" is fine when the police source is cited). "
                  "Leave out anything reported by one outlet, unverified, rumoured or inferred, and do not mention what you left out. "
                  "If little is confirmed, say so in one line.\n\n")

UNCONFIRMED_STATUSES = ("reported", "unverified", "retracted")


def asks_confirmed_only(request: str) -> bool:
    return bool(_CONFIRMED_ONLY.search(request or ""))


def unconfirmed_claims(ledger_block: str) -> list[str]:
    """Claims the answer's own ledger block marks as not confirmed (reported, unverified or retracted)."""
    match = re.search(r"```newscraft-ledger[^\n]*\n(.*?)\n```", ledger_block or "", re.S)
    if not match:
        return []
    try:
        data = json.loads(match.group(1))
    except ValueError:
        return []
    claims = data.get("claims") if isinstance(data, dict) else None
    return [str(c.get("claim"))[:200] for c in claims or [] if isinstance(c, dict) and c.get("claim") and c.get("status") in UNCONFIRMED_STATUSES]


# --- Punctuation ----------------------------------------------------------------------------------------

_DASH = re.compile(r"\s*\u2014\s*|\s+\u2013\s+")
_QUOTED = re.compile(r"\"[^\"\n]*\"|\u201c[^\u201d\n]*\u201d", re.S)
_QUOTED_SPLIT = re.compile(r"(\"[^\"\n]*\"|\u201c[^\u201d\n]*\u201d)")


def drop_dashes(text: str) -> str:
    """Em dashes (and spaced en dashes) used as punctuation become commas; quotes, tables and code fences are left alone.

    Ranges such as 5\u20137 or Oct. 5\u20137 have no spaces and are kept."""
    out: list[str] = []
    in_fence = False
    for line in text.split("\n"):
        if line.strip().startswith(("```", "~~~")):
            in_fence = not in_fence
            out.append(line)
            continue
        if in_fence or line.lstrip().startswith("|"):
            out.append(line)
            continue
        # Quotes stay verbatim: only text outside "..." and “...” spans is changed.
        fixed = "".join(part if _QUOTED.fullmatch(part) else _DASH.sub(", ", part) for part in _QUOTED_SPLIT.split(line))
        fixed = re.sub(r",\s*([.,;:!?)])", r"\1", fixed)   # "word, ." -> "word."
        fixed = re.sub(r"^(\s*(?:[-*+]\s+|\d+[.)]\s+)?), ", r"\1", fixed)  # a dash that opened the line
        fixed = re.sub(r",\s*$", "", fixed)
        out.append(fixed)
    return "\n".join(out)


def repair_prompt(problems: Iterable[str]) -> str:
    listed = "\n".join("- " + p for p in problems)
    return ("Code checked your answer and found these problems:\n" + listed + "\n\n"
            "Rewrite the whole answer to fix only these problems. Shorten copy that is over a limit and remove facts that are not confirmed; "
            "keep every other line, fact, attribution and [n] marker as it is. Keep the story ledger block at the end, updated to match. "
            "Reply with the corrected answer only.")
