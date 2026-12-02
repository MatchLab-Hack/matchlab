import { redirect } from "next/navigation";
import Landing from "@/app/_landing/Landing";
import { landingStats } from "@/app/_landing/stats";

export const dynamic = "force-dynamic";

export default async function Home({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  // The Screen flow moved to /screen; keep old deep links like /?patient=12 working.
  const sp = await searchParams;
  const patient = typeof sp.patient === "string" ? sp.patient : undefined;
  if (patient) redirect(`/screen?patient=${encodeURIComponent(patient)}`);
  return <Landing stats={landingStats()} />;
}
