import assert from 'node:assert/strict';
import { test } from 'node:test';
import { processAnalysisImage, SensorRecognitionError, validateSensorImage } from '../src/services/api.ts';

for (const request of [validateSensorImage, processAnalysisImage]) {
    test(`${request.name} recognizes a rejected sensor photo even with an empty response`, async (t) => {
        t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 422 }));
        await assert.rejects(request('photo'), SensorRecognitionError);
    });

    test(`${request.name} keeps service failures separate from photo errors`, async (t) => {
        t.mock.method(globalThis, 'fetch', async () => Response.json({ error: 'Servicio no disponible' }, { status: 502 }));
        await assert.rejects(request('photo'), /Servicio no disponible/);
    });
}
