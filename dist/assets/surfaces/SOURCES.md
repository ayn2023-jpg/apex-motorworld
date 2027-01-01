# Hudson building finishes

The 800 base colors and 489 matching roughness maps come from ambientCG by Lennart Demes, released under [CC0](https://docs.ambientcg.com/license/). The filenames preserve each source material ID. For example, [Bricks013](https://ambientcg.com/view?id=Bricks013) supplies Bricks013.webp and rough/Bricks013.webp. Substitute the filename stem in that link for any other material.

The game uses 1024 x 1024 WebP conversions of the 1K JPG files. Color is sRGB and roughness is linear. The facade atlas packs 128 reduced previews for street rendering. See surface-catalog.js for assignments and run `node tools/check-surfaces.mjs` to verify the collection.
