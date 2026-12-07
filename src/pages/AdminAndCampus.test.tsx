import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AdminResourcePage, MapManagementPage } from "@/pages/AdminPages";
import { DirectionsPage, FacilitySearchPage } from "@/pages/CampusPages";

const { mockFrom, mockRpc, mockCreateSignedUrl, mockGetUser } = vi.hoisted(() => ({
  mockFrom: vi.fn(),
  mockRpc: vi.fn(),
  mockCreateSignedUrl: vi.fn(),
  mockGetUser: vi.fn(),
}));

const authState = {
  user: { id: "user-1", email: "user@uni.edu", user_metadata: { display_name: "Alex" } },
  session: { user: { id: "user-1" } },
  memberships: [],
  loading: false,
  refreshMemberships: vi.fn(),
  signIn: vi.fn(),
  signUp: vi.fn(),
  signOut: vi.fn(),
  requestPasswordReset: vi.fn(),
};

vi.mock("@/auth/AuthProvider", () => ({
  useAuth: () => authState,
}));

vi.mock("@/lib/supabase", () => {
  const client = {
    from: mockFrom,
    rpc: mockRpc,
    storage: {
      from: () => ({
        createSignedUrl: mockCreateSignedUrl,
        upload: vi.fn(),
        remove: vi.fn(),
      }),
    },
    auth: { getUser: mockGetUser },
  };
  return {
    supabase: client,
    requireSupabase: () => client,
  };
});

vi.mock("@/components/MapCanvas", () => ({
  MapCanvas: ({
    onMapClick,
    markers,
  }: {
    onMapClick?: (p: { x: number; y: number }) => void;
    markers: Array<{ id: string; label: string }>;
  }) => (
    <div>
      <div data-testid="map-marker-count">{markers.length}</div>
      {onMapClick && (
        <button type="button" onClick={() => onMapClick({ x: 0.4, y: 0.6 })}>
          Mock Click Map
        </button>
      )}
    </div>
  ),
}));

function renderWithRouter(ui: React.ReactNode, initialEntry: string, path: string) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[initialEntry]}>
        <Routes>
          <Route element={ui} path={path} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

function queryChain(result: { data?: unknown; error?: unknown; count?: number | null }) {
  const c: Record<string, unknown> = {};
  for (const m of ["select", "eq", "in", "not", "lte", "or", "order", "range", "limit", "is"]) {
    c[m] = () => c;
  }
  c.single = () => Promise.resolve({ data: Array.isArray(result.data) ? result.data[0] : result.data, error: result.error ?? null });
  c.maybeSingle = () => Promise.resolve({ data: Array.isArray(result.data) ? result.data[0] ?? null : result.data ?? null, error: result.error ?? null });
  c.then = (resolve: (value: unknown) => unknown) =>
    Promise.resolve(resolve({ data: result.data ?? [], error: result.error ?? null, count: result.count ?? null }));
  return c;
}

describe("Admin CRUD, Map markers, Facility Search, Favourites, and Directions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("populates and preserves building description during editing and detects 0-row delete denial", async () => {
    const updateSpy = vi.fn().mockReturnValue(queryChain({ data: [{ id: "b-1" }] }));
    const deleteSpy = vi.fn().mockReturnValue(queryChain({ data: [] }));

    mockFrom.mockImplementation((table: string) => {
      if (table === "campuses") return queryChain({ data: { institution_id: "inst-1" } });
      if (table === "buildings") {
        return {
          select: () =>
            queryChain({
              data: [
                {
                  id: "b-1",
                  name: "Engineering Hall",
                  code: "ENG",
                  description: "Original description",
                  address: "100 Main St",
                  is_public: true,
                },
              ],
            }),
          update: updateSpy,
          delete: deleteSpy,
        };
      }
      return queryChain({ data: [] });
    });

    renderWithRouter(<AdminResourcePage resource="buildings" />, "/admin/c-1/buildings", "/admin/:campusId/buildings");

    await waitFor(() => expect(screen.getByText("Engineering Hall")).toBeInTheDocument());
    await userEvent.click(screen.getByRole("button", { name: "Edit" }));

    const descInput = screen.getByLabelText("Description") as HTMLTextAreaElement;
    expect(descInput.value).toBe("Original description");

    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(updateSpy).toHaveBeenCalled());
    expect(updateSpy.mock.calls[0][0]).toMatchObject({
      name: "Engineering Hall",
      description: "Original description",
      address: "100 Main St",
    });

    await userEvent.click(screen.getByRole("button", { name: "Delete" }));
    const confirmDeleteButtons = screen.getAllByRole("button", { name: "Delete" });
    await userEvent.click(confirmDeleteButtons[confirmDeleteButtons.length - 1]);

    await waitFor(() =>
      expect(screen.getByText(/You do not have permission to delete this record/i)).toBeInTheDocument(),
    );
  });

  it("filters floors by selected building when editing a room", async () => {
    mockFrom.mockImplementation((table: string) => {
      if (table === "rooms") {
        return queryChain({
          data: [
            {
              id: "r-1",
              name: "Room 101",
              code: "101",
              department: "CS",
              building_id: "b-1",
              floor_id: "f-1",
              is_public: true,
            },
          ],
        });
      }
      if (table === "buildings") {
        return queryChain({
          data: [
            { id: "b-1", name: "Building A" },
            { id: "b-2", name: "Building B" },
          ],
        });
      }
      if (table === "floors") {
        return queryChain({
          data: [
            { id: "f-1", name: "A Floor 1", level: 1, building_id: "b-1" },
            { id: "f-2", name: "B Floor 1", level: 1, building_id: "b-2" },
          ],
        });
      }
      return queryChain({ data: [] });
    });

    renderWithRouter(<AdminResourcePage resource="rooms" />, "/admin/c-1/rooms", "/admin/:campusId/rooms");
    await waitFor(() => expect(screen.getByText("Room 101")).toBeInTheDocument());

    await userEvent.click(screen.getByRole("button", { name: "Edit" }));
    await waitFor(() => expect(screen.getByLabelText("Building")).toHaveValue("b-1"));

    expect(screen.getByRole("option", { name: /A Floor 1/i })).toBeInTheDocument();
    expect(screen.queryByRole("option", { name: /B Floor 1/i })).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Building"), { target: { value: "b-2" } });
    expect(screen.getByRole("option", { name: /B Floor 1/i })).toBeInTheDocument();
    expect(screen.queryByRole("option", { name: /A Floor 1/i })).not.toBeInTheDocument();
  });

  it("inserts floor map markers with num_nonnulls === 1 (room_id only, never building_id + floor_id)", async () => {
    const markerInsertSpy = vi.fn().mockReturnValue(queryChain({ data: [{ id: "mk-new" }] }));
    mockCreateSignedUrl.mockResolvedValue({ data: { signedUrl: "https://example.com/floor.png" }, error: null });

    mockFrom.mockImplementation((table: string) => {
      if (table === "campuses") {
        return queryChain({
          data: { id: "c-1", institution_id: "inst-1", name: "Main", slug: "main", description: null, is_public: true, is_active: true },
        });
      }
      if (table === "campus_maps") {
        return queryChain({
          data: [
            {
              id: "map-floor",
              institution_id: "inst-1",
              campus_id: "c-1",
              floor_id: "f-1",
              name: "Floor 1 Plan",
              map_type: "floor",
              image_path: "inst-1/c-1/floor.png",
              image_width: 1200,
              image_height: 800,
              is_public: false,
              is_published: false,
            },
          ],
        });
      }
      if (table === "rooms") {
        return queryChain({ data: [{ id: "r-101", name: "Lecture 101", code: "L101", floor_id: "f-1", building_id: "b-1" }] });
      }
      if (table === "map_markers") {
        return {
          select: () => queryChain({ data: [] }),
          insert: markerInsertSpy,
        };
      }
      return queryChain({ data: [] });
    });

    renderWithRouter(<MapManagementPage />, "/admin/c-1/map", "/admin/:campusId/map");
    await waitFor(() => expect(screen.getByText("Mock Click Map")).toBeInTheDocument());

    await userEvent.selectOptions(screen.getByLabelText("Location to place"), "r-101");
    await userEvent.click(screen.getByRole("button", { name: "Mock Click Map" }));

    await waitFor(() => expect(markerInsertSpy).toHaveBeenCalled());
    expect(markerInsertSpy.mock.calls[0][0]).toMatchObject({
      building_id: null,
      floor_id: null,
      room_id: "r-101",
      facility_id: null,
    });
  });

  it("prevents duplicate favourite insertion and deletes an already-saved favourite", async () => {
    const deleteFavSpy = vi.fn().mockReturnValue(queryChain({ data: [{ id: "fav-1" }] }));
    mockFrom.mockImplementation((table: string) => {
      if (table === "facilities") {
        return queryChain({
          data: [
            {
              id: "fac-1",
              name: "Main Library",
              category: "Library",
              description: "Books",
              availability: "open",
              building_id: "b-1",
              floor_id: null,
              room_id: null,
              campus_id: "c-1",
              institution_id: "inst-1",
            },
          ],
          count: 1,
        });
      }
      if (table === "favourites") {
        return {
          select: () => queryChain({ data: [{ id: "fav-1", building_id: null, room_id: null, facility_id: "fac-1", campus_id: "c-1" }] }),
          delete: deleteFavSpy,
        };
      }
      if (table === "buildings") return queryChain({ data: [{ id: "b-1", name: "Library Hall", code: "LIB" }] });
      return queryChain({ data: [] });
    });

    renderWithRouter(<FacilitySearchPage />, "/app/c-1/student/facilities", "/app/:campusId/student/facilities");
    await waitFor(() => expect(screen.getByText("Main Library")).toBeInTheDocument());

    const favButton = screen.getByRole("button", { name: "Remove from favourites" });
    expect(favButton).toHaveTextContent("Saved");
    await userEvent.click(favButton);
    await waitFor(() => expect(deleteFavSpy).toHaveBeenCalled());
  });

  it("respects profile preferred_accessible_routes and explains when only a non-accessible route exists", async () => {
    mockCreateSignedUrl.mockResolvedValue({ data: { signedUrl: "https://example.com/campus.png" }, error: null });
    mockFrom.mockImplementation((table: string) => {
      if (table === "profiles") {
        return queryChain({
          data: { id: "user-1", display_name: "Alex", preferred_accessible_routes: true },
        });
      }
      if (table === "route_nodes") {
        return queryChain({
          data: [
            { id: "n1", map_id: "m1", label: "Gate", node_type: "entrance", x: 0.1, y: 0.1, building_id: "b1", floor_id: null, marker_id: null },
            { id: "n2", map_id: "m1", label: "Hall", node_type: "entrance", x: 0.8, y: 0.8, building_id: "b2", floor_id: null, marker_id: null },
          ],
        });
      }
      if (table === "route_edges") {
        return queryChain({
          data: [{ id: "e1", from_node_id: "n1", to_node_id: "n2", distance_m: 10, is_accessible: false, is_bidirectional: true }],
        });
      }
      if (table === "campus_maps") {
        return queryChain({
          data: [{ id: "m1", name: "Outdoor", map_type: "outdoor", floor_id: null, image_path: "i/c/out.png", image_width: 1000, image_height: 800, is_public: true, is_published: true }],
        });
      }
      if (table === "buildings") {
        return queryChain({ data: [{ id: "b2", name: "Hall Building" }] });
      }
      return queryChain({ data: [] });
    });

    renderWithRouter(
      <DirectionsPage />,
      "/app/c-1/student/directions?destination=b2&type=building",
      "/app/:campusId/student/directions",
    );

    await waitFor(() => expect(screen.getByLabelText("Accessible route only")).toBeChecked());
    await waitFor(() => expect(screen.getByLabelText("Destination")).toHaveValue("n2"));

    await userEvent.selectOptions(screen.getByLabelText("Starting location"), "n1");
    await userEvent.click(screen.getByRole("button", { name: "Plan route" }));

    await waitFor(() =>
      expect(
        screen.getByText(/No accessible route connects these locations\. Uncheck 'Accessible route only'/i),
      ).toBeInTheDocument(),
    );
  });
});
