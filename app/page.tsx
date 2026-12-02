import RunForm from "@/components/RunForm";

export default function Home() {
  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-3xl font-bold">health-hack</h1>
        <p className="text-stone-600">Placeholder. Upload an image/PDF or enter text; it goes to an open model on Nebius Token Factory.</p>
      </div>
      <RunForm />
    </div>
  );
}
