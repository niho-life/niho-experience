import "server-only";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { parseGuideMarkdown } from "./guide-markdown";

export async function approvedSalesTerms(heading: string) {
  const document = await readFile(path.resolve(process.cwd(), "../../docs/experience-sales-terms.md"), "utf8");
  const headings = [...document.matchAll(/^#{2,3} (.+)$/gm)];
  const index = headings.findIndex((match) => match[1] === heading);
  const match = headings[index];
  if (!match) throw new Error(`Missing section in the approved sales terms: ${heading}`);
  const section = document.slice(match.index + match[0].length, headings[index + 1]?.index);
  // The formal English copy uses a bracketed placeholder for the per-experience seller or host.
  const markdown = section.trim().replaceAll("[seller’s legal name]", String.raw`\[seller’s legal name\]`).replaceAll("[host name]", String.raw`\[host name\]`);
  return parseGuideMarkdown(markdown);
}
