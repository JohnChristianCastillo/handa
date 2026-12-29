interface SegmentsProps<T extends string> {
  /** What is chosen here, for screen readers. */
  label: string;
  options: readonly { value: T; label: string }[];
  value: T;
  disabled?: boolean;
  /** The id of a text that explains the choice. */
  describedBy?: string;
  onChange: (value: T) => void;
}

/** A few joined buttons of which one is chosen, filled with the primary colour. */
export function Segments<T extends string>({ label, options, value, disabled, describedBy, onChange }: SegmentsProps<T>) {
  return (
    <div className="hd-segments" role="group" aria-label={label} aria-describedby={describedBy}>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          className="hd-segment"
          aria-pressed={option.value === value}
          disabled={disabled}
          onClick={() => onChange(option.value)}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}
