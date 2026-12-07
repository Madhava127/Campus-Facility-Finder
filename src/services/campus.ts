import { requireSupabase } from "@/lib/supabase";

export type FacilitySearchItem = {
  id: string;
  name: string;
  category: string;
  description: string | null;
  availability: "open" | "closed" | "appointment" | "timetable";
  building_id: string | null;
  floor_id: string | null;
  room_id: string | null;
  campus_id: string;
  institution_id: string;
  buildingName: string | null;
  buildingCode: string | null;
  floorName: string | null;
  floorLevel: number | null;
  roomName: string | null;
  roomCode: string | null;
  roomDepartment: string | null;
};

export function sanitizeSearchTerm(input: string): string {
  return input
    .trim()
    .replace(/[,().%_*\\"']/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function buildFacilitySearchOrClause(
  sanitizedTerm: string,
  matchingBuildingIds: string[],
  matchingRoomIds: string[],
): string {
  const clauses = [
    `name.ilike.%${sanitizedTerm}%`,
    `description.ilike.%${sanitizedTerm}%`,
  ];
  if (matchingBuildingIds.length > 0) {
    clauses.push(`building_id.in.(${matchingBuildingIds.join(",")})`);
  }
  if (matchingRoomIds.length > 0) {
    clauses.push(`room_id.in.(${matchingRoomIds.join(",")})`);
  }
  return clauses.join(",");
}

export async function listPublicCampuses() {
  const { data, error } = await requireSupabase()
    .from("campuses")
    .select("id,institution_id,name,slug,description,is_public,is_active")
    .eq("is_public", true)
    .eq("is_active", true)
    .order("name");
  if (error) throw error;
  return data;
}

export async function listCampusesByInstitution(institutionId: string) {
  const { data, error } = await requireSupabase()
    .from("campuses")
    .select("id,institution_id,name,slug,description,is_public,is_active")
    .eq("institution_id", institutionId)
    .eq("is_active", true)
    .order("name");
  if (error) throw error;
  return data;
}

export async function getCampus(campusId: string) {
  const { data, error } = await requireSupabase()
    .from("campuses")
    .select("id,institution_id,name,slug,description,is_public,is_active")
    .eq("id", campusId)
    .maybeSingle();
  if (error) throw error;
  return data;
}

export const DEFAULT_INSTITUTION_NAME = "REVA University";

export async function getInstitution(institutionId: string) {
  const { data, error } = await requireSupabase()
    .from("institutions")
    .select("id,name,slug,is_public,is_active")
    .eq("id", institutionId)
    .maybeSingle();
  if (error) throw error;
  return data;
}

export async function listPublicInstitutions() {
  const { data, error } = await requireSupabase()
    .from("institutions")
    .select("id,name,slug,is_public,is_active")
    .eq("is_public", true)
    .eq("is_active", true)
    .order("name");
  if (error) throw error;
  return data;
}

export async function listCampusBuildings(campusId: string) {
  const { data, error } = await requireSupabase()
    .from("buildings")
    .select("id,name,code")
    .eq("campus_id", campusId)
    .order("name");
  if (error) throw error;
  return data;
}

export async function listCampusFloors(campusId: string, buildingId?: string) {
  let query = requireSupabase()
    .from("floors")
    .select("id,name,level,building_id")
    .eq("campus_id", campusId)
    .order("level");
  if (buildingId) query = query.eq("building_id", buildingId);
  const { data, error } = await query;
  if (error) throw error;
  return data;
}

export async function searchFacilities({
  campusId,
  search,
  category,
  buildingId,
  floorId,
  from = 0,
  pageSize = 20,
}: {
  campusId: string;
  search?: string;
  category?: string;
  buildingId?: string;
  floorId?: string;
  from?: number;
  pageSize?: number;
}): Promise<{ items: FacilitySearchItem[]; count: number }> {
  const client = requireSupabase();
  const safeSearch = search ? sanitizeSearchTerm(search) : "";

  let matchingBuildingIds: string[] = [];
  let matchingRoomIds: string[] = [];

  if (safeSearch) {
    const [buildingMatches, roomMatches] = await Promise.all([
      client
        .from("buildings")
        .select("id")
        .eq("campus_id", campusId)
        .or(`name.ilike.%${safeSearch}%,code.ilike.%${safeSearch}%`)
        .limit(100),
      client
        .from("rooms")
        .select("id")
        .eq("campus_id", campusId)
        .or(`name.ilike.%${safeSearch}%,code.ilike.%${safeSearch}%,department.ilike.%${safeSearch}%`)
        .limit(100),
    ]);
    if (buildingMatches.error) throw buildingMatches.error;
    if (roomMatches.error) throw roomMatches.error;
    matchingBuildingIds = buildingMatches.data.map((item) => item.id);
    matchingRoomIds = roomMatches.data.map((item) => item.id);
  }

  let query = client
    .from("facilities")
    .select(
      "id,name,category,description,availability,building_id,floor_id,room_id,campus_id,institution_id",
      { count: "exact" },
    )
    .eq("campus_id", campusId)
    .eq("is_public", true)
    .order("name")
    .range(from, from + pageSize - 1);

  if (safeSearch) {
    query = query.or(buildFacilitySearchOrClause(safeSearch, matchingBuildingIds, matchingRoomIds));
  }
  if (category && category !== "All") query = query.eq("category", category);
  if (buildingId) query = query.eq("building_id", buildingId);
  if (floorId) query = query.eq("floor_id", floorId);

  const { data, error, count } = await query;
  if (error) throw error;

  const buildingIds = [...new Set(data.flatMap((item) => (item.building_id ? [item.building_id] : [])))];
  const floorIds = [...new Set(data.flatMap((item) => (item.floor_id ? [item.floor_id] : [])))];
  const roomIds = [...new Set(data.flatMap((item) => (item.room_id ? [item.room_id] : [])))];

  const [buildingsResult, floorsResult, roomsResult] = await Promise.all([
    buildingIds.length
      ? client.from("buildings").select("id,name,code").in("id", buildingIds)
      : Promise.resolve({ data: [], error: null }),
    floorIds.length
      ? client.from("floors").select("id,name,level").in("id", floorIds)
      : Promise.resolve({ data: [], error: null }),
    roomIds.length
      ? client.from("rooms").select("id,name,code,department").in("id", roomIds)
      : Promise.resolve({ data: [], error: null }),
  ]);

  if (buildingsResult.error) throw buildingsResult.error;
  if (floorsResult.error) throw floorsResult.error;
  if (roomsResult.error) throw roomsResult.error;

  const buildingById = new Map((buildingsResult.data ?? []).map((item) => [item.id, item]));
  const floorById = new Map((floorsResult.data ?? []).map((item) => [item.id, item]));
  const roomById = new Map((roomsResult.data ?? []).map((item) => [item.id, item]));

  const items: FacilitySearchItem[] = data.map((item) => {
    const building = item.building_id ? buildingById.get(item.building_id) : undefined;
    const floor = item.floor_id ? floorById.get(item.floor_id) : undefined;
    const room = item.room_id ? roomById.get(item.room_id) : undefined;
    return {
      ...item,
      buildingName: building?.name ?? null,
      buildingCode: building?.code ?? null,
      floorName: floor?.name ?? null,
      floorLevel: floor?.level ?? null,
      roomName: room?.name ?? null,
      roomCode: room?.code ?? null,
      roomDepartment: room?.department ?? null,
    };
  });

  return { items, count: count ?? 0 };
}

export async function getBuildingDetails(buildingId: string) {
  const client = requireSupabase();
  const [{ data: building, error: buildingError }, { data: floors, error: floorsError }] =
    await Promise.all([
      client
        .from("buildings")
        .select("id,name,code,description,address,campus_id,institution_id")
        .eq("id", buildingId)
        .maybeSingle(),
      client
        .from("floors")
        .select("id,name,level,building_id,campus_id,institution_id")
        .eq("building_id", buildingId)
        .order("level"),
    ]);
  if (buildingError) throw buildingError;
  if (floorsError) throw floorsError;
  return { building, floors };
}

export async function getCampusMap(campusId: string, floorId?: string) {
  let query = requireSupabase()
    .from("campus_maps")
    .select("*")
    .eq("campus_id", campusId)
    .eq("is_published", true)
    .order("created_at", { ascending: false });
  query = floorId ? query.eq("floor_id", floorId) : query.is("floor_id", null);
  const { data, error } = await query.limit(1).maybeSingle();
  if (error) throw error;
  return data;
}

export async function listPublishedCampusMaps(campusId: string) {
  const { data, error } = await requireSupabase()
    .from("campus_maps")
    .select("*")
    .eq("campus_id", campusId)
    .eq("is_published", true)
    .eq("is_public", true)
    .order("map_type")
    .order("name");
  if (error) throw error;
  return data;
}

export async function listMapMarkers(mapId: string) {
  const { data, error } = await requireSupabase()
    .from("map_markers")
    .select("id,map_id,label,x,y,marker_type,building_id,floor_id,room_id,facility_id,campus_id,institution_id")
    .eq("map_id", mapId)
    .order("label");
  if (error) throw error;
  return data;
}

export async function listCampusMapMarkers(mapIds: string[]) {
  if (!mapIds.length) return [];
  const { data, error } = await requireSupabase()
    .from("map_markers")
    .select("id,map_id,label,x,y,marker_type,building_id,floor_id,room_id,facility_id,campus_id,institution_id")
    .in("map_id", mapIds)
    .order("label");
  if (error) throw error;
  return data;
}

export async function getMapImageUrl(imagePath: string) {
  const { data, error } = await requireSupabase()
    .storage.from("campus-maps")
    .createSignedUrl(imagePath, 60 * 15);
  if (error) throw error;
  return data.signedUrl;
}

export async function listCurrentAnnouncements(campusId: string, limit = 50) {
  const nowIso = new Date().toISOString();
  const { data, error } = await requireSupabase()
    .from("announcements")
    .select("id,title,body,published_at,expires_at")
    .eq("campus_id", campusId)
    .eq("is_public", true)
    .not("published_at", "is", null)
    .lte("published_at", nowIso)
    .or(`expires_at.is.null,expires_at.gt.${nowIso}`)
    .order("published_at", { ascending: false })
    .limit(limit);
  if (error) throw error;
  return data;
}

export async function getUserProfile(userId: string) {
  const { data, error } = await requireSupabase()
    .from("profiles")
    .select("*")
    .eq("id", userId)
    .maybeSingle();
  if (error) throw error;
  return data;
}
