
import { useEffect, useRef, useState } from "react";
import L from "leaflet";

import {
  MapContainer,
  TileLayer,
  GeoJSON,
  Marker,
  Popup,
  useMap,
  useMapEvents
} from "react-leaflet";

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

export default function App() {
  const [data, setData] = useState(null);
  const [layers, setLayers] = useState([]);
  const [status, setStatus] = useState("Loading map data...");

  const [showSample, setShowSample] = useState(true);
  const [showUploaded, setShowUploaded] = useState(true);

  const [uploading, setUploading] = useState(false);
  const [deleting, setDeleting] = useState(false);

  // Prevent older distance requests from replacing newer results.
  const distanceRequestId = useRef(0);

  // Buffer Analysis states.
  const [longitude, setLongitude] = useState("73.8567");
  const [latitude, setLatitude] = useState("18.5204");
  const [distance, setDistance] = useState("500");

  const [bufferData, setBufferData] = useState(null);
  const [generatingBuffer, setGeneratingBuffer] = useState(false);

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
            "Content-Type": "application/json"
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
        `Successfully uploaded ${result.features_uploaded} features!`
      );

      await refreshData();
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

  // Clear buffer.
  function clearBuffer() {
    setBufferData(null);
    setStatus("Buffer analysis cleared.");
  }

  // Search for a place.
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
    pointALat,
    pointALon,
    pointBLat,
    pointBLon
  ]);

  // Load initial map data.
  useEffect(() => {
    refreshData();
  }, []);

  // Filter map features according to layer visibility.
  const visibleFeatures = data
    ? {
        ...data,
        features: data.features.filter((feature) => {
          const source = feature.properties?.source;

          if (source === "sample") return showSample;
          if (source === "uploaded") return showUploaded;

          return false;
        })
      }
    : null;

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
          <MapContainer
            center={[18.5204, 73.8567]}
            zoom={12}
            scrollWheelZoom={true}
            className="map"
          >
            <TileLayer
              attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
              url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
            />

            <MapEvents
              onBoundsChange={(bbox) => loadFeatures(bbox)}
            />

            <MapController selectedPlace={selectedPlace} />

            <DistanceMapController distanceData={distanceData} />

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

            {/* Existing geographic features */}
            {visibleFeatures && (
              <GeoJSON
                key={JSON.stringify(visibleFeatures)}
                data={visibleFeatures}
                pointToLayer={(feature, latlng) =>
                  L.circleMarker(latlng, {
                    radius: 8,
                    color:
                      feature.properties?.source === "uploaded"
                        ? "#15803d"
                        : "#155eef",
                    fillColor:
                      feature.properties?.source === "uploaded"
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
                style={{
                  color: "#155eef",
                  weight: 3,
                  fillColor: "#528bff",
                  fillOpacity: 0.3
                }}
              />
            )}

            {/* Buffer polygon */}
            {bufferData && (
              <GeoJSON
                key={JSON.stringify(bufferData)}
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
