import { useEffect, useMemo, useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { QRCodeSVG } from "qrcode.react";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { useParams } from "react-router-dom";
import {
  Button,
  Card,
  ConfirmDialog,
  EmptyState,
  ErrorState,
  FormField,
  LoadingState,
  PageTitle,
  StatusBadge,
} from "@/components/ui";
import { useAuth } from "@/auth/AuthProvider";
import { MapCanvas, type MapRouteSegment } from "@/components/MapCanvas";
import { AppError, ensureAffectedRows, getErrorMessage } from "@/lib/errors";
import { getCampus, getMapImageUrl, listMapMarkers } from "@/services/campus";
import { requireSupabase } from "@/lib/supabase";

type AdminResource = "buildings" | "floors" | "facilities" | "rooms" | "users";
type MemberRole = "student" | "faculty" | "campus_admin";
type MemberStatus = "pending" | "active" | "suspended";
type FacilityAvailability = "open" | "closed" | "appointment" | "timetable";

type FeedbackBanner = {
  type: "success" | "error" | "warning";
  text: string;
};

type AdminRecord = {
  id: string;
  name: string;
  detail: string;
  status: string;
  code?: string;
  address?: string;
  description?: string;
  department?: string;
  level?: number;
  buildingId?: string;
  floorId?: string;
  roomId?: string;
  category?: string;
  availability?: FacilityAvailability;
  isPublic?: boolean;
  role?: MemberRole;
  memberStatus?: MemberStatus;
  userId?: string;
};

type AdminValues = {
  name: string;
  code: string;
  address: string;
  description: string;
  department: string;
  category: string;
  availability: FacilityAvailability;
  isPublic: boolean;
  buildingId: string;
  floorId: string;
  roomId: string;
  level: string;
  userId: string;
  role: MemberRole;
  memberStatus: MemberStatus;
};

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const resourceTitles: Record<AdminResource, string> = {
  buildings: "Buildings",
  floors: "Floors",
  facilities: "Facilities",
  rooms: "Rooms",
  users: "User management",
};

function FeedbackAlert({ banner }: { banner: FeedbackBanner | null }) {
  if (!banner) return null;
  const className =
    banner.type === "error"
      ? "alert alert-error"
      : banner.type === "warning"
        ? "alert alert-warning"
        : "alert alert-success";
  return (
    <p className={className} role={banner.type === "error" ? "alert" : "status"}>
      {banner.text}
    </p>
  );
}

async function loadAdminRecords(resource: AdminResource, campusId: string): Promise<AdminRecord[]> {
  const client = requireSupabase();
  switch (resource) {
    case "buildings": {
      const { data, error } = await client
        .from("buildings")
        .select("id,name,code,description,address,is_public")
        .eq("campus_id", campusId)
        .order("name");
      if (error) throw error;
      return data.map((item) => ({
        id: item.id,
        name: item.name,
        detail: [item.code, item.address].filter(Boolean).join(" · ") || "No code or address",
        code: item.code ?? "",
        address: item.address ?? "",
        description: item.description ?? "",
        isPublic: item.is_public,
        status: item.is_public ? "Public" : "Private",
      }));
    }
    case "floors": {
      const { data, error } = await client
        .from("floors")
        .select("id,name,level,building_id")
        .eq("campus_id", campusId)
        .order("level");
      if (error) throw error;
      const buildingIds = [...new Set(data.map((item) => item.building_id))];
      const buildings = buildingIds.length
        ? await client.from("buildings").select("id,name").in("id", buildingIds)
        : { data: [], error: null };
      if (buildings.error) throw buildings.error;
      const names = new Map((buildings.data ?? []).map((item) => [item.id, item.name]));
      return data.map((item) => ({
        id: item.id,
        name: item.name,
        detail: `${names.get(item.building_id) ?? "Building"} · Level ${item.level}`,
        level: item.level,
        buildingId: item.building_id,
        status: "Active",
      }));
    }
    case "facilities": {
      const { data, error } = await client
        .from("facilities")
        .select("id,name,category,description,availability,building_id,floor_id,room_id,is_public")
        .eq("campus_id", campusId)
        .order("name");
      if (error) throw error;
      const buildingIds = [...new Set(data.flatMap((item) => (item.building_id ? [item.building_id] : [])))];
      const buildings = buildingIds.length
        ? await client.from("buildings").select("id,name").in("id", buildingIds)
        : { data: [], error: null };
      if (buildings.error) throw buildings.error;
      const buildingNames = new Map((buildings.data ?? []).map((item) => [item.id, item.name]));
      return data.map((item) => ({
        id: item.id,
        name: item.name,
        detail: [
          item.category,
          item.building_id ? buildingNames.get(item.building_id) : null,
          item.is_public ? "Public" : "Private",
        ]
          .filter(Boolean)
          .join(" · "),
        category: item.category,
        description: item.description ?? "",
        availability: item.availability,
        buildingId: item.building_id ?? "",
        floorId: item.floor_id ?? "",
        roomId: item.room_id ?? "",
        isPublic: item.is_public,
        status: item.availability,
      }));
    }
    case "rooms": {
      const { data, error } = await client
        .from("rooms")
        .select("id,name,code,department,building_id,floor_id,is_public")
        .eq("campus_id", campusId)
        .order("name");
      if (error) throw error;
      const floorIds = [...new Set(data.map((item) => item.floor_id))];
      const floors = floorIds.length
        ? await client.from("floors").select("id,name,level").in("id", floorIds)
        : { data: [], error: null };
      if (floors.error) throw floors.error;
      const names = new Map((floors.data ?? []).map((item) => [item.id, `${item.name} · Level ${item.level}`]));
      return data.map((item) => ({
        id: item.id,
        name: item.name,
        detail: [item.code, names.get(item.floor_id) ?? "Floor", item.department].filter(Boolean).join(" · "),
        code: item.code,
        department: item.department ?? "",
        buildingId: item.building_id,
        floorId: item.floor_id,
        isPublic: item.is_public,
        status: item.is_public ? "Public" : "Private",
      }));
    }
    case "users": {
      const { data, error } = await client
        .from("institution_members")
        .select("id,user_id,role,status,campus_id")
        .eq("campus_id", campusId)
        .order("created_at", { ascending: false });
      if (error) throw error;
      const userIds = [...new Set(data.map((item) => item.user_id))];
      const profiles = userIds.length
        ? await client.from("profiles").select("id,display_name").in("id", userIds)
        : { data: [], error: null };
      if (profiles.error) throw profiles.error;
      const names = new Map((profiles.data ?? []).map((item) => [item.id, item.display_name]));
      return data.map((item) => ({
        id: item.id,
        name: names.get(item.user_id)?.trim() || item.user_id,
        detail: item.role,
        role: item.role,
        memberStatus: item.status,
        userId: item.user_id,
        status: item.status,
      }));
    }
  }
}

async function saveAdminRecord(
  resource: AdminResource,
  campusId: string,
  values: AdminValues,
  recordId?: string,
) {
  const client = requireSupabase();
  const { data: campus, error: campusError } = await client
    .from("campuses")
    .select("institution_id")
    .eq("id", campusId)
    .single();
  if (campusError) throw campusError;

  if (resource === "users") {
    if (recordId) {
      const { data, error } = await client
        .from("institution_members")
        .update({ role: values.role, status: values.memberStatus })
        .eq("id", recordId)
        .eq("campus_id", campusId)
        .select("id");
      if (error) throw error;
      ensureAffectedRows(
        data,
        "You cannot update this membership (campus administrators cannot modify their own membership row).",
      );
    } else {
      if (!UUID_REGEX.test(values.userId)) {
        throw new AppError("Enter a valid user UUID.", "INVALID_UUID");
      }
      const { data, error } = await client
        .from("institution_members")
        .insert({
          institution_id: campus.institution_id,
          campus_id: campusId,
          user_id: values.userId,
          role: values.role,
          status: values.memberStatus,
        })
        .select("id");
      if (error) throw error;
      ensureAffectedRows(data, "Could not add the campus member.");
    }
    return;
  }

  if (resource === "buildings") {
    const fields = {
      name: values.name,
      code: values.code || null,
      address: values.address || null,
      description: values.description || null,
      is_public: values.isPublic,
    };
    if (recordId) {
      const { data, error } = await client
        .from("buildings")
        .update(fields)
        .eq("id", recordId)
        .eq("campus_id", campusId)
        .select("id");
      if (error) throw error;
      ensureAffectedRows(data);
    } else {
      const { data, error } = await client
        .from("buildings")
        .insert({ ...fields, institution_id: campus.institution_id, campus_id: campusId })
        .select("id");
      if (error) throw error;
      ensureAffectedRows(data);
    }
    return;
  }

  if (resource === "floors") {
    const numericLevel = Number(values.level);
    if (!Number.isInteger(numericLevel)) {
      throw new AppError("Floor level must be a whole number.", "INVALID_LEVEL");
    }
    if (!values.buildingId) {
      throw new AppError("Choose a building for this floor.", "MISSING_BUILDING");
    }
    const fields = {
      name: values.name,
      level: numericLevel,
      building_id: values.buildingId,
    };
    if (recordId) {
      const { data, error } = await client
        .from("floors")
        .update(fields)
        .eq("id", recordId)
        .eq("campus_id", campusId)
        .select("id");
      if (error) throw error;
      ensureAffectedRows(data);
    } else {
      const { data, error } = await client
        .from("floors")
        .insert({
          ...fields,
          institution_id: campus.institution_id,
          campus_id: campusId,
          map_id: null,
        })
        .select("id");
      if (error) throw error;
      ensureAffectedRows(data);
    }
    return;
  }

  if (resource === "facilities") {
    if (values.floorId && !values.buildingId) {
      throw new AppError("Select a building before choosing a floor.", "INVALID_RELATION");
    }
    if (values.roomId && !values.floorId) {
      throw new AppError("Select a floor before choosing a room.", "INVALID_RELATION");
    }
    const fields = {
      name: values.name,
      category: values.category,
      description: values.description || null,
      availability: values.availability,
      building_id: values.buildingId || null,
      floor_id: values.floorId || null,
      room_id: values.roomId || null,
      is_public: values.isPublic,
    };
    if (recordId) {
      const { data, error } = await client
        .from("facilities")
        .update(fields)
        .eq("id", recordId)
        .eq("campus_id", campusId)
        .select("id");
      if (error) throw error;
      ensureAffectedRows(data);
    } else {
      const { data, error } = await client
        .from("facilities")
        .insert({
          ...fields,
          institution_id: campus.institution_id,
          campus_id: campusId,
          opening_hours: null,
        })
        .select("id");
      if (error) throw error;
      ensureAffectedRows(data);
    }
    return;
  }

  if (!values.buildingId || !values.floorId) {
    throw new AppError("Rooms require both a building and a floor.", "INVALID_RELATION");
  }
  const roomFields = {
    name: values.name,
    code: values.code,
    department: values.department || null,
    building_id: values.buildingId,
    floor_id: values.floorId,
    is_public: values.isPublic,
  };
  if (recordId) {
    const { data, error } = await client
      .from("rooms")
      .update(roomFields)
      .eq("id", recordId)
      .eq("campus_id", campusId)
      .select("id");
    if (error) throw error;
    ensureAffectedRows(data);
  } else {
    const { data, error } = await client
      .from("rooms")
      .insert({
        ...roomFields,
        institution_id: campus.institution_id,
        campus_id: campusId,
      })
      .select("id");
    if (error) throw error;
    ensureAffectedRows(data);
  }
}

async function deleteAdminRecord(resource: AdminResource, campusId: string, recordId: string) {
  const client = requireSupabase();
  const table = resource === "users" ? "institution_members" : resource;
  let result: { data: Array<{ id: string }> | null; error: unknown };
  switch (table) {
    case "buildings":
      result = await client.from("buildings").delete().eq("id", recordId).eq("campus_id", campusId).select("id");
      break;
    case "floors":
      result = await client.from("floors").delete().eq("id", recordId).eq("campus_id", campusId).select("id");
      break;
    case "facilities":
      result = await client.from("facilities").delete().eq("id", recordId).eq("campus_id", campusId).select("id");
      break;
    case "rooms":
      result = await client.from("rooms").delete().eq("id", recordId).eq("campus_id", campusId).select("id");
      break;
    case "institution_members":
      result = await client
        .from("institution_members")
        .delete()
        .eq("id", recordId)
        .eq("campus_id", campusId)
        .select("id");
      break;
  }
  if (result.error) throw result.error;
  ensureAffectedRows(
    result.data,
    resource === "users"
      ? "You cannot delete this membership (campus administrators cannot delete their own membership)."
      : "You do not have permission to delete this record, or it no longer exists.",
  );
}

export function AdminDashboardPage() {
  const { campusId = "" } = useParams();
  const dashboard = useQuery({
    queryKey: ["admin-overview", campusId],
    queryFn: async () => {
      const client = requireSupabase();
      const [
        { count: buildings, error: buildingError },
        { count: floors, error: floorError },
        { count: facilities, error: facilityError },
        { count: users, error: usersError },
        { data: feedback, error: feedbackError },
      ] = await Promise.all([
        client.from("buildings").select("id", { count: "exact", head: true }).eq("campus_id", campusId),
        client.from("floors").select("id", { count: "exact", head: true }).eq("campus_id", campusId),
        client.from("facilities").select("id", { count: "exact", head: true }).eq("campus_id", campusId),
        client.from("institution_members").select("id", { count: "exact", head: true }).eq("campus_id", campusId),
        client
          .from("feedback")
          .select("id,subject,status,created_at")
          .eq("campus_id", campusId)
          .order("created_at", { ascending: false })
          .limit(5),
      ]);
      for (const error of [buildingError, floorError, facilityError, usersError, feedbackError]) {
        if (error) throw error;
      }
      return {
        buildings: buildings ?? 0,
        floors: floors ?? 0,
        facilities: facilities ?? 0,
        users: users ?? 0,
        feedback: feedback ?? [],
      };
    },
    enabled: Boolean(campusId),
  });
  return (
    <>
      <PageTitle
        title="Campus overview"
        description="Monitor campus data, map activity, and feedback in one place."
        actions={<Button to={`/admin/${campusId}/map`}>Open map editor</Button>}
      />
      {dashboard.isLoading && <LoadingState />}
      {dashboard.error && <ErrorState error={dashboard.error} />}
      {dashboard.data && (
        <>
          <div className="metric-grid">
            <Metric label="Buildings" value={dashboard.data.buildings} />
            <Metric label="Floors" value={dashboard.data.floors} />
            <Metric label="Facilities" value={dashboard.data.facilities} />
            <Metric label="Campus memberships" value={dashboard.data.users} />
          </div>
          <div className="dashboard-columns">
            <Card>
              <h2>Recent campus feedback</h2>
              {dashboard.data.feedback.map((item) => (
                <div className="list-row" key={item.id}>
                  <strong>{item.subject}</strong>
                  <StatusBadge>{item.status}</StatusBadge>
                </div>
              ))}
              {!dashboard.data.feedback.length && <p className="muted">No feedback has been submitted.</p>}
              <Button to={`/admin/${campusId}/feedback`} variant="secondary">
                Open feedback inbox
              </Button>
            </Card>
            <Card>
              <h2>Administration</h2>
              <p>Manage campus records, maps, feedback, and reporting from the workspace navigation.</p>
              <Button to={`/admin/${campusId}/buildings`} variant="secondary">
                Manage buildings
              </Button>
            </Card>
          </div>
        </>
      )}
    </>
  );
}

function Metric({ label, value }: { label: string; value: number }) {
  return (
    <Card className="metric-card">
      <span className="muted">{label}</span>
      <strong>{value.toLocaleString()}</strong>
    </Card>
  );
}

export function AdminResourcePage({ resource }: { resource: AdminResource }) {
  const { campusId = "" } = useParams();
  const client = useQueryClient();
  const [dialogOpen, setDialogOpen] = useState(false);
  const [selected, setSelected] = useState<AdminRecord | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<AdminRecord | null>(null);
  const [pageBanner, setPageBanner] = useState<FeedbackBanner | null>(null);
  const [dialogError, setDialogError] = useState("");
  const [deleteError, setDeleteError] = useState("");

  useEffect(() => {
    setPageBanner(null);
    setDialogError("");
    setDeleteError("");
    setDialogOpen(false);
    setSelected(null);
    setDeleteTarget(null);
  }, [campusId, resource]);

  const rows = useQuery({
    queryKey: ["admin-records", resource, campusId],
    queryFn: () => loadAdminRecords(resource, campusId),
    enabled: Boolean(campusId),
  });

  const invalidateRelated = () => {
    void client.invalidateQueries({ queryKey: ["admin-records", resource, campusId] });
    void client.invalidateQueries({ queryKey: ["admin-overview", campusId] });
    void client.invalidateQueries({ queryKey: ["admin-maps", campusId] });
    void client.invalidateQueries({ queryKey: ["facility-search", campusId] });
    void client.invalidateQueries({ queryKey: ["facility-count", campusId] });
  };

  const save = useMutation({
    mutationFn: (values: AdminValues) => saveAdminRecord(resource, campusId, values, selected?.id),
    onSuccess: () => {
      setDialogOpen(false);
      setSelected(null);
      setDialogError("");
      setPageBanner({ type: "success", text: `${resourceTitles[resource].replace(/s$/, "")} saved.` });
      invalidateRelated();
    },
    onError: (error) => setDialogError(getErrorMessage(error)),
  });

  const remove = useMutation({
    mutationFn: (row: AdminRecord) => deleteAdminRecord(resource, campusId, row.id),
    onSuccess: () => {
      setDeleteTarget(null);
      setDeleteError("");
      setPageBanner({ type: "success", text: `${resourceTitles[resource].replace(/s$/, "")} deleted.` });
      invalidateRelated();
    },
    onError: (error) => setDeleteError(getErrorMessage(error)),
  });

  return (
    <>
      <PageTitle
        title={resourceTitles[resource]}
        description={`Manage ${resourceTitles[resource].toLowerCase()} for this campus.`}
        actions={
          <Button
            onClick={() => {
              setSelected(null);
              setDialogError("");
              setPageBanner(null);
              setDialogOpen(true);
            }}
          >
            Add {resource === "users" ? "member" : resource.slice(0, -1)}
          </Button>
        }
      />
      <FeedbackAlert banner={pageBanner} />
      {rows.isLoading && <LoadingState />}
      {rows.error && <ErrorState error={rows.error} />}
      {rows.data && !rows.data.length && (
        <EmptyState
          title={`No ${resourceTitles[resource].toLowerCase()} yet`}
          description="Create the first record to make it available in the campus directory."
        />
      )}
      {rows.data?.length ? (
        <Card className="table-card">
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Details</th>
                  <th>Status</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {rows.data.map((row) => (
                  <tr key={row.id}>
                    <td>{row.name}</td>
                    <td>{row.detail}</td>
                    <td>
                      <StatusBadge>{row.status}</StatusBadge>
                    </td>
                    <td className="table-actions">
                      <Button
                        variant="secondary"
                        onClick={() => {
                          setSelected(row);
                          setDialogError("");
                          setPageBanner(null);
                          setDialogOpen(true);
                        }}
                      >
                        Edit
                      </Button>
                      <Button
                        variant="danger"
                        onClick={() => {
                          setDeleteError("");
                          setPageBanner(null);
                          setDeleteTarget(row);
                        }}
                      >
                        Delete
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      ) : null}
      {dialogOpen && (
        <AdminRecordDialog
          key={`${resource}:${selected?.id ?? "new"}`}
          busy={save.isPending}
          campusId={campusId}
          errorText={dialogError}
          record={selected}
          resource={resource}
          onClose={() => {
            setDialogOpen(false);
            setDialogError("");
          }}
          onSave={(values) => {
            setDialogError("");
            save.mutate(values);
          }}
        />
      )}
      {deleteTarget && (
        <ConfirmDialog
          busy={remove.isPending}
          confirmLabel="Delete"
          errorText={deleteError}
          message="This action may be blocked if related campus records still reference this item."
          title={`Delete ${deleteTarget.name}?`}
          onCancel={() => {
            setDeleteTarget(null);
            setDeleteError("");
          }}
          onConfirm={() => {
            setDeleteError("");
            remove.mutate(deleteTarget);
          }}
        />
      )}
    </>
  );
}

function AdminRecordDialog({
  resource,
  record,
  campusId,
  busy,
  errorText,
  onClose,
  onSave,
}: {
  resource: AdminResource;
  record: AdminRecord | null;
  campusId: string;
  busy: boolean;
  errorText: string;
  onClose: () => void;
  onSave: (values: AdminValues) => void;
}) {
  const [buildings, setBuildings] = useState<Array<{ id: string; name: string }>>([]);
  const [floors, setFloors] = useState<Array<{ id: string; name: string; level: number; building_id: string }>>([]);
  const [rooms, setRooms] = useState<Array<{ id: string; name: string; code: string; floor_id: string }>>([]);
  const [dataError, setDataError] = useState("");
  const [localError, setLocalError] = useState("");

  const [name, setName] = useState(record?.name ?? "");
  const [code, setCode] = useState(record?.code ?? "");
  const [address, setAddress] = useState(record?.address ?? "");
  const [description, setDescription] = useState(record?.description ?? "");
  const [department, setDepartment] = useState(record?.department ?? "");
  const [category, setCategory] = useState(record?.category ?? "Academic");
  const [availability, setAvailability] = useState<FacilityAvailability>(record?.availability ?? "open");
  const [isPublic, setIsPublic] = useState(record?.isPublic ?? true);
  const [buildingId, setBuildingId] = useState(record?.buildingId ?? "");
  const [floorId, setFloorId] = useState(record?.floorId ?? "");
  const [roomId, setRoomId] = useState(record?.roomId ?? "");
  const [level, setLevel] = useState(record?.level !== undefined ? String(record.level) : "0");
  const [userId, setUserId] = useState(record?.userId ?? "");
  const [role, setRole] = useState<MemberRole>(record?.role ?? "student");
  const [memberStatus, setMemberStatus] = useState<MemberStatus>(record?.memberStatus ?? "active");

  useEffect(() => {
    if (!["floors", "facilities", "rooms"].includes(resource)) return;
    let active = true;
    void (async () => {
      const client = requireSupabase();
      const [buildingResult, floorResult, roomResult] = await Promise.all([
        client.from("buildings").select("id,name").eq("campus_id", campusId).order("name"),
        resource === "floors"
          ? Promise.resolve({ data: [], error: null })
          : client.from("floors").select("id,name,level,building_id").eq("campus_id", campusId).order("level"),
        resource === "facilities"
          ? client.from("rooms").select("id,name,code,floor_id").eq("campus_id", campusId).order("name")
          : Promise.resolve({ data: [], error: null }),
      ]);
      if (!active) return;
      if (buildingResult.error) {
        setDataError(getErrorMessage(buildingResult.error));
        return;
      }
      if (floorResult.error) {
        setDataError(getErrorMessage(floorResult.error));
        return;
      }
      if (roomResult.error) {
        setDataError(getErrorMessage(roomResult.error));
        return;
      }
      setBuildings(buildingResult.data ?? []);
      setFloors(floorResult.data ?? []);
      setRooms(roomResult.data ?? []);
    })();
    return () => {
      active = false;
    };
  }, [campusId, resource]);

  const filteredFloors = useMemo(
    () => (buildingId ? floors.filter((item) => item.building_id === buildingId) : []),
    [buildingId, floors],
  );

  const filteredRooms = useMemo(
    () => (floorId ? rooms.filter((item) => item.floor_id === floorId) : []),
    [floorId, rooms],
  );

  function handleBuildingChange(nextBuildingId: string) {
    setBuildingId(nextBuildingId);
    if (!nextBuildingId || !floors.some((item) => item.id === floorId && item.building_id === nextBuildingId)) {
      setFloorId("");
      setRoomId("");
    }
  }

  function handleFloorChange(nextFloorId: string) {
    setFloorId(nextFloorId);
    if (!nextFloorId || !rooms.some((item) => item.id === roomId && item.floor_id === nextFloorId)) {
      setRoomId("");
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setLocalError("");

    if (resource === "users" && !record && !UUID_REGEX.test(userId.trim())) {
      setLocalError("Enter a valid Supabase Auth user UUID.");
      return;
    }

    if (resource === "floors" && !Number.isInteger(Number(level))) {
      setLocalError("Floor level must be a whole number.");
      return;
    }

    if (floorId && !filteredFloors.some((item) => item.id === floorId)) {
      setLocalError("Selected floor does not belong to the chosen building.");
      return;
    }

    if (roomId && !filteredRooms.some((item) => item.id === roomId)) {
      setLocalError("Selected room does not belong to the chosen floor.");
      return;
    }

    onSave({
      name: name.trim(),
      code: code.trim(),
      address: address.trim(),
      description: description.trim(),
      department: department.trim(),
      category: category.trim(),
      availability,
      isPublic,
      buildingId,
      floorId,
      roomId,
      level: level.trim(),
      userId: userId.trim(),
      role,
      memberStatus,
    });
  }

  const combinedError = localError || errorText || dataError;

  return (
    <div className="modal-backdrop" role="presentation" onMouseDown={onClose}>
      <section
        aria-modal="true"
        className="dialog form-dialog"
        role="dialog"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <div className="section-heading compact">
          <h2>
            {record ? "Edit" : "Add"} {resource === "users" ? "member" : resourceTitles[resource].replace(/s$/, "")}
          </h2>
          <Button variant="ghost" onClick={onClose}>
            Close
          </Button>
        </div>
        {combinedError && <ErrorState error={combinedError} />}
        <form className="form-stack" onSubmit={submit}>
          {resource === "users" ? (
            <>
              <FormField label="Existing user's auth UUID">
                <input
                  disabled={Boolean(record)}
                  name="userId"
                  required
                  value={userId}
                  onChange={(event) => setUserId(event.target.value)}
                />
              </FormField>
              <FormField label="Role">
                <select
                  name="role"
                  value={role}
                  onChange={(event) => setRole(event.target.value as MemberRole)}
                >
                  <option value="student">Student</option>
                  <option value="faculty">Faculty</option>
                  <option value="campus_admin">Campus administrator</option>
                </select>
              </FormField>
              <FormField label="Membership status">
                <select
                  name="memberStatus"
                  value={memberStatus}
                  onChange={(event) => setMemberStatus(event.target.value as MemberStatus)}
                >
                  <option value="active">Active</option>
                  <option value="pending">Pending</option>
                  <option value="suspended">Suspended</option>
                </select>
              </FormField>
            </>
          ) : (
            <>
              <FormField label={resource === "rooms" ? "Room name" : "Name"}>
                <input
                  name="name"
                  required
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                />
              </FormField>
              {(resource === "buildings" || resource === "rooms") && (
                <FormField label={resource === "rooms" ? "Room code" : "Building code"}>
                  <input
                    name="code"
                    required={resource === "rooms"}
                    value={code}
                    onChange={(event) => setCode(event.target.value)}
                  />
                </FormField>
              )}
              {resource === "buildings" && (
                <FormField label="Address">
                  <input
                    name="address"
                    value={address}
                    onChange={(event) => setAddress(event.target.value)}
                  />
                </FormField>
              )}
              {resource === "floors" && (
                <FormField label="Level">
                  <input
                    name="level"
                    required
                    type="number"
                    value={level}
                    onChange={(event) => setLevel(event.target.value)}
                  />
                </FormField>
              )}
              {resource === "facilities" && (
                <>
                  <FormField label="Category">
                    <input
                      name="category"
                      required
                      value={category}
                      onChange={(event) => setCategory(event.target.value)}
                    />
                  </FormField>
                  <FormField label="Availability">
                    <select
                      name="availability"
                      value={availability}
                      onChange={(event) => setAvailability(event.target.value as FacilityAvailability)}
                    >
                      <option value="open">Open</option>
                      <option value="closed">Closed</option>
                      <option value="appointment">By appointment</option>
                      <option value="timetable">Timetable</option>
                    </select>
                  </FormField>
                </>
              )}
              {resource === "rooms" && (
                <FormField label="Department">
                  <input
                    name="department"
                    value={department}
                    onChange={(event) => setDepartment(event.target.value)}
                  />
                </FormField>
              )}
              {(resource === "floors" || resource === "rooms" || resource === "facilities") && (
                <FormField label={resource === "facilities" ? "Building (optional)" : "Building"}>
                  <select
                    name="buildingId"
                    required={resource !== "facilities"}
                    value={buildingId}
                    onChange={(event) => handleBuildingChange(event.target.value)}
                  >
                    <option value="">{resource === "facilities" ? "No building" : "Select a building"}</option>
                    {buildings.map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.name}
                      </option>
                    ))}
                  </select>
                </FormField>
              )}
              {resource === "rooms" && (
                <FormField label="Floor">
                  <select
                    disabled={!buildingId}
                    name="floorId"
                    required
                    value={floorId}
                    onChange={(event) => handleFloorChange(event.target.value)}
                  >
                    <option value="">{buildingId ? "Select a floor" : "Select a building first"}</option>
                    {filteredFloors.map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.name} · Level {item.level}
                      </option>
                    ))}
                  </select>
                </FormField>
              )}
              {resource === "facilities" && (
                <>
                  <FormField label="Floor (optional)">
                    <select
                      disabled={!buildingId}
                      name="floorId"
                      value={floorId}
                      onChange={(event) => handleFloorChange(event.target.value)}
                    >
                      <option value="">{buildingId ? "No floor" : "Select a building first"}</option>
                      {filteredFloors.map((item) => (
                        <option key={item.id} value={item.id}>
                          {item.name} · Level {item.level}
                        </option>
                      ))}
                    </select>
                  </FormField>
                  <FormField label="Room (optional)">
                    <select
                      disabled={!floorId}
                      name="roomId"
                      value={roomId}
                      onChange={(event) => setRoomId(event.target.value)}
                    >
                      <option value="">{floorId ? "No room" : "Select a floor first"}</option>
                      {filteredRooms.map((item) => (
                        <option key={item.id} value={item.id}>
                          {item.name} ({item.code})
                        </option>
                      ))}
                    </select>
                  </FormField>
                </>
              )}
              {(resource === "buildings" || resource === "facilities") && (
                <FormField label="Description">
                  <textarea
                    name="description"
                    rows={3}
                    value={description}
                    onChange={(event) => setDescription(event.target.value)}
                  />
                </FormField>
              )}
              {(resource === "buildings" || resource === "facilities" || resource === "rooms") && (
                <label className="checkbox-field">
                  <input
                    checked={isPublic}
                    name="isPublic"
                    type="checkbox"
                    onChange={(event) => setIsPublic(event.target.checked)}
                  />
                  Publicly visible in campus directory
                </label>
              )}
            </>
          )}
          <Button disabled={busy || Boolean(dataError)} type="submit">
            {busy ? "Saving…" : "Save"}
          </Button>
        </form>
      </section>
    </div>
  );
}

type MarkerTargetKind = "building" | "facility" | "room" | "floor";
type RouteNodeType = "entrance" | "junction" | "room" | "elevator" | "stairs" | "other";

export function MapManagementPage() {
  const { campusId = "" } = useParams();
  const queryClient = useQueryClient();
  const [selectedMapId, setSelectedMapId] = useState("");
  const [markerTargetKind, setMarkerTargetKind] = useState<MarkerTargetKind>("building");
  const [markerTargetId, setMarkerTargetId] = useState("");
  const [mapType, setMapType] = useState<"outdoor" | "floor">("outdoor");
  const [floorId, setFloorId] = useState("");
  const [placementMode, setPlacementMode] = useState<"marker" | "route">("marker");
  const [routeNodeType, setRouteNodeType] = useState<RouteNodeType>("entrance");
  const [routeNodeLabel, setRouteNodeLabel] = useState("");
  const [editingNodeId, setEditingNodeId] = useState<string | null>(null);
  const [editingNodeLabel, setEditingNodeLabel] = useState("");
  const [editingNodeType, setEditingNodeType] = useState<RouteNodeType>("entrance");
  const [deleteNodeTarget, setDeleteNodeTarget] = useState<{ id: string; label: string } | null>(null);
  const [deleteNodeError, setDeleteNodeError] = useState("");
  const [fromNodeId, setFromNodeId] = useState("");
  const [toNodeId, setToNodeId] = useState("");
  const [distance, setDistance] = useState("10");
  const [accessible, setAccessible] = useState(true);
  const [bidirectional, setBidirectional] = useState(true);
  const [connectionType, setConnectionType] = useState<
    "walkway" | "stairs" | "elevator" | "ramp" | "door" | "other"
  >("walkway");
  const [feedback, setFeedback] = useState<FeedbackBanner | null>(null);

  const campus = useQuery({ queryKey: ["campus", campusId], queryFn: () => getCampus(campusId) });
  const data = useQuery({
    queryKey: ["admin-maps", campusId],
    queryFn: async () => {
      const client = requireSupabase();
      const [
        { data: maps, error: mapError },
        { data: buildings, error: buildingError },
        { data: floors, error: floorError },
        { data: rooms, error: roomError },
        { data: facilities, error: facilityError },
      ] = await Promise.all([
        client.from("campus_maps").select("*").eq("campus_id", campusId).order("created_at", { ascending: false }),
        client.from("buildings").select("id,name").eq("campus_id", campusId).order("name"),
        client.from("floors").select("id,name,level,building_id").eq("campus_id", campusId).order("level"),
        client.from("rooms").select("id,name,code,floor_id,building_id").eq("campus_id", campusId).order("name"),
        client.from("facilities").select("id,name,building_id,floor_id").eq("campus_id", campusId).order("name"),
      ]);
      for (const error of [mapError, buildingError, floorError, roomError, facilityError]) {
        if (error) throw error;
      }
      return {
        maps: maps ?? [],
        buildings: buildings ?? [],
        floors: floors ?? [],
        rooms: rooms ?? [],
        facilities: facilities ?? [],
      };
    },
    enabled: Boolean(campusId),
  });

  const selectedMap = data.data?.maps.find((item) => item.id === selectedMapId) ?? data.data?.maps[0];

  const selectedMapIdValue = selectedMap?.id;
  const selectedMapTypeValue = selectedMap?.map_type;

  useEffect(() => {
    if (!selectedMapIdValue) return;
    setMarkerTargetKind(selectedMapTypeValue === "floor" ? "room" : "building");
    setMarkerTargetId("");
    setFromNodeId("");
    setToNodeId("");
    setEditingNodeId(null);
    setRouteNodeLabel("");
  }, [selectedMapIdValue, selectedMapTypeValue]);

  const image = useQuery({
    queryKey: ["map-image", selectedMap?.image_path],
    queryFn: () => getMapImageUrl(selectedMap!.image_path!),
    enabled: Boolean(selectedMap?.image_path),
  });
  const markers = useQuery({
    queryKey: ["map-markers", selectedMap?.id],
    queryFn: () => listMapMarkers(selectedMap!.id),
    enabled: Boolean(selectedMap?.id),
  });
  const campusRouteNodes = useQuery({
    queryKey: ["admin-route-nodes", campusId],
    queryFn: async () => {
      const { data: nodes, error } = await requireSupabase()
        .from("route_nodes")
        .select("*")
        .eq("campus_id", campusId)
        .order("created_at");
      if (error) throw error;
      return nodes;
    },
    enabled: Boolean(campusId),
  });
  const routeEdges = useQuery({
    queryKey: ["admin-route-edges", campusId],
    queryFn: async () => {
      const { data: edges, error } = await requireSupabase()
        .from("route_edges")
        .select("*")
        .eq("campus_id", campusId)
        .order("created_at", { ascending: false });
      if (error) throw error;
      return edges;
    },
    enabled: Boolean(campusId),
  });

  const mapRouteNodes = useMemo(
    () => (campusRouteNodes.data ?? []).filter((node) => node.map_id === selectedMap?.id),
    [campusRouteNodes.data, selectedMap?.id],
  );

  const mapById = useMemo(
    () => new Map((data.data?.maps ?? []).map((map) => [map.id, map])),
    [data.data?.maps],
  );

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ["admin-maps", campusId] });
    void queryClient.invalidateQueries({ queryKey: ["map-markers", selectedMap?.id] });
    void queryClient.invalidateQueries({ queryKey: ["campus-map", campusId] });
    void queryClient.invalidateQueries({ queryKey: ["route-graph", campusId] });
    void queryClient.invalidateQueries({ queryKey: ["route-map", campusId] });
  };

  const upload = useMutation({
    mutationFn: async (file: File) => {
      if (!campus.data) throw new AppError("Campus details are unavailable.", "MISSING_CAMPUS");
      if (!["image/png", "image/jpeg", "image/webp"].includes(file.type)) {
        throw new AppError("Upload a PNG, JPEG, or WebP map image.", "INVALID_FILE");
      }
      if (file.size > 10 * 1024 * 1024) {
        throw new AppError("Map images must be 10 MB or smaller.", "FILE_TOO_LARGE");
      }
      if (mapType === "floor" && !floorId) {
        throw new AppError("Choose a floor before uploading an indoor map.", "MISSING_FLOOR");
      }
      const dimensions = await readImageDimensions(file);
      const path = `${campus.data.institution_id}/${campusId}/${crypto.randomUUID()}-${file.name.replace(/[^a-zA-Z0-9._-]/g, "_")}`;
      const client = requireSupabase();
      const { error: uploadError } = await client.storage
        .from("campus-maps")
        .upload(path, file, { contentType: file.type, upsert: false });
      if (uploadError) throw uploadError;
      const { data: map, error } = await client
        .from("campus_maps")
        .insert({
          institution_id: campus.data.institution_id,
          campus_id: campusId,
          floor_id: mapType === "floor" ? floorId : null,
          name: file.name,
          map_type: mapType,
          image_path: path,
          image_width: dimensions.width,
          image_height: dimensions.height,
          is_public: false,
          is_published: false,
        })
        .select("id")
        .single();
      if (error) {
        const { error: cleanupError } = await client.storage.from("campus-maps").remove([path]);
        if (cleanupError) {
          throw new Error(`${getErrorMessage(error)}; uploaded file cleanup failed: ${cleanupError.message}`);
        }
        throw error;
      }
      return map.id;
    },
    onSuccess: (mapId) => {
      setSelectedMapId(mapId);
      setFeedback({ type: "success", text: "Map uploaded as a draft." });
      refresh();
    },
    onError: (error) => setFeedback({ type: "error", text: `Could not upload map: ${getErrorMessage(error)}` }),
  });

  const publish = useMutation({
    mutationFn: async () => {
      if (!selectedMap) throw new AppError("Select a map first.", "MISSING_MAP");
      const { error } = await requireSupabase().rpc("publish_campus_map", { target_map_id: selectedMap.id });
      if (error) throw error;
    },
    onSuccess: () => {
      setFeedback({ type: "success", text: "Map published." });
      refresh();
    },
    onError: (error) => setFeedback({ type: "error", text: getErrorMessage(error) }),
  });

  const addMarker = useMutation({
    mutationFn: async (point: { x: number; y: number }) => {
      if (!selectedMap || !campus.data) {
        throw new AppError("Select a map before placing a marker.", "MISSING_MAP");
      }

      let targetPayload: {
        building_id: string | null;
        floor_id: string | null;
        room_id: string | null;
        facility_id: string | null;
      };
      let label = "Location";

      if (selectedMap.map_type === "floor") {
        if (markerTargetKind === "floor") {
          if (!selectedMap.floor_id) throw new AppError("Floor map is missing a floor.", "MISSING_FLOOR");
          const floor = data.data?.floors.find((item) => item.id === selectedMap.floor_id);
          label = floor ? `${floor.name} · Level ${floor.level}` : "Floor";
          targetPayload = {
            building_id: null,
            floor_id: selectedMap.floor_id,
            room_id: null,
            facility_id: null,
          };
        } else if (markerTargetKind === "room") {
          const room = data.data?.rooms.find(
            (item) => item.id === markerTargetId && item.floor_id === selectedMap.floor_id,
          );
          if (!room) throw new AppError("Choose a room on this floor before placing a marker.", "MISSING_TARGET");
          label = `${room.name} (${room.code})`;
          targetPayload = { building_id: null, floor_id: null, room_id: room.id, facility_id: null };
        } else {
          const facility = data.data?.facilities.find(
            (item) => item.id === markerTargetId && item.floor_id === selectedMap.floor_id,
          );
          if (!facility) {
            throw new AppError("Choose a facility on this floor before placing a marker.", "MISSING_TARGET");
          }
          label = facility.name;
          targetPayload = { building_id: null, floor_id: null, room_id: null, facility_id: facility.id };
        }
      } else if (markerTargetKind === "facility") {
        const facility = data.data?.facilities.find((item) => item.id === markerTargetId);
        if (!facility) throw new AppError("Choose a facility before placing a marker.", "MISSING_TARGET");
        label = facility.name;
        targetPayload = { building_id: null, floor_id: null, room_id: null, facility_id: facility.id };
      } else {
        const building = data.data?.buildings.find((item) => item.id === markerTargetId);
        if (!building) throw new AppError("Choose a building before placing a marker.", "MISSING_TARGET");
        label = building.name;
        targetPayload = { building_id: building.id, floor_id: null, room_id: null, facility_id: null };
      }

      const { data: inserted, error } = await requireSupabase()
        .from("map_markers")
        .insert({
          institution_id: campus.data.institution_id,
          campus_id: campusId,
          map_id: selectedMap.id,
          ...targetPayload,
          label,
          x: Math.max(0, Math.min(1, point.x)),
          y: Math.max(0, Math.min(1, point.y)),
          marker_type: markerTargetKind,
        })
        .select("id");
      if (error) throw error;
      ensureAffectedRows(inserted);
    },
    onSuccess: () => {
      setFeedback({ type: "success", text: "Marker saved." });
      refresh();
    },
    onError: (error) => setFeedback({ type: "error", text: getErrorMessage(error) }),
  });

  const moveMarker = useMutation({
    mutationFn: async ({ markerId, point }: { markerId: string; point: { x: number; y: number } }) => {
      const { data: updated, error } = await requireSupabase()
        .from("map_markers")
        .update({
          x: Math.max(0, Math.min(1, point.x)),
          y: Math.max(0, Math.min(1, point.y)),
        })
        .eq("id", markerId)
        .eq("campus_id", campusId)
        .select("id");
      if (error) throw error;
      ensureAffectedRows(updated);
    },
    onSuccess: () => {
      setFeedback({ type: "success", text: "Marker position saved." });
      refresh();
    },
    onError: (error) => setFeedback({ type: "error", text: getErrorMessage(error) }),
  });

  const removeMarker = useMutation({
    mutationFn: async (id: string) => {
      const { data: deleted, error } = await requireSupabase()
        .from("map_markers")
        .delete()
        .eq("id", id)
        .eq("campus_id", campusId)
        .select("id");
      if (error) throw error;
      ensureAffectedRows(deleted);
    },
    onSuccess: () => {
      setFeedback({ type: "success", text: "Marker removed." });
      refresh();
    },
    onError: (error) => setFeedback({ type: "error", text: getErrorMessage(error) }),
  });

  const addRouteNode = useMutation({
    mutationFn: async (point: { x: number; y: number }) => {
      if (!selectedMap || !campus.data) {
        throw new AppError("Select a map before placing a route node.", "MISSING_MAP");
      }
      const clampedX = Math.max(0, Math.min(1, point.x));
      const clampedY = Math.max(0, Math.min(1, point.y));
      const duplicate = mapRouteNodes.find(
        (node) => Math.hypot(node.x - clampedX, node.y - clampedY) < 0.008,
      );
      if (duplicate) {
        throw new AppError(
          `A route node ("${duplicate.label ?? duplicate.node_type}") already exists at this spot. Drag it to reposition.`,
          "DUPLICATE_NODE",
        );
      }

      const floorBuildingId = selectedMap.floor_id
        ? data.data?.floors.find((floor) => floor.id === selectedMap.floor_id)?.building_id ?? null
        : null;
      const inferredBuildingId =
        floorBuildingId ??
        (markerTargetKind === "building" && markerTargetId ? markerTargetId : null);

      const { data: inserted, error } = await requireSupabase()
        .from("route_nodes")
        .insert({
          institution_id: campus.data.institution_id,
          campus_id: campusId,
          map_id: selectedMap.id,
          building_id: inferredBuildingId,
          floor_id: selectedMap.floor_id,
          marker_id: null,
          label: routeNodeLabel.trim() || routeNodeType,
          node_type: routeNodeType,
          x: clampedX,
          y: clampedY,
        })
        .select("id");
      if (error) throw error;
      ensureAffectedRows(inserted);
    },
    onSuccess: () => {
      setRouteNodeLabel("");
      setFeedback({ type: "success", text: "Navigation node saved." });
      void queryClient.invalidateQueries({ queryKey: ["admin-route-nodes", campusId] });
      void queryClient.invalidateQueries({ queryKey: ["route-graph", campusId] });
    },
    onError: (error) => setFeedback({ type: "error", text: getErrorMessage(error) }),
  });

  const updateRouteNode = useMutation({
    mutationFn: async () => {
      if (!editingNodeId) throw new AppError("No route node selected.", "MISSING_NODE");
      const { data: updated, error } = await requireSupabase()
        .from("route_nodes")
        .update({
          label: editingNodeLabel.trim() || editingNodeType,
          node_type: editingNodeType,
        })
        .eq("id", editingNodeId)
        .eq("campus_id", campusId)
        .select("id");
      if (error) throw error;
      ensureAffectedRows(updated);
    },
    onSuccess: () => {
      setEditingNodeId(null);
      setFeedback({ type: "success", text: "Navigation node updated." });
      void queryClient.invalidateQueries({ queryKey: ["admin-route-nodes", campusId] });
      void queryClient.invalidateQueries({ queryKey: ["route-graph", campusId] });
    },
    onError: (error) => setFeedback({ type: "error", text: getErrorMessage(error) }),
  });

  const moveRouteNode = useMutation({
    mutationFn: async ({ nodeId, point }: { nodeId: string; point: { x: number; y: number } }) => {
      const { data: updated, error } = await requireSupabase()
        .from("route_nodes")
        .update({
          x: Math.max(0, Math.min(1, point.x)),
          y: Math.max(0, Math.min(1, point.y)),
        })
        .eq("id", nodeId)
        .eq("campus_id", campusId)
        .select("id");
      if (error) throw error;
      ensureAffectedRows(updated);
    },
    onSuccess: () => {
      setFeedback({ type: "success", text: "Navigation node position saved." });
      void queryClient.invalidateQueries({ queryKey: ["admin-route-nodes", campusId] });
      void queryClient.invalidateQueries({ queryKey: ["route-graph", campusId] });
    },
    onError: (error) => setFeedback({ type: "error", text: getErrorMessage(error) }),
  });

  const removeRouteNode = useMutation({
    mutationFn: async (nodeId: string) => {
      const client = requireSupabase();
      const connectedEdges = (routeEdges.data ?? []).filter(
        (edge) => edge.from_node_id === nodeId || edge.to_node_id === nodeId,
      );
      if (connectedEdges.length > 0) {
        const edgeIds = connectedEdges.map((edge) => edge.id);
        const { data: deletedEdges, error: edgesError } = await client
          .from("route_edges")
          .delete()
          .in("id", edgeIds)
          .eq("campus_id", campusId)
          .select("id");
        if (edgesError) throw edgesError;
        ensureAffectedRows(deletedEdges, "Could not delete connected route edges.");
      }
      const { data: deletedNode, error: nodeError } = await client
        .from("route_nodes")
        .delete()
        .eq("id", nodeId)
        .eq("campus_id", campusId)
        .select("id");
      if (nodeError) throw nodeError;
      ensureAffectedRows(deletedNode);
    },
    onSuccess: (_data, deletedNodeId) => {
      setDeleteNodeTarget(null);
      setDeleteNodeError("");
      if (fromNodeId === deletedNodeId) setFromNodeId("");
      if (toNodeId === deletedNodeId) setToNodeId("");
      if (editingNodeId === deletedNodeId) setEditingNodeId(null);
      setFeedback({ type: "success", text: "Navigation node removed." });
      void queryClient.invalidateQueries({ queryKey: ["admin-route-nodes", campusId] });
      void queryClient.invalidateQueries({ queryKey: ["admin-route-edges", campusId] });
      void queryClient.invalidateQueries({ queryKey: ["route-graph", campusId] });
    },
    onError: (error) => setDeleteNodeError(getErrorMessage(error)),
  });

  const addRouteEdge = useMutation({
    mutationFn: async () => {
      const fromNode = campusRouteNodes.data?.find((node) => node.id === fromNodeId);
      const toNode = campusRouteNodes.data?.find((node) => node.id === toNodeId);
      const distanceMeters = Number(distance);
      if (!fromNode || !toNode || !campus.data) throw new AppError("Choose two navigation nodes.", "MISSING_NODES");
      if (fromNode.id === toNode.id) throw new AppError("Choose different start and end nodes.", "SAME_NODE");
      if (!Number.isFinite(distanceMeters) || distanceMeters <= 0) {
        throw new AppError("Distance must be greater than zero.", "INVALID_DISTANCE");
      }

      const existing = (routeEdges.data ?? []).find(
        (edge) =>
          (edge.from_node_id === fromNode.id && edge.to_node_id === toNode.id) ||
          (bidirectional && edge.from_node_id === toNode.id && edge.to_node_id === fromNode.id),
      );
      if (existing) {
        throw new AppError("A connection already exists between these two nodes.", "DUPLICATE_EDGE");
      }

      const { data: inserted, error } = await requireSupabase()
        .from("route_edges")
        .insert({
          institution_id: campus.data.institution_id,
          campus_id: campusId,
          from_node_id: fromNode.id,
          to_node_id: toNode.id,
          distance_m: distanceMeters,
          is_accessible: accessible,
          connection_type: connectionType,
          is_bidirectional: bidirectional,
        })
        .select("id");
      if (error) throw error;
      ensureAffectedRows(inserted);
    },
    onSuccess: () => {
      setFeedback({ type: "success", text: "Navigation connection saved." });
      void queryClient.invalidateQueries({ queryKey: ["admin-route-edges", campusId] });
      void queryClient.invalidateQueries({ queryKey: ["route-graph", campusId] });
    },
    onError: (error) => setFeedback({ type: "error", text: getErrorMessage(error) }),
  });

  const removeRouteEdge = useMutation({
    mutationFn: async (edgeId: string) => {
      const { data: deleted, error } = await requireSupabase()
        .from("route_edges")
        .delete()
        .eq("id", edgeId)
        .eq("campus_id", campusId)
        .select("id");
      if (error) throw error;
      ensureAffectedRows(deleted);
    },
    onSuccess: () => {
      setFeedback({ type: "success", text: "Navigation connection removed." });
      void queryClient.invalidateQueries({ queryKey: ["admin-route-edges", campusId] });
      void queryClient.invalidateQueries({ queryKey: ["route-graph", campusId] });
    },
    onError: (error) => setFeedback({ type: "error", text: getErrorMessage(error) }),
  });

  const displayMarkers = useMemo(
    () => [
      ...(markers.data ?? []),
      ...mapRouteNodes.map((node) => ({
        id: `route:${node.id}`,
        x: node.x,
        y: node.y,
        label: `${node.label ?? node.node_type} (${node.node_type})`,
        marker_type: "route",
      })),
    ],
    [mapRouteNodes, markers.data],
  );

  const mapNodeById = useMemo(
    () => new Map(mapRouteNodes.map((node) => [node.id, node])),
    [mapRouteNodes],
  );

  const allNodeById = useMemo(
    () => new Map((campusRouteNodes.data ?? []).map((node) => [node.id, node])),
    [campusRouteNodes.data],
  );

  const mapRouteSegments = useMemo<MapRouteSegment[]>(() => {
    const segments: MapRouteSegment[] = [];
    for (const edge of routeEdges.data ?? []) {
      const from = mapNodeById.get(edge.from_node_id);
      const to = mapNodeById.get(edge.to_node_id);
      if (from && to) {
        segments.push({ id: edge.id, from, to, is_accessible: edge.is_accessible });
      }
    }
    return segments;
  }, [mapNodeById, routeEdges.data]);

  const currentEdges = useMemo(
    () =>
      (routeEdges.data ?? []).filter(
        (edge) => mapNodeById.has(edge.from_node_id) || mapNodeById.has(edge.to_node_id),
      ),
    [mapNodeById, routeEdges.data],
  );

  const floorRooms = useMemo(
    () =>
      selectedMap?.floor_id
        ? (data.data?.rooms ?? []).filter((room) => room.floor_id === selectedMap.floor_id)
        : [],
    [data.data?.rooms, selectedMap?.floor_id],
  );

  const floorFacilities = useMemo(
    () =>
      selectedMap?.floor_id
        ? (data.data?.facilities ?? []).filter((item) => item.floor_id === selectedMap.floor_id)
        : [],
    [data.data?.facilities, selectedMap?.floor_id],
  );

  if (data.isLoading || campus.isLoading) return <LoadingState />;
  if (data.error || campus.error || campusRouteNodes.error || routeEdges.error) {
    return (
      <ErrorState
        error={data.error ?? campus.error ?? campusRouteNodes.error ?? routeEdges.error}
      />
    );
  }

  return (
    <>
      <PageTitle
        title="Map management"
        description="Manage outdoor and floor maps, location markers, and walking routes."
      />
      <Card className="form-stack">
        <FeedbackAlert banner={feedback} />
        <div className="route-form">
          <FormField label="Map type">
            <select
              value={mapType}
              onChange={(event) => {
                setMapType(event.target.value as "outdoor" | "floor");
                setFloorId("");
              }}
            >
              <option value="outdoor">Outdoor campus map</option>
              <option value="floor">Indoor floor map</option>
            </select>
          </FormField>
          {mapType === "floor" && (
            <FormField label="Floor">
              <select value={floorId} onChange={(event) => setFloorId(event.target.value)}>
                <option value="">Choose a floor</option>
                {data.data?.floors.map((floor) => {
                  const buildingName = data.data?.buildings.find((b) => b.id === floor.building_id)?.name;
                  return (
                    <option key={floor.id} value={floor.id}>
                      {buildingName ? `${buildingName} · ` : ""}
                      {floor.name} · Level {floor.level}
                    </option>
                  );
                })}
              </select>
            </FormField>
          )}
        </div>
        <FormField label="Upload map image (PNG, JPEG, WebP; up to 10 MB)">
          <input
            accept="image/png,image/jpeg,image/webp"
            type="file"
            onChange={(event) => {
              const file = event.currentTarget.files?.[0];
              if (file) upload.mutate(file);
              event.currentTarget.value = "";
            }}
          />
        </FormField>
        {upload.isPending && <LoadingState label="Uploading map…" />}
        {data.data?.maps.length ? (
          <>
            <FormField label="Campus map">
              <select
                value={selectedMap?.id ?? ""}
                onChange={(event) => {
                  setSelectedMapId(event.target.value);
                  setFeedback(null);
                }}
              >
                {data.data.maps.map((map) => (
                  <option key={map.id} value={map.id}>
                    {map.name} · {map.map_type === "floor" ? "Floor plan" : "Outdoor"} ·{" "}
                    {map.is_published ? "Published" : "Draft"}
                  </option>
                ))}
              </select>
            </FormField>
            <div className="form-actions">
              <StatusBadge>{selectedMap?.is_published ? "Published" : "Draft"}</StatusBadge>
              <Button
                disabled={!selectedMap?.image_path || publish.isPending}
                onClick={() => publish.mutate()}
              >
                {publish.isPending ? "Publishing…" : "Publish map"}
              </Button>
            </div>
            {image.isLoading && <LoadingState label="Loading map preview…" />}
            {image.error && <ErrorState error={image.error} />}
            <div className="form-actions">
              <Button
                variant={placementMode === "marker" ? "primary" : "secondary"}
                onClick={() => setPlacementMode("marker")}
              >
                Place location marker
              </Button>
              <Button
                variant={placementMode === "route" ? "primary" : "secondary"}
                onClick={() => setPlacementMode("route")}
              >
                Place route node
              </Button>
            </div>
            {placementMode === "marker" && selectedMap && (
              <div className="route-form">
                <FormField label="Marker target type">
                  <select
                    value={markerTargetKind}
                    onChange={(event) => {
                      setMarkerTargetKind(event.target.value as MarkerTargetKind);
                      setMarkerTargetId("");
                    }}
                  >
                    {selectedMap.map_type === "floor" ? (
                      <>
                        <option value="room">Room on this floor</option>
                        <option value="facility">Facility on this floor</option>
                        <option value="floor">Floor marker</option>
                      </>
                    ) : (
                      <>
                        <option value="building">Building</option>
                        <option value="facility">Facility</option>
                      </>
                    )}
                  </select>
                </FormField>
                {markerTargetKind !== "floor" && (
                  <FormField label="Location to place">
                    <select
                      value={markerTargetId}
                      onChange={(event) => setMarkerTargetId(event.target.value)}
                    >
                      <option value="">Choose a location</option>
                      {markerTargetKind === "building" &&
                        data.data.buildings.map((building) => (
                          <option key={building.id} value={building.id}>
                            {building.name}
                          </option>
                        ))}
                      {markerTargetKind === "room" &&
                        floorRooms.map((room) => (
                          <option key={room.id} value={room.id}>
                            {room.name} ({room.code})
                          </option>
                        ))}
                      {markerTargetKind === "facility" &&
                        (selectedMap.map_type === "floor" ? floorFacilities : data.data.facilities).map(
                          (facility) => (
                            <option key={facility.id} value={facility.id}>
                              {facility.name}
                            </option>
                          ),
                        )}
                    </select>
                  </FormField>
                )}
              </div>
            )}
            {placementMode === "route" && (
              <div className="route-form">
                <FormField label="Node type">
                  <select
                    value={routeNodeType}
                    onChange={(event) => setRouteNodeType(event.target.value as RouteNodeType)}
                  >
                    {["entrance", "junction", "room", "elevator", "stairs", "other"].map((item) => (
                      <option key={item} value={item}>
                        {item}
                      </option>
                    ))}
                  </select>
                </FormField>
                <FormField label="Node label">
                  <input
                    placeholder="e.g. Main Entrance or Lift L1"
                    value={routeNodeLabel}
                    onChange={(event) => setRouteNodeLabel(event.target.value)}
                  />
                </FormField>
              </div>
            )}
            {image.data && markers.data && campusRouteNodes.data && (
              <MapCanvas
                imageHeight={selectedMap?.image_height}
                imageUrl={image.data}
                imageWidth={selectedMap?.image_width}
                markers={displayMarkers}
                routeSegments={mapRouteSegments}
                onMapClick={(point) => {
                  if (placementMode === "marker") {
                    if (!addMarker.isPending) addMarker.mutate(point);
                  } else if (!addRouteNode.isPending) {
                    addRouteNode.mutate(point);
                  }
                }}
                onMarkerMove={(id, point) =>
                  id.startsWith("route:")
                    ? moveRouteNode.mutate({ nodeId: id.slice(6), point })
                    : moveMarker.mutate({ markerId: id, point })
                }
              />
            )}
            <p className="form-note">
              Dark pins are location markers; green squares are walking route nodes; solid green lines are accessible edges; dashed amber lines are non-accessible edges. Drag any pin or node to reposition.
            </p>
            {!data.data?.buildings.length && (
              <p className="alert alert-error">Add a building before placing building markers.</p>
            )}
            <div className="marker-list">
              <h2>Markers</h2>
              {markers.error && <ErrorState error={markers.error} />}
              {!markers.data?.length && <p className="muted">No location markers on this map yet.</p>}
              {markers.data?.map((marker) => (
                <div className="list-row" key={marker.id}>
                  <span>
                    {marker.label} · {marker.marker_type} · {Math.round(marker.x * 100)}%,{" "}
                    {Math.round(marker.y * 100)}%
                  </span>
                  <Button
                    disabled={removeMarker.isPending}
                    variant="danger"
                    onClick={() => removeMarker.mutate(marker.id)}
                  >
                    Remove
                  </Button>
                </div>
              ))}
            </div>
            <div className="marker-list">
              <h2>Walking route nodes</h2>
              {!mapRouteNodes.length && (
                <p className="muted">No route nodes have been placed on this map yet.</p>
              )}
              {mapRouteNodes.map((node) => (
                <div className="list-row" key={node.id}>
                  {editingNodeId === node.id ? (
                    <div className="route-form" style={{ flex: 1, marginBottom: 0 }}>
                      <FormField label="Label">
                        <input
                          value={editingNodeLabel}
                          onChange={(event) => setEditingNodeLabel(event.target.value)}
                        />
                      </FormField>
                      <FormField label="Type">
                        <select
                          value={editingNodeType}
                          onChange={(event) => setEditingNodeType(event.target.value as RouteNodeType)}
                        >
                          {["entrance", "junction", "room", "elevator", "stairs", "other"].map(
                            (item) => (
                              <option key={item} value={item}>
                                {item}
                              </option>
                            ),
                          )}
                        </select>
                      </FormField>
                      <Button
                        disabled={updateRouteNode.isPending}
                        onClick={() => updateRouteNode.mutate()}
                      >
                        Save
                      </Button>
                      <Button variant="secondary" onClick={() => setEditingNodeId(null)}>
                        Cancel
                      </Button>
                    </div>
                  ) : (
                    <>
                      <span>
                        {node.label ?? node.node_type} · {node.node_type} · {Math.round(node.x * 100)}%,{" "}
                        {Math.round(node.y * 100)}%
                      </span>
                      <div className="table-actions">
                        <Button
                          variant="secondary"
                          onClick={() => {
                            setEditingNodeId(node.id);
                            setEditingNodeLabel(node.label ?? "");
                            setEditingNodeType(node.node_type);
                          }}
                        >
                          Edit
                        </Button>
                        <Button
                          variant="danger"
                          onClick={() => {
                            setDeleteNodeError("");
                            setDeleteNodeTarget({
                              id: node.id,
                              label: node.label ?? node.node_type,
                            });
                          }}
                        >
                          Remove
                        </Button>
                      </div>
                    </>
                  )}
                </div>
              ))}
            </div>
            <section className="marker-list">
              <h2>Connect route nodes</h2>
              <div className="route-form">
                <FormField label="From (this map)">
                  <select value={fromNodeId} onChange={(event) => setFromNodeId(event.target.value)}>
                    <option value="">Choose node</option>
                    {mapRouteNodes.map((node) => (
                      <option key={node.id} value={node.id}>
                        {node.label ?? node.node_type} ({node.node_type})
                      </option>
                    ))}
                  </select>
                </FormField>
                <FormField label="To (same or linked map)">
                  <select value={toNodeId} onChange={(event) => setToNodeId(event.target.value)}>
                    <option value="">Choose node</option>
                    {(campusRouteNodes.data ?? []).map((node) => {
                      const mapName = mapById.get(node.map_id)?.name ?? "Map";
                      return (
                        <option key={node.id} value={node.id}>
                          [{mapName}] {node.label ?? node.node_type} ({node.node_type})
                        </option>
                      );
                    })}
                  </select>
                </FormField>
                <FormField label="Distance (metres)">
                  <input
                    min="0.1"
                    step="0.1"
                    type="number"
                    value={distance}
                    onChange={(event) => setDistance(event.target.value)}
                  />
                </FormField>
                <FormField label="Connection type">
                  <select
                    value={connectionType}
                    onChange={(event) => setConnectionType(event.target.value as typeof connectionType)}
                  >
                    {["walkway", "stairs", "elevator", "ramp", "door", "other"].map((item) => (
                      <option key={item} value={item}>
                        {item}
                      </option>
                    ))}
                  </select>
                </FormField>
              </div>
              <label className="checkbox-field">
                <input
                  checked={accessible}
                  type="checkbox"
                  onChange={(event) => setAccessible(event.target.checked)}
                />{" "}
                Accessible path
              </label>
              <label className="checkbox-field">
                <input
                  checked={bidirectional}
                  type="checkbox"
                  onChange={(event) => setBidirectional(event.target.checked)}
                />{" "}
                Bidirectional path
              </label>
              <Button
                disabled={!fromNodeId || !toNodeId || addRouteEdge.isPending}
                onClick={() => addRouteEdge.mutate()}
              >
                Add connection
              </Button>
              {currentEdges.map((edge) => {
                const from = allNodeById.get(edge.from_node_id);
                const to = allNodeById.get(edge.to_node_id);
                const fromMap = from ? mapById.get(from.map_id)?.name : undefined;
                const toMap = to ? mapById.get(to.map_id)?.name : undefined;
                const crossMap = from && to && from.map_id !== to.map_id;
                return (
                  <div className="list-row" key={edge.id}>
                    <span>
                      {from?.label ?? from?.node_type}
                      {crossMap && fromMap ? ` (${fromMap})` : ""} → {to?.label ?? to?.node_type}
                      {crossMap && toMap ? ` (${toMap})` : ""} · {edge.distance_m} m · {edge.connection_type}{" "}
                      {edge.is_accessible ? "· Accessible" : "· Non-accessible"}
                    </span>
                    <Button
                      disabled={removeRouteEdge.isPending}
                      variant="danger"
                      onClick={() => removeRouteEdge.mutate(edge.id)}
                    >
                      Remove
                    </Button>
                  </div>
                );
              })}
            </section>
          </>
        ) : (
          <EmptyState
            title="No campus map yet"
            description="Upload a map image to create the first draft."
          />
        )}
      </Card>
      {deleteNodeTarget && (
        <ConfirmDialog
          busy={removeRouteNode.isPending}
          confirmLabel="Remove node"
          errorText={deleteNodeError}
          message="Removing this node will also remove any route connections attached to it."
          title={`Remove "${deleteNodeTarget.label}"?`}
          onCancel={() => {
            setDeleteNodeTarget(null);
            setDeleteNodeError("");
          }}
          onConfirm={() => {
            setDeleteNodeError("");
            removeRouteNode.mutate(deleteNodeTarget.id);
          }}
        />
      )}
    </>
  );
}

function readImageDimensions(file: File): Promise<{ width: number; height: number }> {
  return createImageBitmap(file).then((bitmap) => {
    const result = { width: bitmap.width, height: bitmap.height };
    bitmap.close();
    return result;
  });
}

export function QrManagementPage() {
  const { campusId = "" } = useParams();
  const client = useQueryClient();
  const [label, setLabel] = useState("");
  const [targetId, setTargetId] = useState("");
  const [targetType, setTargetType] = useState<"buildings" | "rooms" | "facilities">("buildings");
  const [errorText, setErrorText] = useState("");
  const targets = useQuery({
    queryKey: ["qr-targets", campusId, targetType],
    queryFn: async () => {
      const { data, error } = await requireSupabase()
        .from(targetType)
        .select("id,name")
        .eq("campus_id", campusId)
        .order("name");
      if (error) throw error;
      return data;
    },
  });
  const codes = useQuery({
    queryKey: ["qr-codes", campusId],
    queryFn: async () => {
      const { data, error } = await requireSupabase()
        .from("qr_codes")
        .select("id,label,token,is_active,building_id,room_id,facility_id")
        .eq("campus_id", campusId)
        .order("created_at", { ascending: false });
      if (error) throw error;
      return data;
    },
  });
  const create = useMutation({
    mutationFn: async () => {
      if (!label.trim() || !targetId) {
        throw new AppError("Enter a label and select a campus location.", "MISSING_INPUT");
      }
      const campus = await getCampus(campusId);
      if (!campus) throw new AppError("Campus is unavailable.", "MISSING_CAMPUS");
      const target =
        targetType === "buildings"
          ? { building_id: targetId, room_id: null, facility_id: null }
          : targetType === "rooms"
            ? { building_id: null, room_id: targetId, facility_id: null }
            : { building_id: null, room_id: null, facility_id: targetId };
      const { data, error } = await requireSupabase()
        .from("qr_codes")
        .insert({
          ...target,
          campus_id: campusId,
          institution_id: campus.institution_id,
          token: crypto.randomUUID(),
          label: label.trim(),
          is_active: true,
        })
        .select("id");
      if (error) throw error;
      ensureAffectedRows(data);
    },
    onSuccess: () => {
      setLabel("");
      setTargetId("");
      setErrorText("");
      void client.invalidateQueries({ queryKey: ["qr-codes", campusId] });
    },
    onError: (error) => setErrorText(getErrorMessage(error)),
  });
  const toggleActive = useMutation({
    mutationFn: async ({ id, isActive }: { id: string; isActive: boolean }) => {
      const { data, error } = await requireSupabase()
        .from("qr_codes")
        .update({ is_active: isActive })
        .eq("id", id)
        .eq("campus_id", campusId)
        .select("id");
      if (error) throw error;
      ensureAffectedRows(data);
    },
    onSuccess: () => {
      setErrorText("");
      void client.invalidateQueries({ queryKey: ["qr-codes", campusId] });
    },
    onError: (error) => setErrorText(getErrorMessage(error)),
  });
  const remove = useMutation({
    mutationFn: async (id: string) => {
      const { data, error } = await requireSupabase()
        .from("qr_codes")
        .delete()
        .eq("id", id)
        .eq("campus_id", campusId)
        .select("id");
      if (error) throw error;
      ensureAffectedRows(data);
    },
    onSuccess: () => {
      setErrorText("");
      void client.invalidateQueries({ queryKey: ["qr-codes", campusId] });
    },
    onError: (error) => setErrorText(getErrorMessage(error)),
  });
  return (
    <>
      <PageTitle title="QR code management" description="Create location links for printed campus signage." />
      <div className="dashboard-columns">
        <Card>
          <h2>Create a QR code</h2>
          {errorText && <ErrorState error={errorText} />}
          <form
            className="form-stack"
            onSubmit={(event) => {
              event.preventDefault();
              create.mutate();
            }}
          >
            <FormField label="Label">
              <input value={label} required onChange={(event) => setLabel(event.target.value)} />
            </FormField>
            <FormField label="Location type">
              <select
                value={targetType}
                onChange={(event) => {
                  setTargetType(event.target.value as typeof targetType);
                  setTargetId("");
                }}
              >
                <option value="buildings">Building</option>
                <option value="rooms">Room</option>
                <option value="facilities">Facility</option>
              </select>
            </FormField>
            <FormField label="Location">
              <select value={targetId} required onChange={(event) => setTargetId(event.target.value)}>
                <option value="">Choose a location</option>
                {targets.data?.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name}
                  </option>
                ))}
              </select>
            </FormField>
            <Button disabled={create.isPending || targets.isLoading} type="submit">
              Generate QR code
            </Button>
          </form>
          {targets.error && <ErrorState error={targets.error} />}
        </Card>
        <Card>
          <h2>Generated QR codes</h2>
          {codes.isLoading && <LoadingState />}
          {codes.error && <ErrorState error={codes.error} />}
          {!codes.isLoading && !codes.data?.length && (
            <EmptyState title="No QR codes" description="Generated codes will appear here." />
          )}
          <div className="qr-grid">
            {codes.data?.map((code) => {
              const url = `${window.location.origin}/qr/${code.token}`;
              return (
                <article className="qr-item" key={code.id}>
                  <QRCodeSVG size={116} title={code.label} value={url} />
                  <strong>{code.label}</strong>
                  <StatusBadge>{code.is_active ? "Active" : "Inactive"}</StatusBadge>
                  <a href={url}>{url}</a>
                  <div className="table-actions">
                    <Button
                      disabled={toggleActive.isPending}
                      variant="secondary"
                      onClick={() => toggleActive.mutate({ id: code.id, isActive: !code.is_active })}
                    >
                      {code.is_active ? "Deactivate" : "Activate"}
                    </Button>
                    <Button
                      disabled={remove.isPending}
                      variant="danger"
                      onClick={() => remove.mutate(code.id)}
                    >
                      Delete
                    </Button>
                  </div>
                </article>
              );
            })}
          </div>
        </Card>
      </div>
    </>
  );
}

export function ReportsPage() {
  const { campusId = "" } = useParams();
  const query = useQuery({
    queryKey: ["admin-reports", campusId],
    queryFn: async () => {
      const client = requireSupabase();
      const [{ data: facilities, error: facilitiesError }, { data: feedback, error: feedbackError }] =
        await Promise.all([
          client.from("facilities").select("category").eq("campus_id", campusId).limit(5000),
          client.from("feedback").select("status,created_at").eq("campus_id", campusId).limit(5000),
        ]);
      if (facilitiesError) throw facilitiesError;
      if (feedbackError) throw feedbackError;
      const categories = new Map<string, number>();
      for (const facility of facilities) categories.set(facility.category, (categories.get(facility.category) ?? 0) + 1);
      const feedbackByStatus = new Map<string, number>();
      for (const item of feedback) feedbackByStatus.set(item.status, (feedbackByStatus.get(item.status) ?? 0) + 1);
      return {
        categories: [...categories].map(([category, count]) => ({ category, count })),
        feedback: [...feedbackByStatus].map(([status, count]) => ({ status, count })),
      };
    },
  });
  return (
    <>
      <PageTitle title="Reports and analytics" description="Summary of facility categories and feedback status." />
      {query.isLoading && <LoadingState />}
      {query.error && <ErrorState error={query.error} />}
      {query.data && (
        <div className="dashboard-columns">
          <Card>
            <h2>Facilities by category</h2>
            <div className="chart-frame">
              <ResponsiveContainer height="100%" width="100%">
                <BarChart data={query.data.categories}>
                  <CartesianGrid strokeDasharray="3 3" />
                  <XAxis dataKey="category" />
                  <YAxis allowDecimals={false} />
                  <Tooltip />
                  <Bar dataKey="count" fill="#2563eb" />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </Card>
          <Card>
            <h2>Feedback status</h2>
            <div className="chart-frame">
              <ResponsiveContainer height="100%" width="100%">
                <BarChart data={query.data.feedback}>
                  <CartesianGrid strokeDasharray="3 3" />
                  <XAxis dataKey="status" />
                  <YAxis allowDecimals={false} />
                  <Tooltip />
                  <Bar dataKey="count" fill="#5283ed" />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </Card>
        </div>
      )}
      <p className="form-note">
        Reports use live records; the current chart query is limited to 5,000 records and is not a time-series analytics pipeline.
      </p>
    </>
  );
}

export function CampusSettingsPage() {
  const { campusId = "" } = useParams();
  const client = useQueryClient();
  const campus = useQuery({ queryKey: ["campus", campusId], queryFn: () => getCampus(campusId) });
  const [feedback, setFeedback] = useState<FeedbackBanner | null>(null);
  const save = useMutation({
    mutationFn: async (formData: FormData) => {
      const { data, error } = await requireSupabase()
        .from("campuses")
        .update({
          name: String(formData.get("name") ?? "").trim(),
          description: String(formData.get("description") ?? "").trim() || null,
          is_public: formData.get("is_public") === "on",
        })
        .eq("id", campusId)
        .select("id");
      if (error) throw error;
      ensureAffectedRows(data);
    },
    onSuccess: () => {
      setFeedback({ type: "success", text: "Campus settings saved." });
      void client.invalidateQueries({ queryKey: ["campus", campusId] });
      void client.invalidateQueries({ queryKey: ["public-campuses"] });
      void client.invalidateQueries({ queryKey: ["institution-campuses"] });
    },
    onError: (error) => setFeedback({ type: "error", text: getErrorMessage(error) }),
  });
  if (campus.isLoading) return <LoadingState />;
  if (campus.error) return <ErrorState error={campus.error} />;
  if (!campus.data) return <EmptyState title="Campus not found" description="This campus is unavailable." />;
  return (
    <>
      <PageTitle title="Campus settings" description="Maintain the campus identity and public visibility." />
      <Card className="form-card">
        <FeedbackAlert banner={feedback} />
        <form
          className="form-stack"
          key={`${campus.data.id}:${campus.data.name}:${campus.data.description ?? ""}:${campus.data.is_public}`}
          onSubmit={(event) => {
            event.preventDefault();
            setFeedback(null);
            void save.mutateAsync(new FormData(event.currentTarget));
          }}
        >
          <FormField label="Campus name">
            <input defaultValue={campus.data.name} name="name" required />
          </FormField>
          <FormField label="Description">
            <textarea defaultValue={campus.data.description ?? ""} name="description" rows={4} />
          </FormField>
          <label className="checkbox-field">
            <input defaultChecked={campus.data.is_public} name="is_public" type="checkbox" /> Publish this campus publicly
          </label>
          <Button disabled={save.isPending} type="submit">
            {save.isPending ? "Saving…" : "Save campus settings"}
          </Button>
        </form>
      </Card>
    </>
  );
}

export function AdminSettingsPage() {
  const { user } = useAuth();
  return (
    <>
      <PageTitle title="Administrator settings" description="Account and workspace preferences." />
      <Card>
        <h2>Current administrator</h2>
        <p>{user?.email}</p>
        <p className="form-note">
          Role and campus membership are managed by institution administrators and cannot be changed here.
        </p>
      </Card>
    </>
  );
}

export function QrLocationPage() {
  const { token = "" } = useParams();
  const query = useQuery({
    queryKey: ["qr-location", token],
    queryFn: async () => {
      const { data, error } = await requireSupabase()
        .from("qr_codes")
        .select("id,label,campus_id,building_id,room_id,facility_id,is_active")
        .eq("token", token)
        .eq("is_active", true)
        .maybeSingle();
      if (error) throw error;
      if (!data) return null;
      const client = requireSupabase();
      if (data.building_id) {
        const { data: target, error: targetError } = await client
          .from("buildings")
          .select("id,name,description")
          .eq("id", data.building_id)
          .maybeSingle();
        if (targetError) throw targetError;
        return target
          ? {
              qr: data,
              target: { name: target.name, description: target.description },
              buildingHref: `/campus/${data.campus_id}/buildings/${target.id}`,
              directionsHref: `/campus/${data.campus_id}/directions?destination=${target.id}&type=building`,
            }
          : null;
      }
      if (data.room_id) {
        const { data: target, error: targetError } = await client
          .from("rooms")
          .select("id,name,code,building_id")
          .eq("id", data.room_id)
          .maybeSingle();
        if (targetError) throw targetError;
        return target
          ? {
              qr: data,
              target: { name: target.name, description: target.code },
              buildingHref: `/campus/${data.campus_id}/buildings/${target.building_id}`,
              directionsHref: `/campus/${data.campus_id}/directions?destination=${target.id}&type=room`,
            }
          : null;
      }
      if (data.facility_id) {
        const { data: target, error: targetError } = await client
          .from("facilities")
          .select("id,name,description,building_id")
          .eq("id", data.facility_id)
          .maybeSingle();
        if (targetError) throw targetError;
        return target
          ? {
              qr: data,
              target: { name: target.name, description: target.description },
              buildingHref: target.building_id
                ? `/campus/${data.campus_id}/buildings/${target.building_id}`
                : `/campus/${data.campus_id}/map`,
              directionsHref: `/campus/${data.campus_id}/directions?destination=${target.id}&type=facility`,
            }
          : null;
      }
      return null;
    },
    enabled: Boolean(token),
  });
  if (query.isLoading) return <LoadingState />;
  if (query.error) return <ErrorState error={query.error} />;
  if (!query.data) {
    return (
      <EmptyState
        title="QR location unavailable"
        description="This QR code is invalid, inactive, or points to a location that is not public."
      />
    );
  }
  return (
    <Card>
      <p className="eyebrow">CAMPUS LOCATION</p>
      <h1>{query.data.target.name}</h1>
      <p>{query.data.target.description}</p>
      <StatusBadge>{query.data.qr.label}</StatusBadge>
      <div className="card-actions">
        <Button to={query.data.buildingHref} variant="secondary">
          View location details
        </Button>
        <Button to={query.data.directionsHref}>Get directions</Button>
      </div>
    </Card>
  );
}
