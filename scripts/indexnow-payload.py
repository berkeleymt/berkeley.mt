import json
import os
import re
import subprocess
import sys
import tomllib
import unicodedata
import xml.etree.ElementTree as ET
from pathlib import Path
from urllib.parse import unquote, urlsplit


def content_path(source):
    with source.open(encoding="utf-8") as page:
        if page.readline().strip() != "+++":
            return None
        front_matter = []
        for line in page:
            if line.strip() == "+++":
                break
            front_matter.append(line)
    metadata = tomllib.loads("".join(front_matter))
    if metadata.get("draft") or not metadata.get("render", True):
        return None

    directories = list(source.relative_to("content").parts[:-1])
    if source.stem == "_index":
        return "/" + "/".join(directories)
    if "path" in metadata:
        return "/" + metadata["path"].strip().strip("/")

    name = directories.pop() if source.stem == "index" and directories else source.stem
    if name == "index" and source.parent == Path("content"):
        return "/"
    name = metadata.get("slug", re.sub(r"^\d{4}-\d{2}-\d{2}[_-]", "", name))
    ascii_name = unicodedata.normalize("NFKD", name).encode("ascii", "ignore").decode()
    slug = re.sub(r"[^a-z0-9]+", "-", ascii_name.lower()).strip("-")
    return "/" + "/".join([*directories, slug])


def main(sitemap):
    before, after = os.environ["BEFORE"], os.environ["AFTER"]
    if before == "0" * 40:
        return
    changed = subprocess.check_output([
        "git", "diff", "--no-renames", "--diff-filter=AMT", "--name-only", "-z",
        before, after, "--", ":(glob)content/**/*.md", "templates/index.html",
    ])
    if not changed:
        return

    host = os.environ["INDEXNOW_HOST"]
    namespace = {"s": "http://www.sitemaps.org/schemas/sitemap/0.9"}
    canonical_urls = {}
    for loc in ET.parse(sitemap).findall("s:url/s:loc", namespace):
        url = urlsplit(loc.text)
        if url.scheme == "https" and url.netloc == host:
            canonical_urls[unquote(url.path).rstrip("/")] = loc.text

    urls = set()
    for name in filter(None, changed.decode().split("\0")):
        path = "/" if name == "templates/index.html" else content_path(Path(name))
        if path is not None and path.rstrip("/") in canonical_urls:
            urls.add(canonical_urls[path.rstrip("/")])

    if urls:
        key = os.environ["INDEXNOW_KEY"]
        payload = {"host": host, "key": key, "keyLocation": f"https://{host}/{key}.txt",
                   "urlList": sorted(urls)}
        print(f"Selected {len(urls)} changed URLs for IndexNow", file=sys.stderr)
        print(f"payload={json.dumps(payload)}")


if __name__ == "__main__":
    main(sys.argv[1])
