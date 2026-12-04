import { useId } from "react";

import { AUTO_MIN_HEADS, METHOD_CHOICES, type Method } from "./stats";

type Props = { method: Method; disabled: boolean; onChange: (method: Method) => void };

/** The tail tracing setting, with a tooltip on when to use it. */
export function MethodChoice({ method, disabled, onChange }: Props) {
  const tip = useId();
  return (
    <div className="method-choice">
      <div className="method-title">
        <h2 className="side-heading">Tail tracing</h2>
        <button className="help-mark" type="button" aria-label="When to use tail tracing" aria-describedby={tip}>
          ?
        </button>
        <div className="help-tip" id={tip} role="tooltip">
          <p>
            Tail tracing follows each tail through crossings, so overlapping sperm are counted
            separately.
          </p>
          <p>
            <b>On</b> is for crowded images where the heads have a bright halo around them.
          </p>
          <p>
            <b>Off</b> is for images with faint halos. Tracing finds heads by their halo, so it
            misses most of them there.
          </p>
          <p>
            <b>Automatic</b> tries tracing on each image, and uses the standard method if tracing
            finds fewer than {AUTO_MIN_HEADS} heads. Best for most images.
          </p>
        </div>
      </div>
      <div className="segmented" role="group" aria-label="Tail tracing">
        {METHOD_CHOICES.map((choice) => (
          <button
            key={choice.method}
            type="button"
            aria-pressed={method === choice.method}
            disabled={disabled}
            onClick={() => onChange(choice.method)}
          >
            {choice.label}
          </button>
        ))}
      </div>
    </div>
  );
}
