# Sentinel-2 super-resolution model

`carn_s2_5m.onnx` is the default CARN model (`carn_3x3x64g4sw_bootstrap`) of
[sentinel2_superresolution](https://github.com/Evoland-Land-Monitoring-Evolution/sentinel2_superresolution)
by CESBIO / CNES, made in the EVOLAND Horizon Europe project, licensed Apache-2.0 (copy in
`LICENSE-Apache-2.0.txt`). It was trained on the Sen2Venµs dataset (CC BY 4.0) plus B11/B12 patches.

Input: B2 B3 B4 B8 B5 B6 B7 B8A B11 B12 at 10 m (20 m bands resampled), surface reflectance × 10 000.
Output: the same ten bands at 5 m. Margin 32 px of the output is cut away on every side of a tile.

The 5 m detail is produced by the network: it sharpens edges and 20 m bands well, but it is an enhancement,
not a measurement. The app labels every 5 m image as "AI-enhanced".
