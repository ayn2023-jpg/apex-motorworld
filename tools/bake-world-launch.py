"""Bake the launch area for every GT 101 World destination."""

from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import sys

sys.path.insert(0,str(Path(__file__).resolve().parents[1]))

from world.data_streamer import LOCATIONS, PACKS, Projection, source_tile
import world_tiles


def store(item):
    kind,x,y = item
    dest = world_tiles.tile_path(PACKS/"world",kind,14,x,y)
    if dest.is_file():
        return
    existing = source_tile(kind,x,y)
    if existing.is_relative_to(PACKS):
        return
    world_tiles.atomic_write(dest,existing.read_bytes())


def main():
    tiles=set()
    for _,lat,lon,_ in LOCATIONS:
        x,y = Projection(lat,lon).tile(0,0)
        tiles.update((kind,x+dx,y+dy) for kind in ("vector","elevation")
                     for dx in range(-1,2) for dy in range(-1,2))
    with ThreadPoolExecutor(max_workers=8) as pool:
        list(pool.map(store,sorted(tiles)))
    print(f"Verified {len(tiles)} bundled launch tiles.")


if __name__ == "__main__":
    main()
