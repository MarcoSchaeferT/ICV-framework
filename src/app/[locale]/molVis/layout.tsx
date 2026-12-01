import { requireRuntimeFlag } from '@/lib/require-runtime-flag';

/** Restricts the MolVis views to deployments with `SHOW_MOLVIS` enabled. */
export default async function MolVisLayout({ children }: { children: React.ReactNode }) {
  await requireRuntimeFlag('showMolVis');
  return children;
}
