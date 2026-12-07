export type GraphNode = {
  id: string;
  x: number;
  y: number;
  label: string | null;
  node_type: string;
  map_id?: string;
  building_id?: string | null;
  floor_id?: string | null;
  marker_id?: string | null;
};

export type GraphEdge = {
  from_node_id: string;
  to_node_id: string;
  distance_m: number;
  is_accessible: boolean;
  is_bidirectional: boolean;
};

export type DestinationType = "building" | "facility" | "room" | "node";

export type MarkerTarget = {
  id: string;
  map_id: string;
  building_id: string | null;
  floor_id: string | null;
  room_id: string | null;
  facility_id: string | null;
  x: number;
  y: number;
};

export type BuildingTarget = {
  id: string;
  name: string;
};

export type FacilityTarget = {
  id: string;
  name: string;
  building_id: string | null;
  floor_id: string | null;
  room_id: string | null;
};

export type RoomTarget = {
  id: string;
  name: string;
  building_id: string;
  floor_id: string;
};

export type MapTarget = {
  id: string;
  map_type: "outdoor" | "floor";
  floor_id: string | null;
};

export function findShortestRoute<TNode extends GraphNode>(
  nodes: TNode[],
  edges: GraphEdge[],
  startId: string,
  destinationId: string,
  accessibleOnly = false,
): TNode[] {
  const nodeById = new Map(nodes.map((node) => [node.id, node]));
  if (!nodeById.has(startId) || !nodeById.has(destinationId)) {
    throw new Error("Choose a valid starting point and destination.");
  }
  if (startId === destinationId) return [nodeById.get(startId)!];

  const adjacency = new Map<string, Array<{ id: string; distance: number }>>();
  for (const edge of edges) {
    if (!Number.isFinite(edge.distance_m) || edge.distance_m < 0) continue;
    if (accessibleOnly && !edge.is_accessible) continue;
    if (!nodeById.has(edge.from_node_id) || !nodeById.has(edge.to_node_id)) continue;
    const from = adjacency.get(edge.from_node_id) ?? [];
    from.push({ id: edge.to_node_id, distance: edge.distance_m });
    adjacency.set(edge.from_node_id, from);
    if (edge.is_bidirectional) {
      const to = adjacency.get(edge.to_node_id) ?? [];
      to.push({ id: edge.from_node_id, distance: edge.distance_m });
      adjacency.set(edge.to_node_id, to);
    }
  }

  const distances = new Map(nodes.map((node) => [node.id, Number.POSITIVE_INFINITY]));
  const previous = new Map<string, string>();
  const unvisited = new Set(nodes.map((node) => node.id));
  distances.set(startId, 0);

  while (unvisited.size > 0) {
    let current: string | undefined;
    let currentDistance = Number.POSITIVE_INFINITY;
    for (const id of unvisited) {
      const distance = distances.get(id) ?? Number.POSITIVE_INFINITY;
      if (distance < currentDistance) {
        current = id;
        currentDistance = distance;
      }
    }
    if (!current || !Number.isFinite(currentDistance)) break;
    if (current === destinationId) break;
    unvisited.delete(current);

    for (const neighbour of adjacency.get(current) ?? []) {
      if (!unvisited.has(neighbour.id)) continue;
      const nextDistance = currentDistance + neighbour.distance;
      if (nextDistance < (distances.get(neighbour.id) ?? Number.POSITIVE_INFINITY)) {
        distances.set(neighbour.id, nextDistance);
        previous.set(neighbour.id, current);
      }
    }
  }

  if (!Number.isFinite(distances.get(destinationId))) {
    throw new Error(
      accessibleOnly
        ? "No accessible route connects these locations."
        : "No route connects these locations.",
    );
  }

  const path: TNode[] = [];
  let cursor: string | undefined = destinationId;
  while (cursor) {
    const node = nodeById.get(cursor);
    if (!node) throw new Error("The route contains an unavailable map location.");
    path.unshift(node);
    if (cursor === startId) break;
    cursor = previous.get(cursor);
  }
  if (path[0]?.id !== startId) throw new Error("No route connects these locations.");
  return path;
}

function findNearestNodeToMarker<TNode extends GraphNode>(
  nodes: TNode[],
  marker: MarkerTarget,
): TNode | null {
  const linked = nodes.find((node) => node.marker_id === marker.id);
  if (linked) return linked;

  const sameMapNodes = nodes.filter((node) => node.map_id === marker.map_id);
  if (!sameMapNodes.length) return null;

  let best = sameMapNodes[0];
  let bestDist = Math.hypot(best.x - marker.x, best.y - marker.y);
  for (let i = 1; i < sameMapNodes.length; i += 1) {
    const candidate = sameMapNodes[i];
    const dist = Math.hypot(candidate.x - marker.x, candidate.y - marker.y);
    if (dist < bestDist) {
      best = candidate;
      bestDist = dist;
    }
  }
  return best;
}

export function resolveDestinationRouteNode<TNode extends GraphNode>({
  destinationId,
  destinationType,
  nodes,
  markers,
  buildings,
  facilities,
  rooms,
  maps,
}: {
  destinationId: string;
  destinationType?: string | null;
  nodes: TNode[];
  markers: MarkerTarget[];
  buildings: BuildingTarget[];
  facilities: FacilityTarget[];
  rooms: RoomTarget[];
  maps: MapTarget[];
}): { node: TNode | null; targetName: string | null } {
  if (!destinationId) return { node: null, targetName: null };

  const directNode = nodes.find((node) => node.id === destinationId);
  if (destinationType === "node" || (!destinationType && directNode)) {
    return { node: directNode ?? null, targetName: directNode?.label ?? null };
  }

  const outdoorMapIds = new Set(maps.filter((m) => m.map_type === "outdoor").map((m) => m.id));
  const floorMapByFloorId = new Map(
    maps.filter((m) => m.floor_id).map((m) => [m.floor_id!, m.id]),
  );

  const resolveByBuilding = (buildingId: string): TNode | null => {
    const buildingNodes = nodes.filter((node) => node.building_id === buildingId);
    if (buildingNodes.length > 0) {
      return (
        buildingNodes.find(
          (node) => node.map_id && outdoorMapIds.has(node.map_id) && node.node_type === "entrance",
        ) ??
        buildingNodes.find((node) => node.map_id && outdoorMapIds.has(node.map_id)) ??
        buildingNodes.find((node) => node.node_type === "entrance") ??
        buildingNodes[0]
      );
    }
    const buildingMarker = markers.find((marker) => marker.building_id === buildingId);
    if (buildingMarker) {
      return findNearestNodeToMarker(nodes, buildingMarker);
    }
    return null;
  };

  const resolveByRoom = (roomId: string): { node: TNode | null; targetName: string | null } => {
    const room = rooms.find((item) => item.id === roomId);
    const roomMarker = markers.find((marker) => marker.room_id === roomId);
    if (roomMarker) {
      const fromMarker = findNearestNodeToMarker(nodes, roomMarker);
      if (fromMarker) return { node: fromMarker, targetName: room?.name ?? null };
    }
    if (room) {
      const floorNodes = nodes.filter(
        (node) =>
          node.floor_id === room.floor_id ||
          (node.map_id && floorMapByFloorId.get(room.floor_id) === node.map_id),
      );
      if (floorNodes.length > 0) {
        return {
          node: floorNodes.find((node) => node.node_type === "room") ?? floorNodes[0],
          targetName: room.name,
        };
      }
      return { node: resolveByBuilding(room.building_id), targetName: room.name };
    }
    return { node: null, targetName: null };
  };

  const facility = facilities.find((item) => item.id === destinationId);
  if (destinationType === "facility" || (!destinationType && facility)) {
    if (!facility) return { node: null, targetName: null };
    const facilityMarker = markers.find((marker) => marker.facility_id === facility.id);
    if (facilityMarker) {
      const fromMarker = findNearestNodeToMarker(nodes, facilityMarker);
      if (fromMarker) return { node: fromMarker, targetName: facility.name };
    }
    if (facility.room_id) {
      const fromRoom = resolveByRoom(facility.room_id);
      if (fromRoom.node) return { node: fromRoom.node, targetName: facility.name };
    }
    if (facility.floor_id) {
      const floorNode = nodes.find(
        (node) =>
          node.floor_id === facility.floor_id ||
          (node.map_id && floorMapByFloorId.get(facility.floor_id!) === node.map_id),
      );
      if (floorNode) return { node: floorNode, targetName: facility.name };
    }
    if (facility.building_id) {
      return { node: resolveByBuilding(facility.building_id), targetName: facility.name };
    }
    return { node: null, targetName: facility.name };
  }

  const room = rooms.find((item) => item.id === destinationId);
  if (destinationType === "room" || (!destinationType && room)) {
    return resolveByRoom(destinationId);
  }

  const building = buildings.find((item) => item.id === destinationId);
  if (destinationType === "building" || (!destinationType && building)) {
    return {
      node: resolveByBuilding(destinationId),
      targetName: building?.name ?? null,
    };
  }

  return { node: null, targetName: null };
}

export function normalizedMapPoint(point: { x: number; y: number }) {
  if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) {
    throw new Error("Map coordinates must be finite numbers.");
  }
  return {
    x: Math.min(1, Math.max(0, point.x)),
    y: Math.min(1, Math.max(0, point.y)),
  };
}
