
import { useEffect, useMemo, useRef, useState } from "react";
import L from "leaflet";

import {
  MapContainer,
  TileLayer,
  GeoJSON,
  CircleMarker,
  Polygon,
  Marker,
  Popup,
  useMap,
  useMapEvents
} from "react-leaflet";

console.log("LATEST APP.JSX IS LOADED");

const API = "http://localhost:8000";

// Move the map to the selected place.
function MapController({ selectedPlace }) {
  const map = useMap();

  useEffect(() => {
    if (selectedPlace) {
      map.flyTo(
        [selectedPlace.latitude, selectedPlace.longitude],
        15,
        { duration: 1.5 }
      );
    }
  }, [selectedPlace, map]);

  return null;
}

// Load features whenever the visible map area changes.
function MapEvents({ onBoundsChange }) {
  useMapEvents({
    moveend(event) {
      const bounds = event.target.getBounds();

      const bbox = [
        bounds.getWest(),
        bounds.getSouth(),
        bounds.getEast(),
        bounds.getNorth()
      ].join(",");

      onBoundsChange(bbox);
    }
  });

  return null;
}

// Expose the Leaflet map instance so saved views can capture and restore its view.
function MapInstanceCapture({ mapRef }) {
  const map = useMap();

  useEffect(() => {
    mapRef.current = map;
    return () => {
      if (mapRef.current === map) mapRef.current = null;
    };
  }, [map, mapRef]);

  return null;
}

// Collect vertices when the user is drawing an area polygon.
function AreaDrawHandler({ drawing, onAddPoint }) {
  const map = useMap();

  useMapEvents({
    click(event) {
      if (!drawing) return;
      onAddPoint([event.latlng.lat, event.latlng.lng]);
    }
  });

  // Give immediate visual feedback and prevent a double-click from zooming
  // while the user is placing polygon vertices.
  useEffect(() => {
    const container = map.getContainer();
    const previousCursor = container.style.cursor;
    const doubleClickWasEnabled = map.doubleClickZoom.enabled();

    container.style.cursor = drawing ? "crosshair" : previousCursor;

    if (drawing) {
      map.doubleClickZoom.disable();
    } else if (doubleClickWasEnabled) {
      map.doubleClickZoom.enable();
    }

    return () => {
      container.style.cursor = previousCursor;
      if (doubleClickWasEnabled) {
        map.doubleClickZoom.enable();
      }
    };
  }, [drawing, map]);

  return null;
}

// Select one test point on the map for Point-in-Polygon analysis.
function PointInPolygonClickHandler({ active, onSelectPoint }) {
  const map = useMap();

  useMapEvents({
    click(event) {
      if (active) onSelectPoint(event.latlng);
    }
  });

  useEffect(() => {
    const container = map.getContainer();
    const previousCursor = container.style.cursor;
    if (active) container.style.cursor = "crosshair";
    return () => { container.style.cursor = previousCursor; };
  }, [active, map]);

  return null;
}

// Select a map location for Nearest Feature Analysis.
function NearestFeatureClickHandler({ active, onSelectPoint }) {
  const map = useMap();

  useMapEvents({
    click(event) {
      if (active) onSelectPoint(event.latlng);
    }
  });

  useEffect(() => {
    const container = map.getContainer();
    const previousCursor = container.style.cursor;
    if (active) container.style.cursor = "crosshair";
    return () => { container.style.cursor = previousCursor; };
  }, [active, map]);

  return null;
}

// Automatically adjust the map to display the latest distance line.
function DistanceMapController({ distanceData }) {
  const map = useMap();

  useEffect(() => {
    if (!distanceData?.features?.length) return;

    const coordinates =
      distanceData.features[0]?.geometry?.coordinates;

    if (!coordinates || coordinates.length < 2) return;

    const bounds = L.latLngBounds(
      coordinates.map(([longitude, latitude]) => [
        latitude,
        longitude
      ])
    );

    if (bounds.isValid()) {
      map.fitBounds(bounds, {
        padding: [60, 60],
        maxZoom: 15,
        animate: true
      });
    }
  }, [distanceData, map]);

  return null;
}

// Automatically frame the calculated road route on the map.
function RouteMapController({ routeData }) {
  const map = useMap();
  useEffect(() => {
    const coordinates = routeData?.geojson?.features?.[0]?.geometry?.coordinates;
    if (!coordinates || coordinates.length < 2) return;
    const bounds = L.latLngBounds(coordinates.map(([longitude, latitude]) => [latitude, longitude]));
    if (bounds.isValid()) map.fitBounds(bounds, { padding: [55, 55], maxZoom: 15, animate: true });
  }, [routeData, map]);
  return null;
}

export default function App() {
  const [data, setData] = useState(null);
  const [layers, setLayers] = useState([]);
  const [status, setStatus] = useState("Loading map data...");

  // Saved map views are stored locally in this browser.
  const mapRef = useRef(null);
  const [bookmarkName, setBookmarkName] = useState("");
  const [mapBookmarks, setMapBookmarks] = useState(() => {
    try {
      const saved = localStorage.getItem("webgis-map-bookmarks-v1");
      const parsed = saved ? JSON.parse(saved) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch (error) {
      console.warn("Could not load saved map views:", error);
      return [];
    }
  });

  useEffect(() => {
    try {
      localStorage.setItem("webgis-map-bookmarks-v1", JSON.stringify(mapBookmarks));
    } catch (error) {
      console.error("Could not save map views:", error);
      setStatus("Could not save bookmarks. Check your browser storage settings.");
    }
  }, [mapBookmarks]);

  function saveMapBookmark() {
    const map = mapRef.current;
    if (!map) {
      setStatus("The map is not ready yet. Please try again.");
      return;
    }

    const name = bookmarkName.trim();
    if (!name) {
      setStatus("Enter a name for this saved map view.");
      return;
    }

    const center = map.getCenter();
    const bookmark = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      name,
      latitude: Number(center.lat.toFixed(6)),
      longitude: Number(center.lng.toFixed(6)),
      zoom: map.getZoom()
    };

    setMapBookmarks((current) => [bookmark, ...current]);
    setBookmarkName("");
    setStatus(`Saved map view: ${name}`);
  }

  function openMapBookmark(bookmark) {
    if (!mapRef.current) return;
    mapRef.current.flyTo(
      [bookmark.latitude, bookmark.longitude],
      bookmark.zoom,
      { duration: 1.2 }
    );
    setStatus(`Opened saved map view: ${bookmark.name}`);
  }

  function deleteMapBookmark(bookmarkId) {
    setMapBookmarks((current) => current.filter((bookmark) => bookmark.id !== bookmarkId));
  }

  const [showSample, setShowSample] = useState(true);
  const [showUploaded, setShowUploaded] = useState(true);
  const [showHeatmap, setShowHeatmap] = useState(false);
  const [showThematic, setShowThematic] = useState(false);
  const [showChoropleth, setShowChoropleth] = useState(false);
  const [choroplethField, setChoroplethField] = useState("");

  // Attribute filtering controls.
  const [attributeFilterEnabled, setAttributeFilterEnabled] = useState(false);
  const [attributeFilterField, setAttributeFilterField] = useState("");
  const [attributeFilterOperator, setAttributeFilterOperator] = useState("contains");
  const [attributeFilterValue, setAttributeFilterValue] = useState("");

  const [uploading, setUploading] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [uploadSourceCrs, setUploadSourceCrs] = useState("EPSG:4326");

  // Multi-criteria site suitability analysis.
  const [suitabilityFields, setSuitabilityFields] = useState([]);
  const [suitabilityPolygonCount, setSuitabilityPolygonCount] = useState(0);
  const [suitabilityCriteria, setSuitabilityCriteria] = useState([]);
  const [suitabilityResult, setSuitabilityResult] = useState(null);
  const [loadingSuitabilityFields, setLoadingSuitabilityFields] = useState(false);
  const [runningSuitability, setRunningSuitability] = useState(false);

  // Prevent older distance requests from replacing newer results.
  const distanceRequestId = useRef(0);

  // Buffer Analysis states.
  const [longitude, setLongitude] = useState("73.8567");
  const [latitude, setLatitude] = useState("18.5204");
  const [distance, setDistance] = useState("500");

  const [bufferData, setBufferData] = useState(null);
  const [generatingBuffer, setGeneratingBuffer] = useState(false);

  // Area measurement and spatial-query states.
  const [areaDrawing, setAreaDrawing] = useState(false);
  const [areaPoints, setAreaPoints] = useState([]);
  const [areaData, setAreaData] = useState(null);
  const [areaResult, setAreaResult] = useState(null);
  const [calculatingArea, setCalculatingArea] = useState(false);
  const [intersectionData, setIntersectionData] = useState(null);
  const [intersectionCount, setIntersectionCount] = useState(null);
  const [runningIntersection, setRunningIntersection] = useState(false);

  // Point-in-Polygon analysis states.
  const [pointPickMode, setPointPickMode] = useState(false);
  const [pointInPolygonResult, setPointInPolygonResult] = useState(null);
  const [checkingPointInPolygon, setCheckingPointInPolygon] = useState(false);


  // Nearest Feature Analysis states.
  const [nearestPickMode, setNearestPickMode] = useState(false);
  const [nearestFeatureResult, setNearestFeatureResult] = useState(null);
  const [findingNearestFeature, setFindingNearestFeature] = useState(false);

  // OpenStreetMap road-network routing states.
  const [networkRoute, setNetworkRoute] = useState(null);
  const [selectedNetworkRouteIndex, setSelectedNetworkRouteIndex] = useState(0);
  const selectedNetworkRoute = networkRoute?.routes?.[selectedNetworkRouteIndex] || networkRoute;
  const shortestNetworkRouteIndex = networkRoute?.routes
    ? networkRoute.routes.reduce((best, route, index, routes) => route.distance_m < routes[best].distance_m ? index : best, 0)
    : 0;
  const [calculatingNetworkRoute, setCalculatingNetworkRoute] = useState(false);

  const [queryLongitude, setQueryLongitude] = useState("73.8567");
  const [queryLatitude, setQueryLatitude] = useState("18.5204");
  const [queryRadius, setQueryRadius] = useState("1000");
  const [spatialQueryData, setSpatialQueryData] = useState(null);
  const [spatialQueryCount, setSpatialQueryCount] = useState(null);
  const [runningSpatialQuery, setRunningSpatialQuery] = useState(false);

  // Distance Calculation states.
  const [pointALon, setPointALon] = useState("73.8567");
  const [pointALat, setPointALat] = useState("18.5204");

  const [pointBLon, setPointBLon] = useState("73.8790");
  const [pointBLat, setPointBLat] = useState("18.5074");

  const [distanceData, setDistanceData] = useState(null);
  const [distanceResult, setDistanceResult] = useState(null);
  const [calculatingDistance, setCalculatingDistance] = useState(false);
  const [distanceVersion, setDistanceVersion] = useState(0);

  // Place Search states.
  const [searchA, setSearchA] = useState("");
  const [searchB, setSearchB] = useState("");

  const [resultsA, setResultsA] = useState([]);
  const [resultsB, setResultsB] = useState([]);

  const [searchingA, setSearchingA] = useState(false);
  const [searchingB, setSearchingB] = useState(false);

  const [placeAName, setPlaceAName] = useState("");
  const [placeBName, setPlaceBName] = useState("");
  // Forces recalculation even when a user re-selects the same search result.
  const [selectionRevision, setSelectionRevision] = useState(0);

  const [selectedPlace, setSelectedPlace] = useState(null);

  // Load layer information.
  async function loadLayers() {
    try {
      const response = await fetch(`${API}/api/layers`);

      if (!response.ok) {
        throw new Error("Could not retrieve layers.");
      }

      const result = await response.json();
      setLayers(result);
    } catch (error) {
      console.error("Layer loading error:", error);
    }
  }

  // Load geographic features.
  async function loadFeatures(
    bbox = "73.75,18.40,74.00,18.65"
  ) {
    try {
      const response = await fetch(
        `${API}/api/features?bbox=${encodeURIComponent(bbox)}`
      );

      if (!response.ok) {
        throw new Error("Could not retrieve map features.");
      }

      const result = await response.json();

      setData(result);
      setStatus(`${result.features.length} features loaded`);
    } catch (error) {
      setStatus(error.message);
    }
  }

  // Refresh map and layers.
  async function refreshData() {
    setStatus("Refreshing map data...");

    await Promise.all([
      loadFeatures(),
      loadLayers()
    ]);
  }

  // Upload GeoJSON.
  async function handleUpload(event) {
    const file = event.target.files[0];

    if (!file) return;

    if (
      !file.name.toLowerCase().endsWith(".geojson") &&
      !file.name.toLowerCase().endsWith(".json")
    ) {
      alert("Please select a GeoJSON or JSON file.");
      event.target.value = "";
      return;
    }

    try {
      setUploading(true);
      setStatus("Uploading GeoJSON...");

      const text = await file.text();
      const geojson = JSON.parse(text);

      const response = await fetch(
        `${API}/api/upload-geojson`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-Source-CRS": uploadSourceCrs
          },
          body: JSON.stringify(geojson)
        }
      );

      const result = await response.json();

      if (!response.ok) {
        throw new Error(result.detail || "Upload failed.");
      }

      setShowUploaded(true);

      alert(
        `Successfully uploaded ${result.features_uploaded} features!\n` +
        `Source CRS: ${result.source_crs || uploadSourceCrs}\n` +
        `Database CRS: ${result.storage_crs || "EPSG:4326"}`
      );

      await refreshData();
      await loadSuitabilityFields();
    } catch (error) {
      alert("Upload error: " + error.message);
      setStatus(error.message);
    } finally {
      setUploading(false);
      event.target.value = "";
    }
  }

  // Remove uploaded GeoJSON.
  async function removeUploadedLayer() {
    const uploadedLayer = layers.find(
      (layer) => layer.id === "uploaded-features"
    );

    if (!uploadedLayer || uploadedLayer.feature_count === 0) {
      alert("There are no uploaded features to remove.");
      return;
    }

    const confirmed = window.confirm(
      "This will permanently delete all uploaded GeoJSON features from the database. Continue?"
    );

    if (!confirmed) return;

    try {
      setDeleting(true);
      setStatus("Removing uploaded layer...");

      const response = await fetch(
        `${API}/api/layers/uploaded-features`,
        {
          method: "DELETE"
        }
      );

      const result = await response.json();

      if (!response.ok) {
        throw new Error(
          result.detail || "Could not remove layer."
        );
      }

      alert(
        `Uploaded layer removed. ${result.deleted_count} features deleted.`
      );

      await refreshData();
      setSuitabilityResult(null);
      await loadSuitabilityFields();
    } catch (error) {
      alert(error.message);
      setStatus(error.message);
    } finally {
      setDeleting(false);
    }
  }

  // Buffer Analysis.
  async function generateBuffer() {
    const lon = Number(longitude);
    const lat = Number(latitude);
    const distanceValue = Number(distance);

    if (
      !Number.isFinite(lon) ||
      !Number.isFinite(lat) ||
      !Number.isFinite(distanceValue) ||
      lon < -180 ||
      lon > 180 ||
      lat < -90 ||
      lat > 90 ||
      distanceValue <= 0 ||
      distanceValue > 100000
    ) {
      alert(
        "Enter valid coordinates and a distance between 1 and 100000 metres."
      );
      return;
    }

    try {
      setGeneratingBuffer(true);
      setStatus("Generating buffer...");

      const response = await fetch(
        `${API}/api/analysis/buffer`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json"
          },
          body: JSON.stringify({
            geometry: {
              type: "Point",
              coordinates: [lon, lat]
            },
            distance_m: distanceValue
          })
        }
      );

      const result = await response.json();

      if (!response.ok) {
        throw new Error(
          result.detail || "Buffer generation failed."
        );
      }

      if (
        result.type !== "FeatureCollection" ||
        !result.features?.length ||
        result.features[0].geometry?.type !== "Polygon"
      ) {
        throw new Error(
          "The API did not return a valid buffer polygon."
        );
      }

      setBufferData(result);

      setStatus(
        `Successfully generated ${distanceValue} metre buffer.`
      );
    } catch (error) {
      console.error("Buffer analysis error:", error);
      setStatus(error.message);
      alert("Buffer Analysis Error: " + error.message);
    } finally {
      setGeneratingBuffer(false);
    }
  }

  // Export the most recently generated buffer as a standard GeoJSON file.
  function exportBufferGeoJSON() {
    if (
      !bufferData ||
      bufferData.type !== "FeatureCollection" ||
      !Array.isArray(bufferData.features) ||
      bufferData.features.length === 0
    ) {
      setStatus("Generate a buffer before exporting it.");
      return;
    }

    const exportedGeoJSON = {
      type: "FeatureCollection",
      name: "Web_GIS_Buffer_Analysis",
      metadata: {
        analysis: "Buffer Analysis",
        center: { longitude: Number(longitude), latitude: Number(latitude) },
        distance_m: Number(distance),
        exported_at: new Date().toISOString()
      },
      features: bufferData.features.map((feature) => ({
        ...feature,
        properties: {
          ...(feature.properties || {}),
          analysis: "Buffer Analysis",
          center_longitude: Number(longitude),
          center_latitude: Number(latitude),
          buffer_distance_m: Number(distance)
        }
      }))
    };

    const fileBlob = new Blob([JSON.stringify(exportedGeoJSON, null, 2)], {
      type: "application/geo+json;charset=utf-8"
    });
    const downloadUrl = URL.createObjectURL(fileBlob);
    const link = document.createElement("a");
    link.href = downloadUrl;
    link.download = `web-gis-buffer-${Number(distance)}m.geojson`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(downloadUrl);
    setStatus(`Buffer (${Number(distance)} metres) exported as GeoJSON.`);
  }

  // Clear buffer.
  function clearBuffer() {
    setBufferData(null);
    setStatus("Buffer analysis cleared.");
  }

  // Search for a place.

  // Start a fresh polygon drawing session.
  function startAreaDrawing() {
    setAreaPoints([]);
    setAreaData(null);
    setAreaResult(null);
    setIntersectionData(null);
    setIntersectionCount(null);
    setPointPickMode(false);
    setPointInPolygonResult(null);
    setAreaDrawing(true);
    setStatus("Area drawing started. Click at least three points on the map.");
  }

  function addAreaPoint(point) {
    setAreaPoints((current) => [...current, point]);
  }

  function clearAreaDrawing() {
    setAreaDrawing(false);
    setAreaPoints([]);
    setAreaData(null);
    setAreaResult(null);
    setIntersectionData(null);
    setIntersectionCount(null);
    setPointPickMode(false);
    setPointInPolygonResult(null);
    setStatus("Area measurement and spatial-analysis results cleared.");
  }

  async function calculateArea() {
    if (areaPoints.length < 3) {
      setStatus("Please add at least three points on the map before calculating area.");
      return;
    }

    const ring = areaPoints.map(([lat, lon]) => [lon, lat]);
    ring.push(ring[0]);

    const geometry = {
      type: "Polygon",
      coordinates: [ring]
    };

    try {
      setCalculatingArea(true);
      setAreaDrawing(false);
      setStatus("Calculating polygon area...");

      const response = await fetch(`${API}/api/analysis/area`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ geometry })
      });
      const result = await response.json();

      if (!response.ok) {
        throw new Error(result.detail || "Area calculation failed.");
      }

      setAreaData(result.geojson);
      setAreaResult({
        squareMetres: Number(result.area_m2).toLocaleString(undefined, { maximumFractionDigits: 2 }),
        hectares: Number(result.area_hectares).toLocaleString(undefined, { maximumFractionDigits: 4 }),
        squareKilometres: Number(result.area_km2).toLocaleString(undefined, { maximumFractionDigits: 6 })
      });
      setStatus("Polygon area calculated successfully.");
    } catch (error) {
      console.error("Area calculation error:", error);
      setStatus(error.message);
    } finally {
      setCalculatingArea(false);
    }
  }


  // Export the most recently calculated area polygon as a GeoJSON file.
  function exportAreaGeoJSON() {
    const sourceFeatures = areaData?.features;

    if (!Array.isArray(sourceFeatures) || sourceFeatures.length === 0) {
      setStatus("Draw a polygon and calculate its area before exporting.");
      return;
    }

    const exportedGeoJSON = {
      type: "FeatureCollection",
      name: "Web_GIS_Area_Analysis",
      metadata: {
        analysis: "Area Calculation",
        exported_at: new Date().toISOString(),
        coordinate_reference_system: "WGS 84 (EPSG:4326)"
      },
      features: sourceFeatures.map((feature, index) => ({
        type: "Feature",
        id: feature.id ?? `area-${index + 1}`,
        geometry: feature.geometry,
        properties: {
          ...(feature.properties || {}),
          analysis: "Area Calculation",
          area_m2: Number(feature.properties?.area_m2 ?? 0),
          area_hectares: Number(feature.properties?.area_m2 ?? 0) / 10000,
          area_km2: Number(feature.properties?.area_m2 ?? 0) / 1000000,
          area_unit: "square metres"
        }
      }))
    };

    const fileBlob = new Blob([JSON.stringify(exportedGeoJSON, null, 2)], {
      type: "application/geo+json;charset=utf-8"
    });
    const downloadUrl = URL.createObjectURL(fileBlob);
    const link = document.createElement("a");
    link.href = downloadUrl;
    link.download = "web-gis-area-analysis.geojson";
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(downloadUrl), 1000);
    setStatus("Calculated area polygon exported as GeoJSON.");
  }

  async function runIntersectionQuery() {
    if (areaPoints.length < 3) {
      setStatus("Please draw a polygon with at least three points first.");
      return;
    }

    const ring = areaPoints.map(([lat, lon]) => [lon, lat]);
    ring.push(ring[0]);
    const geometry = { type: "Polygon", coordinates: [ring] };

    try {
      setRunningIntersection(true);
      setStatus("Finding features that intersect the drawn polygon...");
      const response = await fetch(`${API}/api/analysis/intersection`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ geometry })
      });
      const result = await response.json();
      if (!response.ok) {
        throw new Error(result.detail || "Polygon intersection analysis failed.");
      }
      setIntersectionData(result.geojson);
      setIntersectionCount(result.feature_count);
      setStatus(`Intersection analysis completed: ${result.feature_count} intersecting feature(s) found.`);
    } catch (error) {
      console.error("Intersection analysis error:", error);
      setIntersectionData(null);
      setIntersectionCount(null);
      setStatus(error.message);
    } finally {
      setRunningIntersection(false);
    }
  }

  function clearIntersectionQuery() {
    setIntersectionData(null);
    setIntersectionCount(null);
    setStatus("Polygon intersection results cleared.");
  }

  function activatePointPickMode() {
    if (areaPoints.length < 3) {
      setStatus("Please draw a polygon with at least three points using Area Calculation first.");
      return;
    }
    if (areaDrawing) {
      setStatus("Finish drawing the polygon before selecting a test point.");
      return;
    }
    setNearestPickMode(false);
    setPointInPolygonResult(null);
    setPointPickMode(true);
    setStatus("Click any location on the map to test whether it is inside the polygon.");
  }

  async function checkPointInPolygon(latlng) {
    if (!pointPickMode || areaPoints.length < 3) return;
    setPointPickMode(false);
    const ring = areaPoints.map(([lat, lon]) => [lon, lat]);
    ring.push(ring[0]);
    const geometry = { type: "Polygon", coordinates: [ring] };
    try {
      setCheckingPointInPolygon(true);
      setStatus("Checking the selected point against your polygon...");
      const response = await fetch(`${API}/api/analysis/point-in-polygon`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          geometry,
          point: { longitude: latlng.lng, latitude: latlng.lat }
        })
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.detail || "Point-in-Polygon analysis failed.");
      setPointInPolygonResult(result);
      setStatus(`Point-in-Polygon result: ${result.relation.replaceAll("_", " ")}.`);
    } catch (error) {
      console.error("Point-in-Polygon error:", error);
      setPointInPolygonResult(null);
      setStatus(error.message);
    } finally {
      setCheckingPointInPolygon(false);
    }
  }

  function clearPointInPolygon() {
    setPointPickMode(false);
    setPointInPolygonResult(null);
    setStatus("Point-in-Polygon result cleared.");
  }


  function activateNearestFeaturePickMode() {
    setPointPickMode(false);
    setPointInPolygonResult(null);
    setNearestFeatureResult(null);
    setNearestPickMode(true);
    setStatus("Click any location on the map to find its nearest GIS feature.");
  }

  async function findNearestFeature(latlng) {
    if (!nearestPickMode) return;
    setNearestPickMode(false);

    try {
      setFindingNearestFeature(true);
      setStatus("Searching for the nearest sample or uploaded GIS feature...");
      const response = await fetch(`${API}/api/analysis/nearest-feature`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ longitude: latlng.lng, latitude: latlng.lat })
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.detail || "Nearest Feature Analysis failed.");
      setNearestFeatureResult(result);
      if (result.found) {
        setStatus(`Nearest feature: ${result.feature.name || "Unnamed feature"}, ${result.distance_m} metres away.`);
      } else {
        setStatus(result.message || "No GIS features were found.");
      }
    } catch (error) {
      console.error("Nearest Feature Analysis error:", error);
      setNearestFeatureResult(null);
      setStatus(error.message);
    } finally {
      setFindingNearestFeature(false);
    }
  }

  function clearNearestFeature() {
    setNearestPickMode(false);
    setNearestFeatureResult(null);
    setStatus("Nearest Feature Analysis result cleared.");
  }

  async function calculateNetworkRoute() {
    const startLongitude = Number(pointALon);
    const startLatitude = Number(pointALat);
    const endLongitude = Number(pointBLon);
    const endLatitude = Number(pointBLat);

    if (![startLongitude, startLatitude, endLongitude, endLatitude].every(Number.isFinite) ||
        startLongitude < -180 || startLongitude > 180 || endLongitude < -180 || endLongitude > 180 ||
        startLatitude < -90 || startLatitude > 90 || endLatitude < -90 || endLatitude > 90) {
      setStatus("Enter valid coordinates for both route locations.");
      return;
    }
    if (Math.abs(startLongitude - endLongitude) < 1e-9 && Math.abs(startLatitude - endLatitude) < 1e-9) {
      setStatus("Choose two different locations for the road route.");
      return;
    }

    try {
      setCalculatingNetworkRoute(true);
      setNetworkRoute(null);
      setSelectedNetworkRouteIndex(0);
      setStatus("Calculating available driving routes on the road network...");
      const response = await fetch(`${API}/api/analysis/network-route`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          start_longitude: startLongitude,
          start_latitude: startLatitude,
          end_longitude: endLongitude,
          end_latitude: endLatitude
        })
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.detail || "Network Analysis failed.");
      setNetworkRoute(result);
      setSelectedNetworkRouteIndex(0);
      setStatus(`${result.route_count || 1} driving route option(s) found. Select a route to compare it on the map.`);
    } catch (error) {
      console.error("Network Analysis error:", error);
      setNetworkRoute(null);
      setStatus(error.message || "Could not calculate the road route.");
    } finally {
      setCalculatingNetworkRoute(false);
    }
  }

  function clearNetworkRoute() {
    setNetworkRoute(null);
    setSelectedNetworkRouteIndex(0);
    setStatus("Network route cleared.");
  }

  // Export the currently selected road route as a standard GeoJSON file.
  function exportSelectedNetworkRoute() {
    const sourceFeatures = selectedNetworkRoute?.geojson?.features;
    if (!Array.isArray(sourceFeatures) || sourceFeatures.length === 0) {
      setStatus("Calculate a driving route before exporting it.");
      return;
    }

    const exportedGeoJSON = {
      type: "FeatureCollection",
      name: `Web_GIS_Driving_Route_${selectedNetworkRoute.route_number || selectedNetworkRouteIndex + 1}`,
      metadata: {
        analysis: "Network Analysis - Driving Route",
        route_number: selectedNetworkRoute.route_number || selectedNetworkRouteIndex + 1,
        distance_m: selectedNetworkRoute.distance_m,
        distance_km: selectedNetworkRoute.distance_km,
        estimated_driving_time_minutes: selectedNetworkRoute.duration_minutes,
        routing_source: selectedNetworkRoute.source,
        profile: "driving",
        start: selectedNetworkRoute.start,
        end: selectedNetworkRoute.end,
        exported_at: new Date().toISOString()
      },
      features: sourceFeatures.map((feature) => ({
        ...feature,
        properties: {
          ...(feature.properties || {}),
          analysis: "Network Analysis - Driving Route",
          route_number: selectedNetworkRoute.route_number || selectedNetworkRouteIndex + 1,
          distance_m: selectedNetworkRoute.distance_m,
          distance_km: selectedNetworkRoute.distance_km,
          duration_s: selectedNetworkRoute.duration_s,
          duration_minutes: selectedNetworkRoute.duration_minutes,
          routing_source: selectedNetworkRoute.source
        }
      }))
    };

    const fileBlob = new Blob([JSON.stringify(exportedGeoJSON, null, 2)], {
      type: "application/geo+json;charset=utf-8"
    });
    const downloadUrl = URL.createObjectURL(fileBlob);
    const link = document.createElement("a");
    link.href = downloadUrl;
    link.download = `web-gis-driving-route-${selectedNetworkRoute.route_number || selectedNetworkRouteIndex + 1}.geojson`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(downloadUrl);
    setStatus(`Route ${selectedNetworkRoute.route_number || selectedNetworkRouteIndex + 1} exported as GeoJSON.`);
  }

  async function runSpatialQuery() {
    const lon = Number(queryLongitude);
    const lat = Number(queryLatitude);
    const radius = Number(queryRadius);

    if (!Number.isFinite(lon) || !Number.isFinite(lat) ||
        lon < -180 || lon > 180 || lat < -90 || lat > 90 ||
        !Number.isFinite(radius) || radius <= 0 || radius > 100000) {
      setStatus("Enter valid coordinates and a radius between 1 and 100000 metres.");
      return;
    }

    try {
      setRunningSpatialQuery(true);
      setStatus("Searching for nearby GIS features...");
      const response = await fetch(`${API}/api/analysis/spatial-query`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          longitude: lon,
          latitude: lat,
          radius_m: radius
        })
      });
      const result = await response.json();

      if (!response.ok) {
        throw new Error(result.detail || "Spatial query failed.");
      }

      setSpatialQueryData(result.geojson);
      setSpatialQueryCount(result.feature_count);
      setStatus(`Spatial query completed: ${result.feature_count} feature(s) found within ${radius} metres.`);
    } catch (error) {
      console.error("Spatial query error:", error);
      setSpatialQueryData(null);
      setSpatialQueryCount(null);
      setStatus(error.message);
    } finally {
      setRunningSpatialQuery(false);
    }
  }

  function clearSpatialQuery() {
    setSpatialQueryData(null);
    setSpatialQueryCount(null);
    setStatus("Spatial query results cleared.");
  }

  async function searchPlace(placeQuery, point) {
    if (placeQuery.trim().length < 3) {
      alert("Please enter at least 3 characters to search.");
      return;
    }

    const isPointA = point === "A";

    if (isPointA) {
      setSearchingA(true);
      setResultsA([]);
    } else {
      setSearchingB(true);
      setResultsB([]);
    }

    try {
      const response = await fetch(
        `${API}/api/geocode?q=${encodeURIComponent(placeQuery.trim())}`
      );

      const result = await response.json();

      if (!response.ok) {
        throw new Error(
          result.detail || "Place search failed."
        );
      }

      if (!Array.isArray(result.results)) {
        throw new Error("Invalid place search response.");
      }

      if (isPointA) {
        setResultsA(result.results);
      } else {
        setResultsB(result.results);
      }

      if (result.results.length === 0) {
        setStatus("No matching places found.");
      } else {
        setStatus(
          `${result.results.length} place results found.`
        );
      }
    } catch (error) {
      console.error("Place search error:", error);
      setStatus(error.message);
      alert("Place Search Error: " + error.message);
    } finally {
      if (isPointA) {
        setSearchingA(false);
      } else {
        setSearchingB(false);
      }
    }
  }

  // Calculate distance using the supplied coordinates.
  async function calculateDistance(updatedCoordinates = {}) {
    const lonA = Number(
      updatedCoordinates.pointALon ?? pointALon
    );

    const latA = Number(
      updatedCoordinates.pointALat ?? pointALat
    );

    const lonB = Number(
      updatedCoordinates.pointBLon ?? pointBLon
    );

    const latB = Number(
      updatedCoordinates.pointBLat ?? pointBLat
    );

    if (
      ![lonA, latA, lonB, latB].every(Number.isFinite) ||
      lonA < -180 ||
      lonA > 180 ||
      lonB < -180 ||
      lonB > 180 ||
      latA < -90 ||
      latA > 90 ||
      latB < -90 ||
      latB > 90
    ) {
      setDistanceData(null);
      setDistanceResult(null);
      setStatus("Please enter valid coordinates.");
      return;
    }

    if (lonA === lonB && latA === latB) {
      distanceRequestId.current += 1;
      setDistanceData(null);
      setDistanceResult(null);
      setCalculatingDistance(false);
      setStatus("Point A and Point B are at the same location.");
      return;
    }

    const requestId = ++distanceRequestId.current;

    try {
      setCalculatingDistance(true);
      setDistanceData(null);
      setDistanceResult(null);
      setStatus("Calculating distance...");

      console.log("DISTANCE REQUEST:", {
        point_a: {
          longitude: lonA,
          latitude: latA
        },
        point_b: {
          longitude: lonB,
          latitude: latB
        }
      });

      const response = await fetch(
        `${API}/api/analysis/distance`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json"
          },
          body: JSON.stringify({
            point_a: {
              longitude: lonA,
              latitude: latA
            },
            point_b: {
              longitude: lonB,
              latitude: latB
            }
          })
        }
      );

      const result = await response.json();

      if (!response.ok) {
        throw new Error(
          result.detail || "Distance calculation failed."
        );
      }

      if (
        !result.geojson?.features?.length ||
        result.geojson.features[0].geometry?.type !== "LineString"
      ) {
        throw new Error("Invalid distance result received.");
      }

      // Ignore old responses if a newer request was made.
      if (requestId !== distanceRequestId.current) {
        return;
      }

      setDistanceData(result.geojson);

      setDistanceVersion((version) => version + 1);

      setDistanceResult({
        metres: Number(result.distance_m).toFixed(2),
        kilometres: Number(result.distance_km).toFixed(2)
      });

      setStatus("Distance calculated successfully.");

    } catch (error) {
      if (requestId !== distanceRequestId.current) {
        return;
      }

      console.error("Distance calculation error:", error);

      setDistanceData(null);
      setDistanceResult(null);
      setStatus(error.message);

    } finally {
      if (requestId === distanceRequestId.current) {
        setCalculatingDistance(false);
      }
    }
  }

  // Select a search result.
  function selectPlace(place, point) {
    console.log("SELECT PLACE FUNCTION IS RUNNING");
    const lat = Number(place.latitude);
    const lon = Number(place.longitude);

    if (
      !Number.isFinite(lat) ||
      !Number.isFinite(lon) ||
      lat < -90 ||
      lat > 90 ||
      lon < -180 ||
      lon > 180
    ) {
      alert("Invalid coordinates received from place search.");
      return;
    }

    if (point === "A") {
      setPointALat(String(lat));
      setPointALon(String(lon));
      setPlaceAName(place.name);
      setResultsA([]);
    } else if (point === "B") {
      setPointBLat(String(lat));
      setPointBLon(String(lon));
      setPlaceBName(place.name);
      setResultsB([]);
    } else {
      return;
    }

    setSelectedPlace({
      name: place.name,
      latitude: lat,
      longitude: lon
    });

    // Trigger the distance effect for every selection, including identical coordinates.
    setSelectionRevision((revision) => revision + 1);

    // Invalidate previous distance requests.
    distanceRequestId.current += 1;

    // Remove the old distance result.
    setDistanceData(null);
    setDistanceResult(null);
    setCalculatingDistance(false);

    setStatus(`Selected ${place.name}`);

    console.log("NEW PLACE SELECTED:", {
      point,
      name: place.name,
      latitude: lat,
      longitude: lon
    });
  }

  // Clear distance and invalidate any pending request.
  function clearDistance() {
    distanceRequestId.current += 1;

    setDistanceData(null);
    setDistanceResult(null);
    setCalculatingDistance(false);
    setDistanceVersion((version) => version + 1);

    setStatus("Distance calculation cleared.");
  }

  // AUTOMATIC DISTANCE CALCULATION.
  // This effect runs after React updates the selected coordinates.
  useEffect(() => {
    if (!placeAName || !placeBName) {
      return;
    }

    console.log("AUTOMATIC DISTANCE UPDATE:", {
      placeA: placeAName,
      placeB: placeBName,
      pointA: {
        latitude: pointALat,
        longitude: pointALon
      },
      pointB: {
        latitude: pointBLat,
        longitude: pointBLon
      }
    });

    calculateDistance({
      pointALat,
      pointALon,
      pointBLat,
      pointBLon
    });

  }, [
    placeAName,
    placeBName,
    selectionRevision,
    pointALat,
    pointALon,
    pointBLat,
    pointBLon
  ]);

  // Load initial map data.
  useEffect(() => {
    refreshData();
    loadSuitabilityFields();
  }, []);

 
async function loadSuitabilityFields() {
  try {
    setLoadingSuitabilityFields(true);

    const response = await fetch(
      `${API}/api/analysis/suitability/fields?t=${Date.now()}`,
      {
        method: "GET",
        cache: "no-store",
        headers: {
          "Cache-Control": "no-cache",
          "Pragma": "no-cache"
        }
      }
    );

    const result = await response.json();

    if (!response.ok) {
      throw new Error(
        result.detail || "Could not load suitability fields."
      );
    }

    const fields = Array.isArray(result.numeric_fields)
      ? result.numeric_fields
      : [];

    console.log("Fresh suitability fields:", fields);
    console.log("Polygon feature count:", result.polygon_feature_count);

    setSuitabilityFields(fields);
    setSuitabilityPolygonCount(result.polygon_feature_count || 0);

    setSuitabilityCriteria((current) => {
      const validCriteria = current.filter((item) =>
        fields.some((field) => field.name === item.field)
      );

      if (validCriteria.length > 0) {
        return validCriteria;
      }

      const initialFields = fields.slice(0, Math.min(4, fields.length));

      const defaultWeights =
        initialFields.length === 4 ? [30, 25, 25, 20] :
        initialFields.length === 3 ? [34, 33, 33] :
        initialFields.length === 2 ? [50, 50] : [];

      return initialFields.map((field, index) => ({
        field: field.name,
        direction: /distance|cost|time|risk/i.test(field.name)
          ? "lower"
          : "higher",
        weight: defaultWeights[index] ?? 0
      }));
    });

  } catch (error) {
    console.error("Suitability fields error:", error);
  } finally {
    setLoadingSuitabilityFields(false);
  }
}

  function updateSuitabilityCriterion(index, key, value) {
    setSuitabilityCriteria((current) => current.map((item, itemIndex) =>
      itemIndex === index ? { ...item, [key]: key === "weight" ? Number(value) : value } : item
    ));
  }

  function addSuitabilityCriterion() {
    const used = new Set(suitabilityCriteria.map((item) => item.field));
    const nextField = suitabilityFields.find((field) => !used.has(field.name));
    if (!nextField || suitabilityCriteria.length >= 10) return;
    setSuitabilityCriteria((current) => [...current, {
      field: nextField.name,
      direction: /distance|cost|time|risk/i.test(nextField.name) ? "lower" : "higher",
      weight: 10
    }]);
  }

  function removeSuitabilityCriterion(index) {
    setSuitabilityCriteria((current) => current.filter((_, itemIndex) => itemIndex !== index));
  }

  const suitabilityWeightTotal = suitabilityCriteria.reduce((sum, item) => sum + (Number(item.weight) || 0), 0);

  async function runSuitabilityAnalysis() {
    if (suitabilityCriteria.length < 2) {
      setStatus("Select at least two suitability criteria.");
      return;
    }
    if (Math.abs(suitabilityWeightTotal - 100) > 0.01) {
      setStatus(`Suitability weights must total 100%. Current total: ${suitabilityWeightTotal}%.`);
      return;
    }
    try {
      setRunningSuitability(true);
      setStatus("Calculating site suitability scores...");
      const response = await fetch(`${API}/api/analysis/suitability`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ criteria: suitabilityCriteria })
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.detail || "Suitability analysis failed.");
      setSuitabilityResult(result);
      setStatus(`Suitability analysis completed for ${result.summary?.scored_features ?? 0} areas.`);
    } catch (error) {
      setStatus(error.message);
      alert(`Suitability analysis error: ${error.message}`);
    } finally {
      setRunningSuitability(false);
    }
  }

  useEffect(() => {
    if (!suitabilityResult?.features?.length || !mapRef.current) return;
    const layer = L.geoJSON(suitabilityResult);
    const bounds = layer.getBounds();
    if (bounds.isValid()) {
      mapRef.current.fitBounds(bounds, { padding: [45, 45], maxZoom: 14, animate: true });
    }
  }, [suitabilityResult]);

  function exportSuitabilityGeoJSON() {
    if (!suitabilityResult?.features?.length) return;
    const blob = new Blob([JSON.stringify(suitabilityResult, null, 2)], { type: "application/geo+json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "web-gis-site-suitability.geojson";
    link.click();
    URL.revokeObjectURL(url);
  }

  function exportSuitabilityCSV() {
    const rankings = suitabilityResult?.rankings ?? [];
    if (!rankings.length) return;
    const rows = [["Rank", "Area", "Suitability Score", "Classification"], ...rankings.map((item) => [item.rank, item.name, item.score, item.suitability_class])];
    const csv = rows.map((row) => row.map((value) => `"${String(value ?? "").replace(/"/g, '""')}"`).join(",")).join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "web-gis-site-suitability-ranking.csv";
    link.click();
    URL.revokeObjectURL(url);
  }

  // Keep the GeoJSON object stable while unrelated controls (such as area
  // drawing) update. Rebuilding it on every click makes Leaflet reprocess the
  // complete feature collection and can make drawing feel unresponsive.
  const baseVisibleFeatures = useMemo(() => {
    if (!data) return null;

    return {
      ...data,
      features: data.features.filter((feature) => {
        const source = feature.properties?.source;
        if (source === "sample") return showSample;
        if (source === "uploaded") return showUploaded;
        return false;
      })
    };
  }, [data, showSample, showUploaded]);

  // Export the features currently displayed after layer and attribute filters.
  function exportMapDataCSV() {
    const features = visibleFeatures?.features ?? [];
    if (!features.length) {
      setStatus("There are no visible map features to export.");
      return;
    }

    const propertyKeys = [...new Set(features.flatMap((feature) =>
      Object.keys(feature.properties ?? {})
    ))];
    const headers = ["geometry_type", ...propertyKeys, "coordinates"];
    const escapeCSV = (value) => {
      const text = value === null || value === undefined
        ? ""
        : typeof value === "object" ? JSON.stringify(value) : String(value);
      return `"${text.replace(/"/g, '""')}"`;
    };

    const rows = features.map((feature) => {
      const properties = feature.properties ?? {};
      return [
        feature.geometry?.type ?? "",
        ...propertyKeys.map((key) => properties[key]),
        feature.geometry?.coordinates ?? ""
      ].map(escapeCSV).join(",");
    });
    const csv = [headers.map(escapeCSV).join(","), ...rows].join("\r\n");
    const blob = new Blob(["\uFEFF", csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `web-gis-map-data-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    setStatus(`${features.length} visible map feature(s) exported as CSV.`);
  }

  // Dashboard statistics are calculated from features currently loaded in the map
  // and enabled in Layer Management.
  const dashboardStats = useMemo(() => {
    const features = baseVisibleFeatures?.features ?? [];
    const geometryCounts = { points: 0, lines: 0, polygons: 0, other: 0 };
    const categoryCounts = {};

    features.forEach((feature) => {
      const type = feature.geometry?.type ?? "";
      if (type === "Point" || type === "MultiPoint") geometryCounts.points += 1;
      else if (type === "LineString" || type === "MultiLineString") geometryCounts.lines += 1;
      else if (type === "Polygon" || type === "MultiPolygon") geometryCounts.polygons += 1;
      else geometryCounts.other += 1;

      const category = String(feature.properties?.category ?? "Uncategorized").trim() || "Uncategorized";
      categoryCounts[category] = (categoryCounts[category] ?? 0) + 1;
    });

    return {
      total: features.length,
      sample: features.filter((feature) => feature.properties?.source === "sample").length,
      uploaded: features.filter((feature) => feature.properties?.source === "uploaded").length,
      ...geometryCounts,
      categories: Object.entries(categoryCounts).sort((a, b) => b[1] - a[1]).slice(0, 5)
    };
  }, [baseVisibleFeatures]);

  // Offer filterable attributes found in the currently enabled layers.
  const attributeFilterFields = useMemo(() => {
    const keys = new Set();
    (baseVisibleFeatures?.features ?? []).forEach((feature) => {
      Object.entries(feature.properties ?? {}).forEach(([key, value]) => {
        if (key !== "source" && value !== null && ["string", "number", "boolean"].includes(typeof value)) {
          keys.add(key);
        }
      });
    });
    return [...keys].sort((a, b) => a.localeCompare(b));
  }, [baseVisibleFeatures]);

  const attributeFilterIsNumeric = useMemo(() => {
    if (!attributeFilterField) return false;
    const values = (baseVisibleFeatures?.features ?? [])
      .map((feature) => feature.properties?.[attributeFilterField])
      .filter((value) => value !== null && value !== undefined);
    return values.length > 0 && values.every((value) =>
      typeof value === "number" && Number.isFinite(value)
    );
  }, [baseVisibleFeatures, attributeFilterField]);

  useEffect(() => {
    if (!attributeFilterFields.length) {
      if (attributeFilterField) setAttributeFilterField("");
      return;
    }
    if (!attributeFilterFields.includes(attributeFilterField)) {
      setAttributeFilterField(attributeFilterFields[0]);
    }
  }, [attributeFilterFields, attributeFilterField]);

  // Apply the selected attribute condition to the map's feature collection.
  const visibleFeatures = useMemo(() => {
    if (!baseVisibleFeatures) return null;
    const query = attributeFilterValue.trim();
    if (!attributeFilterEnabled || !attributeFilterField || !query) return baseVisibleFeatures;

    const numericQuery = Number(query);
    return {
      ...baseVisibleFeatures,
      features: baseVisibleFeatures.features.filter((feature) => {
        const rawValue = feature.properties?.[attributeFilterField];
        if (rawValue === null || rawValue === undefined) return false;

        if (attributeFilterIsNumeric) {
          const value = Number(rawValue);
          if (!Number.isFinite(value) || !Number.isFinite(numericQuery)) return false;
          switch (attributeFilterOperator) {
            case "equals": return value === numericQuery;
            case "not-equals": return value !== numericQuery;
            case "greater": return value > numericQuery;
            case "greater-equal": return value >= numericQuery;
            case "less": return value < numericQuery;
            case "less-equal": return value <= numericQuery;
            default: return value === numericQuery;
          }
        }

        const value = String(rawValue).toLowerCase();
        const comparison = query.toLowerCase();
        if (attributeFilterOperator === "equals") return value === comparison;
        if (attributeFilterOperator === "not-equals") return value !== comparison;
        return value.includes(comparison);
      })
    };
  }, [baseVisibleFeatures, attributeFilterEnabled, attributeFilterField, attributeFilterOperator, attributeFilterValue, attributeFilterIsNumeric]);

  // Prepare point locations for the heatmap overlay. Overlapping translucent
  // circles make areas with more nearby points appear more intense.
  const heatmapPoints = useMemo(() => {
    return (visibleFeatures?.features ?? [])
      .filter((feature) =>
        feature.geometry?.type === "Point" &&
        Array.isArray(feature.geometry.coordinates) &&
        feature.geometry.coordinates.length >= 2
      )
      .map((feature, index) => ({
        id: feature.id ?? `${feature.properties?.name ?? "point"}-${index}`,
        longitude: Number(feature.geometry.coordinates[0]),
        latitude: Number(feature.geometry.coordinates[1])
      }))
      .filter((point) =>
        Number.isFinite(point.longitude) &&
        Number.isFinite(point.latitude)
      );
  }, [visibleFeatures]);

  // Assign a stable colour to each category for thematic mapping.
  const thematicPalette = [
    "#2563eb", "#dc2626", "#16a34a", "#9333ea", "#ea580c",
    "#0891b2", "#be185d", "#65a30d", "#4f46e5", "#a16207",
    "#0f766e", "#c026d3"
  ];

  const thematicCategories = useMemo(() => {
    const values = (visibleFeatures?.features ?? [])
      .map((feature) => String(feature.properties?.category ?? "").trim())
      .filter(Boolean);
    return [...new Set(values)].sort((a, b) => a.localeCompare(b));
  }, [visibleFeatures]);

  const thematicColorByCategory = useMemo(() => {
    return Object.fromEntries(
      thematicCategories.map((category, index) => [
        category,
        thematicPalette[index % thematicPalette.length]
      ])
    );
  }, [thematicCategories]);

  const getThematicColor = (feature) => {
    const category = String(feature.properties?.category ?? "").trim();
    return thematicColorByCategory[category] || "#64748b";
  };


  // Choropleth mapping uses numeric attributes on polygon features only.
  // This keeps point layers and non-numeric properties out of regional shading.
  const choroplethPolygonFeatures = useMemo(() => {
    return (visibleFeatures?.features ?? []).filter((feature) =>
      ["Polygon", "MultiPolygon"].includes(feature.geometry?.type)
    );
  }, [visibleFeatures]);

  const choroplethFields = useMemo(() => {
    const keys = new Set();
    choroplethPolygonFeatures.forEach((feature) => {
      Object.entries(feature.properties ?? {}).forEach(([key, value]) => {
        if (typeof value === "number" && Number.isFinite(value)) keys.add(key);
      });
    });
    return [...keys].sort((a, b) => a.localeCompare(b));
  }, [choroplethPolygonFeatures]);

  useEffect(() => {
    if (!choroplethFields.length) {
      if (choroplethField) setChoroplethField("");
      return;
    }
    if (!choroplethFields.includes(choroplethField)) {
      setChoroplethField(choroplethFields[0]);
    }
  }, [choroplethFields, choroplethField]);

  const choroplethClasses = useMemo(() => {
    const palette = ["#eff6ff", "#bfdbfe", "#60a5fa", "#2563eb", "#1e3a8a"];
    const values = choroplethPolygonFeatures
      .map((feature) => Number(feature.properties?.[choroplethField]))
      .filter((value) => Number.isFinite(value))
      .sort((a, b) => a - b);
    if (!values.length || !choroplethField) return [];
    const min = values[0];
    const max = values[values.length - 1];
    if (min === max) {
      return [{ min, max, color: palette[2], label: String(min) }];
    }
    const count = Math.min(5, values.length);
    const breaks = Array.from({ length: count + 1 }, (_, index) =>
      min + ((max - min) * index) / count
    );
    return palette.slice(0, count).map((color, index) => ({
      min: breaks[index],
      max: breaks[index + 1],
      color,
      label: `${breaks[index].toLocaleString(undefined, { maximumFractionDigits: 2 })} – ${breaks[index + 1].toLocaleString(undefined, { maximumFractionDigits: 2 })}`
    }));
  }, [choroplethPolygonFeatures, choroplethField]);

  const getChoroplethColor = (feature) => {
    const value = Number(feature.properties?.[choroplethField]);
    if (!Number.isFinite(value) || !choroplethClasses.length) return "#cbd5e1";
    const matchingClass = choroplethClasses.find((item, index) =>
      value >= item.min && (value < item.max || index === choroplethClasses.length - 1)
    );
    return matchingClass?.color ?? "#cbd5e1";
  };

  const sampleLayer = layers.find(
    (layer) => layer.id === "sample-points"
  );

  const uploadedLayer = layers.find(
    (layer) => layer.id === "uploaded-features"
  );

  const validPointA =
    placeAName &&
    Number.isFinite(Number(pointALat)) &&
    Number.isFinite(Number(pointALon));

  const validPointB =
    placeBName &&
    Number.isFinite(Number(pointBLat)) &&
    Number.isFinite(Number(pointBLon));

  return (
    <main className="app">
      <header className="topbar">
        <div>
          <div className="eyebrow">
            GEOSPATIAL DATA PLATFORM
          </div>

          <h1>Web-Based GIS</h1>
        </div>

        <span className="live">
          ● API-connected demo
        </span>
      </header>

      <section className="workspace">
        <aside className="sidebar">
          <h2>Map Controls</h2>

          <p className="muted">
            Explore geographic locations and manage
            your GIS datasets.
          </p>

          {/* GeoJSON Upload */}
          <div className="upload-section">
            <h3>Upload GeoJSON</h3>

            <p>
              Select a .geojson or .json file to add
              geographic features.
            </p>

            <label className="upload-crs-label" htmlFor="upload-source-crs">
              Coordinate Reference System (CRS)
            </label>
            <select
              id="upload-source-crs"
              className="upload-crs-select"
              value={uploadSourceCrs}
              onChange={(event) => setUploadSourceCrs(event.target.value)}
              disabled={uploading || deleting}
            >
              <option value="EPSG:4326">EPSG:4326 – WGS 84 (longitude/latitude)</option>
              <option value="EPSG:3857">EPSG:3857 – Web Mercator (metres)</option>
            </select>
            <small className="upload-crs-help">
              Standard GeoJSON normally uses EPSG:4326. Choose EPSG:3857 only
              when the file contains Web Mercator coordinates.
            </small>

            <input
              type="file"
              accept=".geojson,.json,application/geo+json,application/json"
              onChange={handleUpload}
              disabled={uploading || deleting}
            />

            {uploading && (
              <p>Uploading your dataset...</p>
            )}
          </div>

          {/* Multi-Criteria Site Suitability Analysis */}
          <div className="suitability-section">
            <div className="suitability-heading-row">
              <h3>Site Suitability Analysis</h3>
              <span className="suitability-tag">MCDA</span>
            </div>
            <p className="muted">
              Rank uploaded polygon areas using weighted numeric attributes. Higher/lower preference is applied independently for each criterion.
            </p>
            <div className="suitability-data-status">
              {loadingSuitabilityFields ? "Checking uploaded polygon attributes..." : `${suitabilityPolygonCount} uploaded polygon features · ${suitabilityFields.length} numeric attributes`}
            </div>
            {suitabilityCriteria.map((criterion, index) => (
              <div className="suitability-criterion" key={`${criterion.field}-${index}`}>
                <label>Criterion {index + 1}</label>
                <select value={criterion.field} onChange={(event) => updateSuitabilityCriterion(index, "field", event.target.value)}>
                  {suitabilityFields.map((field) => (
                    <option key={field.name} value={field.name} disabled={suitabilityCriteria.some((other, otherIndex) => otherIndex !== index && other.field === field.name)}>{field.name}</option>
                  ))}
                </select>
                <div className="suitability-criterion-controls">
                  <select aria-label={`Preference direction for ${criterion.field}`} value={criterion.direction} onChange={(event) => updateSuitabilityCriterion(index, "direction", event.target.value)}>
                    <option value="higher">Higher is better</option>
                    <option value="lower">Lower is better</option>
                  </select>
                  <label className="suitability-weight-input">
                    <span>Weight %</span>
                    <input type="number" min="1" max="100" value={criterion.weight} onChange={(event) => updateSuitabilityCriterion(index, "weight", event.target.value)} />
                  </label>
                  <button type="button" className="suitability-remove-button" onClick={() => removeSuitabilityCriterion(index)} aria-label={`Remove ${criterion.field}`} title="Remove criterion">×</button>
                </div>
              </div>
            ))}
            <div className={`suitability-weight-total ${Math.abs(suitabilityWeightTotal - 100) <= 0.01 ? "is-valid" : "is-invalid"}`}>
              Total weight: <strong>{suitabilityWeightTotal}%</strong> <span>{Math.abs(suitabilityWeightTotal - 100) <= 0.01 ? "✓" : "(must equal 100%)"}</span>
            </div>
            <div className="suitability-actions">
              <button type="button" className="suitability-secondary-button" onClick={addSuitabilityCriterion} disabled={suitabilityCriteria.length >= Math.min(10, suitabilityFields.length) || suitabilityFields.length <= suitabilityCriteria.length}>+ Add criterion</button>
              <button type="button" className="suitability-run-button" onClick={runSuitabilityAnalysis} disabled={runningSuitability || suitabilityFields.length < 2 || suitabilityCriteria.length < 2 || Math.abs(suitabilityWeightTotal - 100) > 0.01}>
                {runningSuitability ? "Analysing..." : "Run Suitability Analysis"}
              </button>
            </div>
            {suitabilityFields.length < 2 && (
              <small className="muted">Upload polygon GeoJSON containing at least two numeric attributes to begin.</small>
            )}
            {suitabilityResult && (
              <div className="suitability-results">
                <strong>Analysis results</strong>
                <div className="suitability-summary-grid">
                  <div><b>{suitabilityResult.summary?.scored_features ?? 0}</b><span>Scored</span></div>
                  <div><b>{suitabilityResult.summary?.incomplete_features ?? 0}</b><span>Incomplete</span></div>
                </div>
                <div className="suitability-legend">
                  <span><i className="suitability-high"/>Highly suitable</span>
                  <span><i className="suitability-medium"/>Moderate</span>
                  <span><i className="suitability-low"/>Less suitable</span>
                </div>
                <div className="suitability-ranking-list">
                  {(suitabilityResult.rankings ?? []).map((item) => (
                    <div className="suitability-ranking-item" key={item.id}>
                      <span className="suitability-rank-number">#{item.rank}</span>
                      <span className="suitability-rank-name">{item.name}<small>{item.suitability_class}</small></span>
                      <strong>{item.score.toFixed(2)}</strong>
                    </div>
                  ))}
                </div>
                <div className="suitability-actions">
                  <button type="button" className="suitability-secondary-button" onClick={exportSuitabilityGeoJSON}>Export GeoJSON</button>
                  <button type="button" className="suitability-secondary-button" onClick={exportSuitabilityCSV}>Export CSV</button>
                </div>
                <small className="muted">Method: {suitabilityResult.summary?.method}. Scores are relative to the uploaded areas and selected criteria.</small>
              </div>
            )}
            <button type="button" className="suitability-refresh-button" onClick={loadSuitabilityFields} disabled={loadingSuitabilityFields}>Refresh available attributes</button>
          </div>

          {/* Layer Management */}
          <div className="layer-section">
            <h3>Layer Management</h3>

            <div className="layer-card">
              <label className="layer-toggle">
                <input
                  type="checkbox"
                  checked={showSample}
                  onChange={(event) =>
                    setShowSample(event.target.checked)
                  }
                />

                <span>
                  <strong>Sample Pune Locations</strong>

                  <small>
                    {sampleLayer?.feature_count ?? 0} features
                  </small>
                </span>
              </label>
            </div>

            <div className="layer-card">
              <label className="layer-toggle">
                <input
                  type="checkbox"
                  checked={showHeatmap}
                  onChange={(event) => setShowHeatmap(event.target.checked)}
                />
                <span>
                  <strong>Heatmap Analysis</strong>
                  <small>{heatmapPoints.length} point features · density overlay</small>
                </span>
              </label>
              <p className="muted">
                Overlapping heat spots highlight areas with more geographic points.
              </p>
            </div>

            <div className="layer-card">
              <label className="layer-toggle">
                <input
                  type="checkbox"
                  checked={showThematic}
                  onChange={(event) => setShowThematic(event.target.checked)}
                />
                <span>
                  <strong>Thematic Mapping</strong>
                  <small>{thematicCategories.length} categories · category-based colours</small>
                </span>
              </label>
              <p className="muted">
                Features are coloured according to their category attribute. Turn this off to restore the original layer colours.
              </p>
              {showThematic && (
                <div className="thematic-legend">
                  {thematicCategories.length > 0 ? thematicCategories.map((category) => (
                    <div className="thematic-legend-item" key={category}>
                      <span
                        className="thematic-legend-swatch"
                        style={{ backgroundColor: thematicColorByCategory[category] }}
                      />
                      <span>{category}</span>
                    </div>
                  )) : (
                    <small className="muted">No category values found in the visible features.</small>
                  )}
                  {(visibleFeatures?.features ?? []).some((feature) => !String(feature.properties?.category ?? "").trim()) && (
                    <div className="thematic-legend-item">
                      <span className="thematic-legend-swatch" style={{ backgroundColor: "#64748b" }} />
                      <span>Uncategorised</span>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Choropleth Mapping */}
            <div className="layer-card choropleth-card">
              <label className="layer-toggle">
                <input
                  type="checkbox"
                  checked={showChoropleth}
                  onChange={(event) => setShowChoropleth(event.target.checked)}
                  disabled={choroplethFields.length === 0}
                />
                <span>
                  <strong>Choropleth Mapping</strong>
                  <small>{choroplethPolygonFeatures.length} polygon features · numeric shading</small>
                </span>
              </label>
              <p className="muted">
                Shade polygon regions according to a numeric attribute, such as population, area, or score.
              </p>
              {choroplethFields.length > 0 ? (
                <>
                  <label className="choropleth-field-label" htmlFor="choropleth-field">Numeric attribute</label>
                  <select
                    id="choropleth-field"
                    value={choroplethField}
                    onChange={(event) => setChoroplethField(event.target.value)}
                  >
                    {choroplethFields.map((field) => (
                      <option key={field} value={field}>{field}</option>
                    ))}
                  </select>
                  {showChoropleth && (
                    <div className="choropleth-legend">
                      <strong>{choroplethField} ranges</strong>
                      {choroplethClasses.map((item, index) => (
                        <div className="choropleth-legend-item" key={`${item.min}-${item.max}-${index}`}>
                          <span className="choropleth-legend-swatch" style={{ backgroundColor: item.color }} />
                          <span>{item.label}</span>
                        </div>
                      ))}
                      <small className="muted">Polygons without a numeric value are shown in grey.</small>
                    </div>
                  )}
                </>
              ) : (
                <small className="muted">Upload a GeoJSON containing Polygon or MultiPolygon features with at least one numeric property to use this layer.</small>
              )}
            </div>

            {/* Attribute Filtering */}
            <div className="layer-card attribute-filter-card">
              <label className="layer-toggle">
                <input
                  type="checkbox"
                  checked={attributeFilterEnabled}
                  onChange={(event) => setAttributeFilterEnabled(event.target.checked)}
                  disabled={attributeFilterFields.length === 0}
                />
                <span>
                  <strong>Attribute Filtering</strong>
                  <small>{visibleFeatures?.features?.length ?? 0} of {baseVisibleFeatures?.features?.length ?? 0} features shown</small>
                </span>
              </label>
              <p className="muted">
                Show only map features that match an attribute value or numeric condition.
              </p>
              {attributeFilterFields.length > 0 ? (
                <div className="attribute-filter-controls">
                  <label htmlFor="attribute-filter-field">Attribute</label>
                  <select
                    id="attribute-filter-field"
                    value={attributeFilterField}
                    onChange={(event) => setAttributeFilterField(event.target.value)}
                  >
                    {attributeFilterFields.map((field) => (
                      <option key={field} value={field}>{field}</option>
                    ))}
                  </select>

                  <label htmlFor="attribute-filter-operator">Condition</label>
                  <select
                    id="attribute-filter-operator"
                    value={attributeFilterOperator}
                    onChange={(event) => setAttributeFilterOperator(event.target.value)}
                  >
                    {!attributeFilterIsNumeric && <option value="contains">Contains</option>}
                    <option value="equals">Equals</option>
                    <option value="not-equals">Does not equal</option>
                    {attributeFilterIsNumeric && (
                      <>
                        <option value="greater">Greater than</option>
                        <option value="greater-equal">Greater than or equal to</option>
                        <option value="less">Less than</option>
                        <option value="less-equal">Less than or equal to</option>
                      </>
                    )}
                  </select>

                  <label htmlFor="attribute-filter-value">Value</label>
                  <input
                    id="attribute-filter-value"
                    type={attributeFilterIsNumeric ? "number" : "text"}
                    step={attributeFilterIsNumeric ? "any" : undefined}
                    value={attributeFilterValue}
                    onChange={(event) => setAttributeFilterValue(event.target.value)}
                    placeholder={attributeFilterIsNumeric ? "Enter a number" : "Enter text"}
                  />
                  <button
                    type="button"
                    className="secondary-action"
                    onClick={() => {
                      setAttributeFilterEnabled(false);
                      setAttributeFilterValue("");
                      setAttributeFilterOperator(attributeFilterIsNumeric ? "greater" : "contains");
                    }}
                  >
                    Clear Filter
                  </button>
                </div>
              ) : (
                <small className="muted">Enable a layer containing feature attributes to configure a filter.</small>
              )}
              {attributeFilterEnabled && attributeFilterValue.trim() && visibleFeatures?.features?.length === 0 && (
                <small className="attribute-filter-empty">No features match this filter. Try another value.</small>
              )}
            </div>

            {/* Map Bookmarks and Saved Views */}
            <div className="bookmark-section">
              <h3>Map Bookmarks &amp; Saved Views</h3>
              <p className="bookmark-note">Save this map's current location and zoom level, then return to it anytime.</p>
              <div className="bookmark-save-row">
                <input
                  type="text"
                  value={bookmarkName}
                  onChange={(event) => setBookmarkName(event.target.value)}
                  onKeyDown={(event) => { if (event.key === "Enter") saveMapBookmark(); }}
                  placeholder="Enter bookmark name"
                  aria-label="Bookmark name"
                  maxLength={60}
                />
                <button type="button" onClick={saveMapBookmark} className="bookmark-save-button">Save View</button>
              </div>
              {mapBookmarks.length > 0 ? (
                <div className="bookmark-list">
                  {mapBookmarks.map((bookmark) => (
                    <div className="bookmark-item" key={bookmark.id}>
                      <button type="button" className="bookmark-open-button" onClick={() => openMapBookmark(bookmark)}>
                        <strong>{bookmark.name}</strong>
                        <span>Lat {bookmark.latitude.toFixed(4)}, Lon {bookmark.longitude.toFixed(4)} · Zoom {bookmark.zoom}</span>
                      </button>
                      <button
                        type="button"
                        className="bookmark-delete-button"
                        onClick={() => deleteMapBookmark(bookmark.id)}
                        aria-label={`Delete ${bookmark.name}`}
                        title="Delete bookmark"
                      >
                        &times;
                      </button>
                    </div>
                  ))}
                </div>
              ) : (
                <small className="bookmark-empty">No saved views yet. Move or zoom the map, enter a name, and select Save View.</small>
              )}
            </div>

            {/* GIS Dashboard and Statistics */}
            <div className="dashboard-section">
              <h3>GIS Dashboard &amp; Statistics</h3>
              <p className="dashboard-note">
                Summary of geographic features currently loaded in the map and enabled layers.
              </p>
              <button
                type="button"
                className="dashboard-export-button"
                onClick={exportMapDataCSV}
                disabled={!visibleFeatures?.features?.length}
              >
                Export Visible Map Data (CSV)
              </button>
              <div className="dashboard-stat-grid">
                <div className="dashboard-stat-card dashboard-stat-total">
                  <span>Total Features</span>
                  <strong>{dashboardStats.total}</strong>
                </div>
                <div className="dashboard-stat-card">
                  <span>Sample Features</span>
                  <strong>{dashboardStats.sample}</strong>
                </div>
                <div className="dashboard-stat-card">
                  <span>Uploaded Features</span>
                  <strong>{dashboardStats.uploaded}</strong>
                </div>
                <div className="dashboard-stat-card">
                  <span>Points</span>
                  <strong>{dashboardStats.points}</strong>
                </div>
                <div className="dashboard-stat-card">
                  <span>Lines</span>
                  <strong>{dashboardStats.lines}</strong>
                </div>
                <div className="dashboard-stat-card">
                  <span>Polygons</span>
                  <strong>{dashboardStats.polygons}</strong>
                </div>
              </div>
              <div className="dashboard-category-list">
                <strong>Features by Category</strong>
                {dashboardStats.categories.length ? dashboardStats.categories.map(([category, count]) => (
                  <div className="dashboard-category-row" key={category}>
                    <span title={category}>{category}</span>
                    <strong>{count}</strong>
                  </div>
                )) : (
                  <small className="muted">No category information is available in the enabled layers.</small>
                )}
              </div>
            </div>

            {/* Buffer Analysis */}
            <div className="buffer-section">
              <h3>Spatial Analysis</h3>

              <div className="buffer-card">
                <h4>Buffer Analysis</h4>

                <p>
                  Generate a buffer zone around a geographic point.
                </p>

                <label>Longitude</label>

                <input
                  type="number"
                  step="any"
                  value={longitude}
                  onChange={(event) =>
                    setLongitude(event.target.value)
                  }
                  disabled={generatingBuffer}
                />

                <label>Latitude</label>

                <input
                  type="number"
                  step="any"
                  value={latitude}
                  onChange={(event) =>
                    setLatitude(event.target.value)
                  }
                  disabled={generatingBuffer}
                />

                <label>Buffer Distance (metres)</label>

                <input
                  type="number"
                  min="1"
                  max="100000"
                  value={distance}
                  onChange={(event) =>
                    setDistance(event.target.value)
                  }
                  disabled={generatingBuffer}
                />

                <button
                  onClick={generateBuffer}
                  disabled={generatingBuffer || uploading || deleting}
                >
                  {generatingBuffer
                    ? "Generating..."
                    : "Generate Buffer"}
                </button>

                <button
                  onClick={exportBufferGeoJSON}
                  disabled={!bufferData || generatingBuffer}
                >
                  Download Buffer as GeoJSON
                </button>

                <button
                  className="clear-buffer"
                  onClick={clearBuffer}
                  disabled={!bufferData || generatingBuffer}
                >
                  Clear Buffer
                </button>

                {bufferData && (
                  <p className="buffer-success">
                    Buffer generated successfully: {distance} metres.
                  </p>
                )}
              </div>
            </div>

            {/* Area Calculation */}
            <div className="analysis-extra-section">
              <div className="buffer-card">
                <h4>Area Calculation</h4>
                <p>Draw a polygon on the map to calculate its geographic area.</p>
                <p className="analysis-help">
                  Click Start Drawing, add at least three map points, then calculate.
                  The final edge closes automatically.
                </p>
                <div className="analysis-button-row">
                  <button type="button" onClick={startAreaDrawing} disabled={calculatingArea || areaDrawing}>
                    {areaDrawing ? "Drawing..." : "Start Drawing"}
                  </button>
                  <button type="button" onClick={calculateArea} disabled={areaPoints.length < 3 || calculatingArea}>
                    {calculatingArea ? "Calculating..." : "Calculate Area"}
                  </button>
                  <button type="button" className="clear-analysis" onClick={clearAreaDrawing}>
                    Clear
                  </button>
                </div>
                <p className="analysis-help">Points added: {areaPoints.length}</p>
                {areaResult && (
                  <div className="analysis-result">
                    <strong>Measured Area</strong>
                    <p>{areaResult.squareMetres} m²</p>
                    <p>{areaResult.hectares} hectares</p>
                    <p>{areaResult.squareKilometres} km²</p>
                    <button
                      type="button"
                      onClick={exportAreaGeoJSON}
                      disabled={!areaData?.features?.length}
                    >
                      Download Area as GeoJSON
                    </button>
                    <p className="analysis-help">
                      Save the drawn polygon and its area measurements as a GeoJSON file.
                      You can open it in QGIS, ArcGIS, or another GIS application.
                      Downloading is optional; your result remains visible on this map.
                    </p>
                  </div>
                )}
              </div>
            </div>

            {/* Polygon Intersection Analysis */}
            <div className="analysis-extra-section">
              <div className="buffer-card">
                <h4>Polygon Intersection Analysis</h4>
                <p>Find sample and uploaded GIS features that touch or lie inside your drawn polygon.</p>
                <p className="analysis-help">First draw a polygon using Area Calculation. Then run this query to highlight intersecting features on the map.</p>
                <div className="analysis-button-row">
                  <button type="button" onClick={runIntersectionQuery} disabled={areaPoints.length < 3 || runningIntersection || areaDrawing}>
                    {runningIntersection ? "Finding Intersections..." : "Find Intersecting Features"}
                  </button>
                  <button type="button" className="clear-analysis" onClick={clearIntersectionQuery} disabled={!intersectionData}>
                    Clear Results
                  </button>
                </div>
                {intersectionCount !== null && (
                  <div className="analysis-result">
                    <strong>Intersection Result</strong>
                    <p>{intersectionCount} intersecting feature(s) found.</p>
                    {intersectionCount > 0 && (
                      <ul>
                        {intersectionData.features.map((feature, index) => (
                          <li key={`${feature.properties?.source || "feature"}-${feature.id ?? index}`}>
                            <strong>{feature.properties?.name || "Unnamed feature"}</strong> — {feature.properties?.category || "Uncategorised"} ({feature.properties?.source || "unknown"})
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}
              </div>
            </div>

            {/* Point-in-Polygon Analysis */}
            <div className="analysis-extra-section">
              <div className="buffer-card">
                <h4>Point-in-Polygon Analysis</h4>
                <p>Check whether a selected map location is inside, outside, or on the boundary of your drawn polygon.</p>
                <p className="analysis-help">First draw a polygon using Area Calculation. Then select a point on the map.</p>
                <div className="analysis-button-row">
                  <button type="button" onClick={activatePointPickMode} disabled={areaPoints.length < 3 || areaDrawing || pointPickMode || checkingPointInPolygon}>
                    {pointPickMode ? "Click a Point on the Map..." : checkingPointInPolygon ? "Checking Point..." : "Select Point on Map"}
                  </button>
                  <button type="button" className="clear-analysis" onClick={clearPointInPolygon} disabled={!pointInPolygonResult && !pointPickMode}>
                    Clear Result
                  </button>
                </div>
                {pointPickMode && <p className="analysis-help">Map selection is active. Click once on the map to test that location.</p>}
                {pointInPolygonResult && (
                  <div className="analysis-result">
                    <strong>Point-in-Polygon Result</strong>
                    <p><strong>Relationship:</strong> {pointInPolygonResult.relation.replaceAll("_", " ").toUpperCase()}</p>
                    <p><strong>Longitude:</strong> {Number(pointInPolygonResult.point.longitude).toFixed(6)}</p>
                    <p><strong>Latitude:</strong> {Number(pointInPolygonResult.point.latitude).toFixed(6)}</p>
                    <p>{pointInPolygonResult.message}</p>
                  </div>
                )}
              </div>
            </div>

            {/* Nearest Feature Analysis */}
            <div className="analysis-extra-section">
              <div className="buffer-card">
                <h4>Nearest Feature Analysis</h4>
                <p>Find the closest feature from your sample and uploaded GIS layers to any location you select on the map.</p>
                <p className="analysis-help">Click Select Location, then click once anywhere on the map. A marker will show your selected location and the nearest feature will be highlighted.</p>
                <div className="analysis-button-row">
                  <button type="button" onClick={activateNearestFeaturePickMode} disabled={nearestPickMode || findingNearestFeature}>
                    {nearestPickMode ? "Click a Location on the Map..." : findingNearestFeature ? "Searching..." : "Select Location on Map"}
                  </button>
                  <button type="button" className="clear-analysis" onClick={clearNearestFeature} disabled={!nearestFeatureResult && !nearestPickMode}>
                    Clear Result
                  </button>
                </div>
                {nearestPickMode && <p className="analysis-help">Selection is active. Click a location on the map to continue.</p>}
                {nearestFeatureResult && (
                  <div className="analysis-result">
                    <strong>Nearest Feature Result</strong>
                    {nearestFeatureResult.found ? (
                      <>
                        <p><strong>Name:</strong> {nearestFeatureResult.feature.name || "Unnamed feature"}</p>
                        <p><strong>Category:</strong> {nearestFeatureResult.feature.category || "N/A"}</p>
                        <p><strong>Source:</strong> {nearestFeatureResult.feature.source}</p>
                        <p><strong>Distance:</strong> {Number(nearestFeatureResult.distance_m).toLocaleString()} metres ({(Number(nearestFeatureResult.distance_m) / 1000).toFixed(3)} km)</p>
                        <p>{nearestFeatureResult.message}</p>
                      </>
                    ) : (
                      <p>{nearestFeatureResult.message}</p>
                    )}
                  </div>
                )}
              </div>
            </div>

            {/* Network Analysis - OpenStreetMap driving route */}
            <div className="analysis-extra-section">
              <div className="buffer-card">
                <h4>Network Analysis – Driving Route</h4>
                <p>Calculate the fastest road route between Point A and Point B using OpenStreetMap road data.</p>
                <p className="analysis-help">Search for Point A and Point B in the Distance Calculation section below, or enter their coordinates manually. This tool follows roads rather than drawing a straight line.</p>
                <div className="analysis-button-row">
                  <button type="button" onClick={calculateNetworkRoute} disabled={calculatingNetworkRoute || uploading || deleting}>
                    {calculatingNetworkRoute ? "Calculating Route..." : "Find Driving Route"}
                  </button>
                  <button type="button" className="clear-analysis" onClick={clearNetworkRoute} disabled={!networkRoute || calculatingNetworkRoute}>Clear Route</button>
                </div>
                {calculatingNetworkRoute && <p className="analysis-help">Connecting to the road-routing service...</p>}
                {networkRoute && selectedNetworkRoute && (
                  <div className="analysis-result">
                    <strong>Driving Route Comparison</strong>
                    <p>
                      {(networkRoute.routes || [networkRoute]).length > 1
                        ? `${(networkRoute.routes || [networkRoute]).length} route options returned. Choose an option to display it on the map.`
                        : "Only one route option was returned for this journey. There is no alternative route to switch to."}
                    </p>
                    {(networkRoute.routes || [networkRoute]).length > 1 ? (
                      <div className="analysis-button-row route-option-list" style={{ flexWrap: "wrap", marginTop: "10px" }}>
                        {(networkRoute.routes || [networkRoute]).map((route, index) => (
                          <button
                            key={`route-option-${route.route_number || index + 1}`}
                            type="button"
                            className={selectedNetworkRouteIndex === index ? "route-option-active" : "clear-analysis"}
                            aria-pressed={selectedNetworkRouteIndex === index}
                            onClick={() => setSelectedNetworkRouteIndex(index)}
                          >
                            {selectedNetworkRouteIndex === index ? "✓ " : ""}Route {index + 1}{index === shortestNetworkRouteIndex ? " · Shortest" : ""}
                          </button>
                        ))}
                      </div>
                    ) : (
                      <div className="route-single-option" aria-live="polite">
                        <strong>✓ Route 1 · Shortest · Selected</strong>
                        <span>This is the only route currently available from the routing service.</span>
                      </div>
                    )}
                    <p><strong>Selected option:</strong> Route {selectedNetworkRoute.route_number || selectedNetworkRouteIndex + 1}</p>
                    <p><strong>Road distance:</strong> {selectedNetworkRoute.distance_km} km ({Number(selectedNetworkRoute.distance_m).toLocaleString()} m)</p>
                    <p><strong>Estimated driving time:</strong> {selectedNetworkRoute.duration_minutes} minutes</p>
                    <p><strong>Routing source:</strong> {selectedNetworkRoute.source}</p>
                    <div className="analysis-comparison" style={{ marginTop: "12px" }}>
                      <strong>Route comparison</strong>
                      {(networkRoute.routes || [networkRoute]).map((route, index) => (
                        <p key={`route-summary-${route.route_number || index + 1}`}>
                          <strong>Route {index + 1}{index === shortestNetworkRouteIndex ? " (shortest)" : ""}:</strong>{" "}
                          {route.distance_km} km · {route.duration_minutes} min
                        </p>
                      ))}
                    </div>
                    <button
                      type="button"
                      className="export-route-button"
                      onClick={exportSelectedNetworkRoute}
                      disabled={!selectedNetworkRoute?.geojson?.features?.length}
                    >
                      Download Selected Route as GeoJSON
                    </button>
                    {selectedNetworkRoute.steps?.length > 0 && (
                      <details>
                        <summary>View turn-by-turn directions ({selectedNetworkRoute.steps.length} steps)</summary>
                        <ol>
                          {selectedNetworkRoute.steps.map((step, index) => (
                            <li key={`${step.road}-${index}`}>
                              <strong>{step.instruction}</strong> on {step.road} — {step.distance_m >= 1000 ? `${(step.distance_m / 1000).toFixed(2)} km` : `${Math.round(step.distance_m)} m`}
                            </li>
                          ))}
                        </ol>
                      </details>
                    )}
                    <p className="analysis-help">The shortest label compares road distance. Estimated travel time is based on the routing profile and does not include live traffic. Alternative availability depends on the routing service and road network.</p>
                  </div>
                )}
              </div>
            </div>

            {/* Spatial Query */}
            <div className="analysis-extra-section">
              <div className="buffer-card">
                <h4>Nearby Feature Spatial Query</h4>
                <p>Find sample and uploaded GIS features within a radius.</p>
                <label>Center Longitude</label>
                <input type="number" step="any" value={queryLongitude} onChange={(event) => setQueryLongitude(event.target.value)} />
                <label>Center Latitude</label>
                <input type="number" step="any" value={queryLatitude} onChange={(event) => setQueryLatitude(event.target.value)} />
                <label>Search Radius (metres)</label>
                <input type="number" min="1" max="100000" value={queryRadius} onChange={(event) => setQueryRadius(event.target.value)} />
                <button type="button" onClick={runSpatialQuery} disabled={runningSpatialQuery || uploading || deleting}>
                  {runningSpatialQuery ? "Searching..." : "Find Nearby Features"}
                </button>
                <button type="button" className="clear-analysis" onClick={clearSpatialQuery} disabled={!spatialQueryData}>
                  Clear Query Results
                </button>
                {spatialQueryCount !== null && (
                  <div className="analysis-result">
                    <strong>Query Result</strong>
                    <p>{spatialQueryCount} feature(s) found within {queryRadius} metres.</p>
                  </div>
                )}
              </div>
            </div>

            {/* Distance Calculation and Place Search */}
            <div className="distance-section">
              <h3>Distance Calculation</h3>

              <div className="distance-card">
                <h4>Calculate Distance Between Two Places</h4>

                <p>
                  Search for places by name or enter coordinates manually.
                </p>

                {/* Point A */}
                <strong>Point A</strong>

                <div className="place-search">
                  <label>Search Place A</label>

                  <input
                    type="text"
                    placeholder="e.g. Shaniwar Wada, Pune"
                    value={searchA}
                    onChange={(event) =>
                      setSearchA(event.target.value)
                    }
                  />

                  <button
                    type="button"
                    onClick={() => searchPlace(searchA, "A")}
                    disabled={searchingA || uploading || deleting}
                  >
                    {searchingA
                      ? "Searching..."
                      : "Search Point A"}
                  </button>

                  {resultsA.length > 0 && (
                    <div className="search-results">
                      <strong>Search Results</strong>

                      {resultsA.map((place, index) => (
                        <button
                          type="button"
                          className="place-result"
                          key={`${place.name}-${place.latitude}-${place.longitude}-${index}`}
                          onClick={() => selectPlace(place, "A")}
                        >
                          <span>{place.name}</span>

                          <small>
                            {Number(place.latitude).toFixed(5)},{" "}
                            {Number(place.longitude).toFixed(5)}
                          </small>
                        </button>
                      ))}
                    </div>
                  )}

                  {placeAName && (
                    <p className="selected-place">
                      Selected: {placeAName}
                    </p>
                  )}
                </div>

                <label>Longitude A</label>

                <input
                  type="number"
                  step="any"
                  value={pointALon}
                  onChange={(event) =>
                    setPointALon(event.target.value)
                  }
                />

                <label>Latitude A</label>

                <input
                  type="number"
                  step="any"
                  value={pointALat}
                  onChange={(event) =>
                    setPointALat(event.target.value)
                  }
                />

                <div className="point-divider"></div>

                {/* Point B */}
                <strong>Point B</strong>

                <div className="place-search">
                  <label>Search Place B</label>

                  <input
                    type="text"
                    placeholder="e.g. Aga Khan Palace, Pune"
                    value={searchB}
                    onChange={(event) =>
                      setSearchB(event.target.value)
                    }
                  />

                  <button
                    type="button"
                    onClick={() => searchPlace(searchB, "B")}
                    disabled={searchingB || uploading || deleting}
                  >
                    {searchingB
                      ? "Searching..."
                      : "Search Point B"}
                  </button>

                  {resultsB.length > 0 && (
                    <div className="search-results">
                      <strong>Search Results</strong>

                      {resultsB.map((place, index) => (
                        <button
                          type="button"
                          className="place-result"
                          key={`${place.name}-${place.latitude}-${place.longitude}-${index}`}
                          onClick={() => selectPlace(place, "B")}
                        >
                          <span>{place.name}</span>

                          <small>
                            {Number(place.latitude).toFixed(5)},{" "}
                            {Number(place.longitude).toFixed(5)}
                          </small>
                        </button>
                      ))}
                    </div>
                  )}

                  {placeBName && (
                    <p className="selected-place">
                      Selected: {placeBName}
                    </p>
                  )}
                </div>

                <label>Longitude B</label>

                <input
                  type="number"
                  step="any"
                  value={pointBLon}
                  onChange={(event) =>
                    setPointBLon(event.target.value)
                  }
                />

                <label>Latitude B</label>

                <input
                  type="number"
                  step="any"
                  value={pointBLat}
                  onChange={(event) =>
                    setPointBLat(event.target.value)
                  }
                />

                <button
                  type="button"
                  onClick={() => calculateDistance()}
                  disabled={calculatingDistance || uploading || deleting}
                >
                  {calculatingDistance
                    ? "Calculating..."
                    : "Calculate Distance"}
                </button>

                <button
                  type="button"
                  className="clear-distance"
                  onClick={clearDistance}
                  disabled={!distanceData || calculatingDistance}
                >
                  Clear Distance
                </button>

                {calculatingDistance && (
                  <p>Calculating the latest distance...</p>
                )}

                {distanceResult && (
                  <div className="distance-result">
                    <strong>Calculation Result</strong>

                    <p>{distanceResult.metres} metres</p>
                    <p>{distanceResult.kilometres} kilometres</p>
                  </div>
                )}
              </div>
            </div>

            {/* Uploaded Layer */}
            <div className="layer-card">
              <label className="layer-toggle">
                <input
                  type="checkbox"
                  checked={showUploaded}
                  onChange={(event) =>
                    setShowUploaded(event.target.checked)
                  }
                />

                <span>
                  <strong>Uploaded GeoJSON</strong>

                  <small>
                    {uploadedLayer?.feature_count ?? 0} features
                  </small>
                </span>
              </label>

              <button
                className="remove-layer"
                onClick={removeUploadedLayer}
                disabled={
                  deleting ||
                  uploading ||
                  !uploadedLayer ||
                  uploadedLayer.feature_count === 0
                }
              >
                {deleting
                  ? "Removing..."
                  : "Remove uploaded data"}
              </button>
            </div>
          </div>

          <button
            onClick={refreshData}
            disabled={uploading || deleting}
          >
            Refresh Map and Layers
          </button>

          <div className="status">
            <strong>Application Status</strong>
            <p>{status}</p>
          </div>

          <div className="hint">
            <strong>How to use</strong>

            <p>
              Toggle individual layers to show or hide geographic data.
              Upload GeoJSON files to add your own datasets.
            </p>
          </div>

          <div className="tech">
            React · Leaflet · FastAPI · PostGIS
          </div>
        </aside>

        {/* Map */}
        <section className="map-panel">
          <div className="map-export-toolbar">
            <div>
              <strong>Map Export</strong>
              <span>Print the current map or save it as a PDF.</span>
            </div>
            <button type="button" className="map-print-button" onClick={() => window.print()}>
              Print / Save as PDF
            </button>
          </div>
          <MapContainer
            center={[18.5204, 73.8567]}
            zoom={12}
            scrollWheelZoom={true}
            className="map"
          >
            <MapInstanceCapture mapRef={mapRef} />
            <TileLayer
              attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
              url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
            />

            <MapEvents
              onBoundsChange={(bbox) => loadFeatures(bbox)}
            />
            <AreaDrawHandler drawing={areaDrawing} onAddPoint={addAreaPoint} />
            <PointInPolygonClickHandler active={pointPickMode} onSelectPoint={checkPointInPolygon} />
            <NearestFeatureClickHandler active={nearestPickMode} onSelectPoint={findNearestFeature} />

            <MapController selectedPlace={selectedPlace} />

            <DistanceMapController distanceData={distanceData} />
            <RouteMapController routeData={selectedNetworkRoute} />

            {/* Point A marker */}
            {validPointA && (
              <Marker
                position={[
                  Number(pointALat),
                  Number(pointALon)
                ]}
              >
                <Popup>
                  <strong>Point A</strong>
                  <br />
                  {placeAName}
                  <br />
                  Latitude: {pointALat}
                  <br />
                  Longitude: {pointALon}
                </Popup>
              </Marker>
            )}

            {/* Point B marker */}
            {validPointB && (
              <Marker
                position={[
                  Number(pointBLat),
                  Number(pointBLon)
                ]}
              >
                <Popup>
                  <strong>Point B</strong>
                  <br />
                  {placeBName}
                  <br />
                  Latitude: {pointBLat}
                  <br />
                  Longitude: {pointBLon}
                </Popup>
              </Marker>
            )}

            {/* Heatmap overlay: translucent circles build up in dense areas. */}
            {showHeatmap && heatmapPoints.map((point) => (
              <CircleMarker
                key={`heat-${point.id}`}
                center={[point.latitude, point.longitude]}
                radius={22}
                pathOptions={{
                  stroke: false,
                  fillColor: "#ef4444",
                  fillOpacity: 0.18
                }}
                interactive={false}
              />
            ))}

            {/* Existing geographic features */}
            {visibleFeatures && (
              <GeoJSON
                data={visibleFeatures}
                pointToLayer={(feature, latlng) =>
                  L.circleMarker(latlng, {
                    radius: 8,
                    color: showThematic
                      ? getThematicColor(feature)
                      : feature.properties?.source === "uploaded"
                        ? "#15803d"
                        : "#155eef",
                    fillColor: showThematic
                      ? getThematicColor(feature)
                      : feature.properties?.source === "uploaded"
                        ? "#4ade80"
                        : "#528bff",
                    fillOpacity: 0.9,
                    weight: 2
                  })
                }
                onEachFeature={(feature, layer) => {
                  const properties = feature.properties || {};

                  const content = document.createElement("div");
                  const title = document.createElement("strong");

                  title.textContent =
                    properties.name || "Unnamed";

                  const category = document.createElement("p");
                  category.textContent =
                    `Category: ${properties.category || "N/A"}`;

                  const source = document.createElement("p");
                  source.textContent =
                    `Layer: ${properties.source || "Unknown"}`;

                  content.append(title, category, source);

                  layer.bindPopup(content);
                }}
                style={(feature) => {
                  const isPolygon = ["Polygon", "MultiPolygon"].includes(feature.geometry?.type);
                  const choroplethActive = showChoropleth && isPolygon && choroplethField;
                  const featureColor = choroplethActive
                    ? getChoroplethColor(feature)
                    : showThematic
                      ? getThematicColor(feature)
                      : "#155eef";
                  return {
                    color: featureColor,
                    weight: 3,
                    fillColor: choroplethActive
                      ? featureColor
                      : showThematic
                        ? featureColor
                        : "#528bff",
                    fillOpacity: choroplethActive ? 0.72 : 0.3
                  };
                }}
              />
            )}

            {/* Site suitability result overlay is drawn above the source polygons. */}
            {suitabilityResult?.features?.length > 0 && (
              <GeoJSON
                key={`suitability-${suitabilityResult.features.length}-${suitabilityResult.summary?.criteria?.map((item) => item.field).join("-")}`}
                data={suitabilityResult}
                style={(feature) => {
                  const classification = feature.properties?.suitability_class;
                  const fillColor = classification === "Highly suitable" ? "#16a34a" : classification === "Moderately suitable" ? "#eab308" : classification === "Less suitable" ? "#dc2626" : "#94a3b8";
                  return { color: "#243447", weight: 2, fillColor, fillOpacity: 0.68 };
                }}
                onEachFeature={(feature, layer) => {
                  const properties = feature.properties || {};
                  const score = properties.suitability_score;
                  const content = document.createElement("div");
                  const title = document.createElement("strong");
                  title.textContent = properties.name || "Area";
                  const scoreLine = document.createElement("p");
                  scoreLine.textContent = `Suitability: ${score === null || score === undefined ? "Insufficient data" : `${Number(score).toFixed(2)} / 100`}`;
                  const classLine = document.createElement("p");
                  classLine.textContent = `Class: ${properties.suitability_class || "N/A"}`;
                  const rankLine = document.createElement("p");
                  rankLine.textContent = `Rank: ${properties.suitability_rank ?? "Not ranked"}`;
                  content.append(title, scoreLine, classLine, rankLine);
                  layer.bindPopup(content);
                }}
              />
            )}

            {/* Buffer polygon */}
            {bufferData && (
              <GeoJSON
                data={bufferData}
                style={{
                  color: "#ea580c",
                  weight: 3,
                  fillColor: "#fb923c",
                  fillOpacity: 0.35
                }}
                onEachFeature={(feature, layer) => {
                  layer.bindPopup(
                    `Buffer Analysis: ${feature.properties.distance_m} metres`
                  );
                }}
              />
            )}

            {/* Polygon currently being drawn */}
            {areaPoints.length > 0 && (
              <Polygon
                positions={areaPoints}
                pathOptions={{ color: "#7c3aed", weight: 3, fillColor: "#a78bfa", fillOpacity: 0.25, dashArray: "6 6" }}
              />
            )}

            {/* Completed area polygon */}
            {areaData && (
              <GeoJSON
                data={areaData}
                style={{ color: "#7c3aed", weight: 3, fillColor: "#a78bfa", fillOpacity: 0.35 }}
                onEachFeature={(feature, layer) => layer.bindPopup(`Measured area: ${Number(feature.properties.area_m2).toLocaleString()} m²`)}
              />
            )}

            {/* Nearby spatial-query features */}
            {spatialQueryData && (
              <GeoJSON
                data={spatialQueryData}
                pointToLayer={(feature, latlng) => L.circleMarker(latlng, {
                  radius: 9, color: "#047857", fillColor: "#34d399", fillOpacity: 0.9, weight: 2
                })}
                style={{ color: "#047857", weight: 3, fillColor: "#34d399", fillOpacity: 0.25 }}
                onEachFeature={(feature, layer) => {
                  const props = feature.properties || {};
                  layer.bindPopup(`${props.name || "Feature"}<br/>Category: ${props.category || "N/A"}<br/>Distance: ${props.distance_m} metres`);
                }}
              />
            )}

            {/* Features intersecting the drawn polygon */}
            {intersectionData && (
              <GeoJSON
                data={intersectionData}
                pointToLayer={(feature, latlng) => L.circleMarker(latlng, {
                  radius: 11, color: "#be185d", fillColor: "#f472b6", fillOpacity: 1, weight: 3
                })}
                style={{ color: "#be185d", weight: 4, fillColor: "#f9a8d4", fillOpacity: 0.45 }}
                onEachFeature={(feature, layer) => {
                  const props = feature.properties || {};
                  layer.bindPopup(`<strong>${props.name || "Feature"}</strong><br/>Category: ${props.category || "N/A"}<br/>Source: ${props.source || "N/A"}`);
                }}
              />
            )}

            {/* Selected test point for Point-in-Polygon analysis */}
            {pointInPolygonResult?.point && (
              <Marker position={[pointInPolygonResult.point.latitude, pointInPolygonResult.point.longitude]}>
                <Popup>
                  <strong>Point-in-Polygon</strong><br />
                  {pointInPolygonResult.relation.replaceAll("_", " ").toUpperCase()}<br />
                  {pointInPolygonResult.message}
                </Popup>
              </Marker>
            )}

            {/* Selected location and nearest matching GIS feature */}
            {nearestFeatureResult?.point && (
              <Marker position={[nearestFeatureResult.point.latitude, nearestFeatureResult.point.longitude]}>
                <Popup>
                  <strong>Selected Search Location</strong><br />
                  Nearest feature: {nearestFeatureResult.feature?.name || "Not found"}<br />
                  {nearestFeatureResult.found ? `Distance: ${nearestFeatureResult.distance_m} metres` : nearestFeatureResult.message}
                </Popup>
              </Marker>
            )}
            {nearestFeatureResult?.found && nearestFeatureResult.geojson && (
              <GeoJSON
                data={nearestFeatureResult.geojson}
                pointToLayer={(feature, latlng) => L.circleMarker(latlng, {
                  radius: 12, color: "#c2410c", fillColor: "#fb923c", fillOpacity: 1, weight: 3
                })}
                style={{ color: "#c2410c", weight: 5, fillColor: "#fdba74", fillOpacity: 0.5 }}
                onEachFeature={(feature, layer) => {
                  const props = feature.properties || {};
                  layer.bindPopup(`<strong>Nearest: ${props.name || "Feature"}</strong><br/>Category: ${props.category || "N/A"}<br/>Source: ${props.source || "N/A"}<br/>Distance: ${props.distance_m} metres`);
                }}
              />
            )}

            {/* OpenStreetMap road-network driving route */}
            {selectedNetworkRoute?.geojson && (
              <>
                <GeoJSON
                  data={selectedNetworkRoute.geojson}
                  style={{ color: "#0891b2", weight: 7, opacity: 0.9 }}
                  onEachFeature={(feature, layer) => {
                    layer.bindPopup(`Driving route: ${selectedNetworkRoute.distance_km} km · approximately ${selectedNetworkRoute.duration_minutes} minutes`);
                  }}
                />
                <Marker position={[selectedNetworkRoute.start.latitude, selectedNetworkRoute.start.longitude]}>
                  <Popup><strong>Route Start (A)</strong><br />{placeAName || "Start location"}</Popup>
                </Marker>
                <Marker position={[selectedNetworkRoute.end.latitude, selectedNetworkRoute.end.longitude]}>
                  <Popup><strong>Route Destination (B)</strong><br />{placeBName || "Destination"}</Popup>
                </Marker>
              </>
            )}

            {/* Latest distance line */}
            {distanceData && (
              <GeoJSON
                key={distanceVersion}
                data={distanceData}
                style={{
                  color: "#dc2626",
                  weight: 5,
                  opacity: 0.9
                }}
                onEachFeature={(feature, layer) => {
                  layer.bindPopup(
                    `Distance: ${feature.properties.distance_m} metres (${feature.properties.distance_km} km)`
                  );
                }}
              />
            )}
          </MapContainer>
        </section>
      </section>

      <footer>
        Web-Based GIS Application · PostGIS Spatial Database
      </footer>
    </main>
  );
}
