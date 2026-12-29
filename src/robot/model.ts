import { useEffect, useState } from "react";
import {
  type BufferGeometry,
  DoubleSide,
  Mesh,
  MeshStandardMaterial,
} from "three";
import { STLLoader } from "three/examples/jsm/loaders/STLLoader.js";
import URDFLoader, { type URDFRobot } from "urdf-loader";

export function useArmModel(
  modelAsset: (
    group: string,
    file: string,
    signal: AbortSignal,
  ) => Promise<Response>,
  group: string,
) {
  const [model, setModel] = useState<URDFRobot | null | "failed">(null);
  useEffect(() => {
    const stopped = new AbortController();
    const { signal } = stopped;
    const asset = (file: string) => modelAsset(group, file, signal);
    const meshes = new Map<string, Promise<BufferGeometry>>();
    const material = new MeshStandardMaterial({
      color: 0xababab,
      roughness: 0.8,
      metalness: 0.05,
      side: DoubleSide,
    });
    async function load() {
      const source = await (await asset("robot.urdf")).text();
      signal.throwIfAborted();
      const loader = new URDFLoader();
      const geometryLoader = new STLLoader();
      const attachments: Promise<void>[] = [];
      // WHY: Mesh requests need the same workspace credentials as the URDF.
      loader.loadMeshCb = (file, _manager, _material, attach) => {
        let geometry = meshes.get(file);
        if (!geometry) {
          geometry = asset(file)
            .then((response) => response.arrayBuffer())
            .then((bytes) => geometryLoader.parse(bytes));
          meshes.set(file, geometry);
        }
        attachments.push(
          geometry.then((shape) => attach(new Mesh(shape, material))),
        );
      };
      const robot = loader.parse(source);
      await Promise.all(attachments);
      if (signal.aborted) return;
      for (const joint of Object.values(robot.joints))
        joint.ignoreLimits = true;
      setModel(robot);
    }
    load().catch(() => {
      if (!signal.aborted) setModel("failed");
    });
    return () => {
      stopped.abort();
      material.dispose();
      for (const geometry of meshes.values())
        void geometry.then(
          (shape) => shape.dispose(),
          () => {},
        );
    };
  }, [modelAsset, group]);
  return model;
}
