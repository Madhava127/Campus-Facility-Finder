import { beforeEach, describe, expect, it, vi } from "vitest";
import { ensureAffectedRows, getErrorMessage, isUniqueViolation } from "@/lib/errors";
import {
  buildFacilitySearchOrClause,
  listCurrentAnnouncements,
  sanitizeSearchTerm,
  searchFacilities,
} from "@/services/campus";

const { mockFrom } = vi.hoisted(() => ({
  mockFrom: vi.fn(),
}));

vi.mock("@/lib/supabase", () => ({
  supabase: { from: mockFrom },
  requireSupabase: () => ({ from: mockFrom }),
}));

function makeBuilder(result: { data?: unknown; error?: unknown; count?: number | null }) {
  const calls: Array<{ method: string; args: unknown[] }> = [];
  const builder: Record<string, unknown> = {};
  const chainMethods = [
    "select",
    "eq",
    "neq",
    "in",
    "not",
    "lte",
    "or",
    "order",
    "range",
    "limit",
    "is",
  ];
  for (const method of chainMethods) {
    builder[method] = (...args: unknown[]) => {
      calls.push({ method, args });
      return builder;
    };
  }
  builder.then = (resolve: (value: unknown) => unknown) =>
    Promise.resolve(
      resolve({
        data: result.data ?? [],
        error: result.error ?? null,
        count: result.count ?? null,
      }),
    );
  return { builder, calls };
}

describe("errors helpers", () => {
  it("maps PostgREST and Postgres error codes without exposing raw internals", () => {
    expect(getErrorMessage({ code: "23505", message: "duplicate key value violates unique constraint" })).toBe(
      "A matching record already exists.",
    );
    expect(getErrorMessage({ code: "23503", message: "fk violation" })).toBe(
      "This action conflicts with related campus records.",
    );
    expect(getErrorMessage({ code: "42501", message: "rls policy" })).toBe(
      "You do not have permission to perform this action.",
    );
    expect(isUniqueViolation({ code: "23505" })).toBe(true);
    expect(isUniqueViolation({ code: "23503" })).toBe(false);
  });

  it("throws permission error when mutation affects 0 rows", () => {
    expect(() => ensureAffectedRows([])).toThrow("You do not have permission to modify this record");
    expect(ensureAffectedRows([{ id: "1" }])).toEqual([{ id: "1" }]);
  });
});

describe("facility search sanitization and query building", () => {
  beforeEach(() => {
    mockFrom.mockReset();
  });

  it("strips PostgREST filter injection characters from search input", () => {
    expect(sanitizeSearchTerm("Lab (A), name.eq.x_%*")).toBe("Lab A name eq x");
    const clause = buildFacilitySearchOrClause("E-204", ["b-1"], ["r-1"]);
    expect(clause).toContain("name.ilike.%E-204%");
    expect(clause).toContain("description.ilike.%E-204%");
    expect(clause).toContain("building_id.in.(b-1)");
    expect(clause).toContain("room_id.in.(r-1)");
  });

  it("searches across buildings, rooms, and filters by buildingId and floorId", async () => {
    const buildingMatchChain = makeBuilder({ data: [{ id: "b-1" }] });
    const roomMatchChain = makeBuilder({ data: [{ id: "r-1" }] });
    const facilitiesChain = makeBuilder({
      data: [
        {
          id: "fac-1",
          name: "Physics Lab",
          category: "Academic",
          description: "Optics",
          availability: "open",
          building_id: "b-1",
          floor_id: "f-1",
          room_id: "r-1",
          campus_id: "c-1",
          institution_id: "i-1",
        },
      ],
      count: 1,
    });
    const buildingLookupChain = makeBuilder({ data: [{ id: "b-1", name: "Science", code: "SCI" }] });
    const floorLookupChain = makeBuilder({ data: [{ id: "f-1", name: "Second Floor", level: 2 }] });
    const roomLookupChain = makeBuilder({
      data: [{ id: "r-1", name: "Lab 204", code: "E-204", department: "Physics" }],
    });

    let buildingCalls = 0;
    let roomCalls = 0;
    mockFrom.mockImplementation((table: string) => {
      if (table === "buildings") {
        buildingCalls += 1;
        return buildingCalls === 1 ? buildingMatchChain.builder : buildingLookupChain.builder;
      }
      if (table === "rooms") {
        roomCalls += 1;
        return roomCalls === 1 ? roomMatchChain.builder : roomLookupChain.builder;
      }
      if (table === "facilities") return facilitiesChain.builder;
      if (table === "floors") return floorLookupChain.builder;
      return makeBuilder({ data: [] }).builder;
    });

    const result = await searchFacilities({
      campusId: "c-1",
      search: "E-204",
      category: "Academic",
      buildingId: "b-1",
      floorId: "f-1",
    });

    expect(result.count).toBe(1);
    expect(result.items[0]).toMatchObject({
      name: "Physics Lab",
      buildingName: "Science",
      floorName: "Second Floor",
      roomCode: "E-204",
      roomDepartment: "Physics",
    });
    expect(facilitiesChain.calls).toContainEqual({ method: "eq", args: ["building_id", "b-1"] });
    expect(facilitiesChain.calls).toContainEqual({ method: "eq", args: ["floor_id", "f-1"] });
    expect(facilitiesChain.calls).toContainEqual({ method: "eq", args: ["category", "Academic"] });
  });
});

describe("listCurrentAnnouncements", () => {
  beforeEach(() => {
    mockFrom.mockReset();
  });

  it("filters published_at <= now and expires_at > now or null at the query level", async () => {
    const chain = makeBuilder({
      data: [{ id: "a1", title: "Notice", body: "Active", published_at: "2026-01-01T00:00:00Z", expires_at: null }],
    });
    mockFrom.mockReturnValue(chain.builder);

    const items = await listCurrentAnnouncements("campus-1", 3);
    expect(items).toHaveLength(1);
    expect(chain.calls.some((c) => c.method === "lte" && c.args[0] === "published_at")).toBe(true);
    expect(
      chain.calls.some(
        (c) =>
          c.method === "or" &&
          typeof c.args[0] === "string" &&
          c.args[0].includes("expires_at.is.null,expires_at.gt."),
      ),
    ).toBe(true);
    expect(chain.calls).toContainEqual({ method: "limit", args: [3] });
  });
});
