import numpy as np

from app.services.indices import scl_masked


def test_sand_called_cloud_and_crop_called_shadow_are_kept_real_clouds_and_shadows_dropped():
    """Sen2Cor on Gulf farms: bright sand as cloud (8/9), dense irrigated crop as shadow (3). They stay in the image;
    true thick cloud (bright in blue) and true shadow (dark in NIR) are still dropped."""
    scl = np.array([[8, 9, 3, 3, 4, 0, 10]], dtype=np.uint8)
    blue = np.array([[0.14, 0.35, 0.03, 0.03, 0.05, 0.0, 0.2]], dtype=np.float32)   # sand, real cloud, …
    red = np.array([[0.25, 0.40, 0.03, 0.04, 0.06, 0.0, 0.2]], dtype=np.float32)
    nir = np.array([[0.30, 0.42, 0.40, 0.06, 0.35, 0.0, 0.3]], dtype=np.float32)    # …, crop in the sun, real shadow
    bad = scl_masked(scl, {"blue": blue, "red": red, "nir": nir})
    assert bad.tolist() == [[False, True, False, True, False, True, True]]
    # without the bands the classification stands
    assert scl_masked(scl, {}).tolist() == [[True, True, True, True, False, True, True]]
