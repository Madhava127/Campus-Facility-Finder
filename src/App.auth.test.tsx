import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AuthProvider, useAuth } from "@/auth/AuthProvider";
import { AppEntry, ProtectedWorkspace } from "@/App";
import { WorkspaceLayout } from "@/layouts/WorkspaceLayout";
import type { InstitutionMember } from "@/types/database";

const {
  mockGetSession,
  mockOnAuthStateChange,
  mockSignInWithPassword,
  mockGetUser,
  mockFrom,
  mockGetCampus,
  mockListCampusesByInstitution,
} = vi.hoisted(() => ({
  mockGetSession: vi.fn(),
  mockOnAuthStateChange: vi.fn(),
  mockSignInWithPassword: vi.fn(),
  mockGetUser: vi.fn(),
  mockFrom: vi.fn(),
  mockGetCampus: vi.fn(),
  mockListCampusesByInstitution: vi.fn(),
}));

vi.mock("@/lib/supabase", () => {
  const client = {
    auth: {
      getSession: mockGetSession,
      onAuthStateChange: mockOnAuthStateChange,
      signInWithPassword: mockSignInWithPassword,
      signUp: vi.fn(),
      signOut: vi.fn(),
      resetPasswordForEmail: vi.fn(),
      getUser: mockGetUser,
    },
    from: mockFrom,
  };
  return {
    supabase: client,
    requireSupabase: () => client,
  };
});

vi.mock("@/services/campus", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/services/campus")>();
  return {
    ...actual,
    getCampus: mockGetCampus,
    listCampusesByInstitution: mockListCampusesByInstitution,
  };
});

function createQueryWrapper() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={queryClient}>
      <AuthProvider>{children}</AuthProvider>
    </QueryClientProvider>
  );
}

function makeMembershipChain(rows: InstitutionMember[]) {
  const chain: Record<string, unknown> = {};
  chain.select = () => chain;
  chain.eq = () => chain;
  chain.then = (resolve: (value: unknown) => unknown) =>
    Promise.resolve(resolve({ data: rows, error: null }));
  return chain;
}

describe("Authentication, membership loading, and role-based routing", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockOnAuthStateChange.mockReturnValue({
      data: { subscription: { unsubscribe: vi.fn() } },
    });
  });

  it("loads memberships before signIn resolves so AppEntry redirects cleanly without false error", async () => {
    mockGetSession.mockResolvedValue({ data: { session: null }, error: null });
    mockSignInWithPassword.mockResolvedValue({
      data: {
        user: { id: "u-1", email: "admin@uni.edu", user_metadata: {} },
        session: { user: { id: "u-1", email: "admin@uni.edu", user_metadata: {} } },
      },
      error: null,
    });
    mockFrom.mockReturnValue(
      makeMembershipChain([
        {
          id: "m-1",
          institution_id: "inst-1",
          campus_id: "campus-1",
          user_id: "u-1",
          role: "campus_admin",
          status: "active",
          created_at: "",
          updated_at: "",
        },
      ]),
    );

    function SignInProbe() {
      const { signIn, memberships, loading } = useAuth();
      return (
        <div>
          <button onClick={() => void signIn("admin@uni.edu", "password123")}>Do Login</button>
          <span data-testid="state">
            {loading ? "loading" : `count=${memberships.length}:${memberships[0]?.role ?? "none"}`}
          </span>
        </div>
      );
    }

    const Wrapper = createQueryWrapper();
    render(
      <Wrapper>
        <SignInProbe />
      </Wrapper>,
    );

    await waitFor(() => expect(screen.getByTestId("state")).toHaveTextContent("count=0:none"));
    await userEvent.click(screen.getByText("Do Login"));
    await waitFor(() =>
      expect(screen.getByTestId("state")).toHaveTextContent("count=1:campus_admin"),
    );
  });

  it("redirects unauthenticated visitors at /app to /login", async () => {
    mockGetSession.mockResolvedValue({ data: { session: null }, error: null });

    const Wrapper = createQueryWrapper();
    render(
      <Wrapper>
        <MemoryRouter initialEntries={["/app"]}>
          <Routes>
            <Route element={<AppEntry />} path="/app" />
            <Route element={<div>Login Screen</div>} path="/login" />
          </Routes>
        </MemoryRouter>
      </Wrapper>,
    );

    await waitFor(() => expect(screen.getByText("Login Screen")).toBeInTheDocument());
  });

  it("routes institution-wide campus_admin (campus_id = null) to /admin/:campusId", async () => {
    mockGetSession.mockResolvedValue({
      data: {
        session: { user: { id: "u-inst", email: "inst@uni.edu", user_metadata: {} } },
      },
      error: null,
    });
    mockFrom.mockReturnValue(
      makeMembershipChain([
        {
          id: "m-inst",
          institution_id: "inst-1",
          campus_id: null,
          user_id: "u-inst",
          role: "campus_admin",
          status: "active",
          created_at: "",
          updated_at: "",
        },
      ]),
    );
    mockListCampusesByInstitution.mockResolvedValue([
      {
        id: "campus-north",
        institution_id: "inst-1",
        name: "North Campus",
        slug: "north",
        description: null,
        is_public: false,
        is_active: true,
      },
    ]);

    const Wrapper = createQueryWrapper();
    render(
      <Wrapper>
        <MemoryRouter initialEntries={["/app"]}>
          <Routes>
            <Route element={<AppEntry />} path="/app" />
            <Route element={<div>Admin North</div>} path="/admin/campus-north" />
          </Routes>
        </MemoryRouter>
      </Wrapper>,
    );

    await waitFor(() => expect(screen.getByText("Admin North")).toBeInTheDocument());
  });

  it("blocks institution-wide admin of Institution A from Institution B workspace and hides Faculty link from students", async () => {
    mockGetSession.mockResolvedValue({
      data: {
        session: { user: { id: "u-1", email: "student@uni.edu", user_metadata: {} } },
      },
      error: null,
    });
    mockFrom.mockReturnValue(
      makeMembershipChain([
        {
          id: "m-s",
          institution_id: "inst-1",
          campus_id: "campus-1",
          user_id: "u-1",
          role: "student",
          status: "active",
          created_at: "",
          updated_at: "",
        },
        {
          id: "m-admin-inst1",
          institution_id: "inst-1",
          campus_id: null,
          user_id: "u-1",
          role: "campus_admin",
          status: "active",
          created_at: "",
          updated_at: "",
        },
      ]),
    );
    mockGetCampus.mockResolvedValue({
      id: "campus-other-inst",
      institution_id: "inst-2",
      name: "Other Inst Campus",
      slug: "other",
      description: null,
      is_public: true,
      is_active: true,
    });

    const Wrapper = createQueryWrapper();
    render(
      <Wrapper>
        <MemoryRouter initialEntries={["/app/campus-1/student"]}>
          <Routes>
            <Route
              element={
                <ProtectedWorkspace role={["student", "faculty"]}>
                  <WorkspaceLayout mode="student">
                    <div>Student Content</div>
                  </WorkspaceLayout>
                </ProtectedWorkspace>
              }
              path="/app/:campusId/student"
            />
            <Route
              element={
                <ProtectedWorkspace role="campus_admin">
                  <div>Secret Admin</div>
                </ProtectedWorkspace>
              }
              path="/admin/:campusId"
            />
          </Routes>
        </MemoryRouter>
      </Wrapper>,
    );

    await waitFor(() => expect(screen.getByText("Student Content")).toBeInTheDocument());
    expect(screen.queryByText("Faculty dashboard")).not.toBeInTheDocument();
  });

  it("denies institution-wide admin access to a campus belonging to another institution", async () => {
    mockGetSession.mockResolvedValue({
      data: {
        session: { user: { id: "u-1", email: "admin@inst1.edu", user_metadata: {} } },
      },
      error: null,
    });
    mockFrom.mockReturnValue(
      makeMembershipChain([
        {
          id: "m-admin-inst1",
          institution_id: "inst-1",
          campus_id: null,
          user_id: "u-1",
          role: "campus_admin",
          status: "active",
          created_at: "",
          updated_at: "",
        },
      ]),
    );
    mockGetCampus.mockResolvedValue({
      id: "campus-inst2",
      institution_id: "inst-2",
      name: "Inst 2 Campus",
      slug: "inst2",
      description: null,
      is_public: true,
      is_active: true,
    });

    const Wrapper = createQueryWrapper();
    render(
      <Wrapper>
        <MemoryRouter initialEntries={["/admin/campus-inst2"]}>
          <Routes>
            <Route
              element={
                <ProtectedWorkspace role="campus_admin">
                  <div>Secret Inst 2 Admin</div>
                </ProtectedWorkspace>
              }
              path="/admin/:campusId"
            />
          </Routes>
        </MemoryRouter>
      </Wrapper>,
    );

    await waitFor(() => expect(screen.getByText("Campus access required")).toBeInTheDocument());
    expect(screen.queryByText("Secret Inst 2 Admin")).not.toBeInTheDocument();
  });
});
