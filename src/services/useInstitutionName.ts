import { useQuery } from "@tanstack/react-query";
import { useParams } from "react-router-dom";
import { supabase } from "@/lib/supabase";
import {
  DEFAULT_INSTITUTION_NAME,
  getCampus,
  getInstitution,
  listPublicInstitutions,
} from "@/services/campus";

export function useInstitutionName(explicitCampusId?: string): string {
  const params = useParams();
  const campusId = explicitCampusId ?? params.campusId ?? "";

  const campusQuery = useQuery({
    queryKey: ["campus", campusId],
    queryFn: () => getCampus(campusId),
    enabled: Boolean(supabase && campusId),
  });

  const institutionId = campusQuery.data?.institution_id ?? "";

  const institutionQuery = useQuery({
    queryKey: ["institution", institutionId],
    queryFn: () => getInstitution(institutionId),
    enabled: Boolean(supabase && institutionId),
  });

  const publicInstitutionsQuery = useQuery({
    queryKey: ["public-institutions"],
    queryFn: listPublicInstitutions,
    enabled: Boolean(supabase && !campusId),
  });

  if (campusId) {
    return (
      institutionQuery.data?.name ??
      campusQuery.data?.name ??
      DEFAULT_INSTITUTION_NAME
    );
  }

  return publicInstitutionsQuery.data?.[0]?.name ?? DEFAULT_INSTITUTION_NAME;
}
