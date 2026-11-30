import { Search } from "lucide-react";

export function SearchInput({
  value, onChange, placeholder, background = "#1E293B",
}: { value: string; onChange: (v: string) => void; placeholder: string; background?: string }) {
  return (
    <div className="flex-1 min-w-[220px] relative">
      <Search className="absolute left-3 top-1/2 -translate-y-1/2 size-4" style={{ color: "#94A3B8" }} />
      <input
        type="text"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className="w-full pl-10 pr-4 py-2.5 rounded-lg text-sm focus:outline-none"
        style={{ backgroundColor: background, color: "#F8FAFC", border: "none" }}
      />
    </div>
  );
}