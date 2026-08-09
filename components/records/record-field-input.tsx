"use client";

import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { EntityField } from "@/db/schema";

/**
 * Minimal per-type input for the ad-hoc create/edit record dialogs used by
 * the Records Grid this session. The full drag-drop Form Builder (with
 * widgets, visibility rules, lookups) is a later-session concern — this only
 * needs to exercise every field type end-to-end.
 */
export function RecordFieldInput({
  field,
  value,
  onChange,
}: {
  field: EntityField;
  value: unknown;
  onChange: (value: unknown) => void;
}) {
  const options = Array.isArray(field.options) ? (field.options as string[]) : [];

  switch (field.dataType) {
    case "textarea":
      return <Textarea value={(value as string) ?? ""} onChange={(e) => onChange(e.target.value)} />;
    case "boolean":
      return <Checkbox checked={!!value} onCheckedChange={(v) => onChange(!!v)} />;
    case "select":
      return (
        <Select value={(value as string) ?? ""} onValueChange={onChange}>
          <SelectTrigger className="w-full">
            <SelectValue placeholder="Choose..." />
          </SelectTrigger>
          <SelectContent>
            {options.map((o) => (
              <SelectItem key={o} value={o}>
                {o}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      );
    case "multiselect": {
      const selected = Array.isArray(value) ? (value as string[]) : [];
      return (
        <div className="flex flex-wrap gap-3">
          {options.map((o) => (
            <label key={o} className="flex items-center gap-1.5 text-sm">
              <Checkbox
                checked={selected.includes(o)}
                onCheckedChange={(checked) =>
                  onChange(checked ? [...selected, o] : selected.filter((v) => v !== o))
                }
              />
              {o}
            </label>
          ))}
        </div>
      );
    }
    case "integer":
      return <Input type="number" step={1} value={(value as string | number) ?? ""} onChange={(e) => onChange(e.target.value)} />;
    case "decimal":
    case "money":
      return <Input type="number" step="any" value={(value as string | number) ?? ""} onChange={(e) => onChange(e.target.value)} />;
    case "date":
      return <Input type="date" value={(value as string) ?? ""} onChange={(e) => onChange(e.target.value)} />;
    case "datetime":
      return <Input type="datetime-local" value={(value as string) ?? ""} onChange={(e) => onChange(e.target.value)} />;
    case "email":
      return <Input type="email" value={(value as string) ?? ""} onChange={(e) => onChange(e.target.value)} />;
    case "phone":
      return <Input type="tel" value={(value as string) ?? ""} onChange={(e) => onChange(e.target.value)} />;
    case "file":
      return <Input type="url" placeholder="https://..." value={(value as string) ?? ""} onChange={(e) => onChange(e.target.value)} />;
    case "reference":
      return (
        <Input
          placeholder="record UUID (lookup UI ships with the Form Builder)"
          value={(value as { recordId?: string })?.recordId ?? ""}
          onChange={(e) => onChange({ recordId: e.target.value, label: e.target.value })}
        />
      );
    case "autonumber":
    case "computed":
      return <Input disabled placeholder="assigned automatically" />;
    default:
      return <Input value={(value as string) ?? ""} onChange={(e) => onChange(e.target.value)} />;
  }
}
