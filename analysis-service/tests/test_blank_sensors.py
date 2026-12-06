import unittest

import cv2
import numpy as np

from pipeline import process_roi


def grid_roi(with_particles=False):
    rng = np.random.default_rng(42)
    grayscale = (np.linspace(222, 243, 600) + rng.normal(0, 0.8, (600, 600))).astype(np.uint8)
    for position in range(100, 600, 100):
        cv2.line(grayscale, (position, 0), (position, 599), 40, 2, cv2.LINE_AA)
        cv2.line(grayscale, (0, position), (599, position), 40, 2, cv2.LINE_AA)
    if with_particles:
        for centre in ((50, 50), (250, 350), (450, 150)):
            cv2.circle(grayscale, centre, 2, 135, -1)
    _, jpeg = cv2.imencode(".jpg", grayscale, [cv2.IMWRITE_JPEG_QUALITY, 75])
    return cv2.imdecode(jpeg, cv2.IMREAD_COLOR)


class BlankSensorsTest(unittest.TestCase):
    def assert_empty_analysis(self, result):
        self.assertEqual(result["analysis_results"], {
            "num_contours": 0, "total_area": 0, "area_percentage": 0.0,
        })
        self.assertEqual(result["pollution_data"]["PM10"]["concentration_standard"], 0)
        self.assertEqual(result["pollution_data"]["PM25"]["concentration_standard"], 0)
        self.assertIsNone(result["taxonomy_model"])

    def test_uniform_roi_returns_zero(self):
        self.assert_empty_analysis(process_roi(np.full((300, 300, 3), 250, dtype=np.uint8)))

    def test_printed_grid_with_jpeg_halos_and_noise_returns_zero(self):
        self.assert_empty_analysis(process_roi(grid_roi()))

    def test_particles_inside_grid_cells_are_preserved(self):
        result = process_roi(grid_roi(with_particles=True))
        self.assertEqual(result["analysis_results"]["num_contours"], 3)
        self.assertGreater(result["pollution_data"]["PM10"]["concentration_standard"], 0)
