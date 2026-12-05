import { Environment, Lightformer } from '@react-three/drei';

// Capture local studio lights once; no remote HDR download is required.
export default function SceneEnvironment() {
  return (
    <Environment resolution={128} frames={1}>
      <color attach="background" args={['#cbd5e1']} />
      <Lightformer intensity={3} position={[0, 10, 0]} rotation={[Math.PI / 2, 0, 0]} scale={[12, 12, 1]} />
      <Lightformer intensity={2} position={[-10, 4, 0]} rotation={[0, Math.PI / 2, 0]} scale={[8, 6, 1]} />
      <Lightformer intensity={1.5} position={[10, 4, 0]} rotation={[0, -Math.PI / 2, 0]} scale={[8, 6, 1]} />
    </Environment>
  );
}
