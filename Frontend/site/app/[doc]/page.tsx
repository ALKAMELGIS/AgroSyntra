import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { DOCS, LEGAL_PATHS, type DocId } from "@/legal/docs";
import { Legal } from "@/legal/Legal";

// one prerendered page per legal text: /privacy, /terms, /cookies
const IDS = Object.values(LEGAL_PATHS);
export const dynamicParams = false;
export function generateStaticParams() {
  return IDS.map((doc) => ({ doc }));
}

type Props = { params: Promise<{ doc: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { doc } = await params;
  return IDS.includes(doc as DocId) ? { title: `${DOCS[doc as DocId].en.title} · AgroSyntra` } : {};
}

export default async function Page({ params }: Props) {
  const { doc } = await params;
  if (!IDS.includes(doc as DocId)) notFound();
  return <Legal id={doc as DocId} />;
}
