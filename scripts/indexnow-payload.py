import json
import os
import re
import sys
import xml.etree.ElementTree as ET
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from http.client import HTTPException, HTTPSConnection
from pathlib import Path
from urllib.parse import unquote, urlsplit


def fetch(host, path):
    try:
        with closing(HTTPSConnection(host, timeout=8)) as connection:
            connection.request("GET", path)
            with connection.getresponse() as response:
                return response.status, response.read() if response.status == 200 else b""
    except (OSError, HTTPException):
        return None, b""


def sitemap_entries(xml):
    return {entry.findtext("{*}loc"): entry.findtext("{*}lastmod")
            for entry in ET.fromstring(xml).findall("{*}url")}


def normalize(html):
    def normalize_json(match):
        try:
            return match[1] + json.dumps(json.loads(match[2]), sort_keys=True).encode()
        except (ValueError, UnicodeError):
            return match[0]

    html = re.sub(rb'(href="/style\.css)\?\d+(?=")', rb"\1", html)
    html = re.sub(rb'(<script type="application/(?:ld\+)?json">)(.*?)(?=</script>)',
                  normalize_json, html, flags=re.DOTALL)
    return b"\n".join(line for line in html.splitlines() if line.strip())


def main(sitemap):
    host = os.environ["INDEXNOW_HOST"]
    built_entries = sitemap_entries(sitemap.read_bytes())
    status, live_sitemap = fetch(host, "/sitemap.xml")
    try:
        live_entries = sitemap_entries(live_sitemap) if status == 200 else {}
    except ET.ParseError:
        live_entries = {}
    if not live_entries:
        print("Could not read live sitemap; comparing HTML only", file=sys.stderr)

    def compare(url):
        parts = urlsplit(url)
        path = unquote(parts.path).strip("/")
        html = sitemap.parent / path / "index.html"
        if parts.scheme != "https" or parts.netloc != host or path.endswith(".ics") or not html.is_file():
            return "not HTML", None
        status, live = fetch(host, parts.path)
        if status == 404:
            return "changed", url
        if status != 200:
            return "fetch failed", None
        lastmod_changed = url in live_entries and live_entries[url] != built_entries[url]
        if lastmod_changed or normalize(html.read_bytes()) != normalize(live):
            return "changed", url
        return "unchanged", None

    with ThreadPoolExecutor(max_workers=4) as pool:
        comparisons = list(pool.map(compare, built_entries))
    urls = sorted(url for _, url in comparisons if url is not None)
    skipped = sum(result == "fetch failed" for result, _ in comparisons)
    print(f"Selected {len(urls)} changed URLs for IndexNow; {skipped} HTML fetches failed", file=sys.stderr)
    if urls:
        key = os.environ["INDEXNOW_KEY"]
        payload = {"host": host, "key": key, "keyLocation": f"https://{host}/{key}.txt",
                   "urlList": urls}
        print(f"payload={json.dumps(payload)}")


if __name__ == "__main__":
    main(Path(sys.argv[1]))
