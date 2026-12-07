import { useEffect, useMemo, useState, type FormEvent } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { Heart, MapPin, Search } from "lucide-react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { useAuth } from "@/auth/AuthProvider";
import {
  Button,
  Card,
  EmptyState,
  ErrorState,
  FormField,
  LoadingState,
  PageTitle,
  StatusBadge,
} from "@/components/ui";
import { MapCanvas } from "@/components/MapCanvas";
import {
  findShortestRoute,
  resolveDestinationRouteNode,
  type GraphNode,
} from "@/features/navigation/findRoute";
import { AppError, ensureAffectedRows, getErrorMessage, isUniqueViolation } from "@/lib/errors";
import { requireSupabase } from "@/lib/supabase";
import {
  getBuildingDetails,
  getCampus,
  getCampusMap,
  getMapImageUrl,
  getUserProfile,
  listCampusBuildings,
  listCampusFloors,
  listCampusMapMarkers,
  listCurrentAnnouncements,
  listMapMarkers,
  listPublishedCampusMaps,
  searchFacilities,
} from "@/services/campus";
import { useInstitutionName } from "@/services/useInstitutionName";
import type { RouteEdge } from "@/types/database";

const feedbackSchema = z.object({
  category: z.enum(["map", "facility", "accessibility", "general"]),
  subject: z.string().min(3).max(120),
  message: z.string().min(10).max(4000),
});

type FavouriteRow = {
  id: string;
  building_id: string | null;
  room_id: string | null;
  facility_id: string | null;
  campus_id: string;
};

export function CampusDashboardPage({ mode = "student" }: { mode?: "student" | "faculty" }) {
  const { campusId = "" } = useParams();
  const institutionName = useInstitutionName(campusId);
  const campusQuery = useQuery({ queryKey: ["campus", campusId], queryFn: () => getCampus(campusId) });
  const facilitiesQuery = useQuery({
    queryKey: ["facility-count", campusId],
    queryFn: async () => {
      const { count, error } = await requireSupabase()
        .from("facilities")
        .select("id", { count: "exact", head: true })
        .eq("campus_id", campusId)
        .eq("is_public", true);
      if (error) throw error;
      return count ?? 0;
    },
    enabled: Boolean(campusId),
  });
  const announcementsQuery = useQuery({
    queryKey: ["announcements", campusId, "dashboard"],
    queryFn: () => listCurrentAnnouncements(campusId, 3),
    enabled: Boolean(campusId),
  });

  if (campusQuery.isLoading) return <LoadingState />;
  if (campusQuery.error) return <ErrorState error={campusQuery.error} />;
  if (!campusQuery.data) {
    return <EmptyState title="Campus not found" description="This campus may be private or unavailable." />;
  }
  return (
    <>
      <PageTitle
        title="Good morning"
        description={`Find your next class, explore ${campusQuery.data.name}, or pick up where you left off.`}
      />
      <Card className="finder-panel">
        <p className="eyebrow">{institutionName.toUpperCase()}</p>
        <h2>Where are you headed?</h2>
        <CampusSearch campusId={campusId} mode={mode} />
      </Card>
      <div className="quick-links">
        {[
          { label: "Classrooms", category: "Academic" },
          { label: "Libraries", category: "Library" },
          { label: "Labs", category: "Academic" },
          { label: "Dining", category: "Dining" },
          { label: "Health", category: "Health" },
          { label: "Parking", category: "Parking" },
        ].map((item) => (
          <Link
            className="quick-link"
            key={item.label}
            to={`/app/${campusId}/${mode}/facilities?category=${encodeURIComponent(item.category)}`}
          >
            <span className="icon-tile">
              <MapPin size={17} />
            </span>
            <strong>{item.label}</strong>
          </Link>
        ))}
      </div>
      <div className="dashboard-columns">
        <CampusMapPanel campusId={campusId} mode={mode} />
        <Card>
          <div className="section-heading compact">
            <h2>Campus essentials</h2>
            <span className="muted">{facilitiesQuery.data ?? "—"} facilities</span>
          </div>
          <div className="stack-list">
            {announcementsQuery.isLoading && <LoadingState label="Loading announcements…" />}
            {announcementsQuery.error && <ErrorState error={announcementsQuery.error} />}
            {announcementsQuery.data?.map((announcement) => (
              <article className="list-row" key={announcement.id}>
                <div>
                  <strong>{announcement.title}</strong>
                  <p>{announcement.body}</p>
                </div>
              </article>
            ))}
            {!announcementsQuery.isLoading && !announcementsQuery.data?.length && (
              <p className="muted">No current announcements.</p>
            )}
          </div>
          <Button to={`/app/${campusId}/${mode}/announcements`} variant="secondary">
            All announcements
          </Button>
        </Card>
      </div>
      <Card className="recent-panel">
        <div className="section-heading compact">
          <h2>Recently viewed</h2>
          <Link to={`/app/${campusId}/${mode}/facilities`}>Search facilities</Link>
        </div>
        <p className="muted">Recent browsing history is not saved until a dedicated history feature is enabled.</p>
      </Card>
      <p className="form-note">
        {mode === "faculty" ? "Faculty workspace" : "Student workspace"} · Campus access is enforced by your account membership.
      </p>
    </>
  );
}

function CampusSearch({ campusId, mode }: { campusId: string; mode: "student" | "faculty" }) {
  const [query, setQuery] = useState("");
  const navigate = useNavigate();
  return (
    <form
      className="inline-search"
      onSubmit={(event) => {
        event.preventDefault();
        navigate(`/app/${campusId}/${mode}/facilities?q=${encodeURIComponent(query.trim())}`);
      }}
    >
      <Search aria-hidden="true" size={16} />
      <input
        aria-label="Search a building, facility, or room"
        placeholder="Search a building, facility, or room"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
      />
      <Button type="submit">Search</Button>
    </form>
  );
}

function CampusMapPanel({ campusId, mode }: { campusId: string; mode: "student" | "faculty" }) {
  const { data, isLoading, error } = useQuery({
    queryKey: ["campus-map", campusId],
    queryFn: async () => {
      const map = await getCampusMap(campusId);
      if (!map?.image_path) return { map, imageUrl: null, markers: [] };
      const [imageUrl, markers] = await Promise.all([
        getMapImageUrl(map.image_path),
        listMapMarkers(map.id),
      ]);
      return { map, imageUrl, markers };
    },
    enabled: Boolean(campusId),
  });
  return (
    <Card>
      <div className="section-heading compact">
        <h2>Campus map</h2>
        <Button to={`/app/${campusId}/${mode}/map`} variant="secondary">
          Open full map
        </Button>
      </div>
      {isLoading && <LoadingState label="Loading published campus map…" />}
      {error && <ErrorState error={error} />}
      {!isLoading && !error && !data?.imageUrl && (
        <EmptyState
          title="Map unavailable"
          description="A campus administrator has not published a map for this campus."
        />
      )}
      {data?.imageUrl && (
        <MapCanvas
          imageHeight={data.map?.image_height}
          imageUrl={data.imageUrl}
          imageWidth={data.map?.image_width}
          markers={data.markers}
        />
      )}
    </Card>
  );
}

export function FacilitySearchPage({
  visitor = false,
  mode = "student",
}: {
  visitor?: boolean;
  mode?: "student" | "faculty";
}) {
  const { campusId = "" } = useParams();
  const { user } = useAuth();
  const campusBase = visitor ? `/campus/${campusId}` : `/app/${campusId}/${mode}`;
  const [searchParams, setSearchParams] = useSearchParams();

  const urlQuery = searchParams.get("q") ?? "";
  const urlCategory = searchParams.get("category") ?? "All";
  const urlBuilding = searchParams.get("building") ?? "";
  const urlFloor = searchParams.get("floor") ?? "";
  const urlPage = Math.max(0, Number.parseInt(searchParams.get("page") ?? "0", 10) || 0);

  const [queryInput, setQueryInput] = useState(urlQuery);

  useEffect(() => {
    setQueryInput(urlQuery);
  }, [urlQuery]);

  const buildingsQuery = useQuery({
    queryKey: ["campus-buildings", campusId],
    queryFn: () => listCampusBuildings(campusId),
    enabled: Boolean(campusId),
  });

  const floorsQuery = useQuery({
    queryKey: ["campus-floors", campusId],
    queryFn: () => listCampusFloors(campusId),
    enabled: Boolean(campusId),
  });

  const favouritesQuery = useQuery({
    queryKey: ["favourites-raw", user?.id, campusId],
    queryFn: async () => {
      if (!user) return [] as FavouriteRow[];
      const { data, error } = await requireSupabase()
        .from("favourites")
        .select("id,building_id,room_id,facility_id,campus_id")
        .eq("user_id", user.id)
        .eq("campus_id", campusId);
      if (error) throw error;
      return data;
    },
    enabled: Boolean(!visitor && user && campusId),
  });

  const favouriteByFacilityId = useMemo(
    () =>
      new Map(
        (favouritesQuery.data ?? [])
          .filter((item) => item.facility_id)
          .map((item) => [item.facility_id!, item.id]),
      ),
    [favouritesQuery.data],
  );

  const filteredFloors = useMemo(() => {
    const allFloors = floorsQuery.data ?? [];
    if (!urlBuilding) return allFloors;
    return allFloors.filter((floor) => floor.building_id === urlBuilding);
  }, [floorsQuery.data, urlBuilding]);

  const queryResult = useQuery({
    queryKey: ["facility-search", campusId, urlQuery, urlCategory, urlBuilding, urlFloor, urlPage],
    queryFn: () =>
      searchFacilities({
        campusId,
        search: urlQuery,
        category: urlCategory,
        buildingId: urlBuilding || undefined,
        floorId: urlFloor || undefined,
        from: urlPage * 20,
        pageSize: 20,
      }),
    enabled: Boolean(campusId),
  });

  function updateFilters(updates: {
    q?: string;
    category?: string;
    building?: string;
    floor?: string;
    page?: number;
  }) {
    const next = new URLSearchParams(searchParams);
    const nextQ = updates.q !== undefined ? updates.q : urlQuery;
    const nextCategory = updates.category !== undefined ? updates.category : urlCategory;
    const nextBuilding = updates.building !== undefined ? updates.building : urlBuilding;
    const nextFloor = updates.floor !== undefined ? updates.floor : urlFloor;
    const nextPage = updates.page !== undefined ? updates.page : 0;

    if (nextQ.trim()) next.set("q", nextQ.trim());
    else next.delete("q");

    if (nextCategory && nextCategory !== "All") next.set("category", nextCategory);
    else next.delete("category");

    if (nextBuilding) next.set("building", nextBuilding);
    else next.delete("building");

    if (nextFloor) next.set("floor", nextFloor);
    else next.delete("floor");

    if (nextPage > 0) next.set("page", String(nextPage));
    else next.delete("page");

    setSearchParams(next);
  }

  const hasActiveFilters = Boolean(
    urlQuery || urlCategory !== "All" || urlBuilding || urlFloor || queryInput.trim(),
  );
  const categories = ["All", "Academic", "Library", "Dining", "Sports", "Health", "Parking"];

  return (
    <>
      <PageTitle
        title="Search facilities"
        description="Find a place by name, building, department, or room number."
      />
      <Card>
        <form
          className="search-panel"
          onSubmit={(event) => {
            event.preventDefault();
            updateFilters({ q: queryInput, page: 0 });
          }}
        >
          <div className="inline-search">
            <Search size={16} />
            <input
              aria-label="Search facilities"
              placeholder="Search by name, building, department, or room"
              value={queryInput}
              onChange={(event) => setQueryInput(event.target.value)}
            />
            <Button type="submit">Search</Button>
          </div>
          <div className="filter-row">
            <label className="sr-only" htmlFor="facility-category">
              Category
            </label>
            <select
              id="facility-category"
              value={urlCategory}
              onChange={(event) => updateFilters({ category: event.target.value, page: 0 })}
            >
              {categories.map((item) => (
                <option key={item} value={item}>
                  {item === "All" ? "All categories" : item}
                </option>
              ))}
            </select>
            <label className="sr-only" htmlFor="facility-building">
              Building
            </label>
            <select
              id="facility-building"
              value={urlBuilding}
              onChange={(event) => {
                const nextBuilding = event.target.value;
                const keepFloor =
                  urlFloor &&
                  (floorsQuery.data ?? []).some(
                    (item) => item.id === urlFloor && (!nextBuilding || item.building_id === nextBuilding),
                  );
                updateFilters({
                  building: nextBuilding,
                  floor: keepFloor ? urlFloor : "",
                  page: 0,
                });
              }}
            >
              <option value="">All buildings</option>
              {buildingsQuery.data?.map((building) => (
                <option key={building.id} value={building.id}>
                  {building.name}
                  {building.code ? ` (${building.code})` : ""}
                </option>
              ))}
            </select>
            <label className="sr-only" htmlFor="facility-floor">
              Floor
            </label>
            <select
              id="facility-floor"
              value={urlFloor}
              onChange={(event) => updateFilters({ floor: event.target.value, page: 0 })}
            >
              <option value="">All floors</option>
              {filteredFloors.map((floor) => (
                <option key={floor.id} value={floor.id}>
                  {floor.name} · Level {floor.level}
                </option>
              ))}
            </select>
            {hasActiveFilters && (
              <Button
                variant="secondary"
                onClick={() => {
                  setQueryInput("");
                  setSearchParams(new URLSearchParams());
                }}
              >
                Clear filters
              </Button>
            )}
          </div>
        </form>
      </Card>
      {queryResult.isLoading && <LoadingState label="Searching campus facilities…" />}
      {queryResult.error && <ErrorState error={queryResult.error} />}
      {queryResult.data && (
        <>
          <div className="section-heading result-heading">
            <h2>{queryResult.data.count} facilities found</h2>
            <span className="muted">Sorted by name</span>
          </div>
          {!queryResult.data.items.length ? (
            <EmptyState
              title="No facilities found"
              description="Try another search term or clear your filters."
            />
          ) : (
            <div className="result-grid">
              {queryResult.data.items.map((facility) => {
                const locationBits = [
                  facility.buildingName,
                  facility.floorName ? `${facility.floorName} (L${facility.floorLevel ?? 0})` : null,
                  facility.roomCode ? `Room ${facility.roomCode}` : null,
                ].filter(Boolean);
                return (
                  <Card className="facility-card" key={facility.id}>
                    <div className="section-heading compact">
                      <span className="icon-tile">
                        <MapPin size={16} />
                      </span>
                      <StatusBadge>{facility.availability}</StatusBadge>
                    </div>
                    <p className="eyebrow">{facility.category}</p>
                    <h3>{facility.name}</h3>
                    {locationBits.length > 0 && <small className="muted">{locationBits.join(" · ")}</small>}
                    <p className="muted">{facility.description ?? "Campus facility"}</p>
                    <div className="card-actions">
                      {facility.building_id ? (
                        <Button to={`${campusBase}/buildings/${facility.building_id}`} variant="secondary">
                          Building details
                        </Button>
                      ) : (
                        <Button to={`${campusBase}/map`} variant="secondary">
                          View on map
                        </Button>
                      )}
                      <Button to={`${campusBase}/directions?destination=${facility.id}&type=facility`}>
                        Get directions
                      </Button>
                      {!visitor && (
                        <FavouriteButton
                          campusId={campusId}
                          existingFavouriteId={favouriteByFacilityId.get(facility.id)}
                          facilityId={facility.id}
                          institutionId={facility.institution_id}
                        />
                      )}
                    </div>
                  </Card>
                );
              })}
            </div>
          )}
          {queryResult.data.count > 20 && (
            <div className="pagination">
              <Button
                disabled={urlPage === 0}
                variant="secondary"
                onClick={() => updateFilters({ page: Math.max(0, urlPage - 1) })}
              >
                Previous
              </Button>
              <span>Page {urlPage + 1}</span>
              <Button
                disabled={(urlPage + 1) * 20 >= queryResult.data.count}
                variant="secondary"
                onClick={() => updateFilters({ page: urlPage + 1 })}
              >
                Next
              </Button>
            </div>
          )}
        </>
      )}
    </>
  );
}

function FavouriteButton({
  campusId,
  institutionId,
  facilityId,
  existingFavouriteId,
}: {
  campusId: string;
  institutionId: string;
  facilityId: string;
  existingFavouriteId?: string;
}) {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const [errorText, setErrorText] = useState("");
  const rawQueryKey = ["favourites-raw", user?.id, campusId] as const;

  const toggleMutation = useMutation({
    mutationFn: async () => {
      if (!user) throw new AppError("Sign in to save favourites.", "UNAUTHENTICATED");
      const client = requireSupabase();
      if (existingFavouriteId) {
        const { data, error } = await client
          .from("favourites")
          .delete()
          .eq("id", existingFavouriteId)
          .eq("user_id", user.id)
          .select("id");
        if (error) throw error;
        ensureAffectedRows(data, "Could not remove this favourite.");
        return { action: "removed" as const };
      }

      const { data: existing, error: lookupError } = await client
        .from("favourites")
        .select("id")
        .eq("user_id", user.id)
        .eq("facility_id", facilityId)
        .maybeSingle();
      if (lookupError) throw lookupError;
      if (existing) return { action: "already-saved" as const };

      const { error } = await client.from("favourites").insert({
        user_id: user.id,
        institution_id: institutionId,
        campus_id: campusId,
        facility_id: facilityId,
        building_id: null,
        room_id: null,
      });
      if (error) {
        if (isUniqueViolation(error)) {
          return { action: "already-saved" as const };
        }
        throw error;
      }
      return { action: "added" as const };
    },
    onMutate: async () => {
      setErrorText("");
      await queryClient.cancelQueries({ queryKey: rawQueryKey });
      const previous = queryClient.getQueryData<FavouriteRow[]>(rawQueryKey);
      if (user) {
        queryClient.setQueryData<FavouriteRow[]>(rawQueryKey, (old = []) => {
          if (existingFavouriteId) {
            return old.filter((item) => item.id !== existingFavouriteId);
          }
          return [
            ...old,
            {
              id: `optimistic-${facilityId}`,
              building_id: null,
              room_id: null,
              facility_id: facilityId,
              campus_id: campusId,
            },
          ];
        });
      }
      return { previous };
    },
    onError: (error, _vars, context) => {
      if (context?.previous !== undefined) {
        queryClient.setQueryData(rawQueryKey, context.previous);
      }
      setErrorText(getErrorMessage(error));
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: rawQueryKey });
      void queryClient.invalidateQueries({ queryKey: ["favourites", user?.id] });
    },
  });

  const isSaved = Boolean(existingFavouriteId);
  return (
    <span>
      <Button
        aria-label={isSaved ? "Remove from favourites" : "Save to favourites"}
        aria-pressed={isSaved}
        disabled={toggleMutation.isPending}
        variant={isSaved ? "primary" : "secondary"}
        onClick={() => toggleMutation.mutate()}
      >
        <Heart fill={isSaved ? "currentColor" : "none"} size={16} />
        {!user ? "Sign in to save" : isSaved ? "Saved" : "Save"}
      </Button>
      {errorText && <span className="field-error">{errorText}</span>}
    </span>
  );
}

export function BuildingDetailsPage({
  visitor = false,
  mode = "student",
}: {
  visitor?: boolean;
  mode?: "student" | "faculty";
}) {
  const { campusId = "", buildingId = "" } = useParams();
  const campusBase = visitor ? `/campus/${campusId}` : `/app/${campusId}/${mode}`;
  const query = useQuery({
    queryKey: ["building", buildingId],
    queryFn: () => getBuildingDetails(buildingId),
    enabled: Boolean(buildingId),
  });
  if (query.isLoading) return <LoadingState label="Loading building details…" />;
  if (query.error) return <ErrorState error={query.error} />;
  if (!query.data?.building) {
    return (
      <EmptyState
        title="Building not found"
        description="This building is unavailable or not public."
      />
    );
  }
  const { building, floors } = query.data;
  return (
    <>
      <PageTitle
        actions={
          <Button to={`${campusBase}/directions?destination=${building.id}&type=building`}>
            Get directions
          </Button>
        }
        description={building.description ?? "Building details and floor directory."}
        eyebrow={building.code ?? "BUILDING"}
        title={building.name}
      />
      <div className="dashboard-columns">
        <Card>
          <p className="eyebrow">BUILDING OVERVIEW</p>
          <h2>{building.name}</h2>
          <p>{building.address ?? "Campus location"}</p>
          <Button to={`${campusBase}/map`} variant="secondary">
            View on map
          </Button>
        </Card>
        <Card>
          <h2>Floor directory</h2>
          {floors.length ? (
            floors.map((floor) => (
              <div className="list-row" key={floor.id}>
                <div>
                  <strong>{floor.name}</strong>
                  <p>Level {floor.level}</p>
                </div>
                <Link
                  className="text-link"
                  to={`${campusBase}/facilities?building=${building.id}&floor=${floor.id}`}
                >
                  Browse facilities
                </Link>
              </div>
            ))
          ) : (
            <p className="muted">No public floors are listed for this building.</p>
          )}
        </Card>
      </div>
      {visitor && (
        <p className="form-note">Visitor view shows only information published for public access.</p>
      )}
    </>
  );
}

export function CampusMapPage() {
  const { campusId = "" } = useParams();
  const institutionName = useInstitutionName(campusId);
  const { data, isLoading, error } = useQuery({
    queryKey: ["campus-map", campusId],
    queryFn: async () => {
      const map = await getCampusMap(campusId);
      if (!map?.image_path) return { map, imageUrl: null, markers: [] };
      const [imageUrl, markers] = await Promise.all([
        getMapImageUrl(map.image_path),
        listMapMarkers(map.id),
      ]);
      return { map, imageUrl, markers };
    },
    enabled: Boolean(campusId),
  });
  if (isLoading) return <LoadingState label="Loading published campus map…" />;
  if (error) return <ErrorState error={error} />;
  if (!data?.imageUrl) {
    return (
      <EmptyState
        title="Campus map unavailable"
        description="A campus administrator must upload and publish a map before it can be viewed."
      />
    );
  }
  return (
    <>
      <PageTitle
        description="Find buildings, facilities, and walking routes across campus."
        eyebrow={institutionName.toUpperCase()}
        title="Explore campus"
      />
      <Card>
        <div className="map-toolbar">
          <p className="muted">{data.map?.name}</p>
        </div>
        <MapCanvas
          imageHeight={data.map?.image_height}
          imageUrl={data.imageUrl}
          imageWidth={data.map?.image_width}
          markers={data.markers}
        />
      </Card>
      <Card>
        <h2>Map legend</h2>
        <div className="legend-row">
          <span>Academic</span>
          <span>Library</span>
          <span>Dining</span>
          <span>Sports</span>
          <span>Health</span>
          <span>Parking</span>
          <span>Entrance</span>
          <span>Walking path</span>
        </div>
      </Card>
    </>
  );
}

export function DirectionsPage({ visitor = false }: { visitor?: boolean }) {
  const { campusId = "" } = useParams();
  const { user } = useAuth();
  const [searchParams] = useSearchParams();
  const urlDestination = searchParams.get("destination") ?? "";
  const urlDestinationType = searchParams.get("type");

  const [startId, setStartId] = useState("");
  const [destinationId, setDestinationId] = useState("");
  const [activeMapId, setActiveMapId] = useState("");
  const [accessibleOnly, setAccessibleOnly] = useState(false);
  const [accessibilityTouched, setAccessibilityTouched] = useState(false);
  const [route, setRoute] = useState<GraphNode[]>([]);
  const [errorText, setErrorText] = useState("");
  const [resolutionNotice, setResolutionNotice] = useState("");

  const profileQuery = useQuery({
    queryKey: ["profile", user?.id],
    queryFn: () => getUserProfile(user!.id),
    enabled: Boolean(user?.id),
  });

  useEffect(() => {
    if (!accessibilityTouched && profileQuery.data) {
      setAccessibleOnly(Boolean(profileQuery.data.preferred_accessible_routes));
    }
  }, [accessibilityTouched, profileQuery.data]);

  const data = useQuery({
    queryKey: ["route-graph", campusId],
    queryFn: async () => {
      const client = requireSupabase();
      const [
        { data: nodes, error: nodesError },
        { data: edges, error: edgesError },
        { data: buildings, error: buildingsError },
        { data: floors, error: floorsError },
        { data: facilities, error: facilitiesError },
        { data: rooms, error: roomsError },
      ] = await Promise.all([
        client.from("route_nodes").select("*").eq("campus_id", campusId).order("label"),
        client.from("route_edges").select("*").eq("campus_id", campusId),
        client.from("buildings").select("id,name").eq("campus_id", campusId).order("name"),
        client.from("floors").select("id,name,level,building_id").eq("campus_id", campusId).order("level"),
        client
          .from("facilities")
          .select("id,name,building_id,floor_id,room_id")
          .eq("campus_id", campusId)
          .order("name"),
        client.from("rooms").select("id,name,building_id,floor_id").eq("campus_id", campusId),
      ]);
      for (const err of [nodesError, edgesError, buildingsError, floorsError, facilitiesError, roomsError]) {
        if (err) throw err;
      }
      return {
        nodes: nodes ?? [],
        edges: (edges ?? []) as RouteEdge[],
        buildings: buildings ?? [],
        floors: floors ?? [],
        facilities: facilities ?? [],
        rooms: rooms ?? [],
      };
    },
    enabled: Boolean(campusId),
  });

  const mapsQuery = useQuery({
    queryKey: ["route-maps", campusId],
    queryFn: async () => {
      const maps = await listPublishedCampusMaps(campusId);
      const mapIds = maps.map((map) => map.id);
      const [markers, signedImages] = await Promise.all([
        listCampusMapMarkers(mapIds),
        Promise.all(
          maps.map(async (map) => ({
            mapId: map.id,
            imageUrl: map.image_path ? await getMapImageUrl(map.image_path) : null,
          })),
        ),
      ]);
      const imageByMapId = new Map(signedImages.map((item) => [item.mapId, item.imageUrl]));
      return { maps, markers, imageByMapId };
    },
    enabled: Boolean(campusId),
  });

  useEffect(() => {
    if (!urlDestination || !data.data || !mapsQuery.data) return;
    const resolved = resolveDestinationRouteNode({
      destinationId: urlDestination,
      destinationType: urlDestinationType,
      nodes: data.data.nodes,
      markers: mapsQuery.data.markers,
      buildings: data.data.buildings,
      facilities: data.data.facilities,
      rooms: data.data.rooms,
      maps: mapsQuery.data.maps,
    });
    if (resolved.node) {
      setDestinationId(resolved.node.id);
      setResolutionNotice(
        resolved.targetName
          ? `Destination "${resolved.targetName}" resolved to route point "${resolved.node.label ?? resolved.node.node_type}".`
          : "",
      );
      if (resolved.node.map_id) {
        setActiveMapId(resolved.node.map_id);
      }
    } else {
      setDestinationId("");
      setResolutionNotice(
        resolved.targetName
          ? `No route node is linked to "${resolved.targetName}" yet. Choose a nearby destination below.`
          : "The requested destination does not have a published route node yet. Choose a destination below.",
      );
    }
  }, [data.data, mapsQuery.data, urlDestination, urlDestinationType]);

  const maps = useMemo(() => mapsQuery.data?.maps ?? [], [mapsQuery.data?.maps]);
  const outdoorMap = maps.find((map) => map.map_type === "outdoor") ?? maps[0];

  useEffect(() => {
    if (!activeMapId && outdoorMap) {
      setActiveMapId(outdoorMap.id);
    }
  }, [activeMapId, outdoorMap]);

  const mapLabels = useMemo(() => {
    const floorById = new Map((data.data?.floors ?? []).map((floor) => [floor.id, floor]));
    const buildingById = new Map((data.data?.buildings ?? []).map((b) => [b.id, b]));
    return new Map(
      maps.map((map) => {
        if (map.map_type === "outdoor") return [map.id, `${map.name} (Outdoor)`];
        const floor = map.floor_id ? floorById.get(map.floor_id) : undefined;
        const building = floor ? buildingById.get(floor.building_id) : undefined;
        const prefix = building ? `${building.name} · ` : "";
        const suffix = floor ? `${floor.name} (Level ${floor.level})` : map.name;
        return [map.id, `${prefix}${suffix}`];
      }),
    );
  }, [data.data?.buildings, data.data?.floors, maps]);

  const nodeGroups = useMemo(() => {
    const grouped = new Map<string, NonNullable<typeof data.data>["nodes"]>();
    for (const node of data.data?.nodes ?? []) {
      const key = node.map_id;
      const list = grouped.get(key) ?? [];
      list.push(node);
      grouped.set(key, list);
    }
    return [...grouped.entries()].map(([mapId, nodes]) => ({
      mapId,
      label: mapLabels.get(mapId) ?? "Campus map",
      nodes,
    }));
  }, [data.data, mapLabels]);

  const routeMapSequence = useMemo(() => {
    const seen = new Set<string>();
    const ordered: string[] = [];
    for (const step of route) {
      if (step.map_id && !seen.has(step.map_id)) {
        seen.add(step.map_id);
        ordered.push(step.map_id);
      }
    }
    return ordered;
  }, [route]);

  const displayedMap = maps.find((item) => item.id === activeMapId) ?? outdoorMap;
  const displayedImageUrl = displayedMap ? mapsQuery.data?.imageByMapId.get(displayedMap.id) ?? null : null;
  const displayedMarkers = useMemo(() => {
    if (!displayedMap) return [];
    const baseMarkers = (mapsQuery.data?.markers ?? []).filter(
      (marker) => marker.map_id === displayedMap.id,
    );
    const routeNodeOverlay = (data.data?.nodes ?? [])
      .filter((node) => node.map_id === displayedMap.id && (node.id === startId || node.id === destinationId))
      .map((node) => ({
        id: `selected:${node.id}`,
        x: node.x,
        y: node.y,
        label: node.id === destinationId ? `Destination: ${node.label ?? node.node_type}` : `Start: ${node.label ?? node.node_type}`,
        marker_type: "selected",
      }));
    return [...baseMarkers, ...routeNodeOverlay];
  }, [data.data?.nodes, destinationId, displayedMap, mapsQuery.data?.markers, startId]);

  const displayedRouteForMap = useMemo(() => {
    if (!displayedMap) return [];
    return route.filter((step) => step.map_id === displayedMap.id);
  }, [displayedMap, route]);

  function calculateRoute(event: FormEvent) {
    event.preventDefault();
    setErrorText("");
    try {
      if (!data.data) throw new AppError("Navigation data is unavailable.", "NO_DATA");
      const calculated = findShortestRoute(
        data.data.nodes,
        data.data.edges,
        startId,
        destinationId,
        accessibleOnly,
      );
      setRoute(calculated);
      if (calculated[0]?.map_id) {
        setActiveMapId(calculated[0].map_id);
      }
    } catch (routeError) {
      setRoute([]);
      if (accessibleOnly && data.data && startId && destinationId) {
        try {
          findShortestRoute(data.data.nodes, data.data.edges, startId, destinationId, false);
          setErrorText(
            "No accessible route connects these locations. Uncheck 'Accessible route only' if you want to view a non-accessible path.",
          );
          return;
        } catch {
          // Neither accessible nor non-accessible route exists; show original message below
        }
      }
      setErrorText(getErrorMessage(routeError));
    }
  }

  const nodeChoices = data.data?.nodes ?? [];

  return (
    <>
      <PageTitle
        title="Walking directions"
        description="Choose map locations to calculate an outdoor or indoor route. Your current position is not tracked."
      />
      <Card>
        {data.isLoading && <LoadingState label="Loading navigation data…" />}
        {data.error && <ErrorState error={data.error} />}
        {resolutionNotice && (
          <p className="alert alert-warning" role="status">
            {resolutionNotice}
          </p>
        )}
        {errorText && <ErrorState error={errorText} />}
        {!data.isLoading && !data.error && !nodeChoices.length && (
          <EmptyState
            title="No route data available"
            description="A campus administrator must configure navigation nodes and paths."
          />
        )}
        {!!nodeChoices.length && (
          <form className="route-form" onSubmit={calculateRoute}>
            <FormField label="Starting location">
              <select
                required
                value={startId}
                onChange={(event) => setStartId(event.target.value)}
              >
                <option value="">Select a start</option>
                {nodeGroups.map((group) => (
                  <optgroup key={group.mapId} label={group.label}>
                    {group.nodes.map((node) => (
                      <option key={node.id} value={node.id}>
                        {node.label ?? node.node_type} ({node.node_type})
                      </option>
                    ))}
                  </optgroup>
                ))}
              </select>
            </FormField>
            <FormField label="Destination">
              <select
                required
                value={destinationId}
                onChange={(event) => setDestinationId(event.target.value)}
              >
                <option value="">Select a destination</option>
                {nodeGroups.map((group) => (
                  <optgroup key={group.mapId} label={group.label}>
                    {group.nodes.map((node) => (
                      <option key={node.id} value={node.id}>
                        {node.label ?? node.node_type} ({node.node_type})
                      </option>
                    ))}
                  </optgroup>
                ))}
              </select>
            </FormField>
            <label className="checkbox-field">
              <input
                checked={accessibleOnly}
                type="checkbox"
                onChange={(event) => {
                  setAccessibilityTouched(true);
                  setAccessibleOnly(event.target.checked);
                }}
              />{" "}
              Accessible route only
            </label>
            <Button disabled={data.isLoading} type="submit">
              Plan route
            </Button>
          </form>
        )}
        {maps.length > 1 && (
          <div className="form-actions" style={{ justifyContent: "flex-start", marginBottom: "12px" }}>
            <FormField label="Displayed map">
              <select value={displayedMap?.id ?? ""} onChange={(event) => setActiveMapId(event.target.value)}>
                {maps.map((map) => (
                  <option key={map.id} value={map.id}>
                    {mapLabels.get(map.id) ?? map.name}
                  </option>
                ))}
              </select>
            </FormField>
          </div>
        )}
        {routeMapSequence.length > 1 && (
          <div className="form-actions" style={{ justifyContent: "flex-start", marginBottom: "12px" }}>
            {routeMapSequence.map((mapId, index) => (
              <Button
                key={mapId}
                variant={displayedMap?.id === mapId ? "primary" : "secondary"}
                onClick={() => setActiveMapId(mapId)}
              >
                {index + 1}. {mapLabels.get(mapId) ?? "Map"}
              </Button>
            ))}
          </div>
        )}
        {mapsQuery.error && <ErrorState error={mapsQuery.error} />}
        {displayedImageUrl && (
          <MapCanvas
            imageHeight={displayedMap?.image_height}
            imageUrl={displayedImageUrl}
            imageWidth={displayedMap?.image_width}
            markers={displayedMarkers}
            route={displayedRouteForMap}
          />
        )}
        {route.length > 0 && (
          <ol className="route-steps">
            {route.map((node, index) => {
              const prev = index > 0 ? route[index - 1] : null;
              const mapChanged = prev && node.map_id && prev.map_id !== node.map_id;
              const mapLabel = node.map_id ? mapLabels.get(node.map_id) : undefined;
              return (
                <li key={node.id}>
                  <button
                    className="quiet-link"
                    style={{ background: "none", border: 0, cursor: "pointer", padding: 0, textAlign: "left" }}
                    type="button"
                    onClick={() => {
                      if (node.map_id) setActiveMapId(node.map_id);
                    }}
                  >
                    {index + 1}. {node.label ?? node.node_type}
                    {mapLabel ? ` — ${mapLabel}` : ""}
                    {mapChanged ? " (Map transition)" : ""}
                  </button>
                </li>
              );
            })}
          </ol>
        )}
        {visitor && (
          <p className="form-note">
            Directions use published route data and manual start selection; live positioning is not available.
          </p>
        )}
      </Card>
    </>
  );
}

export function FavouritesPage({ mode = "student" }: { mode?: "student" | "faculty" }) {
  const { user } = useAuth();
  const { campusId = "" } = useParams();
  const queryClient = useQueryClient();
  const campusBase = `/app/${campusId}/${mode}`;
  const [removeError, setRemoveError] = useState("");
  const query = useQuery({
    queryKey: ["favourites", user?.id, campusId],
    queryFn: async () => {
      if (!user) return [];
      const client = requireSupabase();
      const { data, error } = await client
        .from("favourites")
        .select("id,building_id,room_id,facility_id,campus_id")
        .eq("user_id", user.id)
        .eq("campus_id", campusId);
      if (error) throw error;
      const buildingIds = data.flatMap((item) => (item.building_id ? [item.building_id] : []));
      const roomIds = data.flatMap((item) => (item.room_id ? [item.room_id] : []));
      const facilityIds = data.flatMap((item) => (item.facility_id ? [item.facility_id] : []));
      const [buildings, rooms, facilities] = await Promise.all([
        buildingIds.length
          ? client.from("buildings").select("id,name").in("id", buildingIds)
          : Promise.resolve({ data: [], error: null }),
        roomIds.length
          ? client.from("rooms").select("id,name,building_id").in("id", roomIds)
          : Promise.resolve({ data: [], error: null }),
        facilityIds.length
          ? client.from("facilities").select("id,name,building_id").in("id", facilityIds)
          : Promise.resolve({ data: [], error: null }),
      ]);
      for (const targetError of [buildings.error, rooms.error, facilities.error]) {
        if (targetError) throw targetError;
      }
      const targetInfo = new Map<string, { name: string; buildingId: string | null }>([
        ...(buildings.data ?? []).map((item) => [`building:${item.id}`, { name: item.name, buildingId: item.id }] as const),
        ...(rooms.data ?? []).map((item) => [`room:${item.id}`, { name: item.name, buildingId: item.building_id }] as const),
        ...(facilities.data ?? []).map((item) => [`facility:${item.id}`, { name: item.name, buildingId: item.building_id }] as const),
      ]);
      return data.map((item) => {
        const type = item.facility_id ? "facility" : item.room_id ? "room" : "building";
        const targetId = item.facility_id ?? item.room_id ?? item.building_id;
        const info = targetId ? targetInfo.get(`${type}:${targetId}`) : undefined;
        const name = info?.name ?? "Saved location";
        const href =
          type === "building" && targetId
            ? `${campusBase}/buildings/${targetId}`
            : info?.buildingId
              ? `${campusBase}/buildings/${info.buildingId}`
              : `${campusBase}/facilities?q=${encodeURIComponent(name)}`;
        return {
          ...item,
          type,
          targetId,
          name,
          href,
          directionsHref: targetId ? `${campusBase}/directions?destination=${targetId}&type=${type}` : `${campusBase}/directions`,
        };
      });
    },
    enabled: Boolean(user),
  });
  const remove = useMutation({
    mutationFn: async (id: string) => {
      if (!user) throw new AppError("Sign in to manage favourites.", "UNAUTHENTICATED");
      const { data, error } = await requireSupabase()
        .from("favourites")
        .delete()
        .eq("id", id)
        .eq("user_id", user.id)
        .select("id");
      if (error) throw error;
      ensureAffectedRows(data, "Could not remove this favourite.");
    },
    onSuccess: () => {
      setRemoveError("");
      void queryClient.invalidateQueries({ queryKey: ["favourites", user?.id, campusId] });
      void queryClient.invalidateQueries({ queryKey: ["favourites-raw", user?.id, campusId] });
    },
    onError: (error) => setRemoveError(getErrorMessage(error)),
  });
  if (query.isLoading) return <LoadingState />;
  if (query.error) return <ErrorState error={query.error} />;
  return (
    <>
      <PageTitle title="Favourites" description="Your saved campus places." />
      {removeError && <ErrorState error={removeError} />}
      {!query.data?.length ? (
        <EmptyState
          title="No saved places yet"
          description="Save a facility from the search results to see it here."
          action={<Button to={`${campusBase}/facilities`}>Search facilities</Button>}
        />
      ) : (
        <div className="result-grid">
          {query.data.map((favourite) => (
            <Card key={favourite.id}>
              <h2>{favourite.name}</h2>
              <div className="card-actions">
                <Button to={favourite.href} variant="secondary">
                  Open saved place
                </Button>
                <Button to={favourite.directionsHref}>Directions</Button>
                <Button
                  disabled={remove.isPending}
                  variant="danger"
                  onClick={() => {
                    setRemoveError("");
                    remove.mutate(favourite.id);
                  }}
                >
                  Remove favourite
                </Button>
              </div>
            </Card>
          ))}
        </div>
      )}
    </>
  );
}

export function FeedbackPage({ admin = false }: { admin?: boolean }) {
  const { campusId = "" } = useParams();
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const [submitSuccess, setSubmitSuccess] = useState(false);
  const form = useForm<z.infer<typeof feedbackSchema>>({
    resolver: zodResolver(feedbackSchema),
    defaultValues: { category: "general" },
  });
  const list = useQuery({
    queryKey: ["feedback", campusId, user?.id, admin],
    queryFn: async () => {
      let request = requireSupabase()
        .from("feedback")
        .select("id,subject,message,status,category,created_at,user_id")
        .eq("campus_id", campusId)
        .order("created_at", { ascending: false })
        .limit(50);
      if (!admin && user) request = request.eq("user_id", user.id);
      const { data, error } = await request;
      if (error) throw error;
      return data;
    },
    enabled: Boolean(campusId && (admin || user)),
  });
  const submit = useMutation({
    mutationFn: async (values: z.infer<typeof feedbackSchema>) => {
      if (!user) throw new AppError("Sign in to submit feedback.", "UNAUTHENTICATED");
      const { data: campus, error: campusError } = await requireSupabase()
        .from("campuses")
        .select("institution_id")
        .eq("id", campusId)
        .single();
      if (campusError) throw campusError;
      const { error } = await requireSupabase().from("feedback").insert({
        ...values,
        user_id: user.id,
        institution_id: campus.institution_id,
        campus_id: campusId,
        status: "pending",
        is_public: false,
      });
      if (error) throw error;
    },
    onMutate: () => setSubmitSuccess(false),
    onSuccess: () => {
      setSubmitSuccess(true);
      form.reset({ category: "general", subject: "", message: "" });
      void queryClient.invalidateQueries({ queryKey: ["feedback", campusId, user?.id, admin] });
    },
  });
  return (
    <>
      <PageTitle
        title={admin ? "Feedback management" : "Feedback"}
        description={admin ? "Review and update campus feedback." : "Send feedback to your campus team."}
      />
      {admin ? (
        <Card>
          {list.isLoading && <LoadingState />}
          {list.error && <ErrorState error={list.error} />}
          {list.data?.map((item) => (
            <div className="list-row" key={item.id}>
              <div>
                <strong>{item.subject}</strong>
                <p>{item.message}</p>
                <small>
                  {item.category} · {new Date(item.created_at).toLocaleDateString()}
                </small>
              </div>
              <StatusBadge>{item.status}</StatusBadge>
              <FeedbackStatusSelect campusId={campusId} feedbackId={item.id} status={item.status} />
            </div>
          ))}
          {!list.isLoading && !list.data?.length && (
            <EmptyState title="No feedback" description="New campus feedback will appear here." />
          )}
        </Card>
      ) : (
        <div className="dashboard-columns">
          <Card>
            <h2>Send feedback</h2>
            {submit.error && <ErrorState error={submit.error} />}
            {submitSuccess && (
              <p className="alert alert-success" role="status">
                Feedback submitted.
              </p>
            )}
            <form
              className="form-stack"
              onSubmit={(event) => {
                event.preventDefault();
                void form.handleSubmit((values) => submit.mutateAsync(values))(event);
              }}
            >
              <FormField label="Category">
                <select {...form.register("category")}>
                  <option value="general">General</option>
                  <option value="map">Map</option>
                  <option value="facility">Facility</option>
                  <option value="accessibility">Accessibility</option>
                </select>
              </FormField>
              <FormField error={form.formState.errors.subject?.message} label="Subject">
                <input {...form.register("subject")} />
              </FormField>
              <FormField error={form.formState.errors.message?.message} label="Message">
                <textarea rows={5} {...form.register("message")} />
              </FormField>
              <Button disabled={submit.isPending} type="submit">
                {submit.isPending ? "Submitting…" : "Submit feedback"}
              </Button>
            </form>
          </Card>
          <Card>
            <h2>Feedback history</h2>
            {list.isLoading && <LoadingState />}
            {list.error && <ErrorState error={list.error} />}
            {list.data?.map((item) => (
              <div className="list-row" key={item.id}>
                <div>
                  <strong>{item.subject}</strong>
                  <p>{item.message}</p>
                </div>
                <StatusBadge>{item.status}</StatusBadge>
              </div>
            ))}
            {!list.isLoading && !list.data?.length && (
              <p className="muted">Your submitted feedback will appear here.</p>
            )}
          </Card>
        </div>
      )}
    </>
  );
}

function FeedbackStatusSelect({
  feedbackId,
  status,
  campusId,
}: {
  feedbackId: string;
  status: string;
  campusId: string;
}) {
  const client = useQueryClient();
  const [errorText, setErrorText] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <label className="status-select">
      <span className="sr-only">Update feedback status</span>
      <select
        disabled={busy}
        value={status}
        onChange={async (event) => {
          const nextStatus = event.target.value as "pending" | "in_progress" | "resolved";
          setErrorText("");
          setBusy(true);
          try {
            const { data, error } = await requireSupabase()
              .from("feedback")
              .update({ status: nextStatus })
              .eq("id", feedbackId)
              .eq("campus_id", campusId)
              .select("id");
            if (error) {
              setErrorText(getErrorMessage(error));
              return;
            }
            ensureAffectedRows(data, "Could not update feedback status.");
            void client.invalidateQueries({ queryKey: ["feedback", campusId] });
            void client.invalidateQueries({ queryKey: ["admin-overview", campusId] });
            void client.invalidateQueries({ queryKey: ["admin-reports", campusId] });
          } catch (err) {
            setErrorText(getErrorMessage(err));
          } finally {
            setBusy(false);
          }
        }}
      >
        <option value="pending">Pending</option>
        <option value="in_progress">In progress</option>
        <option value="resolved">Resolved</option>
      </select>
      {errorText && <span className="field-error">{errorText}</span>}
    </label>
  );
}

export function ProfilePage() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: ["profile", user?.id],
    queryFn: async () => {
      if (!user) throw new AppError("Sign in to view your profile.", "UNAUTHENTICATED");
      const { data, error } = await requireSupabase()
        .from("profiles")
        .select("*")
        .eq("id", user.id)
        .single();
      if (error) throw error;
      return data;
    },
    enabled: Boolean(user),
  });
  const [errorText, setErrorText] = useState("");
  const [saved, setSaved] = useState(false);
  const update = useMutation({
    mutationFn: async (formData: FormData) => {
      if (!user) throw new AppError("Sign in to update your profile.", "UNAUTHENTICATED");
      const { data, error } = await requireSupabase()
        .from("profiles")
        .update({
          display_name: String(formData.get("display_name") ?? "").trim(),
          preferred_accessible_routes: formData.get("accessible") === "on",
        })
        .eq("id", user.id)
        .select("id");
      if (error) throw error;
      ensureAffectedRows(data, "Could not update your profile.");
    },
    onMutate: () => {
      setErrorText("");
      setSaved(false);
    },
    onSuccess: () => {
      setErrorText("");
      setSaved(true);
      void queryClient.invalidateQueries({ queryKey: ["profile", user?.id] });
    },
    onError: (error) => {
      setSaved(false);
      setErrorText(getErrorMessage(error));
    },
  });
  if (query.isLoading) return <LoadingState />;
  if (query.error) return <ErrorState error={query.error} />;
  if (!query.data) {
    return (
      <EmptyState
        title="Profile unavailable"
        description="Your account profile has not been initialized."
      />
    );
  }
  return (
    <>
      <PageTitle title="Profile" description="Manage your account and routing preferences." />
      <Card className="form-card">
        {errorText && <ErrorState error={errorText} />}
        {saved && (
          <p className="alert alert-success" role="status">
            Profile updated.
          </p>
        )}
        <form
          className="form-stack"
          key={query.data.updated_at}
          onSubmit={(event) => {
            event.preventDefault();
            void update.mutateAsync(new FormData(event.currentTarget));
          }}
        >
          <FormField label="Display name">
            <input defaultValue={query.data.display_name} name="display_name" required />
          </FormField>
          <FormField label="Email">
            <input disabled value={user?.email ?? ""} />
          </FormField>
          <label className="checkbox-field">
            <input
              defaultChecked={query.data.preferred_accessible_routes}
              name="accessible"
              type="checkbox"
            />{" "}
            Prefer accessible routes
          </label>
          <Button disabled={update.isPending} type="submit">
            {update.isPending ? "Saving…" : "Save changes"}
          </Button>
        </form>
      </Card>
    </>
  );
}

export function AnnouncementsPage() {
  const { campusId = "" } = useParams();
  const query = useQuery({
    queryKey: ["announcements", campusId, "all"],
    queryFn: () => listCurrentAnnouncements(campusId, 50),
    enabled: Boolean(campusId),
  });
  return (
    <>
      <PageTitle title="Campus announcements" description="Published updates for this campus." />
      {query.isLoading && <LoadingState />}
      {query.error && <ErrorState error={query.error} />}
      {!query.isLoading && !query.data?.length && (
        <EmptyState title="No announcements" description="There are no current public announcements." />
      )}
      <div className="stack-list">
        {query.data?.map((item) => (
          <Card key={item.id}>
            <h2>{item.title}</h2>
            <p>{item.body}</p>
            <small>{item.published_at ? new Date(item.published_at).toLocaleDateString() : ""}</small>
          </Card>
        ))}
      </div>
    </>
  );
}
