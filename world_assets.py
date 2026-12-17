"""Download selected native 4K ambientCG maps for the GT1:1 server."""

from io import BytesIO
from pathlib import Path
from urllib.request import Request, urlopen
from zipfile import ZipFile

from world_tiles import ROOT, atomic_write

PRO_ASSETS = ROOT / "pro_assets"
SETS = {"Asphalt031": "asphalt", "Bricks074": "brick", "PavingStones136": "sidewalk"}
MAPS = {"Color": "color", "NormalGL": "normal", "Roughness": "roughness"}
NAMES = {f"{name}-{channel}.jpg" for name in SETS.values() for channel in MAPS.values()}
NAMES.difference_update({"sidewalk-normal.jpg", "sidewalk-roughness.jpg"})
NAMES.add("stars.jpg")


def get_pro_assets():
    for asset, name in SETS.items():
        targets = {suffix: f"{name}-{channel}.jpg" for suffix, channel in MAPS.items()
                   if f"{name}-{channel}.jpg" in NAMES}
        if all((PRO_ASSETS / filename).is_file() for filename in targets.values()):
            continue
        url = f"https://ambientcg.com/get?file={asset}_4K-JPG.zip"
        request = Request(url, headers={"User-Agent": "GT11-world/1.0"})
        with urlopen(request, timeout=80) as response:
            data = response.read(150_000_001)
        if len(data) > 150_000_000:
            raise ValueError(f"Unexpected size for {asset}")
        with ZipFile(BytesIO(data)) as archive:
            for member in archive.infolist():
                for suffix, filename in targets.items():
                    if Path(member.filename).name == f"{asset}_4K-JPG_{suffix}.jpg":
                        atomic_write(PRO_ASSETS / filename, archive.read(member))
        if any(not (PRO_ASSETS / name).is_file() for name in targets.values()):
            raise ValueError(f"Maps missing from {asset}")
        print(f"Prepared {asset} 4K maps", flush=True)
    stars = PRO_ASSETS / "stars.jpg"
    if not stars.is_file():
        url = "https://assets.science.nasa.gov/content/dam/science/cds/svs/a000000/a003800/a003895/starmap_8k.jpg"
        with urlopen(url, timeout=80) as response:
            data = response.read(48_000_001)
        if len(data) > 48_000_000 or not data.startswith(b"\xff\xd8"):
            raise ValueError("Unexpected NASA star map")
        atomic_write(stars, data)
        print("Prepared NASA 8K celestial map", flush=True)
