import { useEffect, useRef } from 'react';
import L from 'leaflet';
import type { Sensor } from '../../types/sensor';
import { formatDate, formatDateTime } from '../../utils/dateUtils';
import { getColor, getCategoria, getColorByConcentration } from '../../utils/sensorUtils';

interface MapContainerProps {
    sensors: Sensor[];
    center?: [number, number];
    zoom?: number;
    isVisible?: boolean;
    radiusCircle?: {
        center: [number, number];
        radiusKm: number;
    } | null;
    onSensorClick?: (sensor: Sensor) => void;
}

function addSensorGroup(
    layer: L.LayerGroup,
    position: L.LatLngTuple,
    sensors: Sensor[],
    onSensorClick?: (sensor: Sensor) => void,
) {
    const label = `${sensors.length} sensores en este punto`;
    const count = document.createElement('span');
    count.textContent = String(sensors.length);
    count.setAttribute('aria-hidden', 'true');
    const marker = L.marker(position, {
        title: label,
        icon: L.divIcon({
            className: 'grid place-items-center rounded-full border-2 border-white bg-ami-azul text-sm font-bold text-white shadow-md',
            html: count,
            iconSize: [36, 36],
            popupAnchor: [0, -18],
        }),
    });

    const popup = document.createElement('div');
    const heading = document.createElement('strong');
    heading.textContent = label;
    const list = document.createElement('ul');
    list.className = 'mt-2 space-y-1';
    popup.append(heading, list);

    for (const sensor of sensors) {
        const item = document.createElement('li');
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'block w-full break-words rounded border border-ami-azul-claro px-2 py-1.5 text-left text-ami-azul hover:bg-ami-azul-claro/40';

        const name = document.createElement('span');
        name.className = 'block font-semibold';
        name.textContent = sensor.nombre;

        const isOfficial = sensor.type === 'official';
        const date = isOfficial && !sensor.fechaInicio?.trim()
            ? formatDateTime(sensor.fechaRecogida)
            : formatDate(sensor.fechaRecogida);
        const details = document.createElement('span');
        details.className = 'block text-xs text-gray-700';
        details.textContent = `${isOfficial ? 'Estación oficial' : 'Sensor DIY'} · Recogida: ${date}`;

        button.append(name, details);
        button.addEventListener('click', () => {
            onSensorClick?.(sensor);
            marker.closePopup();
            marker.getElement()?.focus({ preventScroll: true });
        });
        item.append(button);
        list.append(item);
    }

    marker.bindPopup(popup, { minWidth: 180, maxWidth: 240, maxHeight: 220 });
    layer.addLayer(marker);
}

export default function MapContainer({
    sensors,
    center = [40.4168, -3.7038],
    zoom = 5,
    isVisible = true,
    radiusCircle,
    onSensorClick,
}: MapContainerProps) {
    const mapRef = useRef<L.Map | null>(null);
    const markerLayerRef = useRef<L.LayerGroup | null>(null);
    const circleRef = useRef<L.Circle | null>(null);
    const initialCenterRef = useRef(center);
    const initialZoomRef = useRef(zoom);

    // Initialize map
    useEffect(() => {
        if (!mapRef.current) {
            const map = L.map('map').setView(initialCenterRef.current, initialZoomRef.current);
            L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
                attribution: '© OpenStreetMap',
            }).addTo(map);

            mapRef.current = map;
            markerLayerRef.current = L.layerGroup().addTo(map);
        }

        return () => {
            if (mapRef.current) {
                mapRef.current.remove();
                mapRef.current = null;
            }
        };
    }, []);

    // Update map view when center/zoom changes
    useEffect(() => {
        if (!mapRef.current) return;
        mapRef.current.setView(center, zoom);
    }, [center, zoom]);

    useEffect(() => {
        if (!mapRef.current || !isVisible) return;

        const raf = window.requestAnimationFrame(() => {
            if (!mapRef.current) return;
            mapRef.current.invalidateSize();
            mapRef.current.setView(center, zoom, { animate: false });
        });

        return () => window.cancelAnimationFrame(raf);
    }, [isVisible, center, zoom]);

    // Update markers
    useEffect(() => {
        const layer = markerLayerRef.current;
        if (!layer) return;

        layer.clearLayers();
        const sensorsByLocation = new Map<string, Sensor[]>();

        for (const sensor of sensors) {
            if (!sensor.ubicacion) continue;
            const { latitud, longitud } = sensor.ubicacion;
            if (!Number.isFinite(latitud) || !Number.isFinite(longitud)) continue;

            const key = `${latitud},${longitud}`;
            const group = sensorsByLocation.get(key);
            if (group) group.push(sensor);
            else sensorsByLocation.set(key, [sensor]);
        }

        for (const group of sensorsByLocation.values()) {
            const [sensor] = group;
            const { latitud, longitud } = sensor.ubicacion;
            if (group.length > 1) {
                addSensorGroup(layer, [latitud, longitud], group, onSensorClick);
                continue;
            }

            const isOfficial = sensor.type === 'official';
            const marker = isOfficial
                ? (() => {
                    const pm10 =
                        typeof sensor.metricas?.pm10 === 'number' ? sensor.metricas.pm10 : null;
                    const pm25 =
                        typeof sensor.metricas?.pm25 === 'number' ? sensor.metricas.pm25 : null;
                    const pm10Color = getColorByConcentration(pm10);
                    const pm25Color = getColorByConcentration(pm25);
                    const gradientId = `official-grad-${sensor.id.replace(/[^a-zA-Z0-9_-]/g, '')}`;

                    return L.marker([latitud, longitud], {
                        icon: L.divIcon({
                            className: '',
                            html: `
                                <div style="width:20px;height:18px;display:block;">
                                    <svg width="20" height="18" viewBox="0 0 20 18" xmlns="http://www.w3.org/2000/svg">
                                        <defs>
                                            <linearGradient id="${gradientId}" x1="0%" y1="0%" x2="100%" y2="0%">
                                                <stop offset="50%" stop-color="${pm10Color}"/>
                                                <stop offset="50%" stop-color="${pm25Color}"/>
                                            </linearGradient>
                                        </defs>
                                        <path d="M10 1 L19 17 L1 17 Z" fill="url(#${gradientId})" stroke="#1f2937" stroke-width="1.5"/>
                                    </svg>
                                </div>
                            `,
                            iconSize: [20, 18],
                            iconAnchor: [10, 17],
                            popupAnchor: [0, -12],
                        }),
                    });
                })()
                : L.circleMarker([latitud, longitud], {
                    radius: 8,
                    fillColor: getColor(sensor),
                    color: '#333',
                    weight: 1,
                    opacity: 1,
                    fillOpacity: 0.75,
                });

            if (isOfficial) {
                const isOfficialAverage =
                    typeof sensor.fechaInicio === 'string' && sensor.fechaInicio.trim() !== '';
                const pm25 =
                    typeof sensor.metricas?.pm25 === 'number'
                        ? `${sensor.metricas.pm25.toFixed(1)} μg/m³`
                        : 'N/A';
                const pm10 =
                    typeof sensor.metricas?.pm10 === 'number'
                        ? `${sensor.metricas.pm10.toFixed(1)} μg/m³`
                        : 'N/A';
                const pm25Label = isOfficialAverage ? 'Media PM2.5' : 'PM2.5';
                const pm10Label = isOfficialAverage ? 'Media PM10' : 'PM10';
                const dateRangeHtml = isOfficialAverage
                    ? `<strong>Fecha de inicio:</strong> ${sensor.fechaInicio}<br>` +
                    `<strong>Fecha de recogida:</strong> ${sensor.fechaRecogida}<br>`
                    : '';

                marker.bindPopup(
                    `<strong>Estación oficial:</strong> ${sensor.nombre}<br>` +
                    `<strong>ID:</strong> ${sensor.id}<br>` +
                    dateRangeHtml +
                    `<strong>${pm25Label}:</strong> ${pm25}<br>` +
                    `<strong>${pm10Label}:</strong> ${pm10}`
                );
            } else {
                marker.bindPopup(
                    `<strong>ID:</strong> ${sensor.id}<br>` +
                    `<strong>Categoría:</strong> ${getCategoria(sensor)}<br>` +
                    `<strong>Conc.:</strong> ${sensor.metricas?.concentracion?.toFixed(1) ?? '–'} μg/m³`
                );
            }

            if (onSensorClick) {
                marker.on('click', () => onSensorClick(sensor));
            }

            layer.addLayer(marker);
        }
    }, [sensors, onSensorClick]);

    // Update radius circle
    useEffect(() => {
        if (!mapRef.current) return;

        if (circleRef.current) {
            mapRef.current.removeLayer(circleRef.current);
            circleRef.current = null;
        }

        if (radiusCircle) {
            circleRef.current = L.circle(radiusCircle.center, {
                radius: radiusCircle.radiusKm * 1000,
                color: 'var(--ami-turquesa)',
                fillOpacity: 0.1,
                interactive: false,
            }).addTo(mapRef.current);
        }
    }, [radiusCircle]);

    return <div id="map" className="h-[500px] rounded-lg border-2 border-ami-azul-claro"></div>;
}
