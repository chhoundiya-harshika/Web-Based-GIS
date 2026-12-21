
import os
import json
import time
import math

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

app = FastAPI(title="Web GIS API", version="0.3.0")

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
                properties JSONB NOT NULL DEFAULT '{}'::jsonb,
                geom geometry(Geometry, 4326) NOT NULL
            )
        """)
        # Upgrade databases created by earlier project versions without
        # deleting existing uploaded features.
        conn.execute("""
            ALTER TABLE uploaded_features
            ADD COLUMN IF NOT EXISTS properties JSONB
            NOT NULL DEFAULT '{}'::jsonb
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
        SELECT id, name, category, '{}'::jsonb AS properties,
               ST_AsGeoJSON(geom)::json AS geometry,
               'sample' AS source
        FROM gis_features
        WHERE geom && ST_MakeEnvelope(%s, %s, %s, %s, 4326)

        UNION ALL

        SELECT id, name, category, properties,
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
                        **(row.get("properties") or {}),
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

    # The client declares the coordinate system used by the uploaded file.
    # GeoJSON normally uses WGS 84 longitude/latitude (EPSG:4326).
    source_crs = request.headers.get("x-source-crs", "EPSG:4326").upper().strip()
    supported_crs = {
        "EPSG:4326": 4326,
        "EPSG:3857": 3857
    }

    if source_crs not in supported_crs:
        raise HTTPException(
            status_code=400,
            detail="Unsupported CRS. Please select EPSG:4326 or EPSG:3857."
        )

    source_srid = supported_crs[source_crs]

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
                    INSERT INTO uploaded_features
                        (name, category, properties, geom)
                    VALUES (
                        %s,
                        %s,
                        %s::jsonb,
                        ST_Transform(
                            ST_SetSRID(
                                ST_GeomFromGeoJSON(%s),
                                %s
                            ),
                            4326
                        )
                    )
                    """,
                    (
                        name,
                        category,
                        json.dumps(properties),
                        json.dumps(geometry),
                        source_srid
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
        "features_uploaded": inserted_count,
        "source_crs": source_crs,
        "storage_crs": "EPSG:4326"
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


# Find sample and uploaded GIS features that intersect a user-drawn polygon.
@app.post("/api/analysis/intersection")
async def intersection_analysis(request: Request):
    try:
        payload = await request.json()
        geometry = payload.get("geometry")
        if not isinstance(geometry, dict) or geometry.get("type") != "Polygon":
            raise HTTPException(status_code=400, detail="A GeoJSON Polygon geometry is required.")

        coordinates = geometry.get("coordinates")
        if not isinstance(coordinates, list) or not coordinates or not isinstance(coordinates[0], list):
            raise HTTPException(status_code=400, detail="The polygon must contain a coordinate ring.")
        ring = coordinates[0]
        if len(ring) < 4:
            raise HTTPException(status_code=400, detail="Draw at least three polygon vertices.")
        for point in ring:
            if (not isinstance(point, (list, tuple)) or len(point) < 2
                    or not all(isinstance(value, (int, float)) for value in point[:2])
                    or not (-180 <= point[0] <= 180) or not (-90 <= point[1] <= 90)):
                raise HTTPException(status_code=400, detail="Polygon coordinates are invalid.")

        geometry_json = json.dumps(geometry)
        sql = """
            WITH input_polygon AS (
                SELECT ST_SetSRID(ST_GeomFromGeoJSON(%s), 4326) AS geom
            ),
            candidates AS (
                SELECT id, name, category, geom, 'sample' AS source FROM gis_features
                UNION ALL
                SELECT id, name, category, geom, 'uploaded' AS source FROM uploaded_features
            )
            SELECT c.id, c.name, c.category, c.source,
                   ST_AsGeoJSON(c.geom)::json AS geometry
            FROM candidates c CROSS JOIN input_polygon p
            WHERE ST_Intersects(c.geom, p.geom)
            ORDER BY c.source, c.name
        """
        with get_connection() as conn:
            polygon_check = conn.execute(
                "SELECT ST_IsValid(ST_SetSRID(ST_GeomFromGeoJSON(%s), 4326)) AS valid",
                (geometry_json,)
            ).fetchone()
            if not polygon_check or not polygon_check["valid"]:
                raise HTTPException(status_code=400, detail="The polygon is invalid. Please draw a non-crossing polygon.")
            rows = conn.execute(sql, (geometry_json,)).fetchall()

        features = [{
            "type": "Feature",
            "id": row["id"],
            "geometry": row["geometry"],
            "properties": {
                "name": row["name"],
                "category": row["category"],
                "source": row["source"]
            }
        } for row in rows]

        return {
            "status": "success",
            "feature_count": len(features),
            "geojson": {"type": "FeatureCollection", "features": features}
        }
    except HTTPException:
        raise
    except (ValueError, TypeError, KeyError) as exc:
        raise HTTPException(status_code=400, detail=f"Invalid intersection input: {exc}") from exc
    except Exception as exc:
        print("Intersection analysis error:", str(exc))
        raise HTTPException(status_code=500, detail="Polygon intersection analysis failed.") from exc


# Determine whether a user-selected point is inside, outside, or on a polygon boundary.
@app.post("/api/analysis/point-in-polygon")
async def point_in_polygon_analysis(request: Request):
    try:
        payload = await request.json()
        geometry = payload.get("geometry")
        point = payload.get("point") or {}

        if not isinstance(geometry, dict) or geometry.get("type") != "Polygon":
            raise HTTPException(status_code=400, detail="A GeoJSON Polygon geometry is required.")
        coordinates = geometry.get("coordinates")
        if not isinstance(coordinates, list) or not coordinates or not isinstance(coordinates[0], list):
            raise HTTPException(status_code=400, detail="The polygon must contain a coordinate ring.")
        ring = coordinates[0]
        if len(ring) < 4:
            raise HTTPException(status_code=400, detail="Draw at least three polygon vertices.")
        for coordinate in ring:
            if (not isinstance(coordinate, (list, tuple)) or len(coordinate) < 2
                    or not all(isinstance(value, (int, float)) for value in coordinate[:2])
                    or not (-180 <= coordinate[0] <= 180) or not (-90 <= coordinate[1] <= 90)):
                raise HTTPException(status_code=400, detail="Polygon coordinates are invalid.")

        longitude = float(point.get("longitude"))
        latitude = float(point.get("latitude"))
        if not (-180 <= longitude <= 180 and -90 <= latitude <= 90):
            raise HTTPException(status_code=400, detail="Point longitude or latitude is outside the valid range.")

        geometry_json = json.dumps(geometry)
        sql = """
            WITH input_polygon AS (
                SELECT ST_SetSRID(ST_GeomFromGeoJSON(%s), 4326) AS geom
            ),
            input_point AS (
                SELECT ST_SetSRID(ST_MakePoint(%s, %s), 4326) AS geom
            )
            SELECT
                ST_IsValid(p.geom) AS polygon_valid,
                ST_Contains(p.geom, pt.geom) AS is_inside,
                ST_Touches(p.geom, pt.geom) AS is_boundary
            FROM input_polygon p CROSS JOIN input_point pt
        """
        with get_connection() as conn:
            result = conn.execute(sql, (geometry_json, longitude, latitude)).fetchone()

        if not result or not result["polygon_valid"]:
            raise HTTPException(status_code=400, detail="The polygon is invalid. Please draw a non-crossing polygon.")

        if result["is_inside"]:
            relation = "inside"
            message = "The selected point is inside the drawn polygon."
        elif result["is_boundary"]:
            relation = "on_boundary"
            message = "The selected point lies on the polygon boundary."
        else:
            relation = "outside"
            message = "The selected point is outside the drawn polygon."

        return {
            "status": "success",
            "relation": relation,
            "message": message,
            "point": {"longitude": longitude, "latitude": latitude}
        }
    except HTTPException:
        raise
    except (ValueError, TypeError, KeyError) as exc:
        raise HTTPException(status_code=400, detail=f"Invalid Point-in-Polygon input: {exc}") from exc
    except Exception as exc:
        print("Point-in-Polygon analysis error:", str(exc))
        raise HTTPException(status_code=500, detail="Point-in-Polygon analysis failed.") from exc



# Find the closest sample or uploaded GIS feature to a user-selected map point.
@app.post("/api/analysis/nearest-feature")
async def nearest_feature_analysis(request: Request):
    try:
        payload = await request.json()
        longitude = float(payload.get("longitude"))
        latitude = float(payload.get("latitude"))

        if not (-180 <= longitude <= 180 and -90 <= latitude <= 90):
            raise HTTPException(status_code=400, detail="Point longitude or latitude is outside the valid range.")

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
            WHERE c.geom IS NOT NULL
            ORDER BY ST_Distance(c.geom::geography, o.geog) ASC
            LIMIT 1
        """
        with get_connection() as conn:
            row = conn.execute(sql, (longitude, latitude)).fetchone()

        if not row:
            return {
                "status": "success",
                "found": False,
                "message": "No GIS features are available in the sample or uploaded layers.",
                "point": {"longitude": longitude, "latitude": latitude},
                "geojson": {"type": "FeatureCollection", "features": []}
            }

        distance_m = round(float(row["distance_m"]), 2)
        feature = {
            "type": "Feature",
            "id": row["id"],
            "geometry": row["geometry"],
            "properties": {
                "name": row["name"],
                "category": row["category"],
                "source": row["source"],
                "distance_m": distance_m
            }
        }
        return {
            "status": "success",
            "found": True,
            "message": "Nearest GIS feature found successfully.",
            "point": {"longitude": longitude, "latitude": latitude},
            "distance_m": distance_m,
            "feature": {
                "id": row["id"],
                "name": row["name"],
                "category": row["category"],
                "source": row["source"]
            },
            "geojson": {"type": "FeatureCollection", "features": [feature]}
        }
    except HTTPException:
        raise
    except (ValueError, TypeError) as exc:
        raise HTTPException(status_code=400, detail=f"Invalid nearest-feature input: {exc}") from exc
    except Exception as exc:
        print("Nearest feature analysis error:", str(exc))
        raise HTTPException(status_code=500, detail="Nearest Feature Analysis failed.") from exc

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


@app.post("/api/analysis/network-route")
async def network_route(request: Request):
    """Return available alternative driving routes from the OSRM service."""
    try:
        payload = await request.json()
    except Exception as exc:
        raise HTTPException(status_code=400, detail="Invalid route request body.") from exc

    try:
        start_lon = float(payload.get("start_longitude"))
        start_lat = float(payload.get("start_latitude"))
        end_lon = float(payload.get("end_longitude"))
        end_lat = float(payload.get("end_latitude"))
    except (TypeError, ValueError):
        raise HTTPException(status_code=400, detail="Enter valid start and destination coordinates.")

    coordinates = (start_lon, start_lat, end_lon, end_lat)
    if not all(map(lambda value: value == value and abs(value) != float("inf"), coordinates)):
        raise HTTPException(status_code=400, detail="Coordinates must be finite numbers.")
    if not (-180 <= start_lon <= 180 and -180 <= end_lon <= 180 and
            -90 <= start_lat <= 90 and -90 <= end_lat <= 90):
        raise HTTPException(status_code=400, detail="Coordinates are outside valid longitude/latitude ranges.")
    if abs(start_lon - end_lon) < 1e-9 and abs(start_lat - end_lat) < 1e-9:
        raise HTTPException(status_code=400, detail="Choose two different locations for the route.")

    coordinates_path = f"{start_lon},{start_lat};{end_lon},{end_lat}"
    route_url = (
        "https://router.project-osrm.org/route/v1/driving/"
        + coordinates_path
        + "?overview=full&geometries=geojson&steps=true&alternatives=true"
    )
    route_request = URLRequest(
        route_url,
        headers={"User-Agent": "WebBasedGIS/1.0 (educational GIS project)", "Accept": "application/json"}
    )

    try:
        with urlopen(route_request, timeout=25) as response:
            route_payload = json.loads(response.read().decode("utf-8"))
    except HTTPError as exc:
        print("OSRM HTTP error:", str(exc))
        raise HTTPException(status_code=503, detail="The road-routing service is temporarily unavailable.") from exc
    except (URLError, TimeoutError) as exc:
        print("OSRM connection error:", str(exc))
        raise HTTPException(status_code=503, detail="Could not connect to the OpenStreetMap road-routing service. Check your internet connection.") from exc
    except (json.JSONDecodeError, UnicodeDecodeError) as exc:
        raise HTTPException(status_code=502, detail="The road-routing service returned an invalid response.") from exc

    if route_payload.get("code") != "Ok" or not route_payload.get("routes"):
        code = route_payload.get("code", "NoRoute")
        message = "No drivable road route was found between these locations." if code == "NoRoute" else "A road route could not be calculated for these locations."
        raise HTTPException(status_code=404, detail=message)

    route_results = []
    for index, route in enumerate(route_payload["routes"]):
        geometry = route.get("geometry")
        if not geometry or geometry.get("type") != "LineString":
            continue

        steps = []
        for leg in route.get("legs", []):
            for step in leg.get("steps", []):
                maneuver = step.get("maneuver", {})
                instruction_parts = [maneuver.get("type", "Continue").replace("_", " ")]
                modifier = maneuver.get("modifier")
                if modifier:
                    instruction_parts.append(modifier)
                steps.append({
                    "instruction": " ".join(instruction_parts).capitalize(),
                    "road": step.get("name") or "Unnamed road",
                    "distance_m": round(float(step.get("distance", 0)), 1),
                    "duration_s": round(float(step.get("duration", 0)), 1)
                })

        distance_m = round(float(route.get("distance", 0)), 1)
        duration_s = round(float(route.get("duration", 0)), 1)
        route_results.append({
            "route_number": index + 1,
            "distance_m": distance_m,
            "distance_km": round(distance_m / 1000, 2),
            "duration_s": duration_s,
            "duration_minutes": round(duration_s / 60, 1),
            "start": {"longitude": start_lon, "latitude": start_lat},
            "end": {"longitude": end_lon, "latitude": end_lat},
            "geojson": {
                "type": "FeatureCollection",
                "features": [{
                    "type": "Feature",
                    "properties": {
                        "name": f"OSM driving route {index + 1}",
                        "distance_m": distance_m,
                        "duration_s": duration_s
                    },
                    "geometry": geometry
                }]
            },
            "steps": steps,
            "source": "OpenStreetMap road data via OSRM"
        })

    if not route_results:
        raise HTTPException(status_code=502, detail="The routing service did not return usable route geometry.")

    # Preserve the original response fields so existing clients remain compatible.
    return {
        "status": "success",
        "profile": "driving",
        **route_results[0],
        "routes": route_results,
        "route_count": len(route_results),
        "recommended_route_number": min(route_results, key=lambda item: item["distance_m"])["route_number"]
    }



# ---------------------------------------------------------------------------
# Spatial proximity support for Site Suitability Analysis
# ---------------------------------------------------------------------------

@app.get("/api/analysis/suitability/spatial-layers")
def suitability_spatial_layers():
    """
    List uploaded geometry categories that can be used as proximity targets.
    Point and line layers are typical targets for facilities and roads.
    Polygon targets are also supported.
    """
    try:
        with get_connection() as conn:
            rows = conn.execute("""
                SELECT
                    COALESCE(NULLIF(BTRIM(category), ''), 'Uploaded') AS category,
                    ST_GeometryType(geom) AS geometry_type,
                    COUNT(*) AS feature_count
                FROM uploaded_features
                WHERE NOT ST_IsEmpty(geom)
                GROUP BY COALESCE(NULLIF(BTRIM(category), ''), 'Uploaded'),
                         ST_GeometryType(geom)
                ORDER BY category, geometry_type
            """).fetchall()

        return {
            "layers": [
                {
                    "category": row["category"],
                    "geometry_type": row["geometry_type"].replace("ST_", ""),
                    "feature_count": row["feature_count"]
                }
                for row in rows
            ],
            "message": (
                "Choose an uploaded category and geometry type as a proximity target."
                if rows else
                "Upload point, line or polygon GeoJSON data to use spatial proximity analysis."
            )
        }
    except Exception as exc:
        print("Suitability spatial layer discovery error:", str(exc))
        raise HTTPException(
            status_code=500,
            detail="Could not inspect uploaded spatial layers."
        ) from exc


@app.post("/api/analysis/suitability/proximity")
async def suitability_proximity_analysis(request: Request):
    """
    Calculate the nearest geodesic distance from every uploaded candidate
    polygon to features in a selected uploaded category/geometry type.

    Distances are calculated by PostGIS on EPSG:4326 geometries cast to
    geography, so the returned measurements are metres and kilometres.
    """
    try:
        payload = await request.json()
    except Exception as exc:
        raise HTTPException(status_code=400, detail="Request body must be valid JSON.") from exc

    if not isinstance(payload, dict):
        raise HTTPException(status_code=400, detail="Request body must be a JSON object.")

    target_category = payload.get("target_category")
    target_geometry_type = payload.get("target_geometry_type")

    if not isinstance(target_category, str) or not target_category.strip():
        raise HTTPException(status_code=400, detail="Select a target layer category.")

    target_category = target_category.strip()
    allowed_types = {"Point", "MultiPoint", "LineString", "MultiLineString", "Polygon", "MultiPolygon"}
    if target_geometry_type not in allowed_types:
        raise HTTPException(
            status_code=400,
            detail="Select a supported target geometry type."
        )

    try:
        with get_connection() as conn:
            target_count = conn.execute("""
                SELECT COUNT(*) AS total
                FROM uploaded_features
                WHERE COALESCE(NULLIF(BTRIM(category), ''), 'Uploaded') = %s
                  AND ST_GeometryType(geom) = %s
                  AND NOT ST_IsEmpty(geom)
            """, (target_category, f"ST_{target_geometry_type}")).fetchone()["total"]

            if not target_count:
                raise HTTPException(
                    status_code=400,
                    detail="No features were found in the selected target layer."
                )

            # When candidates and targets share a category/type, do not report
            # a polygon's distance to itself as zero.
            rows = conn.execute("""
                SELECT
                    candidate.id,
                    candidate.name,
                    candidate.category,
                    candidate.properties,
                    ST_AsGeoJSON(candidate.geom)::json AS geometry,
                    nearest.target_id,
                    nearest.target_name,
                    nearest.distance_m
                FROM uploaded_features AS candidate
                LEFT JOIN LATERAL (
                    SELECT
                        target.id AS target_id,
                        target.name AS target_name,
                        ST_Distance(
                            candidate.geom::geography,
                            target.geom::geography
                        ) AS distance_m
                    FROM uploaded_features AS target
                    WHERE COALESCE(NULLIF(BTRIM(target.category), ''), 'Uploaded') = %s
                      AND ST_GeometryType(target.geom) = %s
                      AND NOT ST_IsEmpty(target.geom)
                      AND NOT (
                          COALESCE(NULLIF(BTRIM(candidate.category), ''), 'Uploaded') = %s
                          AND candidate.id = target.id
                      )
                    ORDER BY candidate.geom::geography <-> target.geom::geography
                    LIMIT 1
                ) AS nearest ON TRUE
                WHERE ST_GeometryType(candidate.geom) IN ('ST_Polygon', 'ST_MultiPolygon')
                  AND NOT ST_IsEmpty(candidate.geom)
                ORDER BY candidate.id
            """, (
                target_category,
                f"ST_{target_geometry_type}",
                target_category
            )).fetchall()

        if not rows:
            raise HTTPException(
                status_code=400,
                detail="No uploaded candidate polygons were found. Upload polygon areas first."
            )

        features = []
        measured_count = 0
        for row in rows:
            properties = row.get("properties") or {}
            properties = dict(properties) if isinstance(properties, dict) else {}
            distance_m = row.get("distance_m")
            if distance_m is not None:
                distance_m = round(float(distance_m), 2)
                distance_km = round(distance_m / 1000.0, 3)
                measured_count += 1
            else:
                distance_km = None

            properties.update({
                "name": row.get("name") or properties.get("name") or f"Feature {row['id']}",
                "proximity_target_category": target_category,
                "proximity_target_geometry": target_geometry_type,
                "nearest_target_id": row.get("target_id"),
                "nearest_target_name": row.get("target_name"),
                "nearest_distance_m": distance_m,
                "nearest_distance_km": distance_km
            })
            features.append({
                "type": "Feature",
                "id": row["id"],
                "geometry": row["geometry"],
                "properties": properties
            })

        return {
            "type": "FeatureCollection",
            "features": features,
            "summary": {
                "candidate_polygon_count": len(rows),
                "measured_candidate_count": measured_count,
                "unmeasured_candidate_count": len(rows) - measured_count,
                "target_category": target_category,
                "target_geometry_type": target_geometry_type,
                "target_feature_count": target_count,
                "measurement": "Geodesic distance using PostGIS geography in EPSG:4326",
                "distance_units": ["metres", "kilometres"]
            }
        }

    except HTTPException:
        raise
    except Exception as exc:
        print("Suitability proximity analysis error:", str(exc))
        raise HTTPException(
            status_code=500,
            detail="Could not calculate spatial proximity distances."
        ) from exc


# ---------------------------------------------------------------------------
# Multi-Criteria Site Suitability Analysis (attribute-based weighted overlay)
# ---------------------------------------------------------------------------

def _is_json_number(value):
    """Return True only for finite JSON numbers (not booleans or numeric strings)."""
    return (
        isinstance(value, (int, float))
        and not isinstance(value, bool)
        and math.isfinite(float(value))
    )


@app.get("/api/analysis/suitability/fields")
def suitability_fields():
    """
    Discover numeric attributes available on uploaded polygon features.
    Site suitability is calculated from polygon attributes supplied by the user.
    """
    try:
        with get_connection() as conn:
            rows = conn.execute("""
                SELECT properties
                FROM uploaded_features
                WHERE ST_GeometryType(geom) IN ('ST_Polygon', 'ST_MultiPolygon')
                  AND NOT ST_IsEmpty(geom)
            """).fetchall()

        field_counts = {}
        for row in rows:
            properties = row.get("properties") or {}
            if not isinstance(properties, dict):
                continue
            for field, value in properties.items():
                if _is_json_number(value):
                    field_counts[field] = field_counts.get(field, 0) + 1

        numeric_fields = [
            {"name": field, "numeric_feature_count": count}
            for field, count in sorted(field_counts.items(), key=lambda item: item[0].lower())
        ]

        return {
            "polygon_feature_count": len(rows),
            "numeric_fields": numeric_fields,
            "message": (
                "Select numeric attributes from uploaded polygon features."
                if rows else
                "Upload a GeoJSON layer containing Polygon or MultiPolygon features first."
            )
        }

    except Exception as exc:
        print("Suitability field discovery error:", str(exc))
        raise HTTPException(
            status_code=500,
            detail="Could not inspect uploaded polygon attributes."
        ) from exc


@app.post("/api/analysis/suitability")
async def site_suitability_analysis(request: Request):
    """
    Run a weighted-overlay suitability analysis over uploaded polygon features.

    Each criterion references a numeric property and a preference direction:
    'higher' means larger values are more suitable; 'lower' means smaller
    values are more suitable. Every criterion weight must be positive and
    weights must total 100.
    """
    try:
        payload = await request.json()
    except Exception as exc:
        raise HTTPException(status_code=400, detail="Request body must be valid JSON.") from exc

    criteria = payload.get("criteria") if isinstance(payload, dict) else None
    if not isinstance(criteria, list) or not 2 <= len(criteria) <= 10:
        raise HTTPException(
            status_code=400,
            detail="Select between 2 and 10 suitability criteria."
        )

    normalized_criteria = []
    seen_fields = set()
    total_weight = 0.0

    for item in criteria:
        if not isinstance(item, dict):
            raise HTTPException(status_code=400, detail="Each criterion must be an object.")

        field = item.get("field")
        direction = item.get("direction")
        weight = item.get("weight")

        if not isinstance(field, str) or not field.strip():
            raise HTTPException(status_code=400, detail="Every criterion needs a field name.")
        field = field.strip()

        if field in seen_fields:
            raise HTTPException(status_code=400, detail=f"Criterion '{field}' was selected more than once.")
        seen_fields.add(field)

        if direction not in ("higher", "lower"):
            raise HTTPException(
                status_code=400,
                detail=f"Criterion '{field}' must use direction 'higher' or 'lower'."
            )

        if not _is_json_number(weight) or float(weight) <= 0:
            raise HTTPException(
                status_code=400,
                detail=f"Criterion '{field}' must have a positive numeric weight."
            )

        weight = float(weight)
        total_weight += weight
        normalized_criteria.append({
            "field": field,
            "direction": direction,
            "weight": weight
        })

    if abs(total_weight - 100.0) > 0.01:
        raise HTTPException(
            status_code=400,
            detail=f"Criterion weights must total 100. Current total: {total_weight:g}."
        )

    try:
        with get_connection() as conn:
            rows = conn.execute("""
                SELECT id, name, category, properties,
                       ST_AsGeoJSON(geom)::json AS geometry
                FROM uploaded_features
                WHERE ST_GeometryType(geom) IN ('ST_Polygon', 'ST_MultiPolygon')
                  AND NOT ST_IsEmpty(geom)
                ORDER BY id
            """).fetchall()

        if not rows:
            raise HTTPException(
                status_code=400,
                detail="No uploaded polygon features found. Upload Polygon or MultiPolygon GeoJSON with numeric attributes."
            )

        # A feature is scored only when every selected criterion has a finite
        # numeric value. Incomplete features remain in the output, unranked.
        complete_rows = []
        incomplete_count = 0

        for row in rows:
            properties = row.get("properties") or {}
            values = {
                criterion["field"]: properties.get(criterion["field"])
                for criterion in normalized_criteria
            } if isinstance(properties, dict) else {}

            if all(_is_json_number(values[c["field"]]) for c in normalized_criteria):
                complete_rows.append((row, values))
            else:
                incomplete_count += 1

        if not complete_rows:
            raise HTTPException(
                status_code=400,
                detail="No polygon features contain numeric values for every selected criterion."
            )

        ranges = {}
        for criterion in normalized_criteria:
            field = criterion["field"]
            values = [float(row_values[field]) for _, row_values in complete_rows]
            ranges[field] = {"min": min(values), "max": max(values)}

        scored = []
        for row, values in complete_rows:
            criterion_scores = {}
            weighted_total = 0.0

            for criterion in normalized_criteria:
                field = criterion["field"]
                value = float(values[field])
                minimum = ranges[field]["min"]
                maximum = ranges[field]["max"]

                if maximum == minimum:
                    normalized_score = 50.0
                elif criterion["direction"] == "higher":
                    normalized_score = ((value - minimum) / (maximum - minimum)) * 100.0
                else:
                    normalized_score = ((maximum - value) / (maximum - minimum)) * 100.0

                normalized_score = max(0.0, min(100.0, normalized_score))
                criterion_scores[field] = round(normalized_score, 2)
                weighted_total += normalized_score * criterion["weight"] / 100.0

            score = round(weighted_total, 2)
            if score >= 75:
                suitability_class = "Highly suitable"
            elif score >= 40:
                suitability_class = "Moderately suitable"
            else:
                suitability_class = "Less suitable"

            scored.append({
                "row": row,
                "score": score,
                "suitability_class": suitability_class,
                "criterion_scores": criterion_scores
            })

        scored.sort(key=lambda item: (-item["score"], item["row"]["id"]))
        ranks = {item["row"]["id"]: index + 1 for index, item in enumerate(scored)}

        output_features = []
        for row in rows:
            properties = row.get("properties") or {}
            base_properties = dict(properties) if isinstance(properties, dict) else {}
            base_properties.update({
                "name": row.get("name") or base_properties.get("name") or f"Feature {row['id']}",
                "category": row.get("category") or base_properties.get("category") or "Uploaded",
                "source": "uploaded",
                "suitability_score": None,
                "suitability_class": "Insufficient data",
                "suitability_rank": None,
                "criterion_scores": {}
            })

            scored_item = next((item for item in scored if item["row"]["id"] == row["id"]), None)
            if scored_item:
                base_properties.update({
                    "suitability_score": scored_item["score"],
                    "suitability_class": scored_item["suitability_class"],
                    "suitability_rank": ranks[row["id"]],
                    "criterion_scores": scored_item["criterion_scores"]
                })

            output_features.append({
                "type": "Feature",
                "id": row["id"],
                "geometry": row["geometry"],
                "properties": base_properties
            })

        rankings = [
            {
                "rank": ranks[item["row"]["id"]],
                "id": item["row"]["id"],
                "name": item["row"].get("name") or f"Feature {item['row']['id']}",
                "score": item["score"],
                "suitability_class": item["suitability_class"]
            }
            for item in scored
        ]

        return {
            "type": "FeatureCollection",
            "features": output_features,
            "summary": {
                "total_polygon_features": len(rows),
                "scored_features": len(scored),
                "incomplete_features": incomplete_count,
                "criteria": [
                    {
                        **criterion,
                        "minimum": ranges[criterion["field"]]["min"],
                        "maximum": ranges[criterion["field"]]["max"]
                    }
                    for criterion in normalized_criteria
                ],
                "method": "Min-max normalization with weighted linear combination",
                "classification": {
                    "high": "75-100",
                    "moderate": "40-74.99",
                    "low": "0-39.99"
                }
            },
            "rankings": rankings
        }

    except HTTPException:
        raise
    except Exception as exc:
        print("Site suitability analysis error:", str(exc))
        raise HTTPException(
            status_code=500,
            detail="Could not complete site suitability analysis."
        ) from exc
