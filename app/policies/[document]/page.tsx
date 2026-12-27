import { notFound } from "next/navigation";
import { getPolicy } from "@/lib/policies";

export const dynamic = "force-dynamic";

export default async function PolicyPage({ params, searchParams }: {
  params: Promise<{ document: string }>;
  searchParams: Promise<{ version?: string }>;
}) {
  const { document } = await params;
  if (document !== "terms" && document !== "privacy") notFound();
  const { version } = await searchParams;
  if (version !== undefined && !/^[1-9]\d*$/.test(version)) notFound();
  const policy = await getPolicy(version ? Number(version) : undefined);
  if (!policy) notFound();
  return <main className="min-h-screen bg-slate-50 px-5 py-12 text-slate-900">
    <article className="mx-auto max-w-3xl rounded-xl border bg-white p-6 sm:p-10">
      <p className="text-sm font-medium text-orange-800">LUNA Admin ? Version {policy.version}</p>
      <h1 className="my-6 text-3xl font-bold">{document === "terms" ? "Terms of Service" : "Privacy Policy"}</h1>
      <div className="whitespace-pre-wrap break-words leading-7">{policy[document]}</div>
    </article>
  </main>;
}
