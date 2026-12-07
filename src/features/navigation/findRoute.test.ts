import { describe, expect, it } from "vitest";
import {
  findShortestRoute,
  normalizedMapPoint,
  resolveDestinationRouteNode,
} from "@/features/navigation/findRoute";
import {
  fromMapLatLng,
  getMapAspectRatio,
  getMapBounds,
  toMapLatLng,
} from "@/components/MapCanvas";

const nodes = [
  { id: "a", x: 0, y: 0, label: "Entrance", node_type: "entrance", map_id: "m-out", building_id: "b1", floor_id: null, marker_id: "mk1" },
  { id: "b", x: 0.5, y: 0.5, label: "Lift", node_type: "elevator", map_id: "m-out", building_id: null, floor_id: null, marker_id: null },
  { id: "c", x: 1, y: 1, label: "Room 204", node_type: "room", map_id: "m-floor2", building_id: "b2", floor_id: "f2", marker_id: "mk2" },
];

describe("findShortestRoute", () => {
  it("finds the least-distance path", () => {
    const path = findShortestRoute(
      nodes,
      [
        { from_node_id: "a", to_node_id: "c", distance_m: 20, is_accessible: true, is_bidirectional: true },
        { from_node_id: "a", to_node_id: "b", distance_m: 5, is_accessible: true, is_bidirectional: true },
        { from_node_id: "b", to_node_id: "c", distance_m: 5, is_accessible: true, is_bidirectional: true },
      ],
      "a",
      "c",
    );
    expect(path.map((node) => node.id)).toEqual(["a", "b", "c"]);
  });

  it("excludes inaccessible edges when requested", () => {
    expect(() =>
      findShortestRoute(
        nodes,
        [{ from_node_id: "a", to_node_id: "c", distance_m: 2, is_accessible: false, is_bidirectional: true }],
        "a",
        "c",
        true,
      ),
    ).toThrow("No accessible route");
  });

  it("rejects unknown endpoints and returns a single-node route", () => {
    expect(() => findShortestRoute(nodes, [], "missing", "c")).toThrow("Choose a valid");
    expect(findShortestRoute(nodes, [], "a", "a")).toEqual([nodes[0]]);
  });
});

describe("resolveDestinationRouteNode", () => {
  const maps = [
    { id: "m-out", map_type: "outdoor" as const, floor_id: null },
    { id: "m-floor2", map_type: "floor" as const, floor_id: "f2" },
  ];
  const markers = [
    { id: "mk1", map_id: "m-out", building_id: "b1", floor_id: null, room_id: null, facility_id: null, x: 0.1, y: 0.1 },
    { id: "mk2", map_id: "m-floor2", building_id: null, floor_id: null, room_id: "r204", facility_id: null, x: 0.9, y: 0.9 },
  ];
  const buildings = [{ id: "b1", name: "Library" }, { id: "b2", name: "Science Wing" }];
  const rooms = [{ id: "r204", name: "Room 204", building_id: "b2", floor_id: "f2" }];
  const facilities = [
    { id: "fac1", name: "Quiet Study", building_id: "b2", floor_id: "f2", room_id: "r204" },
    { id: "fac-unlinked", name: "Parking Lot Z", building_id: null, floor_id: null, room_id: null },
  ];

  it("resolves building IDs to outdoor entrance route nodes", () => {
    const resolved = resolveDestinationRouteNode({
      destinationId: "b1",
      destinationType: "building",
      nodes,
      markers,
      buildings,
      facilities,
      rooms,
      maps,
    });
    expect(resolved.node?.id).toBe("a");
    expect(resolved.targetName).toBe("Library");
  });

  it("resolves facility IDs through room/floor/marker relationships", () => {
    const resolved = resolveDestinationRouteNode({
      destinationId: "fac1",
      destinationType: "facility",
      nodes,
      markers,
      buildings,
      facilities,
      rooms,
      maps,
    });
    expect(resolved.node?.id).toBe("c");
    expect(resolved.targetName).toBe("Quiet Study");
  });

  it("returns null node with target name when no route node is linked", () => {
    const resolved = resolveDestinationRouteNode({
      destinationId: "fac-unlinked",
      destinationType: "facility",
      nodes,
      markers,
      buildings,
      facilities,
      rooms,
      maps,
    });
    expect(resolved.node).toBeNull();
    expect(resolved.targetName).toBe("Parking Lot Z");
  });
});

describe("normalizedMapPoint and MapCanvas aspect ratio coordinates", () => {
  it("clamps persisted coordinates to the normalized map bounds", () => {
    expect(normalizedMapPoint({ x: -0.2, y: 1.4 })).toEqual({ x: 0, y: 1 });
    expect(() => normalizedMapPoint({ x: Number.NaN, y: 0 })).toThrow("finite numbers");
  });

  it("preserves landscape and portrait aspect ratios and round-trips normalized points", () => {
    const landscapeAspect = getMapAspectRatio(1600, 800);
    expect(landscapeAspect).toBe(2);
    expect(getMapBounds(landscapeAspect)).toEqual([[-1, 0], [0, 2]]);

    const [lat, lng] = toMapLatLng({ x: 0.75, y: 0.25 }, landscapeAspect);
    expect(lat).toBeCloseTo(-0.25);
    expect(lng).toBeCloseTo(1.5);
    expect(fromMapLatLng({ lat, lng }, landscapeAspect)).toEqual({ x: 0.75, y: 0.25 });

    const portraitAspect = getMapAspectRatio(600, 1200);
    expect(portraitAspect).toBe(0.5);
    expect(getMapAspectRatio(null, null)).toBe(1);
  });
});
