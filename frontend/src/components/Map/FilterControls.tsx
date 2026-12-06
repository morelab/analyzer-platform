import { useState } from 'react';
import type { Sensor } from '../../types/sensor';
import { downloadCSV, downloadImagesZip } from '../../utils/downloadUtils';
import { estimateImagesDownload, fetchImages, type ImagesEstimate } from '../../services/api';

interface FilterControlsProps {
    onFilter: (
        city: string,
        radius: number,
        startDate: string,
        endDate: string
    ) => void;
    onReset: () => void;
    sensorName: string;
    onSensorNameChange: (name: string) => void;
    filteredSensors: Sensor[];
    isLoading: boolean;
    showDIY: boolean;
    showOfficial: boolean;
    onTypeChange: (type: 'diy' | 'official', value: boolean) => void;
}

export default function FilterControls({
    onFilter,
    onReset,
    sensorName,
    onSensorNameChange,
    filteredSensors,
    isLoading,
    showDIY,
    showOfficial,
    onTypeChange,
}: FilterControlsProps) {
    const [city, setCity] = useState('');
    const [radius, setRadius] = useState('10');
    const [startDate, setStartDate] = useState('');
    const [endDate, setEndDate] = useState('');
    const [isPreparingDownload, setIsPreparingDownload] = useState(false);
    const [isDownloadingZip, setIsDownloadingZip] = useState(false);
    const [downloadConfirmData, setDownloadConfirmData] = useState<{
        sensors: Sensor[];
        estimate: ImagesEstimate;
    } | null>(null);

    const handleFilter = () => {
        onFilter(city, parseFloat(radius), startDate, endDate);
    };

    const handleReset = () => {
        setCity('');
        setRadius('10');
        setStartDate('');
        setEndDate('');
        onReset();
    };

    const handleDownloadCSV = () => {
        downloadCSV(filteredSensors);
    };

    const formatBytes = (bytes: number): string => {
        if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
        const units = ['B', 'KB', 'MB', 'GB'];
        let value = bytes;
        let unitIndex = 0;
        while (value >= 1024 && unitIndex < units.length - 1) {
            value /= 1024;
            unitIndex += 1;
        }
        const precision = unitIndex === 0 ? 0 : unitIndex === 1 ? 0 : 1;
        return `${value.toFixed(precision)} ${units[unitIndex]}`;
    };

    const handleDownloadZip = async (): Promise<void> => {
        if (!filteredSensors.length || isPreparingDownload || isDownloadingZip) return;

        try {
            setIsPreparingDownload(true);
            const sensorsWithImage = filteredSensors.filter((s) => s.type !== 'official');
            if (!sensorsWithImage.length) {
                alert('No hay imágenes disponibles para los sensores seleccionados.');
                return;
            }

            const ids = sensorsWithImage.map((s) => s.id);
            const estimate = await estimateImagesDownload(ids);
            if (!estimate.foundImages) {
                alert('No se encontraron imágenes para los sensores seleccionados.');
                return;
            }

            setDownloadConfirmData({
                sensors: sensorsWithImage,
                estimate,
            });
        } catch (error) {
            console.error('ZIP error', error);
            alert('Problema al generar el ZIP (ver consola)');
        } finally {
            setIsPreparingDownload(false);
        }
    };

    const handleConfirmDownload = async (): Promise<void> => {
        if (!downloadConfirmData) return;

        try {
            setIsDownloadingZip(true);
            const ids = downloadConfirmData.sensors.map((s) => s.id);
            const imageData = await fetchImages(ids);
            if (!imageData.length) {
                alert('No se encontraron imágenes para los sensores seleccionados.');
                setDownloadConfirmData(null);
                return;
            }

            await downloadImagesZip(downloadConfirmData.sensors, imageData);
            setDownloadConfirmData(null);
        } catch (error) {
            console.error('ZIP error', error);
            alert('Problema al generar el ZIP (ver consola)');
        } finally {
            setIsDownloadingZip(false);
        }
    };

    const hasResults = filteredSensors.length > 0;
    const count = filteredSensors.length;
    return (
        <div>
            <div className="mb-4">
                <label htmlFor="sensor-name-search" className="mb-1 block font-semibold">
                    Buscar por nombre de sensor
                </label>
                <input
                    type="search"
                    id="sensor-name-search"
                    value={sensorName}
                    onChange={(e) => onSensorNameChange(e.target.value)}
                    placeholder="Ej.: Sensor ab12cd"
                    className="w-full max-w-sm rounded border border-gray-300 px-3 py-1"
                />
                <p role="status" className="text-sm text-gray-700">
                    {sensorName.trim() && !isLoading && (
                        hasResults
                            ? `${count} ${count === 1 ? 'sensor encontrado' : 'sensores encontrados'}`
                            : 'No se encontraron sensores con ese nombre.'
                    )}
                </p>
            </div>
            <form
                onSubmit={(e) => {
                    e.preventDefault();
                    handleFilter();
                }}
            >
                {/* Location filter */}
                <p className="text-gray-600 text-sm mb-1">
                    Añade la ubicación (coordenadas GPS, calle, instituto, centro, etc.) y el perímetro que quieras filtrar:
                </p>
                <div className="flex flex-wrap items-center mb-3 gap-2">
                    <label htmlFor="ubicacion" className="font-semibold">
                        Ubicación:
                    </label>
                    <input
                        type="text"
                        id="ubicacion"
                        value={city}
                        onChange={(e) => setCity(e.target.value)}
                        placeholder="Ej.: Madrid o 40.41,-3.70"
                        className="border border-gray-300 rounded px-3 py-1"
                    />
                    <label htmlFor="radio" className="font-semibold">
                        Radio (km):
                    </label>
                    <input
                        type="number"
                        id="radio"
                        value={radius}
                        onChange={(e) => setRadius(e.target.value)}
                        min="1"
                        className="border border-gray-300 rounded px-3 py-1 w-20"
                    />
                </div>

                {/* Date filter */}
                <p className="text-gray-600 text-sm mb-1">
                    Añade la franja de tiempo que quieras filtrar:
                </p>
                <div className="flex flex-wrap gap-3 mb-3">
                    <div>
                        <label htmlFor="fechaInicio" className="block text-sm mb-1">
                            Fecha de inicio:
                        </label>
                        <input
                            type="date"
                            id="fechaInicio"
                            value={startDate}
                            onChange={(e) => setStartDate(e.target.value)}
                            className="border border-gray-300 rounded px-3 py-1"
                        />
                    </div>
                    <div>
                        <label htmlFor="fechaFin" className="block text-sm mb-1">
                            Fecha de fin:
                        </label>
                        <input
                            type="date"
                            id="fechaFin"
                            value={endDate}
                            onChange={(e) => setEndDate(e.target.value)}
                            className="border border-gray-300 rounded px-3 py-1"
                        />
                    </div>
                </div>

            {/* Sensor Type Filter */}
                <div className="flex flex-wrap gap-4 mb-3">
                    <label className="flex items-center gap-2 cursor-pointer">
                        <input
                            type="checkbox"
                            checked={showDIY}
                            onChange={(e) => onTypeChange('diy', e.target.checked)}
                            className="w-4 h-4 accent-ami-azul"
                        />
                        <span>Sensores DIY</span>
                    </label>
                    <label className="flex items-center gap-2 cursor-pointer">
                        <input
                            type="checkbox"
                            checked={showOfficial}
                            onChange={(e) => onTypeChange('official', e.target.checked)}
                            className="w-4 h-4 accent-ami-azul"
                        />
                        <span>Estaciones oficiales</span>
                    </label>
                </div>

            {/* Action buttons */}
                <p className="text-gray-600 text-sm mb-1">
                    Después de filtrar, puedes descargar los sensores y/o las imágenes de los
                    sensores:
                </p>
                <div className="flex flex-wrap gap-2 mb-3">
                    <button
                        type="submit"
                        disabled={isLoading || isPreparingDownload || isDownloadingZip}
                        className="px-4 py-2 bg-ami-azul text-white rounded hover:opacity-90 disabled:opacity-50 flex items-center gap-2"
                    >
                        Filtrar
                    </button>
                    <button
                        type="button"
                        onClick={handleReset}
                        disabled={isLoading || isPreparingDownload || isDownloadingZip}
                        className="px-4 py-2 border border-ami-azul-claro text-ami-azul rounded hover:bg-ami-azul-claro/30 disabled:opacity-50 flex items-center gap-2"
                    >
                        Reset
                    </button>
                    <button
                        type="button"
                        onClick={handleDownloadCSV}
                        disabled={!hasResults || isLoading || isPreparingDownload || isDownloadingZip}
                        className="px-4 py-2 bg-ami-azul-claro text-ami-azul rounded hover:opacity-90 disabled:opacity-50 flex items-center gap-2"
                    >
                        Descargar CSV
                    </button>
                    <button
                        type="button"
                        onClick={handleDownloadZip}
                        disabled={!hasResults || isLoading || isPreparingDownload || isDownloadingZip}
                        className="px-4 py-2 bg-ami-azul-claro text-ami-azul rounded hover:opacity-90 disabled:opacity-50 flex items-center gap-2"
                    >
                        {isPreparingDownload
                            ? 'Calculando tamaño...'
                            : isDownloadingZip
                                ? 'Descargando imágenes...'
                                : 'Descargar imágenes'}
                    </button>
                </div>
            </form>

            {downloadConfirmData && (
                <div className="fixed inset-0 z-[2000] bg-slate-900/50 backdrop-blur-sm flex items-center justify-center p-4">
                    <div className="w-full max-w-md rounded-2xl shadow-2xl overflow-hidden border border-slate-200">
                        <div className="border-t-4 border-ami-oro bg-ami-azul-claro/30 px-5 py-4 text-ami-azul">
                            <h3 className="font-heading text-lg font-bold">Confirmar descarga</h3>
                            <p className="text-sm">Revisa el volumen antes de continuar.</p>
                        </div>
                        <div className="bg-white px-5 py-4 space-y-3 text-slate-700">
                            <p>
                                Se descargarán <span className="font-semibold text-slate-900">{downloadConfirmData.estimate.foundImages}</span> imágenes.
                            </p>
                            <p>
                                Tamaño estimado total:{' '}
                                <span className="font-semibold text-slate-900">
                                    {formatBytes(downloadConfirmData.estimate.estimatedBytes)}
                                </span>
                                .
                            </p>
                            {downloadConfirmData.estimate.requestedIds > downloadConfirmData.estimate.foundImages && (
                                <p className="border-l-2 border-ami-oro pl-2 text-sm text-ami-azul">
                                    Aviso: {downloadConfirmData.estimate.requestedIds - downloadConfirmData.estimate.foundImages} sensores no tienen imagen disponible.
                                </p>
                            )}
                        </div>
                        <div className="bg-slate-50 px-5 py-4 flex justify-end gap-2">
                            <button
                                onClick={() => setDownloadConfirmData(null)}
                                disabled={isDownloadingZip}
                                className="px-4 py-2 rounded-md border border-slate-300 text-slate-700 hover:bg-slate-100 disabled:opacity-50"
                            >
                                Cancelar
                            </button>
                            <button
                                onClick={handleConfirmDownload}
                                disabled={isDownloadingZip}
                                className="px-4 py-2 rounded-md bg-ami-azul text-white hover:opacity-90 disabled:opacity-50"
                            >
                                {isDownloadingZip ? 'Descargando...' : 'Continuar descarga'}
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}
