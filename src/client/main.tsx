import { QueryClient, QueryClientProvider, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { StrictMode, useMemo, useState } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Link, Navigate, Route, Routes, useLocation, useNavigate, useParams } from "react-router";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { FieldGroup } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  SidebarTrigger,
  useSidebar,
} from "@/components/ui/sidebar";
import { Spinner } from "@/components/ui/spinner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { Building2Icon, CalendarIcon, ChartColumnIcon, HouseIcon, ImageIcon, LayoutGridIcon, ListTodoIcon, SettingsIcon } from "lucide-react";
import type { Company } from "../shared/schemas.ts";
import { root, setCompany } from "./api.ts";
import "./app.css";
import { AssetsPage } from "./AssetsPage.tsx";
import { ImportBackup } from "./Backup.tsx";
import { CalendarPage } from "./CalendarPage.tsx";
import { DraftPage } from "./DraftPage.tsx";
import { Dashboard } from "./Dashboard.tsx";
import { Posts } from "./Home.tsx";
import { InsightsPage } from "./InsightsPage.tsx";
import { PlanPage } from "./PlanPage.tsx";
import { WorkspaceSettings } from "./WorkspaceSettings.tsx";
import { UndoDelete } from "./PostMenu.tsx";
import { CompanyPage, SettingsPage } from "./SettingsPage.tsx";
import { ErrorText, Notice, TextField } from "./shared.tsx";

type Companies = { companies: Company[]; problems: string[]; migration?: { suggestion: string } };

const NAV = [
  ["", "Home", HouseIcon],
  ["posts", "Posts", LayoutGridIcon],
  ["plan", "Content plan", ListTodoIcon],
  ["calendar", "Calendar", CalendarIcon],
  ["insights", "Insights", ChartColumnIcon],
  ["assets", "Assets", ImageIcon],
  ["company", "My Company", Building2Icon],
  ["settings", "Settings", SettingsIcon],
] as const;

const LAST_COMPANY = "karouser.company";

const useCompanies = () => useQuery({ queryKey: ["companies"], queryFn: () => root<Companies>("/api/companies") });

function NewCompany({ companies }: { companies: Company[] }) {
  const [name, setName] = useState("");
  const [copyFrom, setCopyFrom] = useState("");
  const create = useMutation({
    mutationFn: () => root<Company>("/api/companies", "POST", { name, copyCardsFrom: copyFrom || undefined }),
    // A fresh page load: nothing of the previous company can linger, and no redirect can race it.
    onSuccess: (company) => window.location.assign(`/c/${company.id}/company`),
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

function CompanyPanel({ company, companies, panel }: { company: Company; companies: Company[]; panel: "new" | "manage" }) {
  const queryClient = useQueryClient();
  const [name, setName] = useState(company.name);
  const update = useMutation({
    mutationFn: (patch: { name?: string; archived?: boolean }) => root(`/api/companies/${company.id}`, "PUT", patch),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["companies"] }),
  });
  if (panel === "new") return <NewCompany companies={companies} />;
  return (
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
  );
}

function Navigation(props: { company: Company; companies: Company[]; onPanel: (panel: "new" | "manage") => void }) {
  const { company, companies } = props;
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const { setOpenMobile } = useSidebar();
  const base = `/c/${company.id}`;
  const shown = companies.filter((c) => !c.archived || c.id === company.id);
  const panel = (which: "new" | "manage") => {
    setOpenMobile(false);
    props.onPanel(which);
  };
  return (
    <Sidebar>
      <SidebarHeader className="gap-2 p-3">
        <Link to={base} className="px-1 text-lg font-semibold">
          Karouser
        </Link>
        <NativeSelect aria-label="Company" className="w-full" value={company.id} onChange={(e) => navigate(`/c/${e.target.value}`)}>
          {shown.map((c) => (
            <NativeSelectOption key={c.id} value={c.id}>
              {c.name}
              {c.archived ? " (archived)" : ""}
            </NativeSelectOption>
          ))}
        </NativeSelect>
      </SidebarHeader>
      <SidebarContent>
        <SidebarGroup>
          <SidebarGroupContent>
            <nav aria-label="Main">
            <SidebarMenu>
              {NAV.map(([to, label, Icon]) => (
                <SidebarMenuItem key={label}>
                  <SidebarMenuButton
                    isActive={to ? pathname.startsWith(`${base}/${to}`) || (to === "posts" && pathname.startsWith(`${base}/drafts`)) : pathname === base}
                    render={<Link to={to ? `${base}/${to}` : base} onClick={() => setOpenMobile(false)} />}
                  >
                    <Icon />
                    <span>{label}</span>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              ))}
            </SidebarMenu>
            </nav>
          </SidebarGroupContent>
        </SidebarGroup>
      </SidebarContent>
      <SidebarFooter>
        <Button variant="ghost" size="sm" className="justify-start" onClick={() => panel("manage")}>
          Manage company
        </Button>
        <Button variant="ghost" size="sm" className="justify-start" onClick={() => panel("new")}>
          New company
        </Button>
      </SidebarFooter>
    </Sidebar>
  );
}

function CompanyShell({ companies }: { companies: Company[] }) {
  const { company: id = "" } = useParams();
  const company = companies.find((c) => c.id === id);
  const { pathname } = useLocation();
  // Open only on the page it was opened on.
  const [opened, setOpened] = useState<{ panel: "new" | "manage"; at: string }>();
  const panel = opened?.at === pathname ? opened.panel : undefined;
  // A cache per company, so nothing from one is ever shown under another.
  const client = useMemo(() => {
    setCompany(id);
    return new QueryClient();
  }, [id]);
  if (!company) return <Navigate to="/" replace />;
  localStorage.setItem(LAST_COMPANY, id);
  return (
    <SidebarProvider>
      <Navigation company={company} companies={companies} onPanel={(next) => setOpened(panel === next ? undefined : { panel: next, at: pathname })} />
      <SidebarInset>
        <div className="mx-auto flex w-full max-w-4xl flex-col gap-4 p-4 md:p-6">
          <SidebarTrigger className="md:hidden" />
          {panel && <CompanyPanel key={id + panel} company={company} companies={companies} panel={panel} />}
          <QueryClientProvider key={id} client={client}>
            <UndoDelete>
              <Routes>
                <Route index element={<Dashboard />} />
                <Route path="posts" element={<Posts />} />
                <Route path="drafts/:id" element={<DraftPage />} />
                <Route path="calendar" element={<CalendarPage />} />
                <Route path="plan" element={<PlanPage />} />
                <Route path="insights" element={<InsightsPage />} />
                <Route path="assets" element={<AssetsPage />} />
                <Route path="company" element={<CompanyPage />} />
                <Route path="settings" element={<SettingsPage />} />
              </Routes>
            </UndoDelete>
          </QueryClientProvider>
        </div>
      </SidebarInset>
    </SidebarProvider>
  );
}

function App() {
  const query = useCompanies();
  if (query.error) return <ErrorText error={query.error} />;
  if (!query.data) return <Spinner />;
  const { companies, problems, migration } = query.data;
  const centred = "mx-auto flex max-w-xl flex-col gap-4 p-6";
  if (migration) return <div className={centred}><Migration suggestion={migration.suggestion} /></div>;
  const last = localStorage.getItem(LAST_COMPANY);
  const first = companies.find((c) => c.id === last) ?? companies.find((c) => !c.archived) ?? companies[0];
  return (
    <>
      {problems.map((problem) => (
        <Notice key={problem}>{problem}</Notice>
      ))}
      <Routes>
        <Route path="/c/:company/*" element={<CompanyShell companies={companies} />} />
        <Route path="*" element={first ? <Navigate to={`/c/${first.id}`} replace /> : <div className={centred}><NewCompany companies={[]} /><ImportBackup /><WorkspaceSettings /></div>} />
      </Routes>
    </>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={new QueryClient()}>
      <BrowserRouter>
        <TooltipProvider>
          <App />
        </TooltipProvider>
      </BrowserRouter>
    </QueryClientProvider>
  </StrictMode>,
);
