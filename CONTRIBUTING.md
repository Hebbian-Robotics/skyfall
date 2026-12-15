# Contributing

Run `pnpm check` before you open a pull request, and say what you tried on
hardware, what in simulation and what not at all.

## Where things are

| Folder               | What it does                                                |
| -------------------- | ----------------------------------------------------------- |
| `server/`            | Serves the page and relays a short list of RUA routes       |
| `src/motion/`        | Turns a press into one checked step and a sentence about it |
| `src/robot/`         | Live robot state                                            |
| `src/cameras/`       | LiveKit rooms, snapshots and adding cameras                 |
| `src/ui/`            | The page                                                    |
| `src/components/ui/` | shadcn components, shared with the other Hebbian apps       |

## Use what exists

Look in the Hebbian repositories first, then for an established library. Skyfall
already takes the robot client from `hebbian-rua`, the 3D arm from
`@hebbian/so101-model`, rooms from `@livekit/components-react`, requests from
`@tanstack/react-query` and vector maths from `three`. Copy shadcn components from
the RUA viewer so they stay alike.

## Design for a reader that watches a screen

- Keep every control in one place. Nothing should shift when a message appears.
- Say results in words on the page. Colour alone, tooltips and hover are easy to miss.
- Number every result. Two equal sentences look like nothing happened.
- Keep the page free of any one agent's name or habits.
- Check that it fits 1280 × 720 without scrolling.

`pnpm dev` runs without the key that `pnpm start` asks for, so any program on your
computer can send commands through it. Use `pnpm start` with a real arm.

Start comments that explain a safety decision with `ROBOT-SAFETY:`.
