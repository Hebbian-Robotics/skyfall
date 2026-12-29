import { cn } from "cn";
import type { ControlGroupState } from "hebbian-rua";
import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import {
  NativeSelect,
  NativeSelectOption,
} from "../components/ui/native-select";
import type { Action, Mode } from "../motion/actions.js";
import { toVector } from "../motion/geometry.js";
import {
  directionKeys,
  gripKeys,
  type KeyBinding,
  type Side,
} from "../motion/keys.js";
import type { ArmActivity } from "../motion/pilot.js";
import { readableDetail } from "../motion/readable-detail.js";
import { percentOpen } from "../motion/report.js";
import { armProblem, armTitle, hasTorque } from "../robot/arms.js";
import { toolReadout } from "./robot-view.js";
import { Segments } from "./segments.js";

const MODES = [
  { value: "move", label: "Move" },
  { value: "turn", label: "Turn" },
] as const;

type ArmPanelProps = {
  gripPercent: number;
  side: Side;
  arm: ControlGroupState;
  floor: number;
  /** Other arms that could take this side, when there are more than two. */
  choices: readonly string[];
  onChoose: (arm: string) => void;
  mode: Mode;
  onMode: (mode: Mode) => void;
  activity: ArmActivity | undefined;
  /** The arm stopped reporting, so what the page shows of it may be old. */
  joined: boolean;
  quiet: boolean;
  onPress: (action: Action) => void;
  onClearFault: () => void;
  onLetGo: () => void;
};

function sameAction(a: Action | null | undefined, b: Action): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

export function ArmPanel({
  gripPercent,
  side,
  arm,
  floor,
  choices,
  onChoose,
  mode,
  onMode,
  activity,
  joined,
  quiet,
  onPress,
  onClearFault,
  onLetGo,
}: ArmPanelProps) {
  const title = armTitle(arm.control_group);
  const busy = activity?.busy ?? null;
  const problem = armProblem(arm);
  const off = !hasTorque(arm);
  const moving = busy !== null || arm.mode === "moving";
  const status = quiet
    ? "No contact"
    : problem
      ? "Problem"
      : off
        ? "Off"
        : moving
          ? "Moving"
          : joined
            ? "Ready"
            : "Preview";
  const ready = joined && !quiet && !problem && !off;

  const key = (binding: KeyBinding) => {
    const running =
      sameAction(busy?.action, binding.action) ||
      (busy?.actions?.some((action) => sameAction(action, binding.action)) ??
        false);
    return (
      <Button
        key={binding.key}
        variant="outline"
        aria-label={`${title}: ${binding.action.kind === "grip" ? `grip ${binding.action.change}` : binding.label}`}
        aria-keyshortcuts={
          mode === "turn" ? `Shift+${binding.key}` : binding.key
        }
        aria-disabled={
          !ready ||
          (moving && !(activity?.steering && binding.action.kind !== "grip"))
        }
        disabled={!ready}
        onClick={() => onPress(binding.action)}
        className={cn(
          "h-auto min-h-11 flex-col gap-1 bg-card px-1 leading-none",
          running &&
            "border-arm bg-arm text-white hover:bg-arm hover:text-white",
          moving && !running && "opacity-60",
        )}
      >
        <span
          className={cn(
            "text-base font-semibold",
            ready && !running && "text-arm",
          )}
        >
          {binding.key}
        </span>
        <span className="text-xs font-normal first-letter:uppercase">
          {binding.label}
        </span>
      </Button>
    );
  };

  return (
    <section
      data-side={side}
      aria-label={title}
      className="@container flex min-h-0 flex-col gap-2 rounded-xl border bg-card p-3"
    >
      <header className="flex h-7 items-center justify-between gap-2">
        {choices.length > 0 ? (
          <NativeSelect
            size="sm"
            aria-label={`Arm on the ${side} keys`}
            value={arm.control_group}
            disabled={moving}
            onChange={(event) => {
              onChoose(event.currentTarget.value);
              // ROBOT-SAFETY: A focused list takes Space for itself, and Space
              // must stop the arms.
              event.currentTarget.blur();
            }}
          >
            {choices.map((name) => (
              <NativeSelectOption key={name} value={name}>
                {armTitle(name)}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        ) : (
          <h2 className="flex items-center gap-2 text-base font-semibold">
            <i aria-hidden="true" className="size-2.5 rounded-full bg-arm" />
            {title}
          </h2>
        )}
        <Badge
          data-testid="status"
          variant={quiet || problem ? "destructive" : "secondary"}
          className={cn(
            status === "Ready" && "bg-success text-white",
            status === "Moving" && "bg-arm text-white",
          )}
        >
          {status}
        </Badge>
      </header>
      {arm.tool && (
        <dl
          className={cn(
            "grid grid-cols-3 gap-1.5 tabular-nums",
            quiet && "opacity-50",
          )}
        >
          {toolReadout(toVector(arm.tool.position), floor).map(
            ({ label, value }) => (
              <div
                key={label}
                className="leading-tight @sm:flex @sm:items-baseline @sm:gap-1.5"
              >
                <dt className="text-xs text-muted-foreground">{label}</dt>
                <dd className="font-medium">{value} mm</dd>
              </div>
            ),
          )}
        </dl>
      )}
      <Segments
        label={`${title} keys`}
        options={MODES}
        value={mode}
        onChange={onMode}
      />
      <div className="grid max-h-56 min-h-25 flex-2 grid-cols-3 grid-rows-2 gap-1.5">
        {directionKeys(side, mode, arm).map((binding, index) =>
          binding ? (
            key(binding)
          ) : (
            // biome-ignore lint/suspicious/noArrayIndexKey: Gaps have fixed places.
            <span key={index} />
          ),
        )}
      </div>
      {arm.gripper_opening !== null && (
        <>
          <Jaws opening={arm.gripper_opening} />
          <div className="grid max-h-27 min-h-12 flex-1 grid-cols-4 gap-1.5">
            {gripKeys(side, gripPercent).map(key)}
          </div>
        </>
      )}
      <ArmReport
        quiet={quiet}
        problem={problem}
        faulted={arm.mode === "faulted"}
        off={off}
        activity={activity}
        onClearFault={onClearFault}
        onLetGo={onLetGo}
      />
    </section>
  );
}

/**
 * What is happening, then the last results with the newest first. Its height is
 * fixed so no button ever shifts. Older results fall off the end.
 */
function ArmReport({
  quiet,
  problem,
  faulted,
  off,
  activity,
  onClearFault,
  onLetGo,
}: {
  quiet: boolean;
  problem: string | null;
  faulted: boolean;
  off: boolean;
  activity: ArmActivity | undefined;
  onClearFault: () => void;
  onLetGo: () => void;
}) {
  const busy = activity?.busy;
  const reports = activity?.reports ?? [];
  const alarm = quiet
    ? "No word from this arm. It may not be where this shows. Stop still works."
    : problem && readableDetail(problem);
  const now = busy
    ? `${busy.text}…`
    : reports.length === 0 && !alarm
      ? off
        ? "Motors are off."
        : "Waiting for a key."
      : null;
  return (
    <div className="flex min-h-20 shrink-0 grow basis-20 flex-col items-start gap-1.5 leading-5 @sm:flex-row @sm:justify-between">
      <div
        role="log"
        data-testid="report"
        className="min-h-0 flex-1 self-stretch overflow-hidden"
      >
        {alarm && <p className="text-destructive">{alarm}</p>}
        {now && <p className="font-medium">{now}</p>}
        {reports.map(({ number, tone, text }, index) => (
          <p
            key={number}
            className={cn(
              index > 0 || busy || alarm
                ? "text-muted-foreground"
                : tone === "problem" && "text-destructive",
            )}
          >
            <span className="mr-1.5 font-medium tabular-nums">{number}</span>
            {text}
          </p>
        ))}
      </div>
      {!quiet && faulted && (
        <Button variant="outline" size="sm" onClick={onClearFault}>
          Clear fault
        </Button>
      )}
      {!quiet && !busy && activity?.restFailed && !off && (
        <Button variant="destructive" size="sm" onClick={onLetGo}>
          Turn off here, arm drops
        </Button>
      )}
    </div>
  );
}

/** Two jaws as far apart as the real ones. */
function Jaws({ opening }: { opening: number }) {
  const percent = percentOpen(opening);
  const edge = `${50 + percent * 0.46}%`;
  return (
    <div className="flex items-center gap-3 pt-1 tabular-nums">
      <div
        aria-hidden="true"
        className="relative h-3 flex-1 rounded-sm bg-muted"
      >
        <i
          className="absolute inset-y-0 w-1.5 rounded-sm bg-arm"
          style={{ right: edge }}
        />
        <i
          className="absolute inset-y-0 w-1.5 rounded-sm bg-arm"
          style={{ left: edge }}
        />
      </div>
      <span data-testid="grip">Grip {percent}% open</span>
    </div>
  );
}
