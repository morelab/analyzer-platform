import type { GeocodingResult } from '../types/sensor';

interface Coordinates {
    lat: number;
    lon: number;
}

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
    const settlementTypes = ['city', 'town', 'village', 'hamlet', 'municipality'];
    if (place.osm_type !== 'relation' || !place.osm_id ||
        !settlementTypes.includes(place.addresstype ?? place.type ?? '')) return null;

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
    const results = await searchNominatim(params);
    const requestedStreet = streetParts(street);
    const requestedMunicipality = normalizeName(municipality);
    const requestedNumber = houseNumber.toLowerCase().replace(/\s/g, '');
    let hasPostalMismatch = false;
    let streetMatch: LocationMatch | undefined;

    for (const result of results) {
        const address = result.address;
        if (!address) continue;
        const foundMunicipality = address.municipality ?? address.city ?? address.town ??
            address.village ?? address.hamlet;
        if (!foundMunicipality || normalizeName(foundMunicipality) !== requestedMunicipality) continue;

        const road = address.road ?? address.pedestrian ?? address.residential ?? address.footway ??
            (result.category === 'highway' ? result.name : undefined);
        if (!road) continue;
        const foundStreet = streetParts(road);
        if (!requestedStreet.name || requestedStreet.name !== foundStreet.name ||
            (requestedStreet.type && foundStreet.type && requestedStreet.type !== foundStreet.type)) continue;

        if (postalCode && address.postcode?.trim().toUpperCase() !== postalCode.toUpperCase()) {
            hasPostalMismatch = true;
            continue;
        }

        const point = coordinates(result.lat, result.lon);
        if (!point) continue;
        if (requestedNumber && address.house_number?.toLowerCase().replace(/\s/g, '') === requestedNumber) {
            const name = [`${road}, ${address.house_number}`, address.postcode, foundMunicipality].filter(Boolean).join(', ');
            return { ...point, name, precision: 'address' };
        }
        if (!streetMatch && !address.house_number && result.category === 'highway') {
            const name = [road, address.postcode, foundMunicipality].filter(Boolean).join(', ');
            streetMatch = { ...point, name, precision: 'street' };
        }
    }

    if (streetMatch) return streetMatch;
    if (hasPostalMismatch) {
        throw new Error('No se pudo verificar el código postal para esa dirección. Revisa los datos o busca por localidad o lugar.');
    }
    throw new Error(houseNumber
        ? 'No se encontró ese portal en el municipio indicado. Revisa los datos o busca por localidad o lugar.'
        : 'No se encontró esa calle en el municipio indicado. Revisa los datos o busca por localidad o lugar.');
}

export async function geocodePlace(query: string): Promise<LocationMatch> {
    if (!query.trim()) throw new Error('Introduce una localidad o el nombre de un lugar.');
    const params = new URLSearchParams({
        format: 'jsonv2', q: query.trim(), limit: '5', 'accept-language': 'es',
    });
    const results = await searchNominatim(params);
    const place = results.find((result) => result.display_name?.trim() && coordinates(result.lat, result.lon));
    const name = place?.display_name?.trim();
    if (!place || !name) throw new Error('No se encontró ese lugar. Añade el municipio o revisa el nombre.');
    const point = await settlementCoordinates(place);
    if (!point) throw new Error('No se encontró una ubicación válida.');
    return { ...point, name, precision: 'place' };
}
