import { cn } from "cn";
import { type ReactNode, useEffect, useEffectEvent, useState } from "react";
import { AddCamera } from "../cameras/add-camera.js";
import { useCameras } from "../cameras/camera-provider.js";
import { CameraView } from "../cameras/camera-view.js";
import { cameraTitle, type Feed, firstChoice } from "../cameras/feed.js";
import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { Kbd } from "../components/ui/kbd";
import { DEFAULT_STEP, type Mode, STEP_SIZES } from "../motion/actions.js";
import type { Side } from "../motion/keys.js";
import { chooseArms, hasTorque } from "../robot/arms.js";
import { pilot, usePilot, useRobot } from "../robot/connection.js";
import { ArmPanel } from "./arm-panel.js";
import { HeldMovement, keepsDefault, readKey } from "./keyboard.js";
import { RobotView } from "./robot-view.js";
import { Segments } from "./segments.js";

const SIDES: readonly Side[] = ["left", "right"];

export function App({
  label,
  backHref,
}: {
  label: string | undefined;
  backHref: string | undefined;
}) {
  const { state: robot, connected, quiet, joined } = useRobot();
  const { feeds } = useCameras();
  const { arms: activity, power } = usePilot();
  const [chosen, setChosen] = useState<Partial<Record<Side, string>>>({});
  const [modes, setModes] = useState<Record<Side, Mode>>({
    left: "move",
    right: "move",
  });
  const [shift, setShift] = useState(false);
  const [stepIndex, setStepIndex] = useState<number>(DEFAULT_STEP);
  const [camera, setCamera] = useState<string | null>(null);

  const allArms = robot?.control_groups ?? [];
  const arms = chooseArms(allArms, chosen);
  const shown = SIDES.flatMap((side) => {
    const arm = arms[side];
    return arm ? [{ side, arm, mode: modes[side] }] : [];
  });
  const step = STEP_SIZES[stepIndex] ?? STEP_SIZES[DEFAULT_STEP];
  const floor = shown[0]?.arm.surface_guard?.surface_height_meters ?? 0;
  const names = shown.map(({ arm }) => arm.control_group);
  const [held] = useState(() => new HeldMovement());
  const stop = () => {
    held.clear();
    void pilot.stop(allArms.map(({ control_group }) => control_group));
  };

  const onKeyDown = useEffectEvent((event: KeyboardEvent) => {
    setShift(event.shiftKey);
    if (!keepsDefault(event)) event.preventDefault();
    if (event.repeat) return;
    const request = readKey(event, { arms: shown });
    if (request?.kind !== "press" || request.action.kind === "grip")
      held.clear();
    switch (request?.kind) {
      case "stop":
        return stop();
      case "press":
        if (!joined) return;
        if (request.action.kind === "grip")
          return void pilot.press(request.arm, request.action, step);
        return void held.press(
          request.arm,
          event.code || event.key,
          request.action,
          (actions) => pilot.hold(request.arm, actions, step),
        );
      case "camera":
        return setCamera((name) => feeds[request.index]?.name ?? name);
      case "step size":
        return setStepIndex((index) =>
          Math.min(STEP_SIZES.length - 1, Math.max(0, index + request.change)),
        );
    }
  });
  const onKeyUp = useEffectEvent((event: KeyboardEvent) => {
    if (event.key === "Shift") held.clear();
    else held.release(event.code || event.key);
    setShift(event.shiftKey);
    if (!keepsDefault(event)) event.preventDefault();
  });
  useEffect(() => {
    const down = (event: KeyboardEvent) => onKeyDown(event);
    const up = (event: KeyboardEvent) => onKeyUp(event);
    const blur = () => {
      held.clear();
      pilot.pauseSteering();
      setShift(false);
    };
    const cancel = () => held.clear();
    document.addEventListener("visibilitychange", blur);
    window.addEventListener("pointerdown", cancel, true);
    window.addEventListener("focusin", cancel, true);
    window.addEventListener("keydown", down, { capture: true });
    window.addEventListener("keyup", up, { capture: true });
    window.addEventListener("blur", blur);
    return () => {
      window.removeEventListener("keydown", down, { capture: true });
      window.removeEventListener("keyup", up, { capture: true });
      window.removeEventListener("blur", blur);
      document.removeEventListener("visibilitychange", blur);
      window.removeEventListener("pointerdown", cancel, true);
      window.removeEventListener("focusin", cancel, true);
      held.clear();
      pilot.pauseSteering();
    };
  }, [held]);

  const allOn = shown.length > 0 && shown.every(({ arm }) => hasTorque(arm));
  const moving = names.some((name) => activity[name]?.busy);
  const disable =
    joined &&
    (shown.some(({ arm }) => hasTorque(arm)) ||
      shown.every(({ arm }) => arm.mode === "disabled"));
  const powerText = !connected
    ? "No contact"
    : power === "turning on"
      ? "Connecting…"
      : power === "turning off"
        ? "Returning to rest…"
        : disable
          ? shown.every(({ arm }) => arm.mode === "disabled")
            ? "Disconnect"
            : "Disable & Disconnect"
          : !joined && allOn
            ? "Connect"
            : "Connect & Enable";

  const twoArms = shown.length > 1;
  const robotView = robot && shown.length > 0 && (
    <RobotView arms={shown} floor={floor} stepMillimeters={step.millimeters} />
  );

  return (
    <main className="grid h-dvh min-h-160 grid-rows-[auto_minmax(0,1fr)] gap-3 p-3 max-lg:h-auto max-lg:grid-rows-none max-lg:pb-18">
      <header className="flex items-center gap-2">
        <h1 className="mr-auto pl-1 text-lg font-semibold tracking-tight">
          Skyfall{" "}
          {label && (
            <span className="ml-2 text-sm font-medium text-muted-foreground">
              {label}
            </span>
          )}
        </h1>
        {backHref &&
          (!joined && !power ? (
            <a className="text-sm underline underline-offset-4" href={backHref}>
              Switch robot
            </a>
          ) : (
            <span className="text-xs text-muted-foreground">
              Disconnect to switch robots
            </span>
          ))}
        <AddCamera />
        {names.some((name) => activity[name]?.interactive) && (
          <Button
            variant="outline"
            size="sm"
            disabled={!connected || moving || power !== null}
            onClick={() => void pilot.release(names)}
          >
            Release control
          </Button>
        )}
        {joined && allOn && (
          <Button
            variant="outline"
            size="sm"
            disabled={
              !connected ||
              power !== null ||
              moving ||
              shown.some(
                ({ arm }) =>
                  arm.mode !== "holding" || quiet.includes(arm.control_group),
              )
            }
            onClick={() => void pilot.rehome(names)}
          >
            {power === "rehoming" ? "Rehoming…" : "Rehome"}
          </Button>
        )}
        <Button
          data-testid="power"
          size="sm"
          disabled={!connected || !names.length || power !== null || moving}
          onClick={() =>
            void (disable ? pilot.turnOff(names) : pilot.turnOn(names))
          }
        >
          {powerText}
        </Button>
      </header>
      <div
        className={cn(
          "grid min-h-0 gap-3",
          twoArms
            ? "lg:grid-cols-[minmax(0,1fr)_35rem]"
            : "lg:grid-cols-[minmax(0,1fr)_28rem]",
        )}
      >
        <Cameras
          feeds={feeds}
          selected={camera}
          onSelect={setCamera}
          hasRobot={robot !== null}
        >
          {twoArms && robotView}
        </Cameras>
        <div className="flex min-h-0 min-w-0 flex-col gap-3">
          {!twoArms && robotView && (
            <div className="min-h-26 flex-1 max-lg:h-72 max-lg:flex-none">
              {robotView}
            </div>
          )}
          {shown.length > 0 ? (
            <>
              <div
                className={cn(
                  "grid min-h-0",
                  twoArms ? "flex-1 grid-cols-2 gap-3" : "shrink-0",
                )}
              >
                {shown.map(({ side, arm, mode }) => (
                  <ArmPanel
                    key={side}
                    gripPercent={step.gripPercent}
                    side={side}
                    arm={arm}
                    floor={floor}
                    choices={
                      allArms.length > 2
                        ? allArms
                            .map(({ control_group: name }) => name)
                            .filter(
                              (name) =>
                                name === arm.control_group ||
                                !names.includes(name),
                            )
                        : []
                    }
                    onChoose={(name) =>
                      setChosen((previous) => ({ ...previous, [side]: name }))
                    }
                    mode={shift ? "turn" : mode}
                    onMode={(next) =>
                      setModes((previous) => ({ ...previous, [side]: next }))
                    }
                    activity={activity[arm.control_group]}
                    joined={joined}
                    quiet={
                      !connected ||
                      (hasTorque(arm) && quiet.includes(arm.control_group))
                    }
                    onPress={(action) =>
                      void pilot.press(arm.control_group, action, step)
                    }
                    onClearFault={() =>
                      void pilot.clearFault(arm.control_group)
                    }
                    onLetGo={() =>
                      void pilot.turnOff([arm.control_group], { inPlace: true })
                    }
                  />
                ))}
              </div>
              <StepSize index={stepIndex} onChange={setStepIndex} />
            </>
          ) : (
            <div className="flex-1" />
          )}
          {/* ROBOT-SAFETY: Stop stays on screen however small the window is. */}
          <Button
            variant="stop"
            disabled={allArms.length === 0}
            onClick={stop}
            className="sticky bottom-3 z-10 h-12 shrink-0 max-lg:fixed max-lg:inset-x-3 gap-3 rounded-xl text-base font-semibold"
          >
            Stop
            <Kbd className="bg-white/20 text-white">Space</Kbd>
          </Button>
        </div>
      </div>
    </main>
  );
}

function Cameras({
  feeds,
  selected,
  onSelect,
  hasRobot,
  children,
}: {
  feeds: readonly Feed[];
  selected: string | null;
  onSelect: (name: string) => void;
  hasRobot: boolean;
  /** The robot view when it shares the row below with the other cameras. */
  children: ReactNode;
}) {
  const main =
    feeds.find(({ name }) => name === selected) ?? firstChoice(feeds);
  return (
    <section aria-label="Cameras" className="flex min-h-0 flex-col gap-3">
      <div className="relative min-h-0 flex-1 overflow-hidden rounded-xl bg-picture max-lg:h-[60vw] max-lg:flex-none">
        {!hasRobot ? (
          <Empty title="No robot yet">
            Waiting for the robot to answer. Check that RUA is running and your
            sign-in still works. This page connects by itself.
          </Empty>
        ) : main ? (
          <>
            <CameraView key={main.name} feed={main} />
            <p className="absolute top-3 left-3 flex items-center gap-2 rounded-md bg-picture/85 px-2 py-1 font-medium text-picture-foreground">
              {cameraTitle(main.name)}
              {main.kind === "snapshots" && (
                <Badge variant="secondary">Snapshots</Badge>
              )}
            </p>
          </>
        ) : (
          <Empty title="No cameras yet">
            Connect a camera to the RUA server and it shows up here, or add one
            from LiveKit above.
          </Empty>
        )}
      </div>
      {hasRobot && (children || feeds.length > 1) && (
        <div
          className={cn(
            "flex min-w-0 gap-3",
            children ? "h-[clamp(13rem,36vh,24rem)]" : "h-32",
          )}
        >
          {children && <div className="min-w-0 flex-1">{children}</div>}
          {feeds.length > 1 && (
            // WHY: Every camera keeps its place and number, also while it sends
            // nothing. Otherwise a key would suddenly show another camera.
            <div
              className={cn(
                "grid gap-3 overflow-x-auto p-0.5",
                children && "grid-rows-2",
              )}
              style={{
                gridTemplateColumns: `repeat(${Math.ceil(feeds.length / (children ? 2 : 1))}, auto)`,
              }}
            >
              {feeds.map((feed, index) => (
                <button
                  key={feed.name}
                  type="button"
                  aria-pressed={feed === main}
                  onClick={() => onSelect(feed.name)}
                  className="relative aspect-4/3 h-full min-h-0 overflow-hidden rounded-lg outline-2 outline-transparent focus-visible:outline-ring aria-pressed:outline-primary"
                >
                  <CameraView feed={feed} />
                  <span className="absolute inset-x-1 bottom-1 flex items-center gap-1.5 rounded-sm bg-picture/85 px-1.5 py-0.5 text-xs font-medium text-picture-foreground">
                    <Kbd>{index + 1}</Kbd>
                    <span className="truncate">{cameraTitle(feed.name)}</span>
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </section>
  );
}

function Empty({ title, children }: { title: string; children: string }) {
  return (
    <div className="grid h-full content-center justify-items-center gap-2 p-8 text-center text-picture-foreground">
      <h2 className="text-xl font-semibold">{title}</h2>
      <p className="max-w-sm opacity-80">{children}</p>
    </div>
  );
}

function StepSize({
  index,
  onChange,
}: {
  index: number;
  onChange: (index: number) => void;
}) {
  return (
    <div className="flex items-center gap-3 rounded-xl border bg-card p-2 pl-3">
      <p className="flex shrink-0 items-center gap-1 font-medium">
        <span className="mr-1">Step</span>
        <Kbd>−</Kbd>
        <Kbd>=</Kbd>
      </p>
      <Segments
        label="Step size"
        value={String(index)}
        onChange={(value) => onChange(Number(value))}
        options={STEP_SIZES.map(({ millimeters, degrees }, position) => ({
          value: String(position),
          label: (
            <span className="grid py-0.5 leading-tight text-xs">
              <span>{millimeters}mm</span>
              <span className="text-xs font-normal">{degrees}°</span>
            </span>
          ),
        }))}
      />
    </div>
  );
}
