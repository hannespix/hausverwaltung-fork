import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

/** Eingabefeld für den Code der App; nimmt auch Wiederherstellungscodes an. */
export function CodeField({ label, hint, value, onChange }: { label: string; hint?: string; value?: string; onChange?: (v: string) => void }) {
  return (
    <div className="space-y-2">
      <Label htmlFor="code">{label}</Label>
      <Input id="code" name="code" autoComplete="one-time-code" autoCapitalize="characters" spellCheck={false} required autoFocus
        className="font-mono tracking-widest" value={value} onChange={onChange && ((e) => onChange(e.target.value))} />
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}
