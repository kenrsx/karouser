import { QueryClient, QueryClientProvider, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { StrictMode, useMemo, useState } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Link, Navigate, NavLink, Route, Routes, useNavigate, useParams } from "react-router";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { FieldGroup } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Spinner } from "@/components/ui/spinner";
import type { Company } from "../shared/schemas.ts";
import { root, setCompany } from "./api.ts";
import "./app.css";
import { AssetsPage } from "./AssetsPage.tsx";
import { CalendarPage } from "./CalendarPage.tsx";
import { DraftPage } from "./DraftPage.tsx";
import { Home } from "./Home.tsx";
import { InsightsPage } from "./InsightsPage.tsx";
import { PlanPage } from "./PlanPage.tsx";
import { UndoDelete } from "./PostMenu.tsx";
import { SettingsPage } from "./SettingsPage.tsx";
import { ErrorText, Notice, TextField } from "./shared.tsx";

type Companies = { companies: Company[]; problems: string[]; migration?: { suggestion: string } };

const NAV = [
  ["", "Posts"],
  ["calendar", "Calendar"],
  ["plan", "Plan"],
  ["insights", "Insights"],
  ["assets", "Assets"],
  ["settings", "Settings"],
] as const;

const LAST_COMPANY = "karouser.company";

const useCompanies = () => useQuery({ queryKey: ["companies"], queryFn: () => root<Companies>("/api/companies") });

function NewCompany({ companies }: { companies: Company[] }) {
  const [name, setName] = useState("");
  const [copyFrom, setCopyFrom] = useState("");
  const create = useMutation({
    mutationFn: () => root<Company>("/api/companies", "POST", { name, copyCardsFrom: copyFrom || undefined }),
    // A fresh page load: nothing of the previous company can linger, and no redirect can race it.
    onSuccess: (company) => window.location.assign(`/c/${company.id}/settings`),
  });
  return (
    <Card>
      <CardHeader>
        <CardTitle>New company</CardTitle>
        <CardDescription>Each company has its own brand, assets, accounts and posts.</CardDescription>
      </CardHeader>
      <CardContent>
        <FieldGroup>
          <TextField label="Company name" rows={1} value={name} onChange={setName} />
          {companies.length > 0 && (
            <NativeSelect aria-label="Copy decision cards from" value={copyFrom} onChange={(e) => setCopyFrom(e.target.value)}>
              <NativeSelectOption value="">Start with the default decision cards</NativeSelectOption>
              {companies.map((c) => (
                <NativeSelectOption key={c.id} value={c.id}>
                  Copy cards from {c.name}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          )}
          <Button className="self-start" disabled={!name.trim() || create.isPending} onClick={() => create.mutate()}>
            Create company
          </Button>
          <ErrorText error={create.error} />
        </FieldGroup>
      </CardContent>
    </Card>
  );
}

function Migration({ suggestion }: { suggestion: string }) {
  const queryClient = useQueryClient();
  const [name, setName] = useState(suggestion);
  const [backup, setBackup] = useState("");
  const migrate = useMutation({
    mutationFn: () => root<{ backup: string }>("/api/migrate", "POST", { name }),
    onSuccess: async (result) => {
      setBackup(result.backup);
      await queryClient.invalidateQueries({ queryKey: ["companies"] });
    },
  });
  return (
    <Card>
      <CardHeader>
        <CardTitle>Update your workspace</CardTitle>
        <CardDescription>
          Karouser now keeps each company separately. Your existing data moves into one company. A full copy is made first,
          and restored if anything goes wrong.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <FieldGroup>
          <TextField label="Company name" rows={1} value={name} onChange={setName} />
          <Button className="self-start" disabled={!name.trim() || migrate.isPending} onClick={() => migrate.mutate()}>
            {migrate.isPending && <Spinner data-icon="inline-start" />}
            Back up and update
          </Button>
          {backup && <Notice>Backup written to {backup}</Notice>}
          <ErrorText error={migrate.error} />
        </FieldGroup>
      </CardContent>
    </Card>
  );
}

function CompanyBar({ company, companies }: { company: Company; companies: Company[] }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [panel, setPanel] = useState<"new" | "manage">();
  const [name, setName] = useState(company.name);
  const update = useMutation({
    mutationFn: (patch: { name?: string; archived?: boolean }) => root(`/api/companies/${company.id}`, "PUT", patch),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["companies"] }),
  });
  const shown = companies.filter((c) => !c.archived || c.id === company.id);
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <NativeSelect aria-label="Company" value={company.id} onChange={(e) => navigate(`/c/${e.target.value}`)}>
          {shown.map((c) => (
            <NativeSelectOption key={c.id} value={c.id}>
              {c.name}
              {c.archived ? " (archived)" : ""}
            </NativeSelectOption>
          ))}
        </NativeSelect>
        <Button variant="ghost" size="sm" onClick={() => setPanel(panel === "manage" ? undefined : "manage")}>
          Manage
        </Button>
        <Button variant="ghost" size="sm" onClick={() => setPanel(panel === "new" ? undefined : "new")}>
          New company
        </Button>
      </div>
      {panel === "new" && <NewCompany companies={companies} />}
      {panel === "manage" && (
        <Card size="sm">
          <CardContent className="flex flex-wrap items-center gap-2">
            <Input aria-label="Company name" className="max-w-xs" value={name} onChange={(e) => setName(e.target.value)} />
            <Button size="sm" disabled={!name.trim()} onClick={() => update.mutate({ name })}>
              Rename
            </Button>
            <Button size="sm" variant="outline" onClick={() => update.mutate({ archived: !company.archived })}>
              {company.archived ? "Restore" : "Archive"}
            </Button>
            <span className="text-sm text-muted-foreground">Archiving hides it. Nothing is deleted.</span>
            <ErrorText error={update.error} />
          </CardContent>
        </Card>
      )}
    </div>
  );
}

function CompanyShell({ companies }: { companies: Company[] }) {
  const { company: id = "" } = useParams();
  const company = companies.find((c) => c.id === id);
  // A cache per company, so nothing from one is ever shown under another.
  const client = useMemo(() => {
    setCompany(id);
    return new QueryClient();
  }, [id]);
  const workspaceClient = useQueryClient();
  if (!company) return <Navigate to="/" replace />;
  localStorage.setItem(LAST_COMPANY, id);
  return (
    <>
      <header className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Link to={`/c/${id}`} className="text-xl font-semibold">
            Karouser
          </Link>
          <nav className="flex flex-wrap gap-1">
            {NAV.map(([to, label]) => (
              <NavLink
                key={label}
                to={`/c/${id}${to && `/${to}`}`}
                end={!to}
                className={({ isActive }) => buttonVariants({ variant: isActive ? "secondary" : "ghost", size: "sm" })}
              >
                {label}
              </NavLink>
            ))}
          </nav>
        </div>
        <QueryClientProvider client={workspaceClient}>
          <CompanyBar key={id} company={company} companies={companies} />
        </QueryClientProvider>
      </header>
      <QueryClientProvider key={id} client={client}>
        <UndoDelete>
          <Routes>
            <Route index element={<Home />} />
            <Route path="drafts/:id" element={<DraftPage />} />
            <Route path="calendar" element={<CalendarPage />} />
            <Route path="plan" element={<PlanPage />} />
            <Route path="insights" element={<InsightsPage />} />
            <Route path="assets" element={<AssetsPage />} />
            <Route path="settings" element={<SettingsPage />} />
          </Routes>
        </UndoDelete>
      </QueryClientProvider>
    </>
  );
}

function App() {
  const query = useCompanies();
  if (query.error) return <ErrorText error={query.error} />;
  if (!query.data) return <Spinner />;
  const { companies, problems, migration } = query.data;
  if (migration) return <Migration suggestion={migration.suggestion} />;
  const last = localStorage.getItem(LAST_COMPANY);
  const first = companies.find((c) => c.id === last) ?? companies.find((c) => !c.archived) ?? companies[0];
  return (
    <>
      {problems.map((problem) => (
        <Notice key={problem}>{problem}</Notice>
      ))}
      <Routes>
        <Route path="/c/:company/*" element={<CompanyShell companies={companies} />} />
        <Route path="*" element={first ? <Navigate to={`/c/${first.id}`} replace /> : <NewCompany companies={[]} />} />
      </Routes>
    </>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={new QueryClient()}>
      <BrowserRouter>
        <div className="mx-auto flex max-w-4xl flex-col gap-6 p-6">
          <App />
        </div>
      </BrowserRouter>
    </QueryClientProvider>
  </StrictMode>,
);
