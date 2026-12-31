# ESA WorldCover data access

- URL: https://esa-worldcover.org/en/data-access
- Retrieved: 2026-10-22
- Form: excerpts read through a fetch tool that returns page text. The full page was not stored.

> "The ESA WorldCover product is provided free of charge, without restriction of use. For the full license
> information see the Creative Commons Attribution 4.0 International License."

Required attribution for the 2020 and 2021 (v200) maps:

> "© ESA WorldCover project 2020 / Contains modified Copernicus Sentinel data (2020) processed by ESA WorldCover
> consortium"

> "© ESA WorldCover project 2021 / Contains modified Copernicus Sentinel data (2021) processed by ESA WorldCover
> consortium"

Daylight's landcover and Overture's base theme derive from the 2020 product, and Mailwoman's `nature` and
`land-texture.v1` pipelines read the 2021 v200 product directly from `s3://esa-worldcover/v200/2021/map/`.
