import { z } from "zod";
import type { Tool } from "./types.js";

export interface SearchResult {
  title: string;
  snippet: string;
  url: string;
  source: string;
}

/**
 * Search Google News RSS (Live news, current events, recent updates)
 */
async function searchGoogleNews(query: string, maxResults: number = 3): Promise<SearchResult[]> {
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 4000);

    const url = `https://news.google.com/rss/search?q=${encodeURIComponent(query)}&hl=th&gl=TH&ceid=TH:th`;
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
      },
    });
    clearTimeout(timeout);

    if (!res.ok) return [];
    const xml = await res.text();
    const results: SearchResult[] = [];

    const itemMatches = [...xml.matchAll(/<item>[\s\S]*?<title>([\s\S]*?)<\/title>[\s\S]*?<link>([\s\S]*?)<\/link>[\s\S]*?<pubDate>([\s\S]*?)<\/pubDate>/gi)];
    for (let i = 0; i < Math.min(itemMatches.length, maxResults); i++) {
      const title = itemMatches[i][1].replace(/<!\[CDATA\[(.*?)\]\]>/g, "$1").replace(/<[^>]+>/g, "").trim();
      const link = itemMatches[i][2].trim();
      const pubDate = itemMatches[i][3].trim();

      if (title) {
        results.push({
          title,
          snippet: `รายงานข่าว (${pubDate}): ${title}`,
          url: link,
          source: "Google News",
        });
      }
    }
    return results;
  } catch {
    return [];
  }
}

/**
 * Search Thai & English Wikipedia (Encyclopedic facts, people, definitions, history)
 */
async function searchWikipedia(query: string, maxResults: number = 2): Promise<SearchResult[]> {
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 4000);

    const url = `https://th.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(query)}&utf8=&format=json`;
    const res = await fetch(url, { signal: controller.signal });
    clearTimeout(timeout);

    if (!res.ok) return [];
    const data: any = await res.json();
    const searchItems = data?.query?.search || [];
    const results: SearchResult[] = [];

    for (let i = 0; i < Math.min(searchItems.length, maxResults); i++) {
      const item = searchItems[i];
      const title = item.title;
      const snippet = item.snippet.replace(/<[^>]+>/g, "").trim();
      const pageUrl = `https://th.wikipedia.org/wiki/${encodeURIComponent(title)}`;

      if (title && snippet) {
        results.push({
          title,
          snippet,
          url: pageUrl,
          source: "Wikipedia",
        });
      }
    }
    return results;
  } catch {
    return [];
  }
}

/**
 * Search DuckDuckGo Instant Answer API
 */
async function searchDuckDuckGo(query: string): Promise<SearchResult[]> {
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 3000);

    const url = `https://api.duckduckgo.com/?q=${encodeURIComponent(query)}&format=json&no_html=1`;
    const res = await fetch(url, { signal: controller.signal });
    clearTimeout(timeout);

    if (!res.ok) return [];
    const data: any = await res.json();
    const results: SearchResult[] = [];

    if (data.AbstractText) {
      results.push({
        title: data.Heading || query,
        snippet: data.AbstractText,
        url: data.AbstractURL || "https://duckduckgo.com",
        source: "DuckDuckGo",
      });
    }

    if (Array.isArray(data.RelatedTopics)) {
      for (const topic of data.RelatedTopics.slice(0, 2)) {
        if (topic.Text && topic.FirstURL) {
          results.push({
            title: topic.Text.slice(0, 60),
            snippet: topic.Text,
            url: topic.FirstURL,
            source: "DuckDuckGo",
          });
        }
      }
    }
    return results;
  } catch {
    return [];
  }
}

/**
 * Unified multi-source web search (Google News + Wikipedia + DuckDuckGo)
 */
export async function searchWeb(query: string, maxResults: number = 4): Promise<SearchResult[]> {
  try {
    const [newsResults, wikiResults, ddgResults] = await Promise.all([
      searchGoogleNews(query, 2),
      searchWikipedia(query, 2),
      searchDuckDuckGo(query),
    ]);

    const combined = [...newsResults, ...wikiResults, ...ddgResults];
    return combined.slice(0, maxResults);
  } catch (err) {
    console.warn("[WebSearch] Multi-search error:", err);
    return [];
  }
}

export async function fetchWebpage(targetUrl: string, maxLength: number = 2500): Promise<string> {
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 6000);

    const res = await fetch(targetUrl, {
      signal: controller.signal,
      headers: {
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
      },
    });
    clearTimeout(timeout);

    if (!res.ok) {
      return `[ไม่สามารถเปิดหน้าเว็บได้: HTTP ${res.status}]`;
    }

    const html = await res.text();

    let clean = html.replace(/<head[\s\S]*?<\/head>/gi, "");
    clean = clean.replace(/<script[\s\S]*?<\/script>/gi, "");
    clean = clean.replace(/<style[\s\S]*?<\/style>/gi, "");
    clean = clean.replace(/<!--[\s\S]*?-->/g, "");
    clean = clean.replace(/<[^>]+>/g, " ");

    clean = clean
      .replace(/&quot;/g, '"')
      .replace(/&amp;/g, "&")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&#x27;/g, "'")
      .replace(/&nbsp;/g, " ");

    clean = clean.replace(/\s+/g, " ").trim();
    return clean.slice(0, maxLength);
  } catch (err: any) {
    return `[เกิดข้อผิดพลาดในการโหลดหน้าเว็บ: ${err.message}]`;
  }
}

export const webSearchTool: Tool<{ query: string }> = {
  name: "web_search",
  description: "ค้นหาข้อมูล ข่าวสาร สภาพอากาศ หรือเหตุการณ์ปัจจุบันจากอินเทอร์เน็ต",
  parameters: z.object({
    query: z.string().describe("คำค้นหาที่ต้องการเสิร์ชบนอินเทอร์เน็ต"),
  }),
  jsonSchema: {
    type: "object",
    properties: {
      query: {
        type: "string",
        description: "คำค้นหาที่ต้องการเสิร์ชบนอินเทอร์เน็ต",
      },
    },
    required: ["query"],
  },
  execute: async ({ query }) => {
    const results = await searchWeb(query, 4);
    if (results.length === 0) return "ไม่พบข้อมูลจากอินเทอร์เน็ต";
    return results
      .map((r, i) => `${i + 1}. [${r.source}] ${r.title}\nสรุป: ${r.snippet}\nที่มา: ${r.url}`)
      .join("\n\n");
  },
};

export const webFetchTool: Tool<{ url: string }> = {
  name: "web_fetch",
  description: "อ่านและสรุปเนื้อหาจากลิงก์ URL บนอินเทอร์เน็ต",
  parameters: z.object({
    url: z.string().url().describe("ลิงก์ URL ของเว็บไซต์ที่ต้องการอ่าน"),
  }),
  jsonSchema: {
    type: "object",
    properties: {
      url: {
        type: "string",
        description: "ลิงก์ URL ของเว็บไซต์ที่ต้องการอ่าน (http หรือ https)",
      },
    },
    required: ["url"],
  },
  execute: async ({ url }) => {
    return await fetchWebpage(url);
  },
};
