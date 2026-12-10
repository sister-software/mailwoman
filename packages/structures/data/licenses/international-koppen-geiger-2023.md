# High-resolution (1 km) Köppen-Geiger maps for 1901–2099 (Beck et al., 2023)

- URL: https://www.gloh2o.org/koppen/
- DOI: https://doi.org/10.1038/s41597-023-02549-6
- Retrieved: 2026-12-10
- Form: excerpts read directly from the publisher's landing page and Scientific Data record. The full pages were not stored.

## License and attribution

> "The Köppen-Geiger climate maps are provided by GloH2O and are freely used, adapted, and shared under the CC BY 4.0 license, with attribution to Beck et al. (2023)."

Citation:

> Beck, H.E., McVicar, T.R., Vergopolan, N., Berg, A., Lutsko, N.J., Dufour, A., Zeng, Z., Jiang, X., van Dijk, A.I.J.M., & Miralles, D.G. (2023). High-resolution (1 km) Köppen-Geiger maps for 1901–2099 based on constrained CMIP6 projections. Scientific Data, 10, 724. https://doi.org/10.1038/s41597-023-02549-6

## Bundled artifact provenance

- File: `packages/structures/data/facade/koppen.grid`
- SHA-256: `d80b309dde5c20ed3b5b54079c59f0e68bd10830765800803591a886872dca80`
- Size: 141,715 bytes
- Derivation: 0.1-degree 1991–2020 Köppen-Geiger classification raster (`koppen_geiger_0p1.tif`, classes 1–30, 0 for ocean/nodata) packed into ZSTD-compressed 10-degree `AGRD` v1 tiles by Arnis (`github.com/louis-e/arnis` at commit `d8e8b662`, Apache-2.0, `assets/climate/build_grids.py`).
