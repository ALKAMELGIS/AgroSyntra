import numpy as np

from app.services.indices import scl_masked


def test_sand_soil_and_crop_misclassified_as_cloud_or_shadow_are_kept_real_ones_dropped():
    """Sen2Cor on Gulf farms: bright sand as cloud (8/9), dark soil and dense crop as shadow (3). They stay in the
    image; a real thick cloud (bright and white: HOT > 0) and a real shadow (dark in NIR too) are still dropped."""
    #                 sand   bright sand  cloud  crop  dark soil  shadow  veg  nodata  cirrus
    scl = np.array([[8,     9,          9,     3,    3,         3,      4,   0,      10]], dtype=np.uint8)
    blue = np.array([[0.14, 0.24,       0.38,  0.03, 0.06,      0.03,   0.05, 0.0,   0.2]], dtype=np.float32)
    red = np.array([[0.25,  0.40,       0.40,  0.03, 0.10,      0.04,   0.06, 0.0,   0.2]], dtype=np.float32)
    nir = np.array([[0.30,  0.45,       0.42,  0.40, 0.22,      0.06,   0.35, 0.0,   0.3]], dtype=np.float32)
    bad = scl_masked(scl, {"blue": blue, "red": red, "nir": nir})
    assert bad.tolist() == [[False, False, True, False, False, True, False, True, True]]
    assert scl_masked(scl, {}).tolist() == [[True, True, True, True, True, True, False, True, True]]
