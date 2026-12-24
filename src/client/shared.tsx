import { InfoIcon, TriangleAlertIcon } from "lucide-react";
import { type ReactNode, useId, useState } from "react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";

export function ErrorText({ error }: { error: Error | null | undefined }) {
  if (!error) return null;
  return (
    <Alert variant="destructive">
      <TriangleAlertIcon />
      <AlertDescription className="whitespace-pre-line">{error.message}</AlertDescription>
    </Alert>
  );
}

export function Notice({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <Alert>
      <InfoIcon />
      {title && <AlertTitle>{title}</AlertTitle>}
      <AlertDescription className="whitespace-pre-line">{children}</AlertDescription>
    </Alert>
  );
}

type TextFieldProps = {
  label: string;
  value: string;
  onChange: (value: string) => void;
  /** 1 gives a single-line input. */
  rows?: number;
  max?: number;
  description?: string;
  placeholder?: string;
};

export function TextField({ label, value, onChange, rows = 2, max, description, placeholder }: TextFieldProps) {
  const id = useId();
  const over = max !== undefined && value.length > max;
  const props = {
    id,
    value,
    placeholder,
    "aria-invalid": over || undefined,
    onChange: (e: { target: { value: string } }) => onChange(e.target.value),
  };
  return (
    <Field data-invalid={over || undefined}>
      <div className="flex justify-between gap-2">
        <FieldLabel htmlFor={id}>{label}</FieldLabel>
        {max !== undefined && (
          <span className="text-sm text-muted-foreground">
            {value.length} / {max}
          </span>
        )}
      </div>
      {/* The textarea sizes itself to its content, which ignores `rows`, so the height is set here. */}
      {rows === 1 ? <Input {...props} /> : <Textarea {...props} rows={rows} style={{ minHeight: `${rows * 1.25 + 1}rem` }} />}
      {description && <FieldDescription>{description}</FieldDescription>}
    </Field>
  );
}

/** Copies text, and shows it so it can be copied by hand if the clipboard is unavailable. */
export function useCopy() {
  const [state, setState] = useState<{ text: string; copied: boolean } | null>(null);
  const copy = async (text: string) => {
    const copied = await navigator.clipboard.writeText(text).then(
      () => true,
      () => false,
    );
    setState({ text, copied });
  };
  const result = state && (
    <details open={!state.copied} className="text-sm">
      <summary className="cursor-pointer">
        {state.copied ? "Copied. Paste it into your AI chat." : "Could not copy automatically. Select the text below."}
      </summary>
      <Textarea readOnly aria-label="Copied text" className="mt-2 max-h-64 font-mono" value={state.text} />
    </details>
  );
  return { copy, result, clear: () => setState(null) };
}

export function Pick(props: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: [string, string][];
}) {
  const id = useId();
  return (
    <Field className="w-auto">
      <FieldLabel htmlFor={id}>{props.label}</FieldLabel>
      <NativeSelect id={id} value={props.value} onChange={(e) => props.onChange(e.target.value)}>
        {props.options.map(([value, label]) => (
          <NativeSelectOption key={value} value={value}>
            {label}
          </NativeSelectOption>
        ))}
      </NativeSelect>
    </Field>
  );
}
