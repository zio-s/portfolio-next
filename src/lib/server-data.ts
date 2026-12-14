/**
 * 서버 컴포넌트용 데이터 fetcher
 *
 * 목록 페이지(홈/블로그/프로젝트)의 알맹이가 서버 HTML에 담기도록
 * page.tsx(서버 컴포넌트)에서 호출해 initial props로 내려준다.
 * 클라이언트의 RTK Query(projectsApi/postsApi)와 동일한
 * 쿼리를 재현하므로, 하이드레이션 후 RTK가 다시 fetch해도 결과가 같다.
 *
 * 실패 시 undefined를 반환해 기존 클라이언트 fetch 동작으로 폴백한다.
 */

import { unstable_cache } from 'next/cache';
import { createClient } from '@supabase/supabase-js';
import { transformProject } from '@/features/portfolio/api/transform';
import type { ProjectsResponse } from '@/features/portfolio/types/Project';
import { calcReadMinutes } from '@/lib/blog';
import type { Post } from '@/store/types';

const getClient = () => {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) return null;
  return createClient(url, key);
};

/**
 * 프로젝트 목록 (projectsApi.getProjects의 서버판)
 * 기본 정렬(sort_order asc), hidden 제외
 */
export async function fetchProjectsList(options?: {
  featured?: boolean;
  limit?: number;
}): Promise<ProjectsResponse | undefined> {
  const supabase = getClient();
  if (!supabase) return undefined;

  try {
    const limit = options?.limit ?? 10;
    let query = supabase
      .from('projects')
      .select('*', { count: 'exact' })
      .eq('hidden', false);

    if (options?.featured !== undefined) {
      query = query.eq('featured', options.featured);
    }

    query = query.order('sort_order', { ascending: true }).range(0, limit - 1);

    const { data, error, count } = await query;
    if (error) return undefined;

    return {
      items: (data || []).map(transformProject),
      pagination: {
        page: 1,
        limit,
        total: count || 0,
        totalPages: Math.ceil((count || 0) / limit),
      },
    };
  } catch {
    return undefined;
  }
}

/**
 * 발행된 블로그 글 목록 (postsApi.getPosts의 서버판)
 * post_stats 뷰 사용. is_liked는 사용자 식별자가 없으므로 false.
 *
 * /blog는 force-dynamic이라 매 요청 이 함수를 거친다 — Supabase 왕복을
 * 요청마다 반복하면 페이지 진입이 수 초씩 걸리므로 데이터 캐시(5분)를 쓴다.
 * 최신 글은 클라이언트 RTK Query가 어차피 다시 가져와 덮어쓴다.
 *
 * 본문(content)은 비워서 보낸다. 목록 화면은 본문을 쓰지 않는데(읽기 시간만
 * 필요해서 readMinutes로 미리 계산), 전체 글 본문이 RSC payload로 HTML에
 * 실리면 페이지 하나가 ~800KB가 되어 Vercel Fast Origin Transfer를 소진한다.
 */
export const fetchPublishedPosts = unstable_cache(
  async (): Promise<Post[] | undefined> => {
    const supabase = getClient();
    if (!supabase) return undefined;

    try {
      const { data, error } = await supabase
        .from('post_stats')
        .select('*')
        .eq('status', 'published');

      if (error) return undefined;

      return (data || []).map((post: Record<string, unknown>) => ({
        ...post,
        content: '',
        readMinutes: calcReadMinutes(post.content as string | undefined),
        is_liked: false,
        createdAt: (post.created_at as string) || (post.createdAt as string),
        updatedAt: (post.updated_at as string) || (post.updatedAt as string),
        publishedAt: (post.published_at as string) || (post.publishedAt as string),
      })) as Post[];
    } catch {
      return undefined;
    }
  },
  ['published-posts'],
  { revalidate: 300 }
);

