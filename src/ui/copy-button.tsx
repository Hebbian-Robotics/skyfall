import { CheckIcon, CopyIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "../components/ui/button";

export function CopyButton({
  text,
  label,
  disabled,
  variant = "outline",
}: {
  text: string;
  label: string;
  disabled?: boolean;
  variant?: "default" | "outline";
}) {
  const [result, setResult] = useState<"copied" | "blocked" | null>(null);
  useEffect(() => {
    if (!result) return;
    const timer = setTimeout(() => setResult(null), 2_000);
    return () => clearTimeout(timer);
  }, [result]);
  return (
    <Button
      variant={variant}
      disabled={disabled}
      onClick={() =>
        void navigator.clipboard.writeText(text).then(
          () => setResult("copied"),
          () => setResult("blocked"),
        )
      }
    >
      {result === "copied" ? (
        <CheckIcon data-icon="inline-start" />
      ) : (
        <CopyIcon data-icon="inline-start" />
      )}
      {result === "copied"
        ? "Copied"
        : result === "blocked"
          ? "Copying was blocked"
          : label}
    </Button>
  );
}
