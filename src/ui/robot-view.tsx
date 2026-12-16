import {
  colorRobot,
  disposeRobotMaterials,
  SceneErrorBoundary,
  setRobotJoints,
  useRobotModel,
} from "@hebbian/so101-model/robot-model";
import { Line } from "@react-three/drei/core/Line.js";
import { OrbitControls } from "@react-three/drei/core/OrbitControls.js";
import { Canvas, useThree } from "@react-three/fiber";
import type { ArmState } from "hebbian-rua";
import { useEffect, useMemo, useState } from "react";
import { CanvasTexture, SRGBColorSpace } from "three";
import { MOVES, type Mode } from "../motion/actions.js";
import { along, radians, toVector, type Vector } from "../motion/geometry.js";
import { moveKey, type Side } from "../motion/keys.js";
import { DIRECTIONS, swingCenter } from "../motion/targets.js";
import { armTitle } from "../robot/arms.js";
import { SERVER_URL } from "../robot/server.js";

const ACCENTS: Record<Side, string> = { left: "#2f55e0", right: "#b9540b" };
const BODIES: Record<Side, number> = { left: 0x9fb0f2, right: 0xe9b48a };
/** Keeps the key letters apart when a step is only a few millimetres. */
const SHORTEST_ARROW_METERS = 0.1;
const LONGEST_ARROW_METERS = 0.13;
/** The middle of the space the arms work in. */
const CENTER_FORWARD = 0.17;
const CENTER_HEIGHT = 0.13;
const FIELD_OF_VIEW_DEGREES = 30;
/** Letters shrink with the view down to the smallest size that reads well. */
const LETTER_PIXELS = { smallest: 17, largest: 22, share: 0.1 };
const LETTER_TEXTURE_PIXELS = 96;

export interface ShownArm {
  side: Side;
  arm: ArmState;
  mode: Mode;
}

/**
 * The measured robot from behind its right shoulder, with each move key drawn
 * where it takes the gripper.
 *
 * The initial view keeps the six movement directions distinct on screen.
 */
export function RobotView({
  arms,
  jointNames,
  floor,
  stepMillimeters,
}: {
  arms: readonly ShownArm[];
  jointNames: string[];
  floor: number;
  stepMillimeters: number;
}) {
  const [viewReset, setViewReset] = useState(0);
  const sideways = arms.map(({ arm }) => swingCenter(arm)[1]);
  const middle = (Math.max(...sideways) + Math.min(...sideways)) / 2;
  const spread = Math.max(...sideways) - Math.min(...sideways);
  return (
    <section
      className="relative h-full min-h-0 overflow-hidden rounded-xl border bg-card"
      aria-label={arms
        .map(({ arm }) => {
          const tool = toVector(arm.tool?.position ?? [0, 0, 0]);
          return `${armTitle(arm.arm)} gripper ${describePosition(tool, floor)}`;
        })
        .join(". ")}
    >
      <SceneErrorBoundary>
        <Canvas
          frameloop="demand"
          camera={{
            fov: FIELD_OF_VIEW_DEGREES,
            near: 0.01,
            far: 20,
            up: [0, 0, 1],
          }}
        >
          <CameraControls
            key={viewReset}
            middle={middle}
            spread={spread}
            floor={floor}
          />
          <hemisphereLight args={[0xffffff, 0xb9c2cf, 2.2]} />
          <directionalLight position={[-1, -2, 4]} intensity={1.6} />
          <gridHelper
            args={[3, 30, 0xc3cad4, 0xe1e5ea]}
            position={[0, middle, floor]}
            rotation={[Math.PI / 2, 0, 0]}
          />
          {arms.map((shown) => (
            <group key={shown.arm.arm}>
              <ArmModel {...shown} jointNames={jointNames} />
              <MoveKeys
                {...shown}
                floor={floor}
                stepMeters={stepMillimeters / 1000}
              />
            </group>
          ))}
        </Canvas>
      </SceneErrorBoundary>
      <button
        type="button"
        className="absolute right-2 top-2 rounded-md border bg-card px-2 py-1 text-xs"
        onClick={() => setViewReset((previous) => previous + 1)}
      >
        Reset view
      </button>
    </section>
  );
}

function CameraControls({
  middle,
  spread,
  floor,
}: {
  middle: number;
  spread: number;
  floor: number;
}) {
  const camera = useThree((state) => state.camera);
  const size = useThree((state) => state.size);
  const invalidate = useThree((state) => state.invalidate);
  useEffect(() => {
    const aspect = size.width / Math.max(1, size.height);
    // Back away for a second arm, and more in a narrow panel.
    const away = Math.max(0.84, (0.95 + spread * 1.5) / Math.min(1.2, aspect));
    // Near isometric, so no two of the six directions overlap on screen.
    camera.position.set(
      CENTER_FORWARD - 0.62 * away,
      middle - 0.55 * away,
      floor + CENTER_HEIGHT + 0.72 * away,
    );
    camera.lookAt(CENTER_FORWARD, middle, floor + CENTER_HEIGHT);
    invalidate();
  }, [camera, size, middle, spread, floor, invalidate]);
  return (
    <OrbitControls
      target={[CENTER_FORWARD, middle, floor + CENTER_HEIGHT]}
      enablePan={false}
    />
  );
}

function ArmModel({
  arm,
  side,
  jointNames,
}: ShownArm & { jointNames: string[] }) {
  const invalidate = useThree((state) => state.invalidate);
  const robot = useRobotModel(
    `${SERVER_URL}/model/${encodeURIComponent(arm.arm)}/robot.urdf`,
  )?.robot;
  useEffect(() => {
    if (!robot) return;
    colorRobot(robot, BODIES[side], 1);
    return () => disposeRobotMaterials(robot);
  }, [robot, side]);
  useEffect(() => {
    if (!robot) return;
    setRobotJoints(robot, jointNames, arm.measured_joints, arm.gripper_opening);
    invalidate();
  }, [robot, jointNames, arm, invalidate]);
  if (robot)
    return (
      <primitive
        object={robot}
        position={toVector(arm.base_pose?.position_meters ?? [])}
        rotation={[0, 0, arm.base_pose?.yaw_radians ?? 0]}
      />
    );
  // The server has meshes for some arms only. Every arm reports its links.
  const links = (arm.tool?.model_points ?? []).map(toVector);
  return links.length > 1 ? (
    <Line points={links} color={BODIES[side]} lineWidth={9} />
  ) : null;
}

function MoveKeys({
  arm,
  side,
  mode,
  floor,
  stepMeters,
}: ShownArm & { floor: number; stepMeters: number }) {
  if (!arm.tool) return null;
  const tool = toVector(arm.tool.position);
  const below: Vector = [tool[0], tool[1], floor];
  const arrow = Math.min(
    LONGEST_ARROW_METERS,
    Math.max(SHORTEST_ARROW_METERS, stepMeters),
  );
  const color = ACCENTS[side];
  return (
    <>
      {/* Where the gripper is over the table. */}
      <Line
        points={[tool, below]}
        color={color}
        lineWidth={1.5}
        dashed
        dashSize={0.012}
        gapSize={0.008}
      />
      <mesh position={below}>
        <ringGeometry args={[0.014, 0.019, 32]} />
        <meshBasicMaterial color={color} />
      </mesh>
      {mode === "move" &&
        MOVES.map((move) => {
          const end = along(tool, DIRECTIONS[move], arrow);
          return (
            <group key={move}>
              <Line points={[tool, end]} color={color} lineWidth={1.5} />
              <KeyLetter
                letter={moveKey(side, move)}
                color={color}
                position={end}
              />
            </group>
          );
        })}
    </>
  );
}

/** A key letter that keeps its size and faces the viewer, in front of the arm. */
function KeyLetter({
  letter,
  color,
  position,
}: {
  letter: string;
  color: string;
  position: Vector;
}) {
  const height = useThree((state) => state.size.height);
  const texture = useMemo(() => {
    const canvas = document.createElement("canvas");
    canvas.width = LETTER_TEXTURE_PIXELS;
    canvas.height = LETTER_TEXTURE_PIXELS;
    const context = canvas.getContext("2d");
    if (context) {
      const center = LETTER_TEXTURE_PIXELS / 2;
      context.arc(center, center, center - 5, 0, 2 * Math.PI);
      context.fillStyle = "#ffffff";
      context.fill();
      context.strokeStyle = color;
      context.lineWidth = 6;
      context.stroke();
      context.font = `600 ${center * 1.15}px "Geist Variable", sans-serif`;
      context.textAlign = "center";
      context.textBaseline = "middle";
      context.fillStyle = color;
      context.fillText(letter, center, center * 1.06);
    }
    const drawn = new CanvasTexture(canvas);
    drawn.colorSpace = SRGBColorSpace;
    return drawn;
  }, [letter, color]);
  useEffect(() => () => texture.dispose(), [texture]);
  const pixels = Math.min(
    LETTER_PIXELS.largest,
    Math.max(LETTER_PIXELS.smallest, height * LETTER_PIXELS.share),
  );
  const size =
    (2 * Math.tan(radians(FIELD_OF_VIEW_DEGREES / 2)) * pixels) /
    Math.max(1, height);
  return (
    <sprite position={position} scale={size} renderOrder={1}>
      <spriteMaterial
        map={texture}
        sizeAttenuation={false}
        depthTest={false}
        toneMapped={false}
      />
    </sprite>
  );
}

/** Whole millimetres from the robot's origin, and above the table. */
export function toolReadout(tool: Vector, floor: number) {
  const [forward, left, up] = tool.map((value) => Math.round(value * 1000));
  return [
    { label: "Forward", value: forward ?? 0 },
    {
      label: (left ?? 0) < 0 ? "Right" : "Left",
      value: Math.abs(left ?? 0),
    },
    { label: "Height", value: (up ?? 0) - Math.round(floor * 1000) },
  ];
}

function describePosition(tool: Vector, floor: number): string {
  return toolReadout(tool, floor)
    .map(({ label, value }) => `${label.toLowerCase()} ${value} mm`)
    .join(", ");
}
