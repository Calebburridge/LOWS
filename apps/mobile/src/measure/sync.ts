import { planSync, referencedBlobs, type SyncSummary } from '@lows/core';
import { getStorage } from '../platform/storage';
import { projectStore } from '../state/project';
import { lan, type Peer } from './lanClient';

/**
 * Two-way LAN sync of the open project with the paired Windows laptop.
 * Record-level last-writer-wins; tombstones carry deletions; blobs by id.
 */
export async function syncWithPeer(peer: Peer, onStep: (s: string) => void): Promise<SyncSummary> {
  const projectId = projectStore.projectId;
  if (!projectId) throw new Error('Open a project first.');
  const st = getStorage();
  onStep('Comparing…');
  const mine = projectStore.allRecords(true);
  const remote = await lan.manifest(peer, projectId);
  const plan = planSync(mine, remote.entries);
  let received = 0;
  if (plan.request.length) {
    onStep(`Downloading ${plan.request.length} changes…`);
    for (let i = 0; i < plan.request.length; i += 500) {
      const { records } = await lan.pull(peer, projectId, plan.request.slice(i, i + 500));
      await projectStore.write(records);
      received += records.length;
    }
  }
  if (plan.send.length) {
    onStep(`Uploading ${plan.send.length} changes…`);
    for (let i = 0; i < plan.send.length; i += 500) await lan.push(peer, projectId, plan.send.slice(i, i + 500));
  }
  onStep('Floor plans & attachments…');
  const all = projectStore.allRecords(true);
  const needed = referencedBlobs(all);
  const remoteBlobs = new Set(remote.blobs);
  let blobsSent = 0;
  let blobsReceived = 0;
  for (const id of needed) {
    const have = await st.hasBlob(id);
    if (have && !remoteBlobs.has(id)) {
      const b = await st.getBlob(id);
      if (b) {
        await lan.putBlob(peer, id, b.mime, b.base64);
        blobsSent++;
      }
    } else if (!have && remoteBlobs.has(id)) {
      const b = await lan.getBlob(peer, id);
      await st.putBlob(id, b.mime, b.base64);
      blobsReceived++;
    }
  }
  return { sent: plan.send.length, received, blobsSent, blobsReceived, conflicts: 0 };
}

/** Pull a project that only exists on the laptop. */
export async function downloadProject(peer: Peer, projectId: string, onStep: (s: string) => void) {
  const st = getStorage();
  onStep('Fetching project…');
  const m = await lan.manifest(peer, projectId);
  const ids = m.entries.map((e) => e.id);
  for (let i = 0; i < ids.length; i += 500) {
    const { records } = await lan.pull(peer, projectId, ids.slice(i, i + 500));
    await st.putRecords(records);
  }
  for (const id of m.blobs) {
    if (await st.hasBlob(id)) continue;
    const b = await lan.getBlob(peer, id);
    await st.putBlob(id, b.mime, b.base64);
  }
}
