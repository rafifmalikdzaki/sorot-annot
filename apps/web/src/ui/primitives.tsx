import type { ButtonHTMLAttributes, ReactNode } from "react";

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: "default" | "primary" | "ink";
  children: ReactNode;
}

export function Button({ variant = "default", className = "", children, ...rest }: ButtonProps) {
  const vClass =
    variant === "primary"
      ? "sorot-btn-primary"
      : variant === "ink"
        ? "sorot-btn-ink"
        : "";
  return (
    <button type="button" className={`sorot-btn ${vClass} ${className}`.trim()} {...rest}>
      {children}
    </button>
  );
}

export function Card({
  children,
  className = "",
  style,
  role
}: {
  children: ReactNode;
  className?: string;
  style?: React.CSSProperties;
  role?: string;
}) {
  return (
    <section className={`sorot-card ${className}`.trim()} style={style} role={role}>
      {children}
    </section>
  );
}

export function Badge({
  children,
  bg = "var(--sorot-paper)"
}: {
  children: ReactNode;
  bg?: string;
}) {
  return (
    <span
      style={{
        display: "inline-flex",
        alignItems: "center",
        padding: "2px 8px",
        borderRadius: "999px",
        border: "1px solid var(--sorot-ink)",
        background: bg,
        color: bg === "var(--sorot-paper)" ? "var(--sorot-ink)" : "var(--sorot-on-label)",
        fontSize: "12px",
        fontWeight: 600
      }}
    >
      {children}
    </span>
  );
}
