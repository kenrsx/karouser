import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { Post } from "../shared/posts.ts";
import type { Asset, Brand, CardGroup, Channel, Config } from "../shared/schemas.ts";
import { api } from "./api.ts";

export type Settings = {
  config: Config;
  brand: Brand;
  cards: CardGroup[];
  company: string;
  guide: string;
  copywriting: string;
  goals: string;
};

export const useSettings = () => useQuery({ queryKey: ["settings"], queryFn: () => api<Settings>("/api/settings") });
export const useAssets = () => useQuery({ queryKey: ["assets"], queryFn: () => api<Asset[]>("/api/assets") });
export const useChannels = () => useQuery({ queryKey: ["channels"], queryFn: () => api<Channel[]>("/api/channels") });
export const usePosts = () =>
  useQuery({ queryKey: ["posts"], queryFn: () => api<{ posts: Post[]; problems: string[] }>("/api/posts") });
export const usePost = (id: string) =>
  useQuery({ queryKey: ["post", id], queryFn: () => api<Post>(`/api/drafts/${encodeURIComponent(id)}`) });

/** Call after anything that changes a post. */
export function useRefreshPosts() {
  const client = useQueryClient();
  return () => Promise.all([client.invalidateQueries({ queryKey: ["posts"] }), client.invalidateQueries({ queryKey: ["post"] })]);
}
