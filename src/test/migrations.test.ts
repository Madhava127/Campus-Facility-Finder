import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

function readMigration(filename: string): string {
  return readFileSync(resolve(process.cwd(), "supabase/migrations", filename), "utf8");
}

describe("SQL migrations security & integrity invariants", () => {
  const m4 = readMigration("202612070004_security_and_integrity_fixes.sql");

  it("uses safe try_parse_uuid instead of raw ::uuid cast in storage policies and gates reads on published public maps", () => {
    expect(m4).toContain("create or replace function public.try_parse_uuid");
    expect(m4).not.toMatch(/storage\.foldername\(name\)\)\[2\]::uuid/);
    expect(m4).toContain("m.is_public");
    expect(m4).toContain("m.is_published");
  });

  it("allows campus admins to read both active and inactive QR codes while keeping public reads active-only", () => {
    const qrPolicy = m4.slice(m4.indexOf("create policy qr_public_or_admin_read"));
    expect(qrPolicy).toContain("public.can_manage_campus(campus_id)");
    expect(qrPolicy).toContain("or (\n        is_active");
  });

  it("allows admins to read profiles of pending and suspended campus members", () => {
    const profilePolicy = m4.slice(
      m4.indexOf("create policy profiles_admin_read"),
      m4.indexOf("drop policy if exists rooms_accessible_read"),
    );
    expect(profilePolicy).not.toContain("target_membership.status = 'active'");
    expect(profilePolicy).toContain("own_membership.status = 'active'");
  });

  it("enforces parent building visibility on rooms and facilities and adds composite FKs + unique published map indexes", () => {
    expect(m4).toContain("facilities_floor_building_tenant_fk");
    expect(m4).toContain("facilities_room_floor_building_tenant_fk");
    expect(m4).toContain("campus_maps_one_published_outdoor_idx");
    expect(m4).toContain("campus_maps_one_published_floor_idx");
    expect(m4).toContain("update public.floors\n    set map_id = target_map.id");
  });
});
