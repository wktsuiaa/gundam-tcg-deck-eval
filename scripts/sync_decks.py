#!/usr/bin/env python3
"""
Scrape official Gundam Card Game prebuilt/proposed decks from:
https://www.gundam-gcg.com/en/decks/
Uses curl HTTP/2 keepalive batching for fast, reliable fetching.
Enriches deck entries against local data/collections/*.json and writes
deterministic static JSON to data/decks.json.
"""

import concurrent.futures
from datetime import datetime
import html as html_lib
import json
from pathlib import Path
import re
import subprocess
import time
import urllib.parse

BASE_URL = "https://www.gundam-gcg.com/en/decks/"
UA = "Mozilla/5.0 (compatible; GundamCardAtlas/1.0)"
DELIM = "__GCA_DECK_DELIM__"

VALID_COLORS = ("Blue", "Green", "Red", "Purple", "White")

ROOT_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = ROOT_DIR / "data"
COLLECTIONS_DIR = DATA_DIR / "collections"
DECKS_FILE = DATA_DIR / "decks.json"


def curl_batch(urls: list[str]) -> dict[str, str]:
    """Fetch multiple URLs via curl reusing HTTP/2 keepalive."""
    if not urls:
        return {}
    cmd = [
        "curl",
        "-4",
        "-sL",
        "--connect-timeout",
        "5",
        "--max-time",
        "25",
        "-A",
        UA,
        "-w",
        f"\n{DELIM}%{{url}}\n",
    ]
    cmd.extend(urls)
    try:
        proc = subprocess.run(cmd, capture_output=True, timeout=35)
    except subprocess.TimeoutExpired:
        return {}
    text = proc.stdout.decode("utf-8", "ignore")
    out: dict[str, str] = {}
    pos = 0
    marker = f"\n{DELIM}"
    while True:
        idx = text.find(marker, pos)
        if idx == -1:
            break
        body = text[pos:idx]
        url_start = idx + len(marker)
        nl = text.find("\n", url_start)
        if nl == -1:
            url = text[url_start:].strip()
            pos = len(text)
        else:
            url = text[url_start:nl].strip()
            pos = nl + 1
        if url:
            out[url] = body
    return out


def clean_inline_html(raw: str) -> str:
    """Strip HTML tags, normalize line breaks to spaces, and decode entities."""
    text = re.sub(r"<br\s*/?>", " ", raw, flags=re.I)
    text = re.sub(r"<[^>]+>", "", text)
    text = html_lib.unescape(text)
    return re.sub(r"\s+", " ", text).strip()


def normalize_date(raw: str) -> str:
    """Normalize English month dates (e.g. 'October 30, 2026') to 'YYYY-MM-DD'."""
    cleaned = clean_inline_html(raw)
    if re.match(r"^\d{4}-\d{2}-\d{2}$", cleaned):
        return cleaned
    for fmt in ("%B %d, %Y", "%b %d, %Y", "%Y/%m/%d"):
        try:
            return datetime.strptime(cleaned, fmt).strftime("%Y-%m-%d")
        except ValueError:
            continue
    return cleaned


def parse_index_page(index_html: str, base_url: str = BASE_URL) -> tuple[list[dict], list[str]]:
    """Parse deck index items and any server-side pagination links."""
    box_m = re.search(r'<ul[^>]*class="[^"]*decksBox[^"]*"[^>]*>(.*?)</ul>', index_html, re.S | re.I)
    scope_html = box_m.group(1) if box_m else index_html

    entries: list[dict] = []
    seen_slugs: set[str] = set()
    for item_html in re.findall(r'<li[^>]*class="[^"]*decksDetail[^"]*"[^>]*>(.*?)</li>', scope_html, re.S | re.I):
        href_m = re.search(r'href="([^"]+)"', item_html, re.I)
        dt_m = re.search(r'<dt[^>]*class="[^"]*deckTit[^"]*"[^>]*>(.*?)</dt>', item_html, re.S | re.I)
        dd_m = re.search(r'<dd[^>]*class="[^"]*deckLead[^"]*"[^>]*>(.*?)</dd>', item_html, re.S | re.I)
        if not href_m or not dt_m:
            continue

        href = href_m.group(1).strip()
        source_url = urllib.parse.urljoin(base_url, href)
        slug = Path(urllib.parse.urlparse(source_url).path).stem
        if not slug or slug in seen_slugs:
            continue
        seen_slugs.add(slug)

        dt_raw = dt_m.group(1)
        date_m = re.search(r'<span[^>]*class="[^"]*deckDate[^"]*"[^>]*>(.*?)</span>', dt_raw, re.S | re.I)
        published_at = normalize_date(date_m.group(1)) if date_m else ""
        title_raw = re.sub(r'<span[^>]*class="[^"]*deckDate[^"]*"[^>]*>.*?</span>', "", dt_raw, flags=re.S | re.I)
        title = clean_inline_html(title_raw)
        summary = clean_inline_html(dd_m.group(1)) if dd_m else ""

        entries.append({
            "slug": slug,
            "title": title,
            "publishedAt": published_at,
            "summary": summary,
            "sourceUrl": source_url,
        })

    # Support future server-side pagination links while ignoring client-side javascript: stubs.
    next_pages: list[str] = []
    seen_pages: set[str] = set()
    for href in re.findall(r'<a[^>]+href="([^"]+)"', index_html, re.I):
        raw_href = href.strip()
        if not raw_href or raw_href.lower().startswith("javascript:"):
            continue
        if re.search(r"(?:^|[?&])(?:page|p)=\d+(?:&|$)", raw_href, re.I):
            abs_url = urllib.parse.urljoin(base_url, raw_href)
            if abs_url not in seen_pages:
                seen_pages.add(abs_url)
                next_pages.append(abs_url)

    return entries, next_pages


def _extract_card_no_from_li(li_html: str) -> str | None:
    m = re.search(r"/card/([A-Za-z0-9_-]+)\.(?:webp|png|jpg|jpeg)", li_html, re.I)
    if not m:
        m = re.search(r'alt="([A-Za-z0-9_-]+)"', li_html, re.I)
    if not m:
        return None
    raw_id = m.group(1).strip()
    canonical = re.sub(r"_p.*$", "", raw_id)
    return canonical.split("_")[0]


def parse_detail_page(detail_html: str) -> dict:
    """Parse keyCard fallback summary and one or more useCardsList blocks from a deck detail page."""
    key_card_summary = ""
    kc_m = re.search(r'<div[^>]*id="keyCard"[^>]*>(.*?)(?=<section[^>]*id="deckList"|$)', detail_html, re.S | re.I)
    if kc_m:
        paragraphs = [clean_inline_html(p) for p in re.findall(r"<p[^>]*>(.*?)</p>", kc_m.group(1), re.S | re.I)]
        key_card_summary = " ".join(p for p in paragraphs if p).strip()

    sec_m = re.search(r'<section[^>]*id="deckList"[^>]*>(.*?)</section>', detail_html, re.S | re.I)
    section_html = sec_m.group(1) if sec_m else detail_html

    lists: list[dict] = []
    current_heading = ""
    token_pattern = re.compile(
        r'<h3[^>]*>(?P<h3_body>.*?)</h3>|<ul[^>]*class="[^"]*useCardsList[^"]*"[^>]*>(?P<ul_body>.*?)</ul>',
        re.S | re.I,
    )
    for m in token_pattern.finditer(section_html):
        if m.group("h3_body") is not None:
            current_heading = clean_inline_html(m.group("h3_body"))
            continue

        ul_html = m.group("ul_body") or ""
        card_counts: dict[str, int] = {}
        for li_html in re.findall(r"<li[^>]*>(.*?)</li>", ul_html, re.S | re.I):
            card_no = _extract_card_no_from_li(li_html)
            qty_m = re.search(r'<span[^>]*class="[^"]*useCardsNum[^"]*"[^>]*>\s*(\d+)\s*</span>', li_html, re.S | re.I)
            if not card_no or not qty_m:
                continue
            qty = int(qty_m.group(1))
            if qty > 0:
                card_counts[card_no] = card_counts.get(card_no, 0) + qty

        lists.append({
            "heading": current_heading,
            "cards": card_counts,
        })

    return {
        "keyCardSummary": key_card_summary,
        "lists": lists,
    }


def resolve_list_titles(base_title: str, headings: list[str]) -> list[str]:
    """Derive clean deck titles for single-list and multi-list pages."""
    if len(headings) <= 1:
        return [base_title]

    paren_names: list[str] = []
    for heading in headings:
        m = re.search(r"\(([^()]+)\)\s*$", heading)
        if m and m.group(1).strip():
            paren_names.append(m.group(1).strip())
    if len(paren_names) == len(headings):
        return paren_names

    and_parts = [part.strip() for part in base_title.split(" and ") if part.strip()]
    if len(and_parts) == len(headings):
        return and_parts

    return [f"{base_title} (Deck {idx})" for idx in range(1, len(headings) + 1)]


def card_no_sort_key(card_no: str) -> tuple[str, int, int, str]:
    """Canonical card number sort key matching scripts/sync_catalog.py."""
    m = re.match(r"^([A-Z]+)(\d*)-(\d+)$", card_no)
    if m:
        prefix, set_num, num = m.groups()
        return (prefix, int(set_num) if set_num else 0, int(num), card_no)
    return (card_no, 0, 0, card_no)


def deck_sort_key(deck: dict) -> tuple[int, int, str]:
    """Deterministic numeric sort by deck number ascending, then sub-deck index ascending."""
    deck_id = deck.get("id", "")
    m = re.match(r"^deck-(\d+)(?:-(\d+))?$", deck_id)
    if m:
        num = int(m.group(1))
        sub = int(m.group(2)) if m.group(2) else 0
        return (num, sub, deck_id)
    return (10**9, 0, deck_id)


def _st_code_sort_key(code: str) -> tuple[int, str]:
    m = re.match(r"^ST(\d+)$", code)
    return (int(m.group(1)) if m else 10**9, code)


def load_catalog(collections_dir: Path = COLLECTIONS_DIR) -> tuple[dict[str, dict], dict[str, set[str]]]:
    """Load canonical card metadata and ST* package memberships from local collection shards."""
    cards_by_no: dict[str, dict] = {}
    st_package_cards: dict[str, set[str]] = {}

    for shard_path in sorted(collections_dir.glob("*.json")):
        payload = json.loads(shard_path.read_text(encoding="utf-8"))
        pkg_code = payload.get("package", {}).get("code", "")
        is_st_pkg = bool(re.match(r"^ST\d+$", pkg_code))
        if is_st_pkg:
            st_package_cards.setdefault(pkg_code, set())

        for card in payload.get("cards", []):
            card_no = card.get("cardNo", "")
            if not card_no:
                continue
            if is_st_pkg:
                st_package_cards[pkg_code].add(card_no)
            if card_no not in cards_by_no or not card.get("isParallel", False):
                cards_by_no[card_no] = {
                    "color": card.get("color", "Colorless"),
                    "type": card.get("type", "UNIT"),
                }

    return cards_by_no, st_package_cards


def detect_format(base_title: str, sub_title: str, list_count: int) -> str:
    combined = f"{base_title} {sub_title}".lower()
    if "battle royale" in combined:
        return "battle-royale"
    if "team battle" in combined or list_count > 1:
        return "team-battle"
    return "standard"


def extract_title_set_code(title: str, base_title: str = "") -> str | None:
    for candidate in (title, base_title):
        m = re.match(r"^(ST\d+|GD\d+|EB\d+|SC\d+)\b", candidate.strip())
        if m:
            return m.group(1)
    return None


def detect_starter_set(
    main_deck: list[dict],
    deck_format: str,
    title: str,
    st_package_cards: dict[str, set[str]],
) -> str | None:
    if deck_format != "standard" or not main_deck:
        return None
    deck_cards = {entry["cardNo"] for entry in main_deck}
    matching = [
        code
        for code in sorted(st_package_cards.keys(), key=_st_code_sort_key)
        if deck_cards.issubset(st_package_cards[code])
    ]
    if not matching:
        return None
    title_code = extract_title_set_code(title)
    if title_code in matching:
        return title_code
    return matching[0]


def build_deck_entries(
    index_entry: dict,
    detail: dict,
    cards_by_no: dict[str, dict],
    st_package_cards: dict[str, set[str]],
) -> list[dict]:
    """Assemble schema-ready deck entries for a single index/detail page pair."""
    lists = detail.get("lists", [])
    if not lists:
        return []

    base_slug = index_entry["slug"]
    base_title = index_entry["title"]
    published_at = index_entry["publishedAt"]
    source_url = index_entry["sourceUrl"]
    base_summary = index_entry.get("summary") or detail.get("keyCardSummary") or base_title

    headings = [lst.get("heading", "") for lst in lists]
    resolved_titles = resolve_list_titles(base_title, headings)
    multi_list = len(lists) > 1

    entries: list[dict] = []
    for idx, (lst, sub_title) in enumerate(zip(lists, resolved_titles), start=1):
        entry_id = f"{base_slug}-{idx}" if multi_list else base_slug

        main_deck: list[dict] = []
        resource_deck: list[dict] = []
        color_set: set[str] = set()

        for card_no, qty in sorted(lst["cards"].items(), key=lambda kv: card_no_sort_key(kv[0])):
            meta = cards_by_no.get(card_no)
            card_type = meta["type"] if meta else "UNIT"
            if card_type == "RESOURCE":
                resource_deck.append({"cardNo": card_no, "qty": qty})
            else:
                main_deck.append({"cardNo": card_no, "qty": qty})
                if meta and meta["color"] in VALID_COLORS:
                    color_set.add(meta["color"])

        deck_format = detect_format(base_title, sub_title, len(lists))
        starter_set = detect_starter_set(main_deck, deck_format, sub_title, st_package_cards)
        category = "starter" if starter_set else "official-proposed"
        set_code = starter_set or extract_title_set_code(sub_title, base_title)

        entry: dict = {
            "id": entry_id,
            "slug": entry_id,
            "title": sub_title,
            "publishedAt": published_at,
            "format": deck_format,
            "category": category,
        }
        if set_code:
            entry["setCode"] = set_code
        entry["summary"] = base_summary
        entry["colors"] = sorted(color_set)
        entry["sourceUrl"] = source_url
        entry["mainDeck"] = main_deck
        entry["resourceDeck"] = resource_deck
        entries.append(entry)

    return entries


def fetch_all_index_entries(base_url: str = BASE_URL) -> list[dict]:
    """Fetch the deck index and follow any server-side pagination links."""
    queue = [base_url]
    visited: set[str] = set()
    entries_by_slug: dict[str, dict] = {}

    while queue:
        batch = [u for u in queue if u not in visited]
        queue = []
        if not batch:
            break
        visited.update(batch)
        html_map = curl_batch(batch)
        for url in batch:
            page_html = html_map.get(url, "")
            if not page_html:
                continue
            page_entries, next_pages = parse_index_page(page_html, base_url)
            for entry in page_entries:
                entries_by_slug.setdefault(entry["slug"], entry)
            for next_url in next_pages:
                if next_url not in visited:
                    queue.append(next_url)

    return list(entries_by_slug.values())


def main():
    t0 = time.time()
    cards_by_no, st_package_cards = load_catalog(COLLECTIONS_DIR)
    if not cards_by_no:
        raise RuntimeError(f"No catalog cards loaded from {COLLECTIONS_DIR}")

    print("Fetching official deck index...", flush=True)
    index_entries = fetch_all_index_entries(BASE_URL)
    if not index_entries:
        raise RuntimeError(f"No decks found at {BASE_URL}")
    print(f"Found {len(index_entries)} deck pages.", flush=True)

    urls = [entry["sourceUrl"] for entry in index_entries]
    batches = [urls[i:i + 12] for i in range(0, len(urls), 12)]
    detail_htmls: dict[str, str] = {}

    with concurrent.futures.ThreadPoolExecutor(max_workers=6) as ex:
        for batch_map in ex.map(curl_batch, batches):
            detail_htmls.update(batch_map)

    missed = [u for u in urls if not detail_htmls.get(u)]
    if missed:
        print(f"Retrying {len(missed)} missed deck pages...", flush=True)
        for i in range(0, len(missed), 6):
            detail_htmls.update(curl_batch(missed[i:i + 6]))

    still_missed = [u for u in urls if not detail_htmls.get(u)]
    if still_missed:
        raise RuntimeError(f"Failed to fetch {len(still_missed)} deck page(s): {still_missed[:5]}")

    all_decks: list[dict] = []
    missing_cards: set[str] = set()
    for entry in index_entries:
        detail = parse_detail_page(detail_htmls[entry["sourceUrl"]])
        built = build_deck_entries(entry, detail, cards_by_no, st_package_cards)
        if not built:
            raise RuntimeError(f"No card lists extracted from {entry['sourceUrl']}")
        for deck in built:
            for item in deck["mainDeck"] + deck["resourceDeck"]:
                if item["cardNo"] not in cards_by_no:
                    missing_cards.add(item["cardNo"])
        all_decks.extend(built)

    all_decks.sort(key=deck_sort_key)

    if missing_cards:
        print(f"Warning: {len(missing_cards)} cardNo(s) not found in local catalog: {sorted(missing_cards)}", flush=True)

    payload = {
        "syncedAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "source": BASE_URL,
        "decks": all_decks,
    }
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    DECKS_FILE.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    starter_count = sum(1 for d in all_decks if d["category"] == "starter")
    proposed_count = sum(1 for d in all_decks if d["category"] == "official-proposed")
    print(
        f"Done! Wrote {len(all_decks)} decks ({starter_count} starter, {proposed_count} official-proposed) "
        f"to {DECKS_FILE} in {time.time() - t0:.1f}s.",
        flush=True,
    )


if __name__ == "__main__":
    main()
