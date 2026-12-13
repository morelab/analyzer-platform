import assert from 'node:assert/strict';
import { afterEach, mock, test } from 'node:test';
import { geocode, geocodeAddress, geocodePlace, reverseGeocode } from '../src/utils/geocoding.ts';

afterEach(() => mock.restoreAll());

const city = {
    lat: '43.3', lon: '-2.9', osm_type: 'relation', osm_id: 123,
    category: 'boundary', type: 'administrative', addresstype: 'city',
};
const centre = { type: 'node', id: 456, lat: 43.26, lon: -2.93 };
const relation = (members) => ({ elements: [{ type: 'relation', id: 123, members }] });

function responses(...values) {
    let index = 0;
    return mock.method(globalThis, 'fetch', async () => {
        assert.ok(index < values.length, 'Unexpected extra request');
        const value = values[index++];
        if (value instanceof Error) throw value;
        return value instanceof Response ? value : Response.json(value);
    });
}

test('uses the settlement centre instead of the municipality centroid', async () => {
    const fetch = responses([city], relation([{ type: 'node', ref: 456, role: 'admin_centre' }]), { elements: [centre] });
    assert.deepEqual(await geocode('Bilbao'), { lat: 43.26, lon: -2.93 });
    const urls = fetch.mock.calls.map((call) => String(call.arguments[0]));
    assert.equal(new URL(urls[0]).searchParams.get('featureType'), 'city');
    assert.ok(urls[1].endsWith('/relation/123.json'));
    assert.ok(urls[2].endsWith('/node/456.json'));
});

test('prefers the conventional label centre when both centre roles exist', async () => {
    const fetch = responses([city], relation([
        { type: 'node', ref: 789, role: 'admin_centre' },
        { type: 'node', ref: 456, role: 'label' },
    ]), { elements: [centre] });
    assert.deepEqual(await geocode('Bilbao'), { lat: 43.26, lon: -2.93 });
    assert.ok(String(fetch.mock.calls[2].arguments[0]).endsWith('/node/456.json'));
});

test('already mapped city nodes require no further lookup', async () => {
    const fetch = responses([{ ...city, osm_type: 'node' }]);
    assert.deepEqual(await geocode('Bilbao'), { lat: 43.3, lon: -2.9 });
    assert.equal(fetch.mock.callCount(), 1);
});

test('falls back for smaller settlements when the city filter finds nothing', async () => {
    const fetch = responses([], [{ ...city, osm_type: 'node', addresstype: 'village' }]);
    assert.deepEqual(await geocode('Small village'), { lat: 43.3, lon: -2.9 });
    assert.equal(new URL(fetch.mock.calls[1].arguments[0]).searchParams.has('featureType'), false);
});

test('missing centre members and unavailable centre APIs retain the geocoded point', async () => {
    for (const result of [relation([]), new Error('Network failure'), new Response(null, { status: 503 })]) {
        responses([city], result);
        assert.deepEqual(await geocode('Bilbao'), { lat: 43.3, lon: -2.9 });
        mock.restoreAll();
    }
});

test('invalid centre coordinates fall back to valid search coordinates', async () => {
    responses([city], relation([{ type: 'node', ref: 456, role: 'admin_centre' }]), {
        elements: [{ ...centre, lat: 200 }],
    });
    assert.deepEqual(await geocode('Bilbao'), { lat: 43.3, lon: -2.9 });
});

test('empty results, invalid coordinates and failed searches report errors', async () => {
    for (const results of [[[], []], [[{ ...city, lat: 'invalid' }]], [new Response(null, { status: 429 })]]) {
        responses(...results);
        await assert.rejects(geocode('Bilbao'));
        mock.restoreAll();
    }
});

const zaragozaAddress = {
    street: 'Calle Corona de Aragón',
    houseNumber: '42',
    postalCode: '50009',
    municipality: 'Zaragoza',
};
const zaragozaPortal = {
    lat: '41.64449',
    lon: '-0.90076',
    category: 'building',
    address: {
        road: 'Calle de Corona de Aragón', house_number: '42', postcode: '50009', city: 'Zaragoza',
    },
};

test('finds a portal using the address fields, skipping mismatches even if they rank first', async () => {
    const fetch = responses([
        { ...zaragozaPortal, lat: '41.23', address: { ...zaragozaPortal.address, city: 'Caspe', county: 'Zaragoza' } },
        { ...zaragozaPortal, lat: '41.25', address: { ...zaragozaPortal.address, postcode: '50017' } },
        { ...zaragozaPortal, lat: '41.30', address: { ...zaragozaPortal.address, house_number: '4' } },
        zaragozaPortal,
    ]);
    assert.deepEqual(await geocodeAddress(zaragozaAddress), {
        lat: 41.64449, lon: -0.90076, name: 'Calle de Corona de Aragón, 42, 50009, Zaragoza', precision: 'address',
    });
    const { searchParams } = new URL(fetch.mock.calls[0].arguments[0]);
    assert.equal(searchParams.get('street'), '42 Calle Corona de Aragón');
    assert.equal(searchParams.get('city'), 'Zaragoza');
    assert.equal(searchParams.get('postalcode'), '50009');
    assert.equal(searchParams.get('addressdetails'), '1');
    assert.equal(searchParams.has('featureType'), false);
    assert.equal(searchParams.has('q'), false);
});

test('rejects a matching street when a supplied postal code differs or cannot be verified', async () => {
    for (const postcode of ['50017', undefined]) {
        responses([{ ...zaragozaPortal, address: { ...zaragozaPortal.address, postcode } }], [], [], []);
        await assert.rejects(geocodeAddress(zaragozaAddress), /verificar el código postal/);
        mock.restoreAll();
    }
});

test('only matches municipalities, not provinces or counties', async () => {
    responses(
        [{ ...zaragozaPortal, address: { ...zaragozaPortal.address, town: 'Caspe', city: undefined, county: 'Zaragoza' } }],
        [{ ...city, addresstype: 'province', name: 'Zaragoza', namedetails: { alt_name: 'Caspe' } }],
        [], [],
    );
    await assert.rejects(geocodeAddress(zaragozaAddress), /portal en el municipio indicado/);
});

test('can locate a street approximately when it cannot verify a portal', async () => {
    const street = {
        ...zaragozaPortal, category: 'highway', address: { ...zaragozaPortal.address, house_number: undefined },
    };
    responses([street], [], [zaragozaPortal, street]);
    const expected = {
        lat: 41.64449, lon: -0.90076, name: 'Calle de Corona de Aragón, 50009, Zaragoza', precision: 'street',
    };
    assert.deepEqual(await geocodeAddress(zaragozaAddress), expected);
    assert.deepEqual(await geocodeAddress({ ...zaragozaAddress, houseNumber: '' }), expected);
});

test('requires a street and municipality, with the portal and postal code optional', async () => {
    const fetch = responses([zaragozaPortal]);
    await assert.rejects(geocodeAddress({ ...zaragozaAddress, street: '' }), /calle o vía/);
    await assert.rejects(geocodeAddress({ ...zaragozaAddress, municipality: '' }), /Introduce el municipio/);
    assert.equal(fetch.mock.callCount(), 0);
    assert.equal((await geocodeAddress({ ...zaragozaAddress, postalCode: '' })).precision, 'address');
    assert.equal(new URL(fetch.mock.calls[0].arguments[0]).searchParams.has('postalcode'), false);
});

test('can find a named place directly and reports it as approximate', async () => {
    const fetch = responses([{
        ...zaragozaPortal, display_name: 'Casa del Estudiante, Zaragoza, España',
    }]);
    assert.deepEqual(await geocodePlace('Casa del Estudiante, Zaragoza'), {
        lat: 41.64449, lon: -0.90076, name: 'Casa del Estudiante, Zaragoza, España', precision: 'place',
    });
    const { searchParams } = new URL(fetch.mock.calls[0].arguments[0]);
    assert.equal(searchParams.get('q'), 'Casa del Estudiante, Zaragoza');
    assert.equal(searchParams.has('featureType'), false);
});

test('accepts localized municipality names using the aliases of the settlement', async () => {
    for (const [municipality, returnedName, namedetails] of [
        ['Barakaldo', 'Baracaldo', { name: 'Barakaldo', 'name:es': 'Baracaldo' }],
        ['Hondarribia', 'Fuenterrabía', { name: 'Hondarribia', 'name:es': 'Fuenterrabía' }],
        ['Gasteiz', 'Vitoria', { name: 'Vitoria-Gasteiz', 'name:eu': 'Gasteiz', 'name:es': 'Vitoria' }],
        ['Kraków', 'Cracovia', { 'name:pl': 'Kraków', 'name:es': 'Cracovia' }],
    ]) {
        const portal = { ...zaragozaPortal, address: { ...zaragozaPortal.address, city: returnedName } };
        const fetch = responses([portal], [{ ...city, namedetails }]);
        const match = await geocodeAddress({ ...zaragozaAddress, municipality });
        assert.equal(match.precision, 'address');
        const { searchParams } = new URL(fetch.mock.calls[1].arguments[0]);
        assert.equal(searchParams.get('q'), municipality);
        assert.equal(searchParams.get('namedetails'), '1');
        assert.equal(fetch.mock.callCount(), 2);
        mock.restoreAll();
    }
});

test('retries as free text and still validates a portal against the supplied postal code', async () => {
    const fetch = responses([], [
        { ...zaragozaPortal, address: { ...zaragozaPortal.address, postcode: '50005' } },
        zaragozaPortal,
    ]);
    const match = await geocodeAddress(zaragozaAddress);
    assert.equal(match.precision, 'address');
    assert.match(match.name, /50009/);
    const { searchParams } = new URL(fetch.mock.calls[1].arguments[0]);
    assert.equal(searchParams.get('q'), 'Calle Corona de Aragón, 42, 50009, Zaragoza');
    assert.equal(searchParams.has('street'), false);
});

test('locates a named place when there is no verified address', async () => {
    const name = 'Ies Talaia Bhi';
    const display = `${name}, Fuenterrabía, España`;
    const place = { lat: '43.37', lon: '-1.80', name, display_name: display, address: { town: 'Fuenterrabía' } };
    const fetch = responses([], [], [
        { ...place, name: 'Talaia BHIk' }, { ...place, address: { town: 'Irún' } }, place,
    ], [{ ...city, namedetails: { name: 'Hondarribia', 'name:es': 'Fuenterrabía' } }]);
    const match = await geocodeAddress({ street: 'Talaia BHI', houseNumber: '1', postalCode: '', municipality: 'Hondarribia' });
    assert.deepEqual(match, { lat: 43.37, lon: -1.8, name: display, precision: 'place' });
    assert.equal(new URL(fetch.mock.calls[2].arguments[0]).searchParams.get('q'), 'Talaia BHI, Hondarribia');
    assert.equal(fetch.mock.callCount(), 4);
});

test('uses the municipality as an approximate point when there is no matching place', async () => {
    const locality = { ...city, name: 'Zaragoza', display_name: 'Zaragoza, España' };
    const fetch = responses([], [], [], [locality], relation([{ type: 'node', ref: 456, role: 'label' }]), { elements: [centre] });
    const match = await geocodeAddress(zaragozaAddress);
    assert.deepEqual(match, { lat: 43.26, lon: -2.93, name: 'Zaragoza, España', precision: 'place' });
    const { searchParams } = new URL(fetch.mock.calls[3].arguments[0]);
    assert.equal(searchParams.get('q'), 'Zaragoza');
    assert.equal(searchParams.get('featureType'), 'settlement');
});

test('does not trigger approximate searches when the address service is unavailable', async () => {
    const fetch = responses(new Response(null, { status: 503 }));
    await assert.rejects(geocodeAddress(zaragozaAddress), /No se pudo consultar el servicio/);
    assert.equal(fetch.mock.callCount(), 1);
});

test('reverse lookup requests the address at the dropped marker coordinates', async () => {
    const fetch = responses({ display_name: 'Gran Vía, Bilbao, Bizkaia, España' });
    assert.equal(await reverseGeocode(43.26, -2.93), 'Gran Vía, Bilbao, Bizkaia, España');
    const url = new URL(fetch.mock.calls[0].arguments[0]);
    assert.equal(url.pathname, '/reverse');
    assert.equal(url.searchParams.get('lat'), '43.26');
    assert.equal(url.searchParams.get('lon'), '-2.93');
    assert.equal(url.searchParams.get('zoom'), '18');
});

test('reverse lookup respects cancellation for obsolete marker positions', async () => {
    const controller = new AbortController();
    const fetch = responses({ display_name: 'Bilbao' });
    await reverseGeocode(43.26, -2.93, controller.signal);
    controller.abort();
    assert.equal(fetch.mock.calls[0].arguments[1].signal.aborted, true);
});

test('reverse lookup rejects missing addresses and invalid coordinates', async () => {
    for (const result of [{ error: 'Unable to geocode' }, { display_name: '' }, new Response(null, { status: 429 })]) {
        responses(result);
        await assert.rejects(reverseGeocode(43.26, -2.93));
        mock.restoreAll();
    }
    const fetch = responses();
    await assert.rejects(reverseGeocode(100, -2.93));
    assert.equal(fetch.mock.callCount(), 0);
});
