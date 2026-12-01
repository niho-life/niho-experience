/**
 * The on/off switch of `SwitchRow`, on its own (#837): a native checkbox with role="switch" (Space toggles it, screen readers say
 * on or off), invisible over the drawn track. Off is an outlined track, on a moss one; the knob's side says it too.
 * The pressable area is 54×44px around the 46×28px track. Name it with a `<label htmlFor={id}>` or `aria-label`.
 */
export function HostSwitch({ id, checked, disabled = false, onChange, "aria-label": ariaLabel, "aria-describedby": describedBy }: {
  id: string;
  checked: boolean;
  disabled?: boolean;
  onChange?: (checked: boolean) => void;
  "aria-label"?: string;
  "aria-describedby"?: string;
}) {
  return (
    <span className="relative inline-flex h-7 w-[46px] shrink-0">
      <input
        id={id}
        type="checkbox"
        role="switch"
        checked={checked}
        disabled={disabled}
        aria-label={ariaLabel}
        aria-describedby={describedBy}
        onChange={(event) => onChange?.(event.currentTarget.checked)}
        className="peer absolute -inset-x-1 -inset-y-2 z-[1] m-0 h-11 w-[54px] cursor-pointer appearance-none rounded-full opacity-0 focus-visible:outline-none disabled:cursor-not-allowed"
      />
      <span
        aria-hidden="true"
        className="absolute inset-0 rounded-full border-[1.5px] border-muted bg-canvas transition-colors peer-checked:border-moss peer-checked:bg-moss peer-focus-visible:outline-3 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-moss peer-disabled:opacity-55"
      />
      <span aria-hidden="true" className="absolute top-1 left-1 size-5 rounded-full bg-muted transition-transform peer-checked:translate-x-[18px] peer-checked:bg-canvas peer-disabled:opacity-55 motion-reduce:transition-none" />
    </span>
  );
}
