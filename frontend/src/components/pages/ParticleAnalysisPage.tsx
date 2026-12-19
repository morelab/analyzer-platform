import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import L from 'leaflet';
import {
    processAnalysisImage,
    SensorRecognitionError,
    submitExperiment,
    validateSensorImage,
    type ProcessedAnalysis,
} from '../../services/api';
import { geocodeAddress, geocodePlace, reverseGeocode, type AddressQuery, type LocationMatch } from '../../utils/geocoding';
import { POLLUTION_LEVELS } from '../../constants/pollutionLevels';

interface ParticleAnalysisPageProps {
    onOpenMap: () => void;
}

type Step = 1 | 2 | 3 | 4 | 5;
const STEPS = [1, 2, 3, 4, 5] as const;
const STEP_TITLES: Record<Step, string> = {
    1: 'Fechas',
    2: 'Ubicación',
    3: 'Imagen del sensor',
    4: 'Confirmación del área',
    5: 'Resultados',
};

const ADDRESS_FIELDS = [
    { key: 'street', label: 'Calle o vía', placeholder: 'Calle de Corona de Aragón', autoComplete: 'address-line1' },
    { key: 'houseNumber', label: 'Número (opcional)', placeholder: '42', autoComplete: undefined },
    { key: 'postalCode', label: 'Código postal (opcional)', placeholder: '50009', autoComplete: 'postal-code' },
    { key: 'municipality', label: 'Municipio', placeholder: 'Zaragoza', autoComplete: 'address-level2' },
] as const;

const experimentDateFormatter = new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Europe/Madrid', year: 'numeric', month: '2-digit', day: '2-digit',
});

const TAXONOMY_CATEGORY_DESCRIPTIONS: Record<string, string> = {
    combustion_related:
        'Suele agrupar partículas pequeñas y compactas, compatibles con procesos de combustión. Puede relacionarse con tráfico, humo u otras emisiones por quema.',
    mechanical_non_combustion_particulate:
        'Hace referencia a partículas generadas por desgaste o fricción, no por combustión. Puede incluir polvo mineral, abrasión de materiales o resuspensión mecánica.',
    biological:
        'Incluye formas compatibles con material de origen biológico. Puede estar asociado a polen, restos vegetales, esporas u otras partículas naturales.',
    fibrous_synthetic_materials:
        'Describe partículas alargadas o fibrosas, compatibles con fibras sintéticas. Puede relacionarse con textiles, plásticos u otros materiales manufacturados.',
    industrial:
        'Agrupa partículas con patrones compatibles con procesos industriales. Puede reflejar mezclas complejas asociadas a manufactura, manipulación o emisiones técnicas.',
    mixed_unknown:
        'Indica una mezcla poco definida de rasgos morfológicos. Se usa cuando no hay una afinidad clara con una sola categoría interpretativa.',
};

function getPollutionLevelLabel(concentration: number): string {
    if (!Number.isFinite(concentration) || concentration < 0) {
        return 'Sin clasificar';
    }
    if (concentration <= 10) {
        return 'Nivel de contaminación Muy bueno, menos de 10 μg/m³';
    }
    if (concentration < 20) {
        return 'Nivel de contaminación Bueno, entre 10 y 19 μg/m³';
    }
    if (concentration < 50) {
        return 'Nivel de contaminación Moderado, entre 20 y 49 μg/m³';
    }
    if (concentration < 100) {
        return 'Nivel de contaminación Malo, entre 50 y 99 μg/m³';
    }
    if (concentration < 150) {
        return 'Nivel de contaminación Muy malo, entre 100 y 150 μg/m³';
    }
    return 'Nivel de contaminación Extremo, más de 150 μg/m³';
}

function SensorRoiExample({ alt }: { alt: string }) {
    const roiCorners = '29% 42%, 27% 83%, 83% 84%, 82.5% 42.5%';
    return (
        <span className="relative block overflow-hidden rounded">
            <img src="/sensor-ejemplo.png" alt={alt} width={1536} height={2048} className="block h-auto w-full" />
            <span
                aria-hidden="true"
                className="absolute inset-0 bg-slate-950/50"
                style={{ clipPath: `polygon(evenodd, 0 0, 100% 0, 100% 100%, 0 100%, 0 0, ${roiCorners}, 29% 42%)` }}
            />
            <span
                aria-hidden="true"
                className="absolute inset-0 bg-emerald-400/30"
                style={{ clipPath: `polygon(${roiCorners})` }}
            />
        </span>
    );
}

export default function ParticleAnalysisPage({ onOpenMap }: ParticleAnalysisPageProps) {
    const [step, setStep] = useState<Step>(1);
    const [isTestSensor, setIsTestSensor] = useState(false);
    const [sensorEnvironment, setSensorEnvironment] = useState<'indoor' | 'outdoor' | null>(null);
    const [stepFiveView, setStepFiveView] = useState<'results' | 'sources'>('results');
    const [startDate, setStartDate] = useState('');
    const [endDate, setEndDate] = useState('');
    const [hasConfirmedDates, setHasConfirmedDates] = useState(false);
    const [locationSearchMode, setLocationSearchMode] = useState<'address' | 'place'>('address');
    const [addressQuery, setAddressQuery] = useState<AddressQuery>({
        street: '', houseNumber: '', postalCode: '', municipality: '',
    });
    const [locationName, setLocationName] = useState('');
    const [selectedLocationName, setSelectedLocationName] = useState('');
    const [locationPrecision, setLocationPrecision] = useState<LocationMatch['precision'] | 'manual' | null>(null);
    const [markerLocation, setMarkerLocation] = useState<{ lat: number; lon: number } | null>(null);
    const [isResolvingLocation, setIsResolvingLocation] = useState(false);
    const [latitude, setLatitude] = useState<number | null>(null);
    const [longitude, setLongitude] = useState<number | null>(null);
    const hasLocation = latitude !== null && longitude !== null;
    const [confirmedLocation, setConfirmedLocation] = useState<{ lat: number; lon: number } | null>(null);
    const [imageBase64, setImageBase64] = useState('');
    const [imagePreview, setImagePreview] = useState('');
    const [imageName, setImageName] = useState('');
    const [photoContext, setPhotoContext] = useState('');
    const [processed, setProcessed] = useState<ProcessedAnalysis | null>(null);
    const [errorMessage, setErrorMessage] = useState('');
    const [isProcessing, setIsProcessing] = useState(false);
    const [isSubmitting, setIsSubmitting] = useState(false);
    const [isValidatingImage, setIsValidatingImage] = useState(false);
    const [isSearchingLocation, setIsSearchingLocation] = useState(false);
    const invalidSensorDialogRef = useRef<HTMLDialogElement>(null);
    const experiment = { startDate, endDate, latitude, longitude, imageBase64, photoContext, processed, sensorEnvironment };
    const [savedExperiment, setSavedExperiment] = useState<(typeof experiment & { sensorName?: string }) | null>(null);
    const [testedExperiment, setTestedExperiment] = useState<typeof experiment | null>(null);
    const completedExperiment = isTestSensor ? testedExperiment : savedExperiment;
    const hasCompletedExperiment = completedExperiment !== null &&
        completedExperiment.sensorEnvironment === sensorEnvironment &&
        completedExperiment.startDate === startDate && completedExperiment.endDate === endDate &&
        completedExperiment.latitude === latitude && completedExperiment.longitude === longitude &&
        completedExperiment.imageBase64 === imageBase64 && completedExperiment.photoContext === photoContext &&
        completedExperiment.processed === processed;
    const isSaved = !isTestSensor && hasCompletedExperiment;
    const savedSensorName = savedExperiment?.sensorName;
    const saveConfirmation = savedSensorName
        ? `Se ha guardado el sensor «${savedSensorName}».`
        : 'Resultado guardado con éxito.';
    const isBusy = isProcessing || isSubmitting || isValidatingImage || isSearchingLocation;
    const today = experimentDateFormatter.format(new Date());
    const hasFutureDates = [startDate, endDate].some((date) => date.length > today.length || date > today);
    const canOpenLocation = hasConfirmedDates && sensorEnvironment !== null &&
        startDate !== '' && endDate !== '' && !hasFutureDates && startDate <= endDate;
    const canOpenImage = canOpenLocation && confirmedLocation !== null &&
        confirmedLocation.lat === latitude && confirmedLocation.lon === longitude;
    const canOpenArea = canOpenImage && processed !== null && photoContext.length > 0;
    const canOpenStep: Record<Step, boolean> = {
        1: true,
        2: canOpenLocation,
        3: canOpenImage,
        4: canOpenArea,
        5: canOpenArea && hasCompletedExperiment,
    };

    const goToStep = (nextStep: Step) => {
        if (isBusy || !canOpenStep[nextStep]) return;
        setErrorMessage('');
        setStepFiveView('results');
        setStep(nextStep);
    };

    const handleBack = () => {
        setErrorMessage('');
        if (step === 5 && stepFiveView === 'sources') {
            setStepFiveView('results');
        } else if (step > 1) {
            setStep((step - 1) as Step);
        }
    };

    const mapContainerRef = useRef<HTMLDivElement | null>(null);
    const mapRef = useRef<L.Map | null>(null);
    const markerRef = useRef<L.Marker | null>(null);
    const examplePhotoDialogRef = useRef<HTMLDialogElement | null>(null);

    useEffect(() => {
        if (!markerLocation) return;
        const controller = new AbortController();
        // Wait for the marker to settle; cancel older lookups when it moves again.
        const timer = window.setTimeout(() => {
            void reverseGeocode(markerLocation.lat, markerLocation.lon, controller.signal)
                .then((name) => {
                    if (!controller.signal.aborted) setSelectedLocationName(name);
                })
                .catch(() => {
                    // Keep the new coordinates as the label when no address is available.
                })
                .finally(() => {
                    if (!controller.signal.aborted) setIsResolvingLocation(false);
                });
        }, 500);
        return () => {
            window.clearTimeout(timer);
            controller.abort();
        };
    }, [markerLocation]);

    const openNativeDatePicker = (input: HTMLInputElement) => {
        const pickerInput = input as HTMLInputElement & { showPicker?: () => void };
        if (typeof pickerInput.showPicker === 'function') {
            try {
                pickerInput.showPicker();
            } catch {
                // Some browsers restrict showPicker in specific interaction contexts.
            }
        }
    };

    useEffect(() => {
        if (step !== 2 || latitude === null || longitude === null || !mapContainerRef.current) return;

        if (!mapRef.current) {
            const initialZoom = locationPrecision === 'address' ? 17 : 14;
            mapRef.current = L.map(mapContainerRef.current).setView([latitude, longitude], initialZoom);
            L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
                attribution: '© OpenStreetMap',
            }).addTo(mapRef.current);

            markerRef.current = L.marker([latitude, longitude], { draggable: true }).addTo(mapRef.current);
            markerRef.current.on('dragend', () => {
                const pos = markerRef.current?.getLatLng();
                if (pos) {
                    setLatitude(pos.lat);
                    setLongitude(pos.lng);
                    setLocationPrecision('manual');
                    setSelectedLocationName(`${pos.lat.toFixed(6)}, ${pos.lng.toFixed(6)}`);
                    setIsResolvingLocation(true);
                    setMarkerLocation({ lat: pos.lat, lon: pos.lng });
                }
            });
            return;
        }

        const currentZoom = mapRef.current.getZoom();
        mapRef.current.setView([latitude, longitude], currentZoom);
        if (markerRef.current) {
            markerRef.current.setLatLng([latitude, longitude]);
        }
    }, [step, latitude, longitude, locationPrecision]);

    useEffect(() => {
        if (step !== 2 || !hasLocation) return;
        return () => {
            if (mapRef.current) {
                mapRef.current.remove();
                mapRef.current = null;
                markerRef.current = null;
            }
        };
    }, [step, hasLocation]);

    const handleDatesNext = () => {
        setErrorMessage('');
        if (!sensorEnvironment) {
            setErrorMessage('Selecciona si el sensor es de interior o de exterior.');
            return;
        }
        if (!startDate || !endDate) {
            setErrorMessage('Introduce ambas fechas');
            return;
        }
        if (hasFutureDates) {
            setErrorMessage('Las fechas de colocación y retirada no pueden ser futuras.');
            return;
        }
        if (startDate > endDate) {
            setErrorMessage('La fecha de inicio debe ser anterior a la fecha de retirada');
            return;
        }
        setHasConfirmedDates(true);
        setStep(2);
    };

    const clearLocation = () => {
        setLatitude(null);
        setLongitude(null);
        setConfirmedLocation(null);
        setSelectedLocationName('');
        setLocationPrecision(null);
        setMarkerLocation(null);
        setIsResolvingLocation(false);
        setErrorMessage('');
    };

    const handleSearchLocation = async () => {
        if (isSearchingLocation) return;
        clearLocation();
        setIsSearchingLocation(true);
        try {
            const match = locationSearchMode === 'address'
                ? await geocodeAddress(addressQuery)
                : await geocodePlace(locationName);
            if (locationSearchMode === 'address' && match.precision === 'place') {
                setLocationName(addressQuery.municipality.trim());
                setLocationSearchMode('place');
            }
            setLatitude(match.lat);
            setLongitude(match.lon);
            setSelectedLocationName(match.name);
            setLocationPrecision(match.precision);
        } catch (error) {
            setErrorMessage(error instanceof Error ? error.message : 'No se pudo buscar la ubicación.');
        } finally {
            setIsSearchingLocation(false);
        }
    };

    const handleConfirmLocation = () => {
        setErrorMessage('');
        if (latitude === null || longitude === null) {
            setErrorMessage('Confirma una localización válida');
            return;
        }
        setConfirmedLocation({ lat: latitude, lon: longitude });
        setStep(3);
    };

    const handleImageChange = (event: ChangeEvent<HTMLInputElement>) => {
        const file = event.target.files?.[0];
        if (!file) return;
        if (file.size > 10 * 1024 * 1024) {
            setErrorMessage('La imagen es demasiado pesada. Usa una imagen de hasta 10 MB.');
            event.target.value = '';
            return;
        }

        setErrorMessage('');
        setIsValidatingImage(true);
        const reader = new FileReader();
        reader.onerror = () => {
            setErrorMessage('No se pudo leer la imagen. Inténtalo de nuevo.');
            setIsValidatingImage(false);
            event.target.value = '';
        };
        reader.onload = async () => {
            const result = typeof reader.result === 'string' ? reader.result : '';
            setErrorMessage('');

            const nextImageBase64 = result.includes(',') ? result.split(',')[1] : result;

            try {
                const validation = await validateSensorImage(nextImageBase64);
                if (!validation.is_sensor) throw new SensorRecognitionError();

                setImagePreview(result);
                setImageBase64(nextImageBase64);
                setImageName(file.name);
                setPhotoContext('');
                setProcessed(null);
                setStepFiveView('results');
            } catch (error) {
                event.target.value = '';
                if (error instanceof SensorRecognitionError) {
                    invalidSensorDialogRef.current?.showModal();
                } else if (error instanceof Error && error.message) {
                    setErrorMessage(error.message);
                } else {
                    setErrorMessage('No se pudo validar la imagen del sensor.');
                }
            } finally {
                setIsValidatingImage(false);
            }
        };
        reader.readAsDataURL(file);
    };

    const handleAnalyzeImage = async () => {
        if (!imageBase64) {
            setErrorMessage('Sube una imagen del sensor');
            return;
        }
        if (photoContext.length === 0) {
            setErrorMessage('Añade un contexto para la fotografía antes de analizarla.');
            return;
        }

        setErrorMessage('');
        if (processed) {
            setStep(4);
            return;
        }
        setIsProcessing(true);

        try {
            const results = await processAnalysisImage(imageBase64);
            setProcessed(results);
            setStepFiveView('results');
            setStep(4);
        } catch (error) {
            if (error instanceof SensorRecognitionError) {
                invalidSensorDialogRef.current?.showModal();
                return;
            }
            console.error(error);
            if (error instanceof Error && error.message) {
                setErrorMessage(error.message);
            } else {
                setErrorMessage('No se ha detectado correctamente el área del sensor o el análisis ha fallado.');
            }
        } finally {
            setIsProcessing(false);
        }
    };

    const handleSubmit = async () => {
        if (latitude === null || longitude === null || !processed) return;
        if (!sensorEnvironment) {
            setErrorMessage('Selecciona si el sensor es de interior o de exterior.');
            return;
        }
        if (isTestSensor) {
            setErrorMessage('');
            setTestedExperiment(experiment);
            setStepFiveView('results');
            setStep(5);
            return;
        }
        if (isSaved) {
            setErrorMessage('');
            setStepFiveView('results');
            setStep(5);
            return;
        }
        if (photoContext.length === 0) {
            setErrorMessage('Añade un contexto para la fotografía antes de guardar el resultado.');
            return;
        }

        const pm10Concentration = Number(
            processed.pollutionData?.PM10?.concentration_standard ??
            processed.pollutionData?.concentration_standard_pm10 ??
            0
        );
        const pm25Concentration = Number(
            processed.pollutionData?.PM25?.concentration_standard ??
            processed.pollutionData?.concentration_standard_pm25 ??
            0
        );
        const pollutionLevelPM10 = getPollutionLevelLabel(pm10Concentration);
        const pollutionLevelPM25 = getPollutionLevelLabel(pm25Concentration);
        const selectedModelType =
            processed.pollutionData?.selected_model_type === 'PM25' ? 'PM25' : 'PM10';
        const legacyConcentration =
            selectedModelType === 'PM25' ? pm25Concentration : pm10Concentration;
        const legacyPollutionLevel =
            selectedModelType === 'PM25' ? pollutionLevelPM25 : pollutionLevelPM10;

        setIsSubmitting(true);
        setErrorMessage('');

        try {
            const result = await submitExperiment({
                sensorEnvironment,
                startDate,
                endDate,
                latitude,
                longitude,
                pm10Concentration,
                pm25Concentration,
                concentration: legacyConcentration,
                pollutionLevel: legacyPollutionLevel,
                inputImageB64: imageBase64,
                context: photoContext,
                analysisResults: {
                    numContours: Number(processed.analysisResults?.num_contours || 0),
                    areaPercentage: Number(processed.analysisResults?.area_percentage || 0),
                },
                taxonomyModel: processed.taxonomyModel,
            });
            const sensorName = result.nombre ?? (result.id ? `Sensor ${result.id.slice(-6)}` : undefined);
            setSavedExperiment({ ...experiment, sensorName });
            setStepFiveView('results');
            setStep(5);
        } catch (error) {
            console.error(error);
            if (error instanceof Error && error.message) {
                setErrorMessage(error.message);
            } else {
                setErrorMessage('No se pudo guardar el experimento.');
            }
        } finally {
            setIsSubmitting(false);
        }
    };

    const pm10Concentration = Number(
        processed?.pollutionData?.PM10?.concentration_standard ??
        processed?.pollutionData?.concentration_standard_pm10 ??
        0
    );
    const pm25Concentration = Number(
        processed?.pollutionData?.PM25?.concentration_standard ??
        processed?.pollutionData?.concentration_standard_pm25 ??
        0
    );
    const areaPercentageRoundedUp = (
        Math.ceil(Number(processed?.analysisResults?.area_percentage || 0) * 1000) / 1000
    ).toFixed(3);
    const taxonomyRanking = processed?.taxonomyModel?.ranked_categories ?? [];
    const taxonomyTopCategory = processed?.taxonomyModel?.top_category_label ?? '';
    const taxonomyNote =
        processed?.taxonomyModel?.note ??
        'Este modelo probabilístico ofrece una estimación orientativa basada en compatibilidad con categorías posibles.';
    const formError = errorMessage && (
        <p role="alert" className="rounded bg-red-100 px-3 py-2 text-red-800">{errorMessage}</p>
    );

    return (
        <div className="container mx-auto px-4 py-6">
            <dialog
                ref={invalidSensorDialogRef}
                aria-labelledby="sensor-error-title"
                aria-describedby="sensor-error-tips"
                className="m-auto max-h-[90dvh] w-11/12 max-w-md overflow-y-auto rounded-2xl bg-white p-6 shadow-2xl backdrop:bg-slate-950/45"
            >
                <h2 id="sensor-error-title" className="text-xl font-bold text-ami-azul">
                    No hemos podido reconocer el sensor en esta foto
                </h2>
                <p id="sensor-error-tips" className="mt-3 text-sm leading-6 text-gray-700">
                    Prueba con otra foto en la que se vea el sensor completo y bien enfocado.
                    Usa buena luz y evita el flash para que no haya reflejos.
                </p>
                <figure className="mt-4 text-center">
                    <img
                        src="/sensor-ejemplo.png"
                        alt="Sensor de vaselina completo y bien enfocado"
                        className="mx-auto max-h-[35dvh] rounded-lg"
                    />
                    <figcaption className="mt-2 text-sm text-gray-600">Ejemplo de foto del sensor</figcaption>
                </figure>
                <form method="dialog" className="mt-5 flex justify-end">
                    <button className="rounded-lg bg-ami-azul px-4 py-2 text-white">Entendido</button>
                </form>
            </dialog>

            <div className="max-w-4xl mx-auto bg-white rounded-xl shadow-sm p-6">
                <div className="mb-4 space-y-2 text-center">
                    <h1 className="text-2xl font-extrabold text-ami-azul">
                        Herramienta digital de contaminación – Análisis de la calidad del aire
                    </h1>
                    <p className="text-sm text-gray-700">
                        Bienvenido a la web de análisis de datos del proyecto AmIAire
                    </p>
                    <p className="text-sm text-gray-700">
                        En esta sencilla web de cinco pasos podrás:
                    </p>
                    <div className="inline-block text-left text-sm text-gray-700">
                        <p>1) Introducir las fechas del experimento</p>
                        <p>2) Seleccionar la ubicación exacta del sensor</p>
                        <p>3) Subir la foto de tu sensor de vaselina</p>
                        <p>4) Validar si detectamos bien la zona del sensor a analizar</p>
                        <p>
                            5) Ver los resultados del análisis a nivel de concentración de material
                            particulado en el aire y explorar los datos en un mapa
                        </p>
                    </div>
                </div>

                <div className="mb-6 rounded-xl border border-ami-azul-claro bg-ami-azul-claro/20 p-4">
                    <div className="mb-3 flex items-center justify-between">
                        <p className="text-sm font-medium text-gray-700">
                            Progreso del registro: paso {step} de 5
                        </p>
                        <p className="text-sm font-semibold text-ami-azul">{STEP_TITLES[step]}</p>
                    </div>
                    <div className="h-2 overflow-hidden rounded-full bg-ami-azul-claro/50">
                        <div
                            className="h-full rounded-full bg-ami-turquesa transition-all"
                            style={{ width: `${(step / 5) * 100}%` }}
                        />
                    </div>
                    <nav aria-label="Pasos del registro" className="mt-3 grid grid-cols-2 gap-2 text-xs sm:grid-cols-5">
                        {STEPS.map((stage) => (
                            <button
                                key={stage}
                                type="button"
                                aria-current={stage === step ? 'step' : undefined}
                                disabled={isBusy || !canOpenStep[stage]}
                                onClick={() => goToStep(stage)}
                                className={`rounded border px-2 py-2 text-left disabled:cursor-not-allowed disabled:opacity-60 ${
                                    stage === step
                                        ? 'border-ami-azul bg-ami-azul text-white'
                                        : 'border-transparent text-ami-azul enabled:border-ami-azul-claro enabled:bg-white enabled:hover:bg-ami-azul-claro/40'
                                }`}
                            >
                                {stage}. {STEP_TITLES[stage]}
                            </button>
                        ))}
                    </nav>
                </div>

                {isTestSensor && (
                    <div className="mb-4 rounded border border-ami-oro bg-ami-oro/10 px-3 py-2 text-sm text-ami-azul">
                        Sensor de prueba: podrás ver el análisis completo sin guardar los datos ni la imagen.
                    </div>
                )}

                {step > 2 && formError && <div className="mb-4">{formError}</div>}

                {step > 1 && (
                    <button
                        type="button"
                        onClick={handleBack}
                        disabled={isBusy}
                        className="mb-4 rounded border border-gray-300 px-4 py-2 disabled:opacity-50"
                    >
                        {step === 5 && stepFiveView === 'sources' ? 'Volver a resultados' : 'Volver al paso anterior'}
                    </button>
                )}

                {step === 1 && (
                    <form
                        className="space-y-4"
                        noValidate
                        onSubmit={(e) => {
                            e.preventDefault();
                            handleDatesNext();
                        }}
                    >
                        <h2 className="font-semibold text-lg">Paso 1. ¿Cuándo se hizo el experimento?</h2>
                        <fieldset>
                            <legend className="text-sm font-medium mb-2">Ubicación del sensor (obligatorio)</legend>
                            <div className="grid grid-cols-2 gap-2">
                                {(['indoor', 'outdoor'] as const).map((environment) => (
                                    <label
                                        key={environment}
                                        className={`flex items-center justify-center gap-2 rounded border px-3 py-3 cursor-pointer ${sensorEnvironment === environment ? 'border-ami-azul bg-ami-azul text-white' : 'border-gray-300 bg-white text-gray-800'}`}
                                    >
                                        <input
                                            type="radio"
                                            name="sensor-environment"
                                            value={environment}
                                            checked={sensorEnvironment === environment}
                                            onChange={() => setSensorEnvironment(environment)}
                                            required
                                            className="h-4 w-4 accent-ami-azul"
                                        />
                                        {environment === 'indoor' ? 'Sensor de interior' : 'Sensor de exterior'}
                                    </label>
                                ))}
                            </div>
                        </fieldset>
                        <label className="flex items-center gap-3">
                            <input
                                type="checkbox"
                                checked={isTestSensor}
                                onChange={(e) => setIsTestSensor(e.target.checked)}
                                aria-describedby="test-sensor-description"
                                className="h-5 w-5 accent-ami-azul"
                            />
                            <span className="font-medium">Sensor de prueba</span>
                        </label>
                        <p id="test-sensor-description" className="text-sm text-gray-700">
                            Marca esta opción para realizar todo el proceso y ver los resultados sin guardar
                            el sensor ni su imagen. Si la dejas sin marcar, el resultado se guardará al confirmar el área.
                        </p>
                        <div>
                            <label className="block text-sm mb-1">Fecha de colocación</label>
                            <input
                                type="date"
                                value={startDate}
                                max={today}
                                onChange={(e) => setStartDate(e.target.value)}
                                onFocus={(e) => openNativeDatePicker(e.currentTarget)}
                                onClick={(e) => openNativeDatePicker(e.currentTarget)}
                                className="w-full border border-gray-300 rounded px-3 py-2"
                            />
                        </div>
                        <div>
                            <label className="block text-sm mb-1">Fecha de retirada</label>
                            <input
                                type="date"
                                value={endDate}
                                max={today}
                                onChange={(e) => setEndDate(e.target.value)}
                                onFocus={(e) => openNativeDatePicker(e.currentTarget)}
                                onClick={(e) => openNativeDatePicker(e.currentTarget)}
                                className="w-full border border-gray-300 rounded px-3 py-2"
                            />
                        </div>
                        {formError}
                        <button
                            type="submit"
                            className="px-4 py-2 rounded bg-ami-azul text-white"
                        >
                            Siguiente
                        </button>
                    </form>
                )}

                {step === 2 && (
                    <form
                        className="space-y-4"
                        onSubmit={(e) => {
                            e.preventDefault();
                            void handleSearchLocation();
                        }}
                    >
                        <h2 className="font-semibold text-lg">Paso 2. ¿Dónde se hizo el experimento?</h2>
                        <fieldset disabled={isSearchingLocation} className="space-y-3">
                            <legend className="mb-1 text-sm font-medium">Buscar ubicación</legend>
                            <div className="flex flex-wrap gap-4 text-sm">
                                <label className="flex items-center gap-2">
                                    <input
                                        type="radio"
                                        name="location-search-mode"
                                        checked={locationSearchMode === 'address'}
                                        onChange={() => {
                                            setLocationSearchMode('address');
                                            clearLocation();
                                        }}
                                        className="accent-ami-azul"
                                    />
                                    Por dirección
                                </label>
                                <label className="flex items-center gap-2">
                                    <input
                                        type="radio"
                                        name="location-search-mode"
                                        checked={locationSearchMode === 'place'}
                                        onChange={() => {
                                            setLocationSearchMode('place');
                                            clearLocation();
                                        }}
                                        className="accent-ami-azul"
                                    />
                                    Por localidad o lugar
                                </label>
                            </div>
                            {locationSearchMode === 'address' ? (
                                <>
                                    <p className="text-sm text-gray-700">
                                        Introduce la calle y el municipio. Añade el número y el código postal si los conoces.
                                        Ejemplo de dirección completa «Calle de Corona de Aragón, 42, 50009 Zaragoza».
                                    </p>
                                    <div className="grid gap-3 sm:grid-cols-2">
                                        {ADDRESS_FIELDS.map(({ key, label, placeholder, autoComplete }) => (
                                            <label key={key} className="block text-sm font-medium">
                                                {label}
                                                <input
                                                    type="text"
                                                    value={addressQuery[key]}
                                                    onChange={(e) => {
                                                        setAddressQuery({ ...addressQuery, [key]: e.target.value });
                                                        clearLocation();
                                                    }}
                                                    autoComplete={autoComplete}
                                                    placeholder={placeholder}
                                                    className="mt-1 block w-full rounded border border-gray-300 px-3 py-2"
                                                />
                                            </label>
                                        ))}
                                    </div>
                                </>
                            ) : (
                                <label className="block text-sm font-medium">
                                    Localidad, barrio o nombre del lugar
                                    <input
                                        type="text"
                                        value={locationName}
                                        onChange={(e) => {
                                            setLocationName(e.target.value);
                                            clearLocation();
                                        }}
                                        placeholder="Ej.: Casa del Estudiante, Zaragoza"
                                        className="mt-1 block w-full rounded border border-gray-300 px-3 py-2"
                                    />
                                </label>
                            )}
                            {formError}
                            <button
                                type="submit"
                                disabled={isSearchingLocation}
                                className="px-4 py-2 rounded bg-ami-azul text-white disabled:opacity-50"
                            >
                                {isSearchingLocation ? 'Buscando...' : 'Buscar'}
                            </button>
                        </fieldset>
                        {latitude !== null && longitude !== null && (
                            <>
                                <div className="rounded-lg border border-gray-200 bg-gray-50 p-3 text-sm text-gray-700">
                                    <p>
                                        <strong>
                                            {locationPrecision === 'address' && 'Dirección encontrada'}
                                            {locationPrecision === 'manual' && 'Ubicación ajustada en el mapa'}
                                            {(locationPrecision === 'street' || locationPrecision === 'place') && 'Ubicación aproximada'}
                                        </strong>
                                    </p>
                                    <p>{selectedLocationName}</p>
                                    {locationPrecision === 'street' && (
                                        <p>{addressQuery.houseNumber.trim()
                                            ? 'Encontramos la calle. No pudimos verificar el portal con los datos indicados.'
                                            : 'Añade el número si quieres buscar el portal.'}</p>
                                    )}
                                    {locationPrecision === 'place' && (
                                        <p>Puedes buscar un sitio cercano para acercarte al punto exacto.</p>
                                    )}
                                    <p className="mt-1">
                                        Revisa el punto en el mapa y arrastra el marcador si necesitas ajustarlo.
                                    </p>
                                    {isResolvingLocation && (
                                        <p role="status">Buscando el nombre de la ubicación...</p>
                                    )}
                                    <p>
                                        <strong>Coordenadas:</strong> {latitude.toFixed(6)}, {longitude.toFixed(6)}
                                    </p>
                                </div>
                                <div ref={mapContainerRef} className="h-[400px] rounded border border-gray-200" />
                                <button
                                    type="button"
                                    onClick={handleConfirmLocation}
                                    disabled={isSearchingLocation}
                                    className="px-4 py-2 rounded bg-green-600 text-white disabled:opacity-50"
                                >
                                    Confirmar ubicación
                                </button>
                            </>
                        )}
                    </form>
                )}

                {step === 3 && (
                    <form
                        className="space-y-4"
                        onSubmit={(e) => {
                            e.preventDefault();
                            void handleAnalyzeImage();
                        }}
                    >
                        <h2 className="font-semibold text-lg">Paso 3. Carga la imagen del sensor</h2>
                        <p className="text-sm text-gray-700">
                            El análisis estima las concentraciones de PM10 y PM2.5 a partir de la imagen del sensor.
                        </p>
                        <details className="rounded-lg border border-ami-azul-claro bg-ami-azul-claro/20 text-sm text-ami-azul">
                            <summary className="cursor-pointer rounded-lg px-3 py-2 font-semibold marker:text-ami-turquesa">
                                Más información
                            </summary>
                            <div className="space-y-2 px-3 pb-3">
                                <p>PM significa material particulado. Es una mezcla de partículas sólidas y gotitas suspendidas en el aire.</p>
                                <ul className="list-disc space-y-1 pl-5">
                                    <li><strong>PM10</strong> incluye partículas de hasta 10 micrómetros (µm) de diámetro.</li>
                                    <li><strong>PM2.5</strong> incluye las partículas más finas, de hasta 2,5 µm de diámetro, que también forman parte de PM10.</li>
                                </ul>
                                <p>Los resultados se expresan en microgramos por metro cúbico de aire (µg/m³).</p>
                            </div>
                        </details>
                        <div className="rounded-lg border border-ami-azul-claro bg-ami-azul-claro/20 p-3 text-sm text-ami-azul">
                            <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                                <div className="min-w-0 flex-1">
                                    <p className="font-medium">Cómo debe verse la foto del sensor</p>
                                    <p>Sube una imagen donde se vea el sensor completo, con buena iluminación, pocos reflejos y el módulo del sensor bien definido.</p>
                                    <p className="mt-2 inline-flex items-center gap-2 rounded-md border border-ami-azul/20 bg-white px-3 py-1.5 font-semibold">
                                        <svg
                                            aria-hidden="true"
                                            className="size-5 shrink-0"
                                            viewBox="0 0 24 24"
                                            fill="none"
                                            stroke="currentColor"
                                            strokeWidth="1.8"
                                            strokeLinecap="round"
                                            strokeLinejoin="round"
                                        >
                                            <path d="M13 2 4 14h7l-1 8 10-12h-7l1-8Z" />
                                            <path d="m3 3 18 18" stroke="white" strokeWidth="4.5" />
                                            <path d="m3 3 18 18" />
                                        </svg>
                                        Haz la foto sin flash.
                                    </p>
                                    <p className="mt-2 text-xs">Ejemplo orientativo: el sensor entra completo en el encuadre y el módulo se distingue bien.</p>
                                    <p className="mt-1">Formatos aceptados: JPG, JPEG, PNG y WEBP.</p>
                                </div>
                                <button
                                    type="button"
                                    aria-label="Ampliar foto de ejemplo del sensor"
                                    aria-haspopup="dialog"
                                    onClick={() => examplePhotoDialogRef.current?.showModal()}
                                    className="group shrink-0 cursor-zoom-in self-start rounded-lg border border-ami-azul-claro bg-white/80 p-2"
                                >
                                    <img
                                        src="/sensor-ejemplo.png"
                                        alt=""
                                        className="h-28 w-28 rounded border border-gray-300 bg-white object-contain motion-safe:transition-transform [@media(hover:hover)_and_(pointer:fine)]:group-hover:scale-105"
                                    />
                                </button>
                            </div>
                        </div>
                        <input type="file" accept="image/*" onChange={handleImageChange} disabled={isProcessing || isValidatingImage} />
                        {imageName && <p className="text-sm text-gray-600">Imagen seleccionada: {imageName}</p>}
                        {isValidatingImage && (
                            <p className="text-sm text-gray-600">
                                Validando que la imagen corresponda a un sensor...
                            </p>
                        )}
                        {imagePreview && (
                            <>
                                <img
                                    src={imagePreview}
                                    alt="Vista previa"
                                    className="max-h-[320px] rounded border border-gray-200"
                                />
                                <div>
                                    <label htmlFor="photo-context" className="block text-sm font-medium text-gray-800">
                                        Contexto de la fotografía <span className="text-red-600">*</span>
                                    </label>
                                    <p className="mt-1 text-sm leading-6 text-gray-700">
                                        Añade contexto sobre la foto. Puedes indicar si hubo mucho sol, si el sensor
                                        estaba mojado o manchado, o si la cantidad de partículas te pareció mayor o
                                        menor de lo esperado.
                                    </p>
                                    <textarea
                                        id="photo-context"
                                        value={photoContext}
                                        onChange={(e) => setPhotoContext(e.target.value)}
                                        required
                                        rows={4}
                                        className="mt-2 w-full rounded border border-gray-300 px-3 py-2"
                                        placeholder="Escribe aquí tus observaciones"
                                    />
                                </div>
                            </>
                        )}
                        <button
                            type="submit"
                            disabled={isProcessing || isValidatingImage || (Boolean(imageBase64) && photoContext.length === 0)}
                            className="px-4 py-2 rounded bg-ami-azul text-white disabled:opacity-50"
                        >
                            {isProcessing ? 'Analizando...' : processed ? 'Continuar con el análisis anterior' : 'Analizar imagen'}
                        </button>
                    </form>
                )}

                {step === 4 && processed && (
                    <form
                        className="space-y-4"
                        onSubmit={(e) => {
                            e.preventDefault();
                            void handleSubmit();
                        }}
                    >
                        <h2 className="font-semibold text-lg">Paso 4. Confirmación del área detectada del sensor</h2>
                        <div className="flex flex-wrap items-start gap-3 rounded-lg border border-ami-azul-claro bg-ami-azul-claro/20 p-3 text-sm text-ami-azul">
                            <p className="min-w-0 grow basis-60">
                                <strong>La zona de interés es el recuadro del sensor donde aplicaste la vaselina.</strong>{' '}
                                En el ejemplo está marcado en verde. Comprueba que el recorte muestra el recuadro completo.
                                Si muestra otra zona o corta algún borde, pulsa «No, reintentar» y sube otra foto.
                            </p>
                            <button
                                type="button"
                                aria-haspopup="dialog"
                                onClick={() => examplePhotoDialogRef.current?.showModal()}
                                className="w-36 shrink-0 cursor-zoom-in space-y-2 rounded-lg border border-ami-azul-claro bg-white p-2 text-center font-medium"
                            >
                                <SensorRoiExample alt="" />
                                <span className="block">Ampliar ejemplo</span>
                            </button>
                        </div>
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                            {processed.contourImageB64 && (
                                <div>
                                    <h3 className="font-medium mb-2">Detección de la región</h3>
                                    <img
                                        src={`data:image/png;base64,${processed.contourImageB64}`}
                                        alt="Contour"
                                        className="rounded border border-gray-200"
                                    />
                                </div>
                            )}
                            {processed.roiImageB64 && (
                                <div>
                                    <h3 className="font-medium mb-2">Área recortada del sensor</h3>
                                    <img
                                        src={`data:image/png;base64,${processed.roiImageB64}`}
                                        alt="Área recortada del sensor"
                                        className="rounded border border-gray-200"
                                    />
                                </div>
                            )}
                        </div>
                        <div className="flex gap-2">
                            <button
                                type="button"
                                onClick={handleBack}
                                disabled={isSubmitting}
                                className="px-4 py-2 rounded border border-gray-300 disabled:opacity-50"
                            >
                                No, reintentar
                            </button>
                            <button
                                type="submit"
                                disabled={isSubmitting}
                                className="px-4 py-2 rounded bg-ami-azul text-white disabled:opacity-50"
                            >
                                {isSubmitting ? 'Guardando...' : isTestSensor ? 'Sí, ver resultados de prueba' : isSaved ? 'Volver a resultados' : 'Sí, guardar resultado'}
                            </button>
                        </div>
                    </form>
                )}

                {(step === 3 || step === 4) && (
                    <dialog
                        ref={examplePhotoDialogRef}
                        aria-label={step === 4 ? 'Ejemplo de la zona de interés' : 'Foto de ejemplo del sensor'}
                        className="fixed inset-0 m-0 h-[100dvh] max-h-none w-full max-w-none overflow-hidden bg-ami-azul p-2 sm:p-4"
                    >
                        <button
                            type="button"
                            aria-label="Cerrar foto ampliada"
                            onClick={() => examplePhotoDialogRef.current?.close()}
                            className="absolute right-4 top-4 z-10 grid size-11 place-items-center rounded-full bg-white text-2xl leading-none text-ami-azul shadow-md hover:bg-ami-azul-claro"
                        >
                            <span aria-hidden="true">×</span>
                        </button>
                        {step === 4 ? (
                            <div className="flex h-full items-center justify-center">
                                <div className="w-full max-w-[calc((100dvh-2rem)*0.75)]">
                                    <SensorRoiExample alt="Foto del sensor con el recuadro de vaselina marcado en verde" />
                                </div>
                            </div>
                        ) : (
                            <img
                                src="/sensor-ejemplo.png"
                                alt="Ejemplo de foto válida del sensor"
                                className="h-full w-full object-contain"
                            />
                        )}
                    </dialog>
                )}

                {step === 5 && processed && stepFiveView === 'results' && (
                    <div className="space-y-4">
                        <h2 className="font-semibold text-lg">Resultados del análisis</h2>

                        <p role="status" className="rounded-xl border-2 border-emerald-300 bg-emerald-50 px-4 py-4 text-lg font-semibold text-emerald-900">
                            {isTestSensor ? 'Análisis de prueba completado. No se han guardado los datos ni la imagen.' : saveConfirmation}
                        </p>

                        <div className="rounded-xl border border-gray-200 bg-gray-50 px-4 py-3">
                            <p className="text-sm leading-6 text-gray-700">
                                A partir de la imagen del sensor, el sistema detecta el área del sensor,
                                extrae las partículas visibles, genera una máscara binaria para aislarlas y
                                calcula métricas que permiten estimar los niveles de PM10 y PM2.5.
                            </p>
                        </div>

                        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                            {processed.contourImageB64 && (
                                <div>
                                    <h3 className="font-medium mb-2">Detección de la región</h3>
                                    <img
                                        src={`data:image/png;base64,${processed.contourImageB64}`}
                                        alt="Contour"
                                        className="w-full h-64 object-contain rounded border border-gray-200 bg-white"
                                    />
                                </div>
                            )}
                            {processed.roiImageB64 && (
                                <div>
                                    <h3 className="font-medium mb-2">Área recortada del sensor</h3>
                                    <img
                                        src={`data:image/png;base64,${processed.roiImageB64}`}
                                        alt="Área recortada del sensor"
                                        className="w-full h-64 object-contain rounded border border-gray-200 bg-white"
                                    />
                                </div>
                            )}
                            {processed.binaryB64 && (
                                <div>
                                    <h3 className="font-medium mb-2">Máscara binaria de partículas</h3>
                                    <img
                                        src={`data:image/png;base64,${processed.binaryB64}`}
                                        alt="Binary"
                                        className="w-full h-64 object-contain rounded border border-gray-200 bg-white"
                                    />
                                </div>
                            )}
                            {processed.overlayB64 && (
                                <div>
                                    <h3 className="font-medium mb-2">Superposición final con contornos detectados</h3>
                                    <img
                                        src={`data:image/png;base64,${processed.overlayB64}`}
                                        alt="Overlay"
                                        className="w-full h-64 object-contain rounded border border-gray-200 bg-white"
                                    />
                                </div>
                            )}
                        </div>

                        <div className="bg-gray-50 rounded p-4 border border-gray-200 text-sm">
                            {processed.analysisResults?.num_contours === 0 && (
                                <p className="mb-1 font-semibold">Sin partículas detectables</p>
                            )}
                            <p><strong>Concentración PM10:</strong> {pm10Concentration.toFixed(2)} μg/m³</p>
                            <p><strong>Concentración PM2.5:</strong> {pm25Concentration.toFixed(2)} μg/m³</p>
                            <p>
                                <strong>Número de contornos detectados </strong>
                                <strong>(en verde en la última imagen)</strong>
                                : {Number(processed.analysisResults?.num_contours || 0)}
                            </p>
                            <p><strong>Porcentaje de área detectada:</strong> {areaPercentageRoundedUp}%</p>
                        </div>

                        <div className="overflow-x-auto">
                            <table className="w-full text-sm border border-gray-200">
                                <thead className="bg-gray-100">
                                    <tr>
                                        <th className="text-left p-2 border-b">Nivel de contaminación</th>
                                        <th className="text-left p-2 border-b">Concentración μg/m³</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {POLLUTION_LEVELS.map((level, index) => (
                                        <tr key={level.name}>
                                            <td className={`p-2 ${index < POLLUTION_LEVELS.length - 1 ? 'border-b' : ''}`}>
                                                <span className="inline-flex items-center gap-2">
                                                    <span
                                                        className="inline-block h-4 w-4 rounded border border-gray-800"
                                                        style={{ backgroundColor: level.color }}
                                                        aria-label={`Color ${level.name}`}
                                                        title={level.name}
                                                    />
                                                    <span>{level.name}</span>
                                                </span>
                                            </td>
                                            <td className={`p-2 ${index < POLLUTION_LEVELS.length - 1 ? 'border-b' : ''}`}>
                                                {level.range}
                                            </td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>

                        {taxonomyRanking.length > 0 ? (
                            <>
                                <p className="text-sm text-gray-700">
                                    Puedes seguir con la interpretación del análisis revisando las posibles fuentes contaminantes.
                                </p>
                                <button
                                    type="button"
                                    onClick={() => setStepFiveView('sources')}
                                    className="px-4 py-2 rounded bg-ami-azul text-white"
                                >
                                    Ver posibles fuentes contaminantes
                                </button>
                            </>
                        ) : (
                            <button
                                type="button"
                                onClick={onOpenMap}
                                className="px-4 py-2 rounded bg-ami-azul text-white"
                            >
                                Ver mapa de AmiAire
                            </button>
                        )}
                    </div>
                )}

                {step === 5 && processed && stepFiveView === 'sources' && taxonomyRanking.length > 0 && (
                    <div className="space-y-4">
                        <h2 className="font-semibold text-lg">Posibles fuentes contaminantes</h2>

                        <div className="rounded-xl border border-ami-azul-claro bg-ami-azul-claro/20 p-4">
                            <div className="flex flex-col gap-2 md:flex-row md:items-start md:justify-between">
                                <div>
                                    <h3 className="text-lg font-semibold text-ami-azul">
                                        Compatibilidad estimada por categorías
                                    </h3>
                                    <p className="mt-1 text-sm leading-6 text-ami-azul">
                                        La categoría con mayor compatibilidad en esta imagen es{' '}
                                        <strong>{taxonomyTopCategory}</strong>.
                                    </p>
                                </div>
                            </div>

                            <p className="mt-3 text-sm leading-6 text-ami-azul">
                                {taxonomyNote}
                            </p>

                            <div className="mt-4 space-y-3">
                                {taxonomyRanking.map((item) => (
                                    <div key={item.category} className="rounded-lg border border-ami-azul-claro/60 bg-white p-3">
                                        <div className="flex items-center justify-between gap-4">
                                            <div className="relative group max-w-[80%]">
                                                <div className="flex items-center gap-2">
                                                    <p className="text-sm font-medium text-slate-900">
                                                        {item.label}
                                                    </p>
                                                    {TAXONOMY_CATEGORY_DESCRIPTIONS[item.category] && (
                                                        <span
                                                            className="inline-flex h-5 w-5 items-center justify-center rounded-full border border-ami-oro bg-ami-oro/20 text-[11px] font-semibold text-ami-azul cursor-help"
                                                            aria-label={`Información sobre ${item.label}`}
                                                            title={TAXONOMY_CATEGORY_DESCRIPTIONS[item.category]}
                                                        >
                                                            i
                                                        </span>
                                                    )}
                                                </div>
                                                {TAXONOMY_CATEGORY_DESCRIPTIONS[item.category] && (
                                                    <div className="pointer-events-none absolute left-0 top-full z-10 mt-2 hidden w-72 rounded-lg border border-ami-azul-claro bg-white p-3 text-xs leading-5 text-slate-700 shadow-lg group-hover:block">
                                                        {TAXONOMY_CATEGORY_DESCRIPTIONS[item.category]}
                                                    </div>
                                                )}
                                            </div>
                                            <p className="text-sm font-semibold text-ami-azul">
                                                {item.percentage.toFixed(1)}%
                                            </p>
                                        </div>
                                        <div className="mt-2 h-2 overflow-hidden rounded-full bg-ami-azul-claro/50">
                                            <div
                                                className="h-full rounded-full bg-ami-turquesa"
                                                style={{ width: `${Math.max(2, Math.min(100, item.percentage))}%` }}
                                            />
                                        </div>
                                    </div>
                                ))}
                            </div>

                            <p className="mt-4 text-xs leading-5 text-ami-azul">
                                Este reparto porcentual expresa compatibilidad relativa entre categorías
                                posibles. No identifica con certeza el contaminante real ni sustituye
                                una validación experta o química.
                            </p>
                        </div>

                        <div className="flex flex-wrap gap-3">
                            <button
                                type="button"
                                onClick={() => setStepFiveView('results')}
                                className="px-4 py-2 rounded border border-gray-300"
                            >
                                Volver a resultados
                            </button>
                            <button
                                type="button"
                                onClick={onOpenMap}
                                className="px-4 py-2 rounded bg-ami-azul text-white"
                            >
                                Ver mapa de AmiAire
                            </button>
                        </div>
                    </div>
                )}
            </div>
        </div>
    );
}
