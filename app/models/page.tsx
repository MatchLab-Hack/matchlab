import { MODELS } from "@/lib/models";

export default function ModelsPage() {
  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-3xl font-bold">Models and roles</h1>
      <p className="text-stone-600">Open models run on Nebius Token Factory. Closed models are disclosed and used as baselines only. Prices marked * are placeholders (TODO).</p>
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-left text-base">
          <thead><tr className="border-b border-stone-300"><th className="p-2">Model</th><th className="p-2">Provider</th><th className="p-2">Open</th><th className="p-2">Roles</th><th className="p-2">Modality</th><th className="p-2">In $/1M</th><th className="p-2">Out $/1M</th></tr></thead>
          <tbody>
            {MODELS.map((m) => (
              <tr key={m.id} className="border-b border-stone-200">
                <td className="p-2"><div className="font-medium">{m.label}</div><code className="text-sm text-stone-500">{m.id}</code>{m.notes && <div className="text-sm text-stone-500">{m.notes}</div>}</td>
                <td className="p-2">{m.provider}</td>
                <td className="p-2">{m.open ? "open" : "closed"}</td>
                <td className="p-2">{m.role.join(", ")}</td>
                <td className="p-2">{m.modality}</td>
                <td className="p-2">{m.inputPer1M}{m.priceIsPlaceholder && "*"}</td>
                <td className="p-2">{m.outputPer1M}{m.priceIsPlaceholder && "*"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
