import json
import os
import re
import sys
import xml.etree.ElementTree as ET
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from email.utils import parsedate_to_datetime
from http.client import HTTPException, HTTPSConnection
from pathlib import Path
from time import sleep, time
from urllib.parse import unquote, urlsplit


def retry_delay(header, backoff):
    if not header:
        return backoff
    try:
        delay = int(header) if header.isdecimal() else parsedate_to_datetime(header).timestamp() - time()
        return max(backoff, delay)
    except (ValueError, OverflowError):
        return backoff


def fetch(host, path):
    for attempt in range(3):
        retry_after = None
        try:
            with closing(HTTPSConnection(host, timeout=8)) as connection:
                connection.request("GET", path)
                with connection.getresponse() as response:
                    status = response.status
                    if status in (200, 404):
                        return status, response.read() if status == 200 else b""
                    retry_after = response.getheader("Retry-After")
        except (OSError, HTTPException):
            status = None
        delay = retry_delay(retry_after, 2 ** attempt)
        if attempt == 2 or delay > 30:
            return status, b""
        sleep(delay)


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
            return "fetch failed", url
        lastmod_changed = url in live_entries and live_entries[url] != built_entries[url]
        if lastmod_changed or normalize(html.read_bytes()) != normalize(live):
            return "changed", url
        return "unchanged", None

    with ThreadPoolExecutor(max_workers=2) as pool:
        comparisons = list(pool.map(compare, built_entries))
    urls = sorted(url for _, url in comparisons if url is not None)
    failed = sum(result == "fetch failed" for result, _ in comparisons)
    print(f"Selected {len(urls)} URLs for IndexNow; {failed} included after HTML fetch failure",
          file=sys.stderr)
    if urls:
        key = os.environ["INDEXNOW_KEY"]
        payload = {"host": host, "key": key, "keyLocation": f"https://{host}/{key}.txt",
                   "urlList": urls}
        print(f"payload={json.dumps(payload)}")


if __name__ == "__main__":
    main(Path(sys.argv[1]))
