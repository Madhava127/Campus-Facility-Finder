import { useEffect, useMemo } from "react";
import * as L from "leaflet";
import {
  CircleMarker,
  ImageOverlay,
  MapContainer,
  Marker,
  Polyline,
  Popup,
  useMap,
  useMapEvents,
} from "react-leaflet";
import type { LatLngBoundsExpression } from "leaflet";
import type { MapMarker } from "@/types/database";

export type MapMarkerView = Pick<MapMarker, "id" | "x" | "y" | "label" | "marker_type">;
export type MapRoutePoint = { id: string; x: number; y: number; label: string | null; node_type: string };
export type MapRouteSegment = {
  id: string;
  from: { x: number; y: number };
  to: { x: number; y: number };
  is_accessible?: boolean;
};

const defaultMarkerIcon = L.divIcon({
  className: "campus-marker-icon",
  html: "<span></span>",
  iconAnchor: [9, 9],
  iconSize: [18, 18],
});

const selectedMarkerIcon = L.divIcon({
  className: "campus-marker-icon campus-marker-selected",
  html: "<span></span>",
  iconAnchor: [10, 10],
  iconSize: [20, 20],
});

const routeNodeIcon = L.divIcon({
  className: "campus-marker-icon campus-marker-route",
  html: "<span></span>",
  iconAnchor: [8, 8],
  iconSize: [16, 16],
});

export function getMapAspectRatio(
  imageWidth?: number | null,
  imageHeight?: number | null,
): number {
  if (imageWidth && imageHeight && imageWidth > 0 && imageHeight > 0) {
    return imageWidth / imageHeight;
  }
  return 1;
}

export function getMapBounds(aspectRatio: number): LatLngBoundsExpression {
  return [
    [-1, 0],
    [0, aspectRatio],
  ];
}

export function toMapLatLng(point: { x: number; y: number }, aspectRatio: number): [number, number] {
  return [-point.y, point.x * aspectRatio];
}

export function fromMapLatLng(
  latlng: { lat: number; lng: number },
  aspectRatio: number,
): { x: number; y: number } {
  const safeAspect = aspectRatio > 0 ? aspectRatio : 1;
  return {
    x: Math.max(0, Math.min(1, latlng.lng / safeAspect)),
    y: Math.max(0, Math.min(1, -latlng.lat)),
  };
}

function getIconForMarkerType(markerType: string) {
  if (markerType === "route") return routeNodeIcon;
  if (markerType === "selected") return selectedMarkerIcon;
  return defaultMarkerIcon;
}

function MapBoundsController({
  aspectRatio,
  imageUrl,
}: {
  aspectRatio: number;
  imageUrl: string;
}) {
  const map = useMap();
  useEffect(() => {
    const bounds = getMapBounds(aspectRatio);
    map.setMaxBounds(bounds);
    map.fitBounds(bounds, { animate: false });
  }, [aspectRatio, imageUrl, map]);
  return null;
}

function MapClickHandler({
  aspectRatio,
  onMapClick,
}: {
  aspectRatio: number;
  onMapClick?: (point: { x: number; y: number }) => void;
}) {
  useMapEvents({
    click(event) {
      if (!onMapClick) return;
      onMapClick(fromMapLatLng(event.latlng, aspectRatio));
    },
  });
  return null;
}

export function MapCanvas({
  imageUrl,
  imageWidth,
  imageHeight,
  markers,
  route = [],
  routeSegments = [],
  onMapClick,
  onMarkerMove,
}: {
  imageUrl: string;
  imageWidth?: number | null;
  imageHeight?: number | null;
  markers: MapMarkerView[];
  route?: MapRoutePoint[];
  routeSegments?: MapRouteSegment[];
  onMapClick?: (point: { x: number; y: number }) => void;
  onMarkerMove?: (markerId: string, point: { x: number; y: number }) => void;
}) {
  const aspectRatio = useMemo(
    () => getMapAspectRatio(imageWidth, imageHeight),
    [imageWidth, imageHeight],
  );
  const imageBounds = useMemo(() => getMapBounds(aspectRatio), [aspectRatio]);

  const routePositions = useMemo(
    () => route.map((node) => toMapLatLng(node, aspectRatio)),
    [aspectRatio, route],
  );

  const segmentLines = useMemo(
    () =>
      routeSegments.map((segment) => ({
        id: segment.id,
        is_accessible: segment.is_accessible ?? true,
        positions: [
          toMapLatLng(segment.from, aspectRatio),
          toMapLatLng(segment.to, aspectRatio),
        ] as [[number, number], [number, number]],
      })),
    [aspectRatio, routeSegments],
  );

  return (
    <div className="map-frame">
      <MapContainer
        bounds={imageBounds}
        className="campus-map"
        crs={L.CRS.Simple}
        maxBounds={imageBounds}
        maxBoundsViscosity={0.85}
        maxZoom={3}
        minZoom={-2}
        scrollWheelZoom
      >
        <MapBoundsController aspectRatio={aspectRatio} imageUrl={imageUrl} />
        <ImageOverlay bounds={imageBounds} url={imageUrl} />
        {segmentLines.map((segment) => (
          <Polyline
            key={segment.id}
            pathOptions={{
              color: segment.is_accessible ? "#0f766e" : "#d97706",
              dashArray: segment.is_accessible ? undefined : "6 6",
              opacity: 0.78,
              weight: 3,
            }}
            positions={segment.positions}
          />
        ))}
        {markers.map((marker) => {
          const position = toMapLatLng(marker, aspectRatio);
          const fillColor =
            marker.marker_type === "selected"
              ? "#2563eb"
              : marker.marker_type === "route"
                ? "#0f766e"
                : "#172554";
          const pathOptions = {
            color: "#ffffff",
            fillColor,
            fillOpacity: 1,
            weight: 2,
          };
          return onMarkerMove ? (
            <Marker
              draggable
              eventHandlers={{
                dragend(event) {
                  const point = event.target.getLatLng();
                  onMarkerMove(marker.id, fromMapLatLng(point, aspectRatio));
                },
              }}
              icon={getIconForMarkerType(marker.marker_type)}
              key={marker.id}
              position={position}
            >
              <Popup>{marker.label}</Popup>
            </Marker>
          ) : (
            <CircleMarker
              center={position}
              key={marker.id}
              pathOptions={pathOptions}
              radius={marker.marker_type === "route" ? 6 : 8}
            >
              <Popup>{marker.label}</Popup>
            </CircleMarker>
          );
        })}
        {routePositions.length > 1 && (
          <Polyline positions={routePositions} pathOptions={{ color: "#2563eb", weight: 5 }} />
        )}
        <MapClickHandler aspectRatio={aspectRatio} onMapClick={onMapClick} />
      </MapContainer>
    </div>
  );
}
