from hashlib import sha256

import numpy as np


# Decoded BGR pixels of https://amiaire.org/wp-content/uploads/2024/10/medidor-de-calidad-del-aire.png
_TEMPLATE_SHAPE = (1150, 1250, 3)
_TEMPLATE_PIXEL_DIGEST = "7d0d355432205c2615b838e48c19a8d20bd6135fd3d1e94672f896ad3e2973a3"


def is_blank_template(image_bgr: np.ndarray) -> bool:
    return (
        image_bgr.shape == _TEMPLATE_SHAPE
        and sha256(image_bgr.tobytes()).hexdigest() == _TEMPLATE_PIXEL_DIGEST
    )


def is_flat_roi(roi_bgr: np.ndarray) -> bool:
    # Check every pixel before contrast enhancement, including isolated departures from the background.
    return bool(roi_bgr.size and np.all(np.ptp(roi_bgr, axis=(0, 1)) <= 2))
