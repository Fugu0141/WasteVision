"""Prepare a local, deterministic TACO/OpenLitterMap proposal-recall pilot.
Photos are not committed or published; use only for research evaluation.
"""
import argparse
import concurrent.futures
import hashlib
import io
import json
import urllib.request
from pathlib import Path
from PIL import Image, ImageOps

REV = "70479ad9adc3da971a8ae75ac97eb1026910eec7"
ANNOTATION_SHA = "812c2e3f0d336b437f276597715de2abb08bb8a641599c45f593d233ec66457b"
ANNOTATION_URL = f"https://raw.githubusercontent.com/pedropro/TACO/{REV}/data/annotations.json"
LICENSE = "ODBL (c) OpenLitterMap & Contributors"
GROUPS = {
    "bottles": {"Clear plastic bottle", "Other plastic bottle", "Glass bottle"},
    "cans": {"Drink can", "Food Can"},
    "cups": {"Disposable plastic cup", "Paper cup", "Foam cup", "Glass cup"},
    "wraps": {"Plastic film", "Other plastic wrapper", "Crisp packet"},
    "paper-cartons": {"Normal paper", "Drink carton", "Other carton", "Corrugated carton"},
}
SEED = "wastevision-taco-pilot-v1"

def digest(data):
    return hashlib.sha256(data).hexdigest()

def fetch(url, limit):
    request = urllib.request.Request(url, headers={"User-Agent": "WasteVision research evaluation"})
    with urllib.request.urlopen(request, timeout=35) as response:
        data = response.read(limit + 1)
        if len(data) > limit:
            raise ValueError("Download exceeds size limit")
        return data

def eligible(data, count):
    categories = {x["id"]: x["name"] for x in data["categories"]}
    by_image = {}
    for ann in data["annotations"]:
        by_image.setdefault(ann["image_id"], []).append(ann)
    images = {i["id"]: i for i in data["images"] if i.get("license") == LICENSE
              and str(i.get("flickr_url", "")).startswith("https://olm-s3.s3.eu-west-1.amazonaws.com/")}
    selected = set()
    cohort = []
    for group, names in GROUPS.items():
        candidates = [i for i in images if i not in selected and any(
            categories[a["category_id"]] in names and not a.get("iscrowd")
            for a in by_image.get(i, []))]
        candidates.sort(key=lambda i: digest(f"{SEED}:{group}:{i}".encode()))
        if len(candidates) < count:
            raise ValueError(f"Too few eligible images for {group}")
        for i in candidates[:count]:
            selected.add(i)
            cohort.append((group, images[i], by_image[i], categories))
    return cohort

def prepare(entry, root):
    group, item, annotations, categories = entry
    source = fetch(item["flickr_url"], 30_000_000)
    with Image.open(io.BytesIO(source)) as original:
        image = ImageOps.exif_transpose(original).convert("RGB")
        if image.size != (item["width"], item["height"]):
            raise ValueError(f"Orientation/dimension mismatch for {item['id']}: {image.size}")
        width, height = image.size
        image.thumbnail((1280, 1280), Image.Resampling.LANCZOS)
        name = f"taco-{item['id']:04d}.jpg"
        destination = root / "images" / name
        image.save(destination, quality=90, subsampling=0, optimize=False)
    boxes = []
    for a in annotations:
        if a.get("iscrowd"):
            continue
        x,y,w,h = a["bbox"]
        left,top = max(0,x),max(0,y)
        right,bottom = min(width,x+w),min(height,y+h)
        if right <= left or bottom <= top:
            raise ValueError(f"Invalid box annotation {a['id']}")
        boxes.append({"label": categories[a["category_id"]], "box": [
            left/width, top/height, (right-left)/width, (bottom-top)/height]})
    return {"file": name, "itemId": f"taco-image-{item['id']}", "sourceId": item["id"],
            "group": group, "boxes": boxes, "imageSha256": digest(destination.read_bytes()),
            "sourceSha256": digest(source)}

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", default="evaluation-data/taco-pilot")
    parser.add_argument("--per-group", type=int, default=5, choices=range(1, 11))
    args = parser.parse_args()
    root = Path(args.output)
    (root / "images").mkdir(parents=True, exist_ok=True)
    data = fetch(ANNOTATION_URL, 5_000_000)
    if digest(data) != ANNOTATION_SHA:
        raise ValueError("Upstream annotations checksum changed")
    cohort = eligible(json.loads(data), args.per_group)
    # Fail rather than silently replacing unavailable images; no cherry-picking.
    with concurrent.futures.ThreadPoolExecutor(max_workers=4) as workers:
        rows = list(workers.map(lambda entry: prepare(entry, root), cohort))
    manifest = {"version": 1, "task": "waste-proposal", "dataset": {
        "name": "TACO/OpenLitterMap pilot", "revision": REV, "annotationsSha256": ANNOTATION_SHA,
        "seed": SEED, "perGroup": args.per_group, "imageTransform": "EXIF-oriented JPEG, max edge 1280",
        "attribution": "TACO: Pedro F. Proença and Pedro Simões; OpenLitterMap & Contributors",
        "sourceLicenseMarker": LICENSE, "itemIdMeaning": "source image ID, not guaranteed distinct physical object"},
        "images": rows}
    (root / "manifest.json").write_text(json.dumps(manifest, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"Prepared {len(rows)} images with {sum(len(r['boxes']) for r in rows)} annotated litter objects at {root}")

if __name__ == "__main__":
    main()
