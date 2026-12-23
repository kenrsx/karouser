import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "react-router";
import { type Draft, SIZES, type Size } from "../shared/schemas.ts";
import { api } from "./api.ts";

export function Home() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const drafts = useQuery({
    queryKey: ["drafts"],
    queryFn: () => api<{ drafts: Draft[]; problems: string[] }>("/api/drafts"),
  });
  const addSample = useMutation({
    mutationFn: (size: Size) => api<Draft>(`/api/sample?size=${size}`, { method: "POST" }),
    onSuccess: async (draft) => {
      await queryClient.invalidateQueries({ queryKey: ["drafts"] });
      navigate(`/drafts/${draft.id}`);
    },
  });

  return (
    <main className="space-y-4">
      <div className="flex gap-2">
        {SIZES.map((size) => (
          <button
            key={size}
            className="rounded border border-neutral-300 px-3 py-1.5 hover:bg-neutral-100 disabled:opacity-50"
            disabled={addSample.isPending}
            onClick={() => addSample.mutate(size)}
          >
            Add sample draft {size}
          </button>
        ))}
      </div>
      {addSample.error && <p className="text-red-700">{addSample.error.message}</p>}
      {drafts.error && <p className="text-red-700">{drafts.error.message}</p>}
      {drafts.data?.problems.map((problem) => (
        <p key={problem} className="rounded bg-amber-100 p-3 text-sm break-all">
          {problem}
        </p>
      ))}
      {drafts.data?.drafts.length === 0 && <p>No drafts yet.</p>}
      <ul className="divide-y divide-neutral-200">
        {drafts.data?.drafts.map((draft) => (
          <li key={draft.id}>
            <Link to={`/drafts/${draft.id}`} className="flex justify-between py-2 hover:underline">
              <span>{draft.title}</span>
              <span className="text-neutral-500">
                {draft.size} · {draft.status}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </main>
  );
}
