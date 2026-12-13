import type { GeocodingResult } from '../types/sensor';

interface Coordinates {
    lat: number;
    lon: number;
}

const SETTLEMENT_TYPES = ['city', 'town', 'village', 'hamlet', 'municipality'];

export interface AddressQuery {
    street: string;
    houseNumber: string;
    postalCode: string;
    municipality: string;
}

export interface LocationMatch extends Coordinates {
    name: string;
    precision: 'address' | 'street' | 'place';
}

interface OsmElement {
    type: string;
    id: number;
    lat?: number;
    lon?: number;
    members?: Array<{ type: string; ref: number; role: string }>;
}

export async function reverseGeocode(lat: number, lon: number, signal?: AbortSignal): Promise<string> {
    if (!coordinates(lat, lon)) throw new Error('Coordenadas inválidas');
    const params = new URLSearchParams({
        format: 'jsonv2', lat: String(lat), lon: String(lon), zoom: '18', layer: 'address',
        'accept-language': 'es',
    });
    const timeout = AbortSignal.timeout(10000);
    const response = await fetch(`https://nominatim.openstreetmap.org/reverse?${params}`, {
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
    if (!response.ok) throw new Error('No se pudo identificar la ubicación');
    const data: { display_name?: string; error?: string } = await response.json();
    if (data.error || !data.display_name?.trim()) throw new Error('Ubicación no encontrada');
    return data.display_name.trim();
}

function coordinates(lat: unknown, lon: unknown): Coordinates | null {
    if ((typeof lat !== 'string' && typeof lat !== 'number') ||
        (typeof lon !== 'string' && typeof lon !== 'number') || lat === '' || lon === '') return null;
    const point = { lat: Number(lat), lon: Number(lon) };
    return Number.isFinite(point.lat) && Math.abs(point.lat) <= 90 &&
        Number.isFinite(point.lon) && Math.abs(point.lon) <= 180 ? point : null;
}

async function cityCentre(place: GeocodingResult): Promise<Coordinates | null> {
    if (place.osm_type !== 'relation' || !place.osm_id ||
        !SETTLEMENT_TYPES.includes(place.addresstype ?? place.type ?? '')) return null;

    // A boundary's centroid can be far outside the urban centre. Its label or
    // administrative-centre node represents the named settlement instead.
    const signal = AbortSignal.timeout(6000);
    const relationResponse = await fetch(
        `https://api.openstreetmap.org/api/0.6/relation/${place.osm_id}.json`, { signal }
    );
    if (!relationResponse.ok) return null;
    const relationData: { elements: OsmElement[] } = await relationResponse.json();
    const members = relationData.elements.find(
        (element) => element.type === 'relation' && element.id === place.osm_id
    )?.members ?? [];
    const centre = members.find((member) => member.type === 'node' && member.role === 'label') ??
        members.find((member) => member.type === 'node' && member.role === 'admin_centre');
    if (!centre) return null;

    const nodeResponse = await fetch(
        `https://api.openstreetmap.org/api/0.6/node/${centre.ref}.json`, { signal }
    );
    if (!nodeResponse.ok) return null;
    const nodeData: { elements: OsmElement[] } = await nodeResponse.json();
    const node = nodeData.elements.find((element) => element.type === 'node' && element.id === centre.ref);
    return coordinates(node?.lat, node?.lon);
}

async function searchNominatim(params: URLSearchParams): Promise<GeocodingResult[]> {
    try {
        const response = await fetch(`https://nominatim.openstreetmap.org/search?${params}`, {
            signal: AbortSignal.timeout(10000),
        });
        if (response.ok) {
            const results: unknown = await response.json();
            if (Array.isArray(results)) return results;
        }
    } catch {
        // Show the same message for HTTP and network errors.
    }
    throw new Error('No se pudo consultar el servicio de ubicaciones. Inténtalo de nuevo.');
}

async function settlementCoordinates(place: GeocodingResult): Promise<Coordinates | null> {
    const fallback = coordinates(place.lat, place.lon);
    if (!fallback) return null;
    try {
        return await cityCentre(place) ?? fallback;
    } catch {
        // Missing centre data or an unavailable OSM API should not prevent selection.
        return fallback;
    }
}

export async function geocode(city: string): Promise<Coordinates> {
    if (!city.trim()) throw new Error('Introduce una ubicación');
    const params = new URLSearchParams({ format: 'jsonv2', q: city.trim(), featureType: 'city', limit: '1' });
    let results = await searchNominatim(params);
    if (!results.length) {
        // Retain support for smaller settlements and specific addresses.
        params.delete('featureType');
        results = await searchNominatim(params);
    }
    const place = results[0];
    const point = place && await settlementCoordinates(place);
    if (!point) throw new Error('Ubicación no encontrada');
    return point;
}

function normalizeName(value: string) {
    return value.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '')
        .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

function streetParts(value: string) {
    const normalized = normalizeName(value)
        .replace(/^(?:c|cl) /, 'calle ')
        .replace(/^(?:av|avda) /, 'avenida ');
    const prefix = /^(calle|avenida|plaza|paseo|camino|carretera|ronda|travesia) /.exec(normalized);
    const name = normalized.slice(prefix?.[0].length ?? 0).replace(/^(?:de la|de los|de las|del|de) /, '');
    return { type: prefix?.[1], name };
}

function municipalityName(address: GeocodingResult['address']): string | undefined {
    return address?.municipality ?? address?.city ?? address?.town ?? address?.village ?? address?.hamlet;
}

function settlementNames(result: GeocodingResult): Set<string> {
    const names = Object.entries(result.namedetails ?? {})
        .filter(([key]) => /^(?:(?:alt|official|short|loc|int|old)_)?name(?::|$)/.test(key))
        .flatMap(([, value]) => value.split(';'));
    return new Set([...names, result.name ?? ''].map(normalizeName).filter(Boolean));
}

function placeSearchParams(query: string) {
    return new URLSearchParams({ format: 'jsonv2', q: query, limit: '5', 'accept-language': 'es' });
}

async function placeMatch(place: GeocodingResult): Promise<LocationMatch | null> {
    const name = place.display_name?.trim();
    const point = name && await settlementCoordinates(place);
    return name && point ? { ...point, name, precision: 'place' } : null;
}

export async function geocodeAddress(query: AddressQuery): Promise<LocationMatch> {
    const street = query.street.trim();
    const houseNumber = query.houseNumber.trim();
    const postalCode = query.postalCode.trim();
    const municipality = query.municipality.trim();
    if (!street && !municipality) throw new Error('Introduce la calle y el municipio.');
    if (!street) throw new Error('Introduce la calle o vía.');
    if (!municipality) throw new Error('Introduce el municipio.');

    const params = new URLSearchParams({
        format: 'jsonv2', addressdetails: '1', limit: '8', 'accept-language': 'es',
        street: houseNumber ? `${houseNumber} ${street}` : street, city: municipality,
    });
    if (postalCode) params.set('postalcode', postalCode);
    const requestedStreet = streetParts(street);
    const requestedMunicipality = normalizeName(municipality);
    const requestedNumber = houseNumber.toLowerCase().replace(/\s/g, '');
    let settlements: ReturnType<typeof searchSettlements> | undefined;
    let hasPostalMismatch = false;

    async function searchSettlements() {
        const localityParams = placeSearchParams(municipality);
        localityParams.set('featureType', 'settlement');
        localityParams.set('addressdetails', '1');
        localityParams.set('namedetails', '1');
        const results = await searchNominatim(localityParams);
        return results.filter((result) => SETTLEMENT_TYPES.includes(result.addresstype ?? result.type ?? ''))
            .map((result) => ({ result, names: settlementNames(result) }))
            .filter(({ names }) => names.has(requestedMunicipality));
    }

    async function matchesMunicipality(result: GeocodingResult) {
        const name = municipalityName(result.address);
        if (!name) return false;
        const normalized = normalizeName(name);
        if (normalized === requestedMunicipality) return true;
        const candidates = await (settlements ??= searchSettlements());
        return candidates.some(({ result: locality, names }) => names.has(normalized) &&
            (!locality.address?.country_code || !result.address?.country_code ||
                locality.address.country_code === result.address.country_code));
    }

    async function findAddress(results: GeocodingResult[]) {
        const candidates = results.flatMap((result) => {
            const address = result.address;
            const locality = municipalityName(address);
            const road = address?.road ?? address?.pedestrian ?? address?.residential ?? address?.footway ??
                (result.category === 'highway' ? result.name : undefined);
            const point = coordinates(result.lat, result.lon);
            if (!address || !locality || !road || !point) return [];
            const foundStreet = streetParts(road);
            if (!requestedStreet.name || requestedStreet.name !== foundStreet.name ||
                (requestedStreet.type && foundStreet.type && requestedStreet.type !== foundStreet.type)) return [];

            const portal = requestedNumber && address.house_number?.toLowerCase().replace(/\s/g, '') === requestedNumber;
            const streetOnly = !address.house_number && result.category === 'highway';
            if (!portal && !streetOnly) return [];

            const name = [road, portal ? address.house_number : undefined, address.postcode, locality].filter(Boolean).join(', ');
            const match: LocationMatch = { ...point, name, precision: portal ? 'address' : 'street' };
            return [{ result, match, direct: normalizeName(locality) === requestedMunicipality }];
        });

        // Prefer a portal to a street and a direct municipality match to an alias at equal precision.
        candidates.sort((a, b) => Number(b.match.precision === 'address') - Number(a.match.precision === 'address') ||
            Number(b.direct) - Number(a.direct));
        for (const { result, match } of candidates) {
            if (await matchesMunicipality(result)) {
                if (!postalCode || result.address?.postcode?.trim().toUpperCase() === postalCode.toUpperCase()) return match;
                hasPostalMismatch = true;
            }
        }
    }

    async function findNamedPlace(results: GeocodingResult[]) {
        if (!requestedStreet.name) return;
        for (const place of results) {
            if (!place.name) continue;
            const name = streetParts(place.name).name;
            // OSM can prepend a qualifier such as "IES" to the place name typed by the user.
            if (!` ${name} `.includes(` ${requestedStreet.name} `)) continue;
            const postcode = place.address?.postcode?.trim().toUpperCase();
            if (postalCode && postcode && postcode !== postalCode.toUpperCase()) continue;
            if (await matchesMunicipality(place)) {
                const match = await placeMatch(place);
                if (match) return match;
            }
        }
    }

    const structured = await findAddress(await searchNominatim(params));
    if (structured && (structured.precision === 'address' || !houseNumber)) return structured;

    const queryPlace = (name: string) => {
        const text = [name, postalCode, municipality].filter(Boolean).join(', ');
        const freeForm = placeSearchParams(text);
        freeForm.set('addressdetails', '1');
        return searchNominatim(freeForm);
    };
    const results = await queryPlace([street, houseNumber].filter(Boolean).join(', '));
    const freeFormMatch = await findAddress(results);
    const addressMatch = freeFormMatch ?? structured;
    if (addressMatch) return addressMatch;

    const namedPlace = await findNamedPlace(results);
    if (namedPlace) return namedPlace;

    if (houseNumber) {
        const nearby = await queryPlace(street);
        const match = await findAddress(nearby) ?? await findNamedPlace(nearby);
        if (match) return match;
    }

    const localities = await (settlements ??= searchSettlements());
    for (const { result } of localities) {
        const match = await placeMatch(result);
        if (match) return match;
    }
    if (hasPostalMismatch) {
        throw new Error('No se pudo verificar el código postal para esa dirección. Revisa los datos o busca por localidad o lugar.');
    }
    throw new Error(houseNumber
        ? 'No se encontró ese portal en el municipio indicado. Revisa los datos o busca por localidad o lugar.'
        : 'No se encontró esa calle en el municipio indicado. Revisa los datos o busca por localidad o lugar.');
}

export async function geocodePlace(query: string): Promise<LocationMatch> {
    if (!query.trim()) throw new Error('Introduce una localidad o el nombre de un lugar.');
    const results = await searchNominatim(placeSearchParams(query.trim()));
    const place = results.find((result) => result.display_name?.trim() && coordinates(result.lat, result.lon));
    const match = place && await placeMatch(place);
    if (!match) throw new Error('No se encontró ese lugar. Añade el municipio o revisa el nombre.');
    return match;
}
