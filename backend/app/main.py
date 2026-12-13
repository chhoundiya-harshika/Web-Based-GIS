
import os
import json
import time

from urllib.parse import urlencode
from urllib.request import Request as URLRequest, urlopen
from urllib.error import HTTPError, URLError
from fastapi import FastAPI, HTTPException, Query, Request
from fastapi.middleware.cors import CORSMiddleware
import psycopg
from psycopg.rows import dict_row

DATABASE_URL = os.getenv(
    "DATABASE_URL",
    "postgresql://gisuser:gispassword@localhost:5432/webgis"
)

app = FastAPI(title="Web GIS API", version="0.2.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5173", "http://127.0.0.1:5173"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


def get_connection():
    return psycopg.connect(DATABASE_URL, row_factory=dict_row)


# Create a separate table for uploaded GeoJSON features.
@app.on_event("startup")
def create_uploaded_features_table():
    with get_connection() as conn:
        conn.execute("""
            CREATE TABLE IF NOT EXISTS uploaded_features (
                id SERIAL PRIMARY KEY,
                name TEXT,
                category TEXT,
                geom geometry(Geometry, 4326) NOT NULL
            )
        """)
        conn.execute("""
            CREATE INDEX IF NOT EXISTS
            uploaded_features_geom_idx
            ON uploaded_features USING GIST (geom)
        """)


@app.get("/health")
def health():
    try:
        with get_connection() as conn:
            conn.execute("SELECT 1")

        return {
            "status": "ok",
            "database": "connected"
        }

    except Exception as exc:
        raise HTTPException(
            status_code=503,
            detail="Database unavailable"
        ) from exc


@app.get("/api/layers")
def layers():
    try:
        with get_connection() as conn:
            sample_count = conn.execute(
                "SELECT COUNT(*) AS total FROM gis_features"
            ).fetchone()["total"]

            uploaded_count = conn.execute(
                "SELECT COUNT(*) AS total FROM uploaded_features"
            ).fetchone()["total"]

        return [
            {
                "id": "sample-points",
                "name": "Sample Pune Locations",
                "feature_count": sample_count,
                "type": "sample"
            },
            {
                "id": "uploaded-features",
                "name": "Uploaded GeoJSON",
                "feature_count": uploaded_count,
                "type": "uploaded"
            }
        ]

    except Exception as exc:
        print("Layer retrieval error:", str(exc))
        raise HTTPException(
            status_code=500,
            detail="Could not retrieve map layers"
        ) from exc

@app.get("/api/features")
def get_features(
    bbox: str = Query(default="73.75,18.40,74.00,18.65")
):
    try:
        west, south, east, north = [
            float(v) for v in bbox.split(",")
        ]

        if west >= east or south >= north:
            raise ValueError("Invalid bounding box.")

        if not (
            -180 <= west <= 180
            and -180 <= east <= 180
            and -90 <= south <= 90
            and -90 <= north <= 90
        ):
            raise ValueError("Coordinates are outside valid ranges.")

    except ValueError as exc:
        raise HTTPException(
            status_code=400,
            detail=f"Invalid bbox: {exc}"
        ) from exc

    sql = """
        SELECT id, name, category,
               ST_AsGeoJSON(geom)::json AS geometry,
               'sample' AS source
        FROM gis_features
        WHERE geom && ST_MakeEnvelope(%s, %s, %s, %s, 4326)

        UNION ALL

        SELECT id, name, category,
               ST_AsGeoJSON(geom)::json AS geometry,
               'uploaded' AS source
        FROM uploaded_features
        WHERE geom && ST_MakeEnvelope(%s, %s, %s, %s, 4326)
    """

    try:
        with get_connection() as conn:
            rows = conn.execute(
                sql,
                (
                    west, south, east, north,
                    west, south, east, north
                )
            ).fetchall()

        return {
            "type": "FeatureCollection",
            "features": [
                {
                    "type": "Feature",
                    "id": row["id"],
                    "geometry": row["geometry"],
                    "properties": {
                        "name": row["name"],
                        "category": row["category"],
                        "source": row["source"]
                    }
                }
                for row in rows
            ]
        }

    except Exception as exc:
        print("Feature retrieval error:", str(exc))
        raise HTTPException(
            status_code=500,
            detail="Could not retrieve map features"
        ) from exc
# Upload GeoJSON FeatureCollection.
@app.post("/api/upload-geojson")
async def upload_geojson(request: Request):

    # Read and check the uploaded JSON request.
    raw_body = await request.body()

    if len(raw_body) > 5 * 1024 * 1024:
        raise HTTPException(
            status_code=413,
            detail="File is too large. Maximum size is 5 MB."
        )

    try:
        data = json.loads(raw_body)
    except (json.JSONDecodeError, UnicodeDecodeError):
        raise HTTPException(
            status_code=400,
            detail="Invalid JSON file."
        )

    if not isinstance(data, dict) or data.get("type") != "FeatureCollection":
        raise HTTPException(
            status_code=400,
            detail="Please upload a valid GeoJSON FeatureCollection."
        )

    features = data.get("features")

    if not isinstance(features, list) or not features:
        raise HTTPException(
            status_code=400,
            detail="The GeoJSON file contains no features."
        )

    if len(features) > 1000:
        raise HTTPException(
            status_code=400,
            detail="Maximum 1000 features are allowed per upload."
        )

    allowed_geometry_types = {
        "Point",
        "MultiPoint",
        "LineString",
        "MultiLineString",
        "Polygon",
        "MultiPolygon"
    }

    inserted_count = 0

    try:
        with get_connection() as conn:

            for feature in features:

                if not isinstance(feature, dict) or feature.get("type") != "Feature":
                    raise HTTPException(
                        status_code=400,
                        detail="Every item must be a GeoJSON Feature."
                    )

                geometry = feature.get("geometry")

                if not isinstance(geometry, dict):
                    raise HTTPException(
                        status_code=400,
                        detail="A feature has missing or invalid geometry."
                    )

                if geometry.get("type") not in allowed_geometry_types:
                    raise HTTPException(
                        status_code=400,
                        detail="Unsupported or invalid geometry type."
                    )

                properties = feature.get("properties") or {}

                if not isinstance(properties, dict):
                    properties = {}

                name = str(properties.get("name", "Uploaded feature"))[:255]
                category = str(properties.get("category", "Uploaded"))[:100]

                conn.execute(
                    """
                    INSERT INTO uploaded_features (name, category, geom)
                    VALUES (
                        %s,
                        %s,
                        ST_SetSRID(
                            ST_GeomFromGeoJSON(%s),
                            4326
                        )
                    )
                    """,
                    (
                        name,
                        category,
                        json.dumps(geometry)
                    )
                )

                inserted_count += 1

    except HTTPException:
        raise

    except Exception as exc:
        print("GeoJSON upload error:", str(exc))
        raise HTTPException(
            status_code=400,
            detail="Could not save GeoJSON features. Check geometry and database."
        ) from exc

    return {
        "status": "success",
        "message": "GeoJSON uploaded successfully.",
        "features_uploaded": inserted_count
    }
@app.delete("/api/layers/uploaded-features")
def delete_uploaded_features():
    try:
        with get_connection() as conn:
            result = conn.execute(
                "DELETE FROM uploaded_features"
            )

        return {
            "status": "success",
            "message": "Uploaded GeoJSON layer cleared.",
            "deleted_count": result.rowcount
        }

    except Exception as exc:
        print("Layer deletion error:", str(exc))
        raise HTTPException(
            status_code=500,
            detail="Could not remove uploaded layer"
        ) from exc
@app.post("/api/analysis/buffer")
async def buffer_analysis(request: Request):
    try:
        payload = await request.json()

        geometry = payload.get("geometry")
        distance = float(payload.get("distance_m", 0))

        allowed_types = [
            "Point",
            "MultiPoint",
            "LineString",
            "MultiLineString",
            "Polygon",
            "MultiPolygon"
        ]

        if not isinstance(geometry, dict):
            raise HTTPException(
                status_code=400,
                detail="A valid GeoJSON geometry is required."
            )

        if geometry.get("type") not in allowed_types:
            raise HTTPException(
                status_code=400,
                detail="Unsupported geometry type."
            )

        if not 0 < distance <= 100000:
            raise HTTPException(
                status_code=400,
                detail="Distance must be between 0 and 100000 metres."
            )

        geometry_json = json.dumps(geometry)

        sql = """
            SELECT ST_AsGeoJSON(
                ST_Buffer(
                    ST_SetSRID(
                        ST_GeomFromGeoJSON(%s), 4326
                    )::geography,
                    %s
                )::geometry
            )::json AS geometry
        """

        with get_connection() as conn:
            result = conn.execute(
                sql,
                (geometry_json, distance)
            ).fetchone()

        if not result or not result["geometry"]:
            raise HTTPException(
                status_code=400,
                detail="Buffer could not be generated."
            )

        return {
            "type": "FeatureCollection",
            "features": [
                {
                    "type": "Feature",
                    "geometry": result["geometry"],
                    "properties": {
                        "analysis": "Buffer",
                        "distance_m": distance
                    }
                }
            ]
        }

    except HTTPException:
        raise

    except (ValueError, TypeError) as exc:
        raise HTTPException(
            status_code=400,
            detail=f"Invalid input: {exc}"
        ) from exc

    except Exception as exc:
        print("Buffer analysis error:", str(exc))
        raise HTTPException(
            status_code=500,
            detail="Buffer analysis failed."
        ) from exc

# Calculate the distance between two geographic points.
@app.post("/api/analysis/distance")
async def distance_analysis(request: Request):
    try:
        payload = await request.json()

        point_a = payload.get("point_a")
        point_b = payload.get("point_b")

        if not isinstance(point_a, dict) or not isinstance(point_b, dict):
            raise HTTPException(
                status_code=400,
                detail="Both Point A and Point B are required."
            )

        lon_a = float(point_a.get("longitude"))
        lat_a = float(point_a.get("latitude"))

        lon_b = float(point_b.get("longitude"))
        lat_b = float(point_b.get("latitude"))

        # Validate geographic coordinate ranges.
        if not (
            -180 <= lon_a <= 180
            and -180 <= lon_b <= 180
            and -90 <= lat_a <= 90
            and -90 <= lat_b <= 90
        ):
            raise HTTPException(
                status_code=400,
                detail="Invalid longitude or latitude values."
            )

        # PostGIS calculates the distance in metres.
        sql = """
            WITH points AS (
                SELECT
                    ST_SetSRID(
                        ST_MakePoint(%s, %s), 4326
                    ) AS point_a,
                    ST_SetSRID(
                        ST_MakePoint(%s, %s), 4326
                    ) AS point_b
            )
            SELECT
                ST_Distance(
                    point_a::geography,
                    point_b::geography
                ) AS distance_m,
                ST_AsGeoJSON(
                    ST_MakeLine(point_a, point_b)
                )::json AS geometry
            FROM points
        """

        with get_connection() as conn:
            result = conn.execute(
                sql,
                (lon_a, lat_a, lon_b, lat_b)
            ).fetchone()

        distance_m = round(float(result["distance_m"]), 2)

        return {
            "status": "success",
            "distance_m": distance_m,
            "distance_km": round(distance_m / 1000, 3),
            "geojson": {
                "type": "FeatureCollection",
                "features": [
                    {
                        "type": "Feature",
                        "geometry": result["geometry"],
                        "properties": {
                            "analysis": "Distance Calculation",
                            "distance_m": distance_m,
                            "distance_km": round(distance_m / 1000, 3)
                        }
                    }
                ]
            }
        }

    except HTTPException:
        raise

    except (ValueError, TypeError) as exc:
        raise HTTPException(
            status_code=400,
            detail=f"Invalid input: {exc}"
        ) from exc

    except Exception as exc:
        print("Distance analysis error:", str(exc))
        raise HTTPException(
            status_code=500,
            detail="Distance calculation failed."
        ) from exc



# Calculate the geodesic area of a user-drawn Polygon or MultiPolygon.
@app.post("/api/analysis/area")
async def area_analysis(request: Request):
    try:
        payload = await request.json()
        geometry = payload.get("geometry")
        if not isinstance(geometry, dict):
            raise HTTPException(status_code=400, detail="A GeoJSON Polygon or MultiPolygon geometry is required.")

        geometry_type = geometry.get("type")
        if geometry_type not in ("Polygon", "MultiPolygon"):
            raise HTTPException(status_code=400, detail="Only Polygon and MultiPolygon geometries can be measured.")

        geometry_json = json.dumps(geometry)
        sql = """
            WITH input_geom AS (
                SELECT ST_SetSRID(ST_GeomFromGeoJSON(%s), 4326) AS geom
            )
            SELECT
                ST_IsValid(geom) AS is_valid,
                ST_Area(geom::geography) AS area_m2,
                ST_AsGeoJSON(geom)::json AS geometry
            FROM input_geom
        """
        with get_connection() as conn:
            result = conn.execute(sql, (geometry_json,)).fetchone()

        if not result or not result["is_valid"]:
            raise HTTPException(status_code=400, detail="The drawn polygon is invalid. Please draw a non-crossing polygon.")

        area_m2 = float(result["area_m2"])
        if area_m2 <= 0:
            raise HTTPException(status_code=400, detail="The polygon area must be greater than zero.")

        return {
            "status": "success",
            "area_m2": round(area_m2, 2),
            "area_hectares": round(area_m2 / 10000, 4),
            "area_km2": round(area_m2 / 1000000, 6),
            "geojson": {
                "type": "FeatureCollection",
                "features": [{
                    "type": "Feature",
                    "geometry": result["geometry"],
                    "properties": {"analysis": "Area Calculation", "area_m2": round(area_m2, 2)}
                }]
            }
        }
    except HTTPException:
        raise
    except (ValueError, TypeError, KeyError) as exc:
        raise HTTPException(status_code=400, detail=f"Invalid area input: {exc}") from exc
    except Exception as exc:
        print("Area analysis error:", str(exc))
        raise HTTPException(status_code=500, detail="Area calculation failed.") from exc


# Find sample and uploaded features within a geodesic radius of a point.
@app.post("/api/analysis/spatial-query")
async def spatial_query(request: Request):
    try:
        payload = await request.json()
        longitude = float(payload.get("longitude"))
        latitude = float(payload.get("latitude"))
        radius_m = float(payload.get("radius_m", 1000))

        if not (-180 <= longitude <= 180 and -90 <= latitude <= 90):
            raise HTTPException(status_code=400, detail="Longitude or latitude is outside the valid range.")
        if not (0 < radius_m <= 100000):
            raise HTTPException(status_code=400, detail="Radius must be greater than 0 and no more than 100000 metres.")

        sql = """
            WITH origin AS (
                SELECT ST_SetSRID(ST_MakePoint(%s, %s), 4326)::geography AS geog
            ),
            candidates AS (
                SELECT id, name, category, geom, 'sample' AS source FROM gis_features
                UNION ALL
                SELECT id, name, category, geom, 'uploaded' AS source FROM uploaded_features
            )
            SELECT c.id, c.name, c.category, c.source,
                   ST_Distance(c.geom::geography, o.geog) AS distance_m,
                   ST_AsGeoJSON(c.geom)::json AS geometry
            FROM candidates c CROSS JOIN origin o
            WHERE ST_DWithin(c.geom::geography, o.geog, %s)
            ORDER BY distance_m ASC
        """
        with get_connection() as conn:
            rows = conn.execute(sql, (longitude, latitude, radius_m)).fetchall()

        features = [{
            "type": "Feature",
            "id": row["id"],
            "geometry": row["geometry"],
            "properties": {
                "name": row["name"],
                "category": row["category"],
                "source": row["source"],
                "distance_m": round(float(row["distance_m"]), 2)
            }
        } for row in rows]

        return {
            "status": "success",
            "center": {"longitude": longitude, "latitude": latitude},
            "radius_m": radius_m,
            "feature_count": len(features),
            "geojson": {"type": "FeatureCollection", "features": features}
        }
    except HTTPException:
        raise
    except (ValueError, TypeError) as exc:
        raise HTTPException(status_code=400, detail=f"Invalid spatial query input: {exc}") from exc
    except Exception as exc:
        print("Spatial query error:", str(exc))
        raise HTTPException(status_code=500, detail="Spatial query failed.") from exc


# Cache previous place searches to avoid repeated requests.
geocode_cache = {}

# Track the last request time for Nominatim rate limiting.
last_geocode_request = 0


@app.get("/api/geocode")
def search_place(q: str = Query(..., min_length=3, max_length=200)):

    global last_geocode_request

    search_text = q.strip()

    if len(search_text) < 3:
        raise HTTPException(
            status_code=400,
            detail="Please enter at least 3 characters."
        )

    # Return cached results if this place was searched before.
    cache_key = search_text.lower()

    if cache_key in geocode_cache:
        return {
            "status": "success",
            "results": geocode_cache[cache_key]
        }

    try:
        # Public Nominatim service allows a maximum of
        # one request per second.
        elapsed = time.time() - last_geocode_request

        if elapsed < 1:
            time.sleep(1 - elapsed)

        url = (
            "https://nominatim.openstreetmap.org/search?"
            + urlencode({
                "q": search_text,
                "format": "jsonv2",
                "limit": 5,
                "addressdetails": 1
            })
        )

        request = URLRequest(
            url,
            headers={
                "User-Agent": "WebBasedGIS/1.0 (educational GIS project)"
            }
        )

        last_geocode_request = time.time()

        with urlopen(request, timeout=15) as response:
            data = json.loads(response.read().decode("utf-8"))

        results = []

        for place in data:
            results.append({
                "name": place.get("display_name"),
                "latitude": float(place["lat"]),
                "longitude": float(place["lon"]),
                "type": place.get("type", "place")
            })

        # Store results for future searches.
        geocode_cache[cache_key] = results

        return {
            "status": "success",
            "results": results
        }

    except HTTPError as exc:
        print("Geocoding HTTP error:", str(exc))
        raise HTTPException(
            status_code=503,
            detail="Place search service is temporarily unavailable."
        ) from exc

    except (URLError, TimeoutError) as exc:
        print("Geocoding connection error:", str(exc))
        raise HTTPException(
            status_code=503,
            detail="Could not connect to the place search service."
        ) from exc

    except Exception as exc:
        print("Geocoding error:", str(exc))
        raise HTTPException(
            status_code=500,
            detail="Place search failed."
        ) from exc
